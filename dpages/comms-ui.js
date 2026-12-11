// Private views only own data while their DOM is mounted. No mailbox or chat is read on the landing page.
async function openComms(section, peer) {
  const owner = board.user, origin = new URL(board.url).origin;
  currentPage = section;
  detail = null;
  const page = el('section', null, 'comms-page');
  main.replaceChildren(pageTabs(), page);
  const active = () => page.isConnected && board.user === owner && currentPage === section;
  let generation = 0, cleanup = () => {}, richDrafts = false, richChat = false;
  const observer = new MutationObserver(() => {
    if (!page.isConnected) { cleanup(); observer.disconnect(); }
  });
  observer.observe(main,{childList:true});
  const invoke = (name, args = {}) => call(name, { ...args, inApp:true, expectedUser: owner, expectedOrigin: origin });
  const folderNames = {inbox: 'Входящие', sent: 'Отправленные', drafts: 'Черновики'};
  function screen(title, back, reload) {
    cleanup();cleanup=()=>{};
    const id = ++generation;
    const current = () => active() && generation === id;
    const heading = el('h1', title);
    const body = el('div', null, 'comms-content');
    page.replaceChildren(group('header', 'heading', ...(back ? [control('Назад', 'back', back)] : []), heading), body);
    page.reload = reload || (() => {});
    page.recover = null;
    return { body, current };
  }
  function field(label, multiline = false, value = '') {
    const input = el(multiline ? 'textarea' : 'input');
    input.value = value;
    if (multiline) input.rows = 4;
    input.autocomplete = 'off';
    return [group('label', 'comms-field', el('span',label), input), input];
  }
  function entry(title, subtitle, open, info = '') {
    const button = btn('', open, 'comms-entry');
    button.append(group('span','comms-copy',el('strong',title), ...(subtitle ? [el('small',subtitle)] : [])));
    if (info) button.append(el('small',info,'count'));
    button.append(icon('arrow'));
    return button;
  }
  function taskPicker(label, optional) {
    return select(label, [[ '', optional ? 'Без задачи' : 'Выбрать задачу'],
      ...board.tasks.map(t => [t.id, '№' + t.number + ' · ' + t.title])], '', {searchable: true});
  }
  function taskTitle(id) {
    const task = board.tasks.find(t=>t.id===id);
    return task ? '№' + task.number + ' · ' + task.title : 'Связанная задача';
  }
  function retryable() {
    let previous, id;
    return args => {
      const fingerprint = JSON.stringify(args);
      if (fingerprint !== previous) { previous = fingerprint; id = crypto.randomUUID(); }
      return id;
    };
  }
  function liveTime(value) {
    const date = new Date(value);
    return value && Number.isFinite(date.valueOf()) ? date.toLocaleString('ru',{dateStyle:'short',timeStyle:'short'}) : '';
  }
  async function people(target,fetched) {
    const {body,current} = screen('Личные чаты', null, people);
    page.recover=async guard=>{
      const data=await invoke('chat_list');
      if(current()&&guard())await people(target,data);
    };
    const data = fetched || await invoke('chat_list');
    if (!current()) return;
    richChat=data.capabilities?.richMessages===true;
    const threads = new Map(data.threads.map(t=>[t.username,t]));
    const names = [...threads.keys(), ...data.people.map(p=>p.username).filter(u=>!threads.has(u))];
    const labels = new Map(data.people.map(p=>[p.username,p.name]));
    if(target){
      if(target===owner||!names.includes(target))throw Error('Этот личный чат недоступен.');
      return conversation(target,labels.get(target)||threads.get(target)?.name||target,!!fetched);
    }
    for (const username of names.filter(u=>u!==owner)) {
      const thread = threads.get(username), title = labels.get(username) || thread?.name || username;
      body.append(entry(title,thread?.lastText || username,()=>conversation(username,title),thread?.unread ? String(thread.unread) : ''));
    }
    if (!body.childElementCount) body.append(el('p','Нет доступных собеседников','comms-empty'));
  }
  function checklistSteps(taskId) {
    return (taskId && board.tasks.find(t=>t.id===taskId)?.checklist) || [];
  }
  function checklistSelect(steps, selected='') {
    const known = Boolean(selected) && steps.some(step=>step.id===selected);
    return select('Пункт чек-листа',[['','Без пункта'],
      ...steps.map(step=>[step.id,(step.done?'☑ ':'')+step.text]),
      ...(known||!selected?[]:[[selected,'Пункт недоступен']])],known?selected:'');
  }
  function fileSize(size) {
    if (!Number.isFinite(size)) return '';
    if (size>=1024*1024) return (size/1048576).toLocaleString('ru-RU',{maximumFractionDigits:1})+' МБ';
    if (size>=1024) return Math.round(size/1024)+' КБ';
    return size+' Б';
  }
  async function conversation(username, title, restoring=false) {
    const {body,current} = screen(title, people);
    const transcript = el('div',null,'comms-transcript');
    transcript.setAttribute('aria-label','Сообщения');
    const [label,input] = field('Сообщение',true);
    const task = taskPicker('Задача',true);
    let key = retryable();
    const fileKeys=new WeakMap();
    function fileKey(file) {
      if(!fileKeys.has(file))fileKeys.set(file,crypto.randomUUID());
      return fileKeys.get(file);
    }
    const status = el('p',null,'comms-status');
    status.setAttribute('role','status');
    let messages = [], cursor = null, request = 0, lastRead, polling = false, version;
    let openMessageDialog, retired = false;
    function messageDialog(m,title) {
      const modal=dialog(title);
      const state={id:m.id, revision:m.revision, box:modal.box};
      openMessageDialog=state;
      modal.box.addEventListener('close',()=>{if(openMessageDialog===state)openMessageDialog=null},{once:true});
      return modal;
    }
    function retire() {
      retired=true; ++request; clearInterval(timer);
      openMessageDialog?.box.close();
      openMessageDialog=null;
      messages=[];cursor=null;lastRead=null;
      input.value='';picked.clear();transcript.replaceChildren();
      body.replaceChildren(el('p','Доступ к переписке изменился.'),btn('К диалогам',()=>people()));
    }
    const earlier = btn('Предыдущие сообщения',()=>load(true));
    const chatLink = ()=>rpc('ui/open-link',{url:new URL('#chat',board.url).href});
    const attachmentUrl = (m,fileId)=>'/api/chat/'+encodeURIComponent(username)+'/messages/'+
      encodeURIComponent(m.id)+'/attachments/'+encodeURIComponent(fileId);
    function saveAttachment(m,file) {
      const {body:fields,box,run}=messageDialog(m,'Сохранить вложение');
      const [label,path]=field('Имя в папке обмена',false,file.name.split(/[/\\]/).at(-1));
      fields.append(label,btn('Сохранить файл',()=>run(async()=>{
        if (!path.value.trim() || !current())return;
        const result=await invoke('chat_attachment_download',{username,messageId:m.id,attachmentId:file.id,destination:path.value.trim()});
        if(current())status.textContent='Сохранено · '+result.path;
        box.close();
      })));
    }
    function preview(m,file){return ()=>invoke('chat_attachment_preview',{username,messageId:m.id,attachmentId:file.id});}
    function markdownBody(m,shown) {
      const files=m.attachments||[];
      const picture=file=>{shown.add(file.id);return inlinePicture(file.name,preview(m,file));};
      return [richText(m.text,(token,href)=>{
        const url=href&&new URL(href);
        if(url&&url.origin!==new URL(board.url).origin)return;
        const path=url?url.pathname:token.href;
        let file=files.find(f=>attachmentUrl(m,f.id)===path);
        if(!file&&!url&&token.type==='image'){
          let name;try{name=decodeURIComponent(path)}catch{return}
          const matches=files.filter(f=>f.name===name);
          if(matches.length===1)file=matches[0];
        }
        if(file)return imageCandidate(file)?picture(file):btn(file.name,chatLink);
      })];
    }
    function messageNode(m) {
      const own=m.sender===owner;
      const item=group('article',own?'comms-message mine':'comms-message',
        group('header','',el('b',own?'Вы':title),el('small',liveTime(m.createdAt)+(m.editedAt?' · изменено':''))));
      const shown=new Set();
      if(m.format==='markdown'&&m.text)item.append(...markdownBody(m,shown));
      else if(m.text)item.append(el('p',m.text));
      if(m.taskId){
        const linked=board.tasks.find(t=>t.id===m.taskId);
        const step=m.checklistItemId?checklistSteps(m.taskId).find(s=>s.id===m.checklistItemId):null;
        item.append(btn(linked&&step?'№'+linked.number+' · '+step.text:taskTitle(m.taskId),
          ()=>{show(board);return read(m.taskId);},'home-link'));
      } else if(m.checklistItemId){
        const linked=board.tasks.find(t=>checklistSteps(t.id).some(step=>step.id===m.checklistItemId));
        if(linked){
          const step=checklistSteps(linked.id).find(s=>s.id===m.checklistItemId);
          item.append(btn(step?'№'+linked.number+' · '+step.text:'Пункт чек-листа',
            ()=>{show(board);return read(linked.id);},'home-link'));
        }
      }
      for(const file of m.attachments||[]){
        if(imageCandidate(file)&&!shown.has(file.id))item.append(inlinePicture(file.name,preview(m,file)));
        const save=btn('Сохранить '+file.name,()=>saveAttachment(m,file));
        if(Number.isFinite(file.size))save.title=fileSize(file.size);
        item.append(save);
      }
      if(own&&richChat&&Number.isSafeInteger(m.revision))
        item.append(group('div','comms-actions',
          btn('Изменить',()=>editMessage(m)),btn('Удалить',()=>deleteMessage(m))));
      return item;
    }
    function editMessage(m) {
      const {box,body:fields,run}=messageDialog(m,'Изменить сообщение');
      const [textLabel,editor]=field('Сообщение',true,m.text||'');
      const taskSelect=taskPicker('Задача',true);
      taskSelect.value=m.taskId||'';
      const format=select('Формат',[['plain','Обычный текст'],['markdown','Markdown']],m.format||'plain');
      const retained=new Map((m.attachments||[]).map(f=>[f.id,f]));
      const retainedList=el('div',null,'dt-picks');
      const checklistWrap=el('div');
      let checklist;
      function drawChecklist(selected){
        checklistWrap.replaceChildren();checklist=null;
        const steps=checklistSteps(taskSelect.value);
        if(!steps.length && !selected)return;
        checklist=checklistSelect(steps,selected);
        checklistWrap.append(checklist);
      }
      taskSelect.onchange=()=>drawChecklist('');
      function drawRetained(){
        retainedList.replaceChildren();
        for(const file of retained.values()){
          const remove=control('Убрать '+file.name,'close',()=>{retained.delete(file.id);drawRetained()});
          const item=group('div','dt-pick',group('div','row',el('span',file.name),remove));
          if(imageCandidate(file))item.append(inlinePicture(file.name,preview(m,file)));
          retainedList.append(item);
        }
      }
      const picked=pickedAttachments('Прикрепить файл к сообщению',()=>retained.size);
      fields.append(textLabel,row(taskSelect),row(format),checklistWrap,retainedList,picked.node,
        row(btn('Отмена',()=>box.close()),btn('Сохранить сообщение',()=>run(async()=>{
          const text=editor.value.trim();
          const files=[...retained.keys()].map(id=>({id})),added=await picked.encoded();
          if(!text&&!files.length&&!added.length&&!taskSelect.value)throw Error('Введите текст, выберите задачу или файл.');
          await invoke(added.length?'chat_edit_with_files':'chat_edit',{username,messageId:m.id,revision:m.revision,
            text,format:format.value,taskId:taskSelect.value||null,
            checklistItemId:checklist?.value||null,attachments:[...files,...added],confirmed:true});
          box.close();
          if(current())await load(false);
        }),'primary')));
      drawChecklist(m.checklistItemId||'');drawRetained();
    }
    function deleteMessage(m) {
      const {box,body,run}=messageDialog(m,'Удалить сообщение?');
      body.append(el('p','Сообщение и его вложения будут удалены в диалоге обоих участников.'),
        row(btn('Отмена',()=>box.close()),btn('Удалить сообщение',()=>run(async()=>{
          await invoke('chat_delete',{username,messageId:m.id,revision:m.revision,confirmed:true});
          box.close();
          if(current())await load(false);
        }),'primary')));
    }
    const format=select('Формат',[['plain','Обычный текст'],['markdown','Markdown']],'plain');
    const checklistWrap=el('div');
    let checklist;
    function drawChecklist(){
      checklistWrap.replaceChildren();checklist=null;
      const steps=checklistSteps(task.value);
      if(!steps.length)return;
      checklist=checklistSelect(steps);
      checklistWrap.append(checklist);
    }
    const send = btn('Отправить сообщение',async()=>{
      const text = input.value.trim();
      if(!text && !task.value && !picked.files.length) return;
      const base = richChat
        ? {username,text,...(format.value!=='plain'||!text?{format:format.value}:{}),
            ...(task.value?{taskId:task.value}:{}),...(checklist?.value?{checklistItemId:checklist.value}:{})}
        : {username,text,...(task.value?{taskId:task.value}:{})};
      if (!richChat && (picked.files.length || format.value==='markdown' || checklist?.value || !text)) {
        throw Error('Для отправки этого черновика обновите сервер delsteg.');
      }
      const files = richChat ? await picked.encoded() : [];
      if (!current() || retired) return;
      await invoke(files.length?'chat_send_with_files':'chat_send',
        {...base,...(files.length?{attachments:files}:{}),requestId:key({...base,files:picked.files.map(fileKey)}),confirmed:true});
      if (!current()) return;
      input.value = ''; task.value = ''; format.value='plain'; picked.clear(); drawChecklist();
      key = retryable(); refresh();
      await load(false);
    },'primary');
    const picked = pickedAttachments('Прикрепить файл к сообщению',0,refresh);
    function refresh(){
      const text=input.value.trim();
      send.disabled=!(text || task.value || picked.files.length) ||
        (!richChat && (!text || format.value==='markdown' || checklist?.value || picked.files.length>0));
    }
    format.onchange=refresh;
    send.disabled = true;
    input.oninput = refresh;
    task.onchange = ()=>{drawChecklist();refresh()};
    earlier.hidden = true;
    body.append(earlier, transcript, status, label, row(task, send),
      ...(richChat ? [row(format), checklistWrap, picked.node] :
        [el('small','На этом сервере доступны только обычный текст и ссылка на задачу.','comms-notice')]));
    async function load(older,markRead=true) {
      if(retired)return;
      const ticket = ++request;
      let data;
      try {
        data=await invoke('chat_messages',{username,...(older ? {before:cursor} : {})});
      } catch(error) {
        if(!current() || ticket!==request)return;
        if(older && error.status===404)return load(false,markRead);
        if([401,403,404,410].includes(error.status))retire();
        throw error;
      }
      if (!current() || ticket!==request) return;
      richChat=data.capabilities?.richMessages===true;
      refresh();
      if (data.conversationVersion!==version) {
        const changed = version!==undefined;
        version = data.conversationVersion;
        if (changed) {
          // Edits and deletes invalidate loaded rows and cursors: discard them.
          messages=[]; cursor=null;
          if (older) { if (current()) await load(false,markRead); return; }
        }
      }
      if (older) {
        const known = new Set(messages.map(m=>m.id));
        messages = [...data.messages.filter(m=>!known.has(m.id)),...messages];
        cursor = data.nextCursor;
      } else {
        const first = data.messages[0], overlap = first ? messages.findIndex(m=>m.id===first.id) : -1;
        if (overlap < 0) cursor = data.nextCursor;
        messages = [...messages.slice(0,Math.max(overlap,0)),...data.messages];
      }
      earlier.hidden = !cursor;
      const nearEnd = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 8;
      const oldHeight = transcript.scrollHeight, oldTop = transcript.scrollTop;
      const previous=new Map([...transcript.children].map(row=>[row.dataset.id,row]));
      const keep=new Set(messages.map(m=>m.id));
      for(const [id,row] of previous) if(!keep.has(id))row.remove();
      let lastRow=null;
      for(const m of messages){
        let row=previous.get(m.id);
        const signature=JSON.stringify([m,richChat]);
        if(!row || row.messageSignature!==signature){
          const updated=messageNode(m);
          updated.dataset.id=m.id;updated.messageSignature=signature;
          row?.replaceWith(updated);row=updated;
        }
        const next=lastRow?lastRow.nextSibling:transcript.firstChild;
        if(row!==next)transcript.insertBefore(row,next);
        lastRow=row;
      }
      if(openMessageDialog) {
        const record=messages.find(m=>m.id===openMessageDialog.id);
        if(!record || record.revision!==openMessageDialog.revision)openMessageDialog.box.close();
      }
      if (older) transcript.scrollTop = oldTop + transcript.scrollHeight - oldHeight;
      else if (nearEnd) transcript.scrollTop = transcript.scrollHeight;
      status.textContent = messages.length ? '' : 'Сообщений пока нет';
      const last = messages.at(-1);
      if (markRead && !document.hidden && last && last.id!==lastRead &&
          transcript.scrollHeight-transcript.clientHeight-transcript.scrollTop<8) {
        await invoke('chat_read',{username,throughId:last.id});
        if (current()) lastRead=last.id;
      }
    }
    page.reload = () => load(false);
    page.recover = () => load(false,false);
    const timer = setInterval(async()=>{
      if (!current()) { clearInterval(timer); return; }
      if (document.hidden || busy || polling || connection.recovering) return;
      polling = true;
      try { await load(false); }
      catch(e) { if (current() && !retired) {
        status.textContent='Не удалось обновить переписку';
      } }
      finally { polling=false; }
    },12000);
    cleanup=()=>{retired=true;clearInterval(timer);openMessageDialog?.box.close();messages=[];picked.clear()};
    await load(false,!restoring);
  }
  async function accounts(fetched) {
    const {body,current} = screen('Почта',null,accounts);
    page.recover=async guard=>{
      const data=await invoke('mail_accounts');
      if(current()&&guard())await accounts(data);
    };
    const data = fetched || await invoke('mail_accounts');
    if (!current()) return;
    richDrafts=data.capabilities?.draftAttachments===true;
    if(data.accounts.length)body.append(entry('Все входящие','Письма из подключённых ящиков',()=>allInbox(data.accounts)));
    for (const account of data.accounts)
      body.append(entry(account.label || account.address,account.address,()=>mailbox(account,'inbox')));
    if (!data.accounts.length) body.append(el('p','Нет подключённых ящиков','comms-empty'));
    if (data.available.length) body.append(el('h2','Доступные ящики'));
    for (const account of data.available) body.append(group('div','comms-account',
      group('span','comms-copy',el('strong',account.label),el('small',account.address)),
      btn('Подключиться',async()=>{ await invoke('mail_join',{accountId:account.id}); if (current()) await accounts(); })));
    body.append(btn('Подключить ящик Microsoft',oauthForm),btn('Настройки почты в хабе',()=>rpc('ui/open-link',{url:new URL('#mail',board.url).href}),'home-link'));
  }
  async function allInbox(joined) {
    const again=()=>allInbox(joined), {body,current}=screen('Все входящие',accounts,again);
    const list=el('div',null,'comms-list'),status=el('p',null,'comms-status');
    status.setAttribute('role','status');
    const known=new Map(joined.map(a=>[a.id,a])),seen=new Set(),unavailable=new Map();
    let cursor=null;
    const more=btn('Ещё письма',()=>load(cursor));more.hidden=true;
    body.append(status,list,more);
    async function load(before,replace=false) {
      const data=await invoke('mail_inbox',before?{before}:{});
      if(!current())return;
      if(replace){list.replaceChildren();seen.clear();unavailable.clear()}
      for(const item of data.unavailable || []) unavailable.set(item.accountId,item.label || known.get(item.accountId)?.label || item.accountId);
      status.textContent=unavailable.size?'Не удалось прочитать ящики · '+[...unavailable.values()].join(', '):'';
      for(const m of data.messages) {
        const account=known.get(m.accountId),key=JSON.stringify([m.accountId,m.id]);
        if(!account||seen.has(key))continue;
        seen.add(key);
        list.append(entry(m.subject || 'Без темы',[account.label || account.address,m.from,m.snippet].filter(Boolean).join(' · '),
          ()=>message(account,'inbox',m.id,again,account.owned||['owner','send'].includes(account.access)),m.unread?'Новое':''));
      }
      cursor=data.nextCursor;more.hidden=!cursor;
      if(!list.childElementCount&&!cursor&&!unavailable.size)list.append(el('p','Входящих писем пока нет','comms-empty'));
    }
    page.recover=()=>load(null,true);
    await load();
  }
  async function oauthForm(fetched) {
    const {body,current}=screen('Подключить ящик Microsoft',accounts);
    page.recover=async guard=>{
      const data=await invoke('mail_oauth_providers');
      if(current()&&guard())await oauthForm(data);
    };
    const {providers}=fetched || await invoke('mail_oauth_providers');
    if(!current())return;
    page.recover=null; // Keep entered email, challenge and verification code in this view.
    const enabled=providers.filter(p=>p.enabled);
    if(!enabled.length){body.append(el('p','Подключение Microsoft отключено на этом сервере.'));return;}
    const provider=select('Служба',enabled.map(p=>[p.id,p.label]),enabled[0].id);
    const [label,email]=field('Адрес почты');email.type='email';email.required=true;
    body.append(provider,label,btn('Получить код входа',async()=>{
      if(!email.reportValidity())return;
      const flow=await invoke('mail_oauth_start',{provider:provider.value,email:email.value.trim()});
      if(!current())return;
      const link=new URL(flow.verificationUrl), expires=Date.parse(flow.expiresAt);
      // Only open the actual Microsoft verification page. Never follow arbitrary links from message data.
      const verificationPages=['https://microsoft.com/devicelogin','https://www.microsoft.com/devicelogin','https://www.microsoft.com/link'];
      if(!verificationPages.includes(link.href)||!Number.isFinite(expires))
        throw Error('Сервер вернул неизвестный адрес или срок входа Microsoft.');
      const status=el('p','Ожидаем подтверждения в Microsoft.');status.setAttribute('role','status');
      body.replaceChildren(el('p','Введите этот код на странице Microsoft для подключения своего ящика.'),
        el('strong',flow.userCode,'comms-code'),btn('Открыть '+link.hostname,()=>rpc('ui/open-link',{url:link.href})),status);
      function poll(seconds){
        const remaining=expires-Date.now();
        if(remaining<=0){body.replaceChildren(el('p','Срок кода истёк.'),btn('Получить новый код',oauthForm));return;}
        const timer=setTimeout(async()=>{
          if(!current())return;
          if(document.hidden||Date.now()>=expires){poll(seconds);return;}
          try{
            const result=await invoke('mail_oauth_complete',{id:flow.id});
            if(!current())return;
            if(result.status==='connected')await accounts();
            else if(result.status==='pending')poll(result.interval);
            else throw Error('Microsoft не подтвердил подключение.');
          }catch(e){if(current())body.replaceChildren(el('p',e.message),btn('Вернуться к ящикам',accounts));}
        },Math.min(Math.max(1,Number(seconds)||5)*1000,remaining));
        cleanup=()=>clearTimeout(timer);
      }
      poll(flow.interval);
    },'primary'));
  }
  async function mailbox(account,folder) {
    const again=()=>mailbox(account,folder);
    const {body,current} = screen(account.label || account.address,accounts,again);
    const canSend = account.owned || ['owner','send'].includes(account.access);
    const folders = select('Папка',Object.entries(folderNames),folder);
    folders.onchange=()=>act(()=>mailbox(account,folders.value));
    const controls=row(folders);
    if (canSend) controls.append(btn('Написать письмо',()=>compose(account,again),'primary'));
    if (account.owned || account.access==='owner') controls.append(btn('Доступ к ящику',()=>manageMailbox(account,current)));
    if (!account.owned && account.access!=='owner') controls.append(btn('Покинуть ящик',async()=>{
      await invoke('mail_leave',{accountId:account.id}); if (current()) await accounts();
    }));
    const list=el('div',null,'comms-list');
    const more=btn('Ещё письма',()=>load(cursor));
    more.hidden=true;
    body.append(controls,list,more);
    let cursor;
    async function load(before,replace=false) {
      const data=await invoke('mail_messages',{accountId:account.id,folder,...(before?{before}:{})});
      if(!current())return;
      if(replace)list.replaceChildren();
      for(const m of data.messages) {
        const b=entry(m.subject || 'Без темы', [folder==='sent'?m.to:m.from, m.snippet].filter(Boolean).join(' · '),
          ()=>message(account,folder,m.id,again,canSend),m.unread?'Новое':'');
        list.append(b);
      }
      if(!list.childElementCount)list.append(el('p','В папке нет писем','comms-empty'));
      cursor=data.nextCursor;more.hidden=!cursor;
    }
    page.recover=()=>load(null,true);
    await load();
  }
  function manageMailbox(account,current) {
    const {box,body,run}=dialog('Доступ к ящику');
    const modes=[['private','Только я'],['read','Команда · чтение'],['send','Команда · чтение и отправка']];
    const access=select('Общий доступ',modes,account.sharing || 'private');
    body.append(el('strong',account.address),access,el('small','Участники смогут самостоятельно подключиться к общему ящику.'),
      btn('Сохранить доступ',()=>run(async()=>{
        if(!current())return;
        await invoke('mail_sharing',{accountId:account.id,sharing:access.value,confirmed:true});
        box.close();if(current())await accounts();
      }),'primary'),btn('Отключить ящик',()=>{
        body.replaceChildren(el('b',account.address),el('p','Ящик исчезнет из хаба у всех подключённых участников.'),
          btn('Отключить этот ящик',()=>run(async()=>{
            if(!current())return;
            await invoke('mail_remove',{accountId:account.id,confirmed:true});
            box.close();if(current())await accounts();
          })));
      }));
  }
  function watchMailbox(id,current,sending=false) {
    let checking=false;
    const verifyAccess=async()=>{
      if(!current() || document.hidden || checking)return;
      checking=true;
      try {
        const data=await invoke('mail_accounts');
        if(current() && !data.accounts.some(a=>a.id===id && (!sending || a.owned || ['owner','send'].includes(a.access)))) accounts(data);
      } catch(e) {
        if(current() && [401,403,404].includes(e.status)) {
          const {body}=screen('Почта',accounts);
          body.append(el('p','Доступ к письму закрыт.'));
        }
      } finally {checking=false}
    };
    const timer=setInterval(verifyAccess,30000);
    addEventListener('focus',verifyAccess);
    document.addEventListener('visibilitychange',verifyAccess);
    cleanup=()=>{clearInterval(timer);removeEventListener('focus',verifyAccess);document.removeEventListener('visibilitychange',verifyAccess)};
  }
  async function message(account,folder,id,back,canSend,fetched) {
    const reload=()=>message(account,folder,id,back,canSend);
    const {body,current}=screen('Письмо',back,reload);
    const args={accountId:account.id,folder,messageId:id};
    page.recover=async guard=>{
      const data=await invoke('mail_get',args);
      if(current()&&guard())await message(account,folder,id,back,canSend,data);
    };
    const mail=fetched || await invoke('mail_get',args);
    if(!current())return;
    body.append(el('h2',mail.subject || 'Без темы'),el('small',[mail.from,mail.to,liveTime(mail.date)].filter(Boolean).join(' · ')),el('p',mail.text,'comms-plain'));
    const saved=el('p',null,'comms-status');saved.setAttribute('role','status');body.append(saved);
    for(const file of mail.attachments || []) {
      if(imageCandidate(file)) body.append(inlinePicture(file.name,()=>invoke('mail_attachment_preview',{...args,attachmentId:file.id})));
      body.append(btn('Сохранить '+file.name,()=>{
        const {body:fields,box,run}=dialog('Сохранить вложение');
        const [label,path]=field('Имя в папке обмена',false,file.name.split(/[/\\]/).at(-1));
        fields.append(label,btn('Сохранить файл',()=>run(async()=>{
          if (!path.value.trim() || !current())return;
          const result=await invoke('mail_attachment_download',{...args,attachmentId:file.id,destination:path.value.trim()});
          if(current())saved.textContent='Сохранено · '+result.path;box.close();
        })));
      }));
    }
    watchMailbox(account.id,current);
    const actions=el('div',null,'comms-attachment-actions');
    if(canSend && folder==='drafts' && !richDrafts) body.append(el('small','Для продолжения черновика со всеми адресатами и вложениями обновите сервер delsteg.'));
    if(canSend && (folder!=='drafts' || richDrafts))actions.append(btn(folder==='drafts'?'Продолжить черновик':'Ответить',
      ()=>compose(account,reload,{mail,folder,id}),'primary'));
    actions.append(btn('Добавить в задачу',()=>linkTask(args,mail,current)));
    body.append(actions);
  }
  function linkTask(args,mail,current) {
    const {box,body,run}=dialog('Добавить в задачу'),key=retryable();
    const tasks=taskPicker('Задача',false), [label,input]=field('Фрагмент для комментария',true);
    body.append(el('p','Выбранный текст и отмеченные файлы увидят участники задачи.'),tasks,label);
    const checks=(mail.attachments||[]).map(f=>{
      const input=el('input');input.type='checkbox';
      body.append(group('label','watcher',input,f.name));
      return [input,f.id];
    });
    body.append(btn('Добавить комментарий',()=>run(async()=>{
      const text=input.value.trim();
      const attachmentIds=checks.filter(([input])=>input.checked).map(([,id])=>id);
      if(!tasks.value || (!text && !attachmentIds.length))throw Error('Выберите задачу и укажите текст или вложения.');
      if(!current()) {box.close();return;}
      const fragment={...args,taskId:tasks.value,text,attachmentIds};
      await invoke('mail_link_task',{...fragment,requestId:key(fragment),confirmed:true});
      box.close();
    }),'primary'));
  }
  function compose(account,back,reply) {
    const {body,current}=screen('Новое письмо',back);
    watchMailbox(account.id,current,true);
    const isDraft=reply?.folder==='drafts';
    const [toLabel,to]=field('Кому',false,reply ? (isDraft || reply.folder==='sent' ? reply.mail.to : reply.mail.from) : '');
    const subject=reply?.mail.subject || '';
    const [subLabel,sub]=field('Тема письма',false,reply && !isDraft && !/^re:/i.test(subject)?'Re: '+subject:subject);
    const [bodyLabel,input]=field('Текст письма',true,isDraft?reply.mail.text:'');
    const payload=()=>({accountId:account.id,to:to.value.trim(),subject:sub.value,text:input.value});
    const advanced=el('details'),[ccLabel,cc]=field('Копия',false,isDraft?reply.mail.cc:''),[bccLabel,bcc]=field('Скрытая копия',false,isDraft?reply.mail.bcc:''),
      [fileLabel,files]=field('Файлы из папки обмена, по одному пути в строке',true);
    advanced.append(el('summary','Копии и вложения'),group('div','comms-content',ccLabel,bccLabel,fileLabel));
    const fileList=()=>files.value.split('\n').map(s=>s.trim()).filter(Boolean).map(path=>({path}));
    const retained=new Map((isDraft?reply.mail.attachments || []:[]).map(f=>[f.id,f]));
    const retainedList=el('div',null,'dt-picks');
    for(const file of retained.values()) {
      const remove=control('Убрать '+file.name,'close',()=>{retained.delete(file.id);item.remove()});
      const item=group('div','dt-pick',group('div','row',el('span',file.name),remove));
      if(imageCandidate(file)) item.append(inlinePicture(file.name,()=>invoke('mail_attachment_preview',{
        accountId:account.id,folder:'drafts',messageId:reply.id,attachmentId:file.id})));
      retainedList.append(item);
    }
    const picked=pickedAttachments('Прикрепить файл к письму');
    const selectedPaths=el('div');
    files.onchange=()=>{
      selectedPaths.replaceChildren();
      for(const {path} of fileList().slice(0,8)) if(imageCandidate({name:path}))
        selectedPaths.append(inlinePicture(path.split(/[/\\]/).at(-1),()=>invoke('mail_exchange_preview',{path})));
    };
    advanced.append(selectedPaths);
    const key=retryable();
    async function collect() {
      const attachments=[...fileList(),...await picked.encoded()];
      if(attachments.length+retained.size>8)throw Error('Можно выбрать до восьми файлов.');
      return {...payload(),...(cc.value.trim()?{cc:cc.value.trim()}:{}),...(bcc.value.trim()?{bcc:bcc.value.trim()}:{}),
        ...(attachments.length?{attachments}:{}),...(isDraft?{draftSource:{messageId:reply.id,attachmentIds:[...retained.keys()]}}:{})};
    }
    const submit=btn('Отправить письмо',async()=>{
      if(!to.value.trim()) {to.focus();return;}
      const args={...await collect(),...(reply && !isDraft ? {replyToId:reply.id,replyFolder:reply.folder} : {})};
      const names=[...retained.values(),...(args.attachments||[])].map(f=>f.name || f.path);
      const {body:fields,box,run}=dialog('Подтвердить отправку');
      fields.append(el('b',args.subject || 'Без темы'),el('p','Кому · '+args.to),
        ...(args.cc?[el('p','Копия · '+args.cc)]:[]),...(args.bcc?[el('p','Скрытая копия · '+args.bcc)]:[]),
        ...(names.length?[el('p','Вложения · '+names.join(', '))]:[]),
        btn('Подтвердить отправку',()=>run(async()=>{
          if(!current()) {box.close();return;}
          await invoke(picked.files.length?'mail_send_with_files':'mail_send',{...args,requestId:key(args),confirmed:true});
          box.close();if(current())await mailbox(account,'sent');
        }),'primary'));
    },'primary');
    body.append(el('small',account.address),toLabel,subLabel,bodyLabel,retainedList,picked.node,advanced,
      group('div','comms-attachment-actions',btn('Сохранить черновик',async()=>{
        const args=await collect();
        if(!richDrafts && (args.cc||args.bcc||args.attachments||args.draftSource))throw Error('Обновите сервер delsteg для сохранения черновика с адресатами и файлами.');
        await invoke(picked.files.length?'mail_draft_with_files':'mail_draft',args);
        if(current())await mailbox(account,'drafts');
      }),submit));
  }
  return section==='chat' ? people(peer) : accounts();
}
