// The hub owns ranking, visibility, project risk and calendar boundaries.
// Only navigation state lives in the frame. Never persist a personal snapshot.
let currentPage='overview';
function onHome(){return currentPage==='overview'&&!main.querySelector('.dt-page')}
function pageTabs(){
  const nav=el('nav',null,'home-tabs');
  nav.setAttribute('aria-label','Рабочее пространство');
  for(const [key,label] of [['overview','Главная'],['tracker','Трекер']]){
    const b=btn(label,async()=>{
      if(key===currentPage)return;
      if(key==='tracker')show(board);
      else landing(await call('workspace',{view:'overview'}),true);
    });
    b.setAttribute('aria-pressed',String(key===currentPage));
    nav.append(b);
  }
  return nav;
}
function homeDate(day,long=false){
  if(!day)return '';
  return new Date(day+'T12:00:00Z').toLocaleDateString('ru',{
    timeZone:'UTC',day:'numeric',month:long?'long':'short',...(long?{weekday:'long'}:{})
  });
}
function openGroup(project,metric=''){
  scope=board.home.role==='manager'?'main':'mine';
  filter=project?(project.id||'@none'):'';
  query=priorityFilter='';
  assignedTo=metric==='unassigned'?'@none':'';
  stateFilter=metric==='unassigned'?'active':metric==='overdue'?'late':metric;
  activeTags=[];tagMode='any';favoritesOnly=false;
  show(board);
}
function homeRow(meta,title,text,action,open){
  const button=btn('',open,'home-row');
  const copy=group('span','home-copy',el('small',meta),el('strong',title));
  if(text)copy.append(el('span',text));
  if(action)copy.append(el('span',action,'home-action'));
  button.append(copy,icon('arrow'));
  return button;
}
const chatNoticeTitle=item=>'Личный чат · '+item.chatUsername;
async function openReminder(item){
  if(item.chatUsername)return openComms('chat',item.chatUsername);
  await call('tracker_mark_read',{ids:[item.id]});
  if(item.taskId)return read(item.taskId,item.commentId);
  if(item.projectId)await rpc('ui/open-link',{url:new URL('#projects/'+encodeURIComponent(item.projectId),board.url).href});
  await reload();
}
const attentionLabels={critical:'Срочно',today:'Сегодня',watch:'На контроле',routine:'Остальные'};
let attentionView={owner:null,group:null,limit:3};

