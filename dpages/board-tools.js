// Display preferences can survive a frame reload when the host permits storage.
const displayKey=()=>{const host=new URL(board.url).origin;return 'dpages.display.'+(host==='https://dpages.top'?'':host+'.')+board.user};
let optionsOpen=false,assignedTo='',priorityFilter='',stateFilter='';
const priorityLabels={urgent:'Срочный',high:'Высокий',normal:'Обычный',low:'Низкий',none:'Без приоритета'};
const stateLabels={active:'Активные',today:'На сегодня',soon:'Ближайшие 3 дня',todo:'В планах',doing:'В работе',review:'На проверке',done:'Готово',blocked:'Ждут выполнения',late:'Просрочены'};
let preferences,activeTags=[],tagMode="any",favoritesOnly=false;
function loadPreferences(){
  const defaults={sort:'created',direction:'desc',hide:false};
  try{
    const saved=JSON.parse(localStorage.getItem(displayKey()));
    if(saved&&['created','deadline','priority'].includes(saved.sort)&&['asc','desc'].includes(saved.direction))
      return {sort:saved.sort,direction:saved.direction,hide:saved.hide===true};
  }catch{}
  return defaults;
}
function savePreferences(){
  try{localStorage.setItem(displayKey(),JSON.stringify(preferences))}catch{}
}
function compareTasks(a,b){
  const sign=preferences.direction==='asc'?1:-1;
  if(preferences.sort==='priority'){
    const rank={none:0,low:1,normal:2,high:3,urgent:4};
    return sign*((rank[a.priority]||0)-(rank[b.priority]||0))||b.number-a.number;
  }
  if(preferences.sort==='deadline'){
    if(Boolean(a.dueDate)!==Boolean(b.dueDate))return a.dueDate?-1:1;
    return sign*(a.dueDate||'').localeCompare(b.dueDate||'')||b.number-a.number;
  }
  return sign*((a.createdAt||'').localeCompare(b.createdAt||'')||a.number-b.number);
}
function boardOptions(render){
  const person=select('Исполнитель',[['','Все исполнители'],['@none','Без исполнителя'],...board.users.map(u=>[u,u])],assignedTo);
  const priority=select('Приоритет',[['','Все приоритеты'],...Object.entries(priorityLabels)],priorityFilter);
  const state=select('Состояние',[['','Все состояния'],...Object.entries(stateLabels)],stateFilter);
  person.onchange=()=>{assignedTo=person.value;render()};
  priority.onchange=()=>{priorityFilter=priority.value;render()};
  state.onchange=()=>{stateFilter=state.value;render()};
  const sort=select('Сортировка',[['created','По дате создания'],['deadline','По дедлайну'],['priority','По приоритету']],preferences.sort);
  sort.onchange=()=>{preferences.sort=sort.value;savePreferences();render()};
  const direction=control('Направление сортировки','up',()=>{
    preferences.direction=preferences.direction==='asc'?'desc':'asc';
    paint();savePreferences();render();
  });
  const hide=el('input');hide.type='checkbox';hide.checked=preferences.hide;
  hide.onchange=()=>{preferences.hide=hide.checked;savePreferences();render()};
  const tags=el('div',null,'tag-select'),chosen=el('div',null,'chosen-tags');
  const favorites=control('Только избранные проекты','star',()=>{favoritesOnly=!favoritesOnly;paint();render()});
  function paint(){
    direction.title=preferences.direction==='asc'?'По возрастанию':'По убыванию';
    direction.setAttribute('aria-label',direction.title);
    direction.classList.toggle('descending',preferences.direction==='desc');
    favorites.setAttribute('aria-pressed',String(favoritesOnly));
    const options=[...new Set([...board.tags,...board.tasks.flatMap(t=>t.tags||[])])].filter(t=>!activeTags.includes(t));
    const menu=select('Теги',[['',activeTags.length?'Ещё тег':'Все теги'],
      ['none','Без тегов'],...options.map(t=>['tag:'+t,t])],tagMode==='untagged'?'none':'',{searchable:options.length>6});
    menu.onchange=()=>{
      if(menu.value==='none'){tagMode='untagged';activeTags=[]}
      else if(menu.value){if(tagMode==='untagged')tagMode='any';activeTags.push(menu.value.slice(4))}
      else{activeTags=[];tagMode='any'}
      paint();render();
    };
    tags.replaceChildren(menu);
    chosen.replaceChildren(...activeTags.map(t=>{
      const b=btn(t,()=>{activeTags=activeTags.filter(v=>v!==t);paint();render()});
      b.append(icon('close'));b.setAttribute('aria-label','Снять фильтр '+t);return b;
    }));
    if(tagMode==='untagged')chosen.append(btn('Все теги',()=>{tagMode='any';paint();render()}));
    if(activeTags.length>1){
      const all=el('input');all.type='checkbox';all.checked=tagMode==='all';
      all.onchange=()=>{tagMode=all.checked?'all':'any';render()};
      chosen.append(group('label','hide-description',all,'Все выбранные теги'));
    }
  }
  paint();
  return group('section','board-options',group('div','option-grid',person,priority,state,tags),
    group('div','option-line',group('div','order',sort,direction),favorites,
      group('label','hide-description',hide,'Скрыть описание')),chosen);
}
function dialog(title){
  const box=el('dialog',null,'workspace-dialog'),body=el('div',null,'dialog-content');
  const error=el('p',null,'late');error.setAttribute('role','alert');
  box.setAttribute('aria-label',title);
  box.append(group('div','heading',el('h2',title),control('Закрыть','close',()=>box.close())),error,body);
  box.onclose=()=>box.remove();
  document.body.append(box);box.showModal();
  const run=async fn=>{
    error.textContent='';
    try{await fn()}catch(e){if(!box.open)throw e;error.textContent=e.message;box.scrollTop=0}
  };
  return {box,body,run};
}
function projectWatchers(p){
  const {box,body,run}=dialog('Наблюдатели проекта');
  const checks=board.users.map(name=>{
    const c=el('input');c.type='checkbox';c.value=name;c.checked=p.watchers.includes(name);
    return group('label','watcher',c,avatar(name),name);
  });
  body.append(el('b',p.title),...checks,btn('Сохранить',()=>run(async()=>{
    const watchers=checks.map(n=>n.querySelector('input')).filter(c=>c.checked).map(c=>c.value);
    const updated=await call('project_update',{id:p.id,revision:p.revision,watchers});
    p.watchers=updated.watchers;p.revision=updated.revision;
    box.close();show(board);
  }),'primary'));
}
function projectActions(node){
  const p=board.projects.find(p=>p.id===filter);
  node.replaceChildren();
  if(!p)return;
  const star=control(p.favorite?'Убрать из избранного':'Добавить в избранное','star',async()=>{
    const result=await call('project_favorite',{id:p.id,favorite:!p.favorite});
    p.favorite=result.favorite;show(board);
  });
  star.setAttribute('aria-pressed',String(p.favorite));
  const watch=control('Наблюдатели проекта','user',()=>projectWatchers(p));
  watch.append(String(p.watchers.length));node.append(star,watch);
}
const inboxButton=control('Уведомления','bell',openInbox,'inbox-button');
const counter=el('span',null,'inbox-count');
inboxButton.append(counter);$('#refresh').before(inboxButton);
function refreshBadge(n){
  if(!Number.isInteger(n))return;
  counter.hidden=!n;counter.textContent=n>99?'99+':String(n);
  inboxButton.setAttribute('aria-label','Уведомления, непрочитанных '+n);
  if(board)board.unreadCount=n;
}
refreshBadge(0);
let countPending=false;
async function checkCount(){
  if(!board||busy||countPending||document.hidden)return;
  countPending=true;
  try{const result=await call('tracker_inbox_count');if(!busy)refreshBadge(result.unreadCount)}
  catch{/* Explicit refresh and inbox opening report connection errors. */}
  finally{countPending=false}
}
setInterval(checkCount,60000);
document.addEventListener('visibilitychange',checkCount);
async function openInbox(){
  if(!board)return;
  const {box,body,run}=dialog('Уведомления');
  let changed=false;
  box.addEventListener('close',()=>{
    if(changed&&onHome())act(reload);
  });
  let items=[],before=null,mode='all',unread=0,unreadMentions=0;
  async function load(more=false){
    const result=await call('tracker_inbox',{mentionsOnly:mode==='mentions',unreadOnly:mode==='unread',...(more?{before}:{})});
    items=more?[...items,...result.items]:result.items;
    before=result.nextBefore;unread=result.unreadCount;unreadMentions=result.unreadMentions||0;refreshBadge(unread);paint();
  }
  async function mark(item){
    if(!item.read){
      await call('tracker_mark_read',{ids:[item.id]});
      changed=true;item.read=true;if(item.mention)unreadMentions=Math.max(0,unreadMentions-1);
      unread=Math.max(0,unread-1);refreshBadge(unread);paint();
    }
  }
  async function open(item,commentId=item.commentId){
    await mark(item);
    if(item.taskId)changed=false;
    box.close();
    if(item.taskId)return leaveTask(()=>read(item.taskId,commentId));
    return rpc('ui/open-link',{url:new URL('#projects/'+encodeURIComponent(item.projectId),board.url).href});
  }
  function paint(){
    function tab(label,key){
      const b=btn(label,()=>run(async()=>{
        const old=mode;mode=mode===key?'all':key;
        try{await load()}catch(e){mode=old;throw e}
      }));
      b.setAttribute('aria-pressed',String(mode===key));return b;
    }
    const toggle=tab('Упоминания'+(unreadMentions?' · '+unreadMentions:''),'mentions');
    const clear=btn('Отметить всё прочитанным',()=>run(async()=>{await call('tracker_mark_read',{all:true});changed=true;await load()}));
    clear.disabled=!unread;
    body.replaceChildren(row(toggle,tab('Непрочитанные','unread'),control('Обновить уведомления','refresh',()=>run(()=>load()))),clear);
    body.append(btn('Настроить push и Telegram в хабе',()=>run(()=>rpc('ui/open-link',{url:new URL('/?open=inbox',board.url).href}))));
    const visible=items;
    if(!visible.length)body.append(el('p',before?'На этой странице нет уведомлений по фильтру.':'Нет уведомлений'));
    for(const item of visible){
      const b=btn('',()=>run(()=>open(item)),'notice');
      b.classList.toggle('unread',!item.read);
      const date=new Date(item.createdAt).toLocaleString('ru',{dateStyle:'short',timeStyle:'short'});
      b.append(el('small',(item.read?'':'Новое · ')+item.author+' · '+date),
        el('b',(item.number?'№'+item.number+' · ':'Проект · ')+(item.title||item.projectTitle)),el('span',item.text));
      const actions=row();
      if(!item.read)actions.append(control('Отметить прочитанным · '+item.title,'check',()=>run(async()=>{
        await mark(item);
        if(mode==='unread')await load();
      })));
      if(item.taskId&&item.projectId)actions.append(btn(item.projectTitle||'К проекту',()=>run(async()=>{
        await mark(item);box.close();
        await rpc('ui/open-link',{url:new URL('#projects/'+encodeURIComponent(item.projectId),board.url).href});
      })));
      if(item.commentId)actions.append(btn('К задаче',()=>run(()=>open(item,null))));
      body.append(group('div','notice-row',b,actions));
    }
    if(before)body.append(btn('Показать ещё',()=>run(()=>load(true))));
  }
  body.append(el('p','Загружаем уведомления…'));await run(()=>load());
}