function attentionPanel(home,manager){
  const keys=Object.keys(attentionLabels);
  const grouped=keys.every(key=>Array.isArray(home.attention?.[key]));
  const owner=JSON.stringify([board.url,board.user,home.role]);
  if(attentionView.owner!==owner)attentionView={owner,group:null,limit:3};
  const state=attentionView;
  if(!grouped||!home.attention[state.group]?.length)state.group=null;
  const byId=new Map(board.tasks.map(t=>[t.id,t]));
  const titles=new Map([...board.projects,...home.projects].map(p=>[p.id,p.title]));
  const total=grouped?keys.reduce((sum,key)=>sum+home.attention[key].length,0):home.items.length;
  const section=el('section',null,'focus-panel');
  if(!total){
    section.append(btn('Открыть трекер',()=>show(board),'home-link'));
    return section;
  }
  const legend=el('div',null,'focus-legend');
  legend.setAttribute('role','group');legend.setAttribute('aria-label','Отбор по группе внимания');
  const strip=el('div',null,'focus-strip');strip.setAttribute('aria-hidden','true');
  const heading=el('h2');
  const clear=btn('Все группы',()=>choose(null),'home-link');
  const list=el('div',null,'home-list');
  const more=btn('',()=>{
    const size=state.group?home.attention[state.group].length:total;
    const collapse=state.limit>=size;
    const previous=list.childElementCount;
    if(collapse){state.group=null;state.limit=3}
    else state.limit+=20;
    paint();
    if(collapse){heading.focus();section.scrollIntoView({block:'start'})}
    else list.children[previous]?.focus();
  },'home-link focus-more');
  heading.tabIndex=-1;
  const status=el('span',null,'focus-status');status.setAttribute('role','status');
  function choose(key){
    state.group=state.group===key?null:key;
    state.limit=state.group?20:3;
    paint();
    if(!key)heading.focus();
  }
  if(grouped){
    for(const key of keys){
      const n=home.attention[key].length;
      if(n){
        const part=el('span');part.dataset.band=key;part.style.flex=String(n);
        strip.append(part);
      }
      const toggle=btn('',()=>choose(key));
      toggle.dataset.band=key;toggle.disabled=!n;
      toggle.append(el('i'),el('span',attentionLabels[key]),el('b',String(n)));
      legend.append(toggle);
    }
    section.append(group('div','focus-chart',strip,legend));
  }
  function taskRow(item,key){
    const t={...byId.get(item.id),...item};
    const project=t.projectTitle||titles.get(t.projectId)||'Без проекта';
    const meta=[project,'№'+t.number];
    if(manager)meta.push(t.assignees.join(', ')||'Без исполнителя');
    const reason=t.signal||t.reasons?.join(' · ')||stages[t.status]?.[0]||'';
    const b=homeRow(meta.join(' · '),t.title,reason,t.action,()=>read(t.id));
    if(key)b.dataset.band=key;
    const context=[stages[t.status]?.[0],homeDate(t.dueDate),...(t.reasons||[])].filter(Boolean);
    b.title=context.join(' · ');
    return b;
  }
  function paint(){
    for(const b of legend.children)b.setAttribute('aria-pressed',String(b.dataset.band===state.group));
    const size=state.group?home.attention[state.group].length:total;
    const limit=Math.min(size,state.limit);
    const nodes=[];
    for(const key of grouped?(state.group?[state.group]:keys):[null]){
      const items=key?home.attention[key]:home.items;
      for(const item of items.slice(0,limit-nodes.length))nodes.push(taskRow(item,key));
      if(nodes.length===limit)break;
    }
    heading.textContent=attentionLabels[state.group]||(state.limit===3?'С чего начать':'Все задачи в фокусе');
    status.textContent=limit+' из '+size;
    clear.hidden=!state.group;
    list.replaceChildren(...nodes);
    more.hidden=limit===size&&(state.limit===3||Boolean(state.group));
    more.textContent=limit<size?'Показать ещё '+Math.min(20,size-limit):'Вернуться к началу';
  }
  section.append(group('div','home-label',heading,status,clear),list,more);
  if(!grouped&&home.counts.active>total)
    section.append(btn('Все активные задачи · '+home.counts.active,()=>openGroup(null,'active'),'home-link'));
  paint();
  return section;
}

function fold(label,count,...children){
  const details=el('details',null,'home-fold');
  const summary=group('summary','',el('span',label));
  if(count!=null)summary.append(el('small',String(count)));
  summary.append(icon('chevron'));
  details.append(summary,...children);
  return details;
}
function landing(data,explicit=false){
  if(!explicit&&['chat','mail'].includes(data.view)){setup(data);return openComms(data.view).catch(error)}
  const home=data.home;
  if(!home&&!explicit)return show(data); // Older installations still open the tracker.
  currentPage='overview';setup(data);
  if(!home||home.unavailable){
    main.replaceChildren(pageTabs(),group('section','no-results',el('b',home?'Не удалось загрузить сводку':'На этом сервере Главная пока недоступна'),
      home?btn('Повторить',reload):el('span','Для сводки обновите сервер delsteg.'),
      btn('Открыть трекер',()=>show(data),'primary')));
    return;
  }
  const manager=home.role==='manager',c=home.counts;
  const date=el('small',homeDate(home.today,true),'home-date');date.title=home.timeZone;
  const context=manager?'Обзор команды':'Мой обзор';
  // Keep the complete server summary in the metrics disclosure. A title can
  // contain punctuation, so never truncate it at the first full stop.
  const conclusion=(home.summary||'На сегодня всё спокойно').replace(/ (?:Активных задач —|Ближайший срок —)[^»]*$/u,'');
  const lead=group('header','home-lead',group('div','home-kicker',el('span',context),date),el('h1',conclusion));
  const generated=el('div',null,'home-generated');
  generated.setAttribute('role','status');
  lead.append(generated);
  const metrics=el('div',null,'home-metrics');
  const labels={active:'Активные',overdue:'Просрочены',today:'На сегодня',soon:'Ближайшие 3 дня',blocked:'Зависимости',review:'На проверке'};
  if(manager)labels.unassigned='Без исполнителя';
  for(const [key,label] of Object.entries(labels)){
    const cell=btn('',()=>openGroup(null,key));
    cell.append(el('span',label),el('strong',String(c[key])));
    metrics.append(cell);
  }
  const reminders=home.reminders.map(n=>homeRow(
    [n.mention?'Упоминание':'Новое',n.author,n.number?'№'+n.number:''].filter(Boolean).join(' · '),
    n.chatUsername?chatNoticeTitle(n):n.title||n.projectTitle||'Уведомление',n.text,'',()=>openReminder(n)));
  const risks={high:'Высокий риск',medium:'Есть риск',low:'Низкий риск',unknown:'Мало данных о сроках',idle:'Нет активных задач'};
  const groups=home.projects.map(p=>{
    const b=homeRow([risks[p.risk],p.active?'Активных задач · '+p.active:'',p.nextDueDate?'Срок · '+homeDate(p.nextDueDate):''].filter(Boolean).join(' · '),
      p.title||'Без проекта',p.reasons.join(' · '),
      [['overdue','Просрочены'],['today','Сегодня'],['soon','Скоро'],['blocked','Зависимости'],
        ['review','На проверке'],['unassigned','Без исполнителя']].filter(([k])=>p[k]>0)
        .map(([k,label])=>label+' '+p[k]).join(' · '),()=>openGroup(p));
    b.dataset.risk=p.risk;return b;
  });
  const inbox=fold('Входящие',c.unread,
    group('div','home-list',...reminders),btn('Все уведомления',openInbox,'home-link'));
  if(c.mentions)inbox.firstChild.after(el('small','Непрочитанных упоминаний · '+c.mentions));
  const side=group('div','home-side',inbox,
    fold(manager?'Все проекты':'Мои проекты',groups.length,
      group('div','home-list',...(groups.length?groups:[el('p','Нет проектов для показа','home-empty')]))),
    fold('Показатели',null,el('p',home.summary),metrics));
  const nav=group('div','home-nav',pageTabs(),btn('ИИ-сводка и баланс',()=>aiDialog(generated),'home-link'));
  main.replaceChildren(nav,lead,group('div','home-columns',attentionPanel(home,manager),side));
}

async function aiDialog(output){
  const {box,body,run}=dialog('ИИ-сводка и баланс');
  body.append(el('p','Проверяем настройки команды…'));
  await run(async()=>{
    let data;
    try{data=await call('ai_balance')}
    catch(e){body.replaceChildren(el('p','Обычная сводка остаётся доступна на Главной.'));throw e}
    const rub=n=>Number.isFinite(n)?n.toLocaleString('ru',{style:'currency',currency:'RUB',
      minimumFractionDigits:0,maximumFractionDigits:8}):'нет данных';
    function spending(period,label,limit){
      const charged=data['charged'+period],reserved=data['reserved'+period];
      const block=group('div','home-spend',el('p',label+' · '+rub(data['spent'+period])+' из '+rub(limit)));
      if(Number.isFinite(charged))block.append(el('small','Подтверждено · '+rub(charged)));
      if(reserved>0)block.append(el('small','В резерве до подтверждения · '+rub(reserved)));
      return block;
    }
    body.replaceChildren(el('b','Баланс GPTunnel · '+rub(data.balance)),
      spending('Today','Лимит за сегодня',data.dailyLimit),
      spending('Month','Лимит за месяц',data.monthlyLimit),
      el('small','Общий ключ и настройки доступны в профиле на сайте delsteg. Не отправляйте ключ в чат.'));
    if(!data.configured||!data.enabled){
      body.append(el('p','ИИ-сводка отключена. На Главной доступна обычная сводка трекера.'));
      return;
    }
    body.append(el('p','По запросу сервер может передать обезличенные числовые показатели задач в GPTunnel и списать средства с общего баланса. Если есть готовая сводка, сервер вернёт её из кэша.'));
    if(data.model)body.append(el('small','Модель · '+data.model));
    const generate=btn('Получить ИИ-сводку',()=>run(async()=>{
      generate.disabled=true;generate.textContent='Запрашиваем сводку…';
      const result=await call('ai_summary',{confirmed:true});
      const ai=result.source==='gptunnel';
      const time=result.generatedAt?new Date(result.generatedAt).toLocaleString('ru'):'';
      output.replaceChildren(el('b',ai?'ИИ-сводка'+(time?' · '+time:''):'ИИ-сводка недоступна. Показана обычная сводка трекера.'));
      if(ai)output.append(el('p',result.summary));
      box.close();
    }).finally(()=>{generate.textContent='Повторно откройте окно для нового запроса'}),'primary');
    body.append(generate);
  });
}
