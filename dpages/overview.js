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
function homeSection(label,items,empty,more){
  const heading=group('div','home-label',el('h2',label));
  if(more)heading.append(more);
  const list=group('div','home-list',...items);
  if(!items.length)list.append(el('p',empty,'home-empty'));
  return group('section','home-section',heading,list);
}
async function openReminder(item){
  await call('tracker_mark_read',{ids:[item.id]});
  if(item.taskId)return read(item.taskId,item.commentId);
  if(item.projectId)await rpc('ui/open-link',{url:new URL('#projects/'+encodeURIComponent(item.projectId),board.url).href});
  await reload();
}
function landing(data,explicit=false){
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
  const lead=group('header','home-lead',date,el('h1',manager?'Обзор команды':'Мой обзор'),el('p',home.summary));
  const generated=el('div',null,'home-generated');
  generated.setAttribute('role','status');
  const actions=row(btn('ИИ-сводка и баланс',()=>aiDialog(generated),'home-link'));
  lead.append(actions,generated);
  if(manager){
    const unassigned=btn('Без исполнителя · '+c.unassigned,()=>openGroup(null,'unassigned'),'home-link');
    actions.append(unassigned);
  }
  const metrics=el('div',null,'home-metrics');
  const labels={active:'Активные',overdue:'Просрочены',today:'На сегодня',soon:'Ближайшие 3 дня',blocked:'Зависимости',review:'На проверке'};
  for(const [key,label] of Object.entries(labels)){
    const cell=btn('',()=>openGroup(null,key));
    cell.append(el('strong',String(c[key])),el('span',label));
    if(c[key])cell.dataset.metric=key;
    metrics.append(cell);
  }
  const tasks=home.items.map(t=>{
    const due=t.daysLeft===0?'Сегодня':t.daysLeft===1?'Завтра':homeDate(t.dueDate);
    const meta=[t.projectTitle||'Без проекта','№'+t.number,stages[t.status]?.[0],due].filter(Boolean);
    if(manager)meta.push(t.assignees.join(', ')||'Без исполнителя');
    const b=homeRow(meta.join(' · '),t.title,t.reasons.join(' · '),t.action,()=>read(t.id));
    if(t.daysLeft<0)b.classList.add('home-overdue');
    return b;
  });
  const reminders=home.reminders.map(n=>homeRow(
    [n.mention?'Упоминание':'Новое',n.author,n.number?'№'+n.number:''].filter(Boolean).join(' · '),
    n.title||n.projectTitle||'Уведомление',n.text,'',()=>openReminder(n)));
  const risks={high:'Высокий риск',medium:'Есть риск',low:'Низкий риск',unknown:'Мало данных о сроках',idle:'Нет активных задач'};
  const groups=home.projects.map(p=>{
    const b=homeRow([risks[p.risk],p.active?'Активных задач · '+p.active:'',p.nextDueDate?'Срок · '+homeDate(p.nextDueDate):''].filter(Boolean).join(' · '),
      p.title||'Без проекта',p.reasons.join(' · '),
      [['overdue','Просрочены'],['today','Сегодня'],['soon','Скоро'],['blocked','Зависимости'],
        ['review','На проверке'],['unassigned','Без исполнителя']].filter(([k])=>p[k]>0)
        .map(([k,label])=>label+' '+p[k]).join(' · '),()=>openGroup(p));
    b.dataset.risk=p.risk;return b;
  });
  const inbox=btn('Все · '+c.unread,openInbox,'home-link');
  const side=group('div','home-side',
    homeSection('Входящие',reminders,'Новых уведомлений нет',inbox),
    homeSection(manager?'Все проекты':'Мои проекты',groups,'Нет проектов для показа'));
  if(c.mentions)side.firstChild.firstChild.after(el('small','Непрочитанных упоминаний · '+c.mentions));
  main.replaceChildren(pageTabs(),lead,metrics,group('div','home-columns',
    homeSection('В фокусе',tasks,'Нет активных задач',btn('К задачам',()=>show(data),'home-link')),side));
}

async function aiDialog(output){
  const {box,body,run}=dialog('ИИ-сводка и баланс');
  body.append(el('p','Проверяем настройки команды…'));
  await run(async()=>{
    let data;
    try{data=await call('ai_balance')}
    catch(e){body.replaceChildren(el('p','Обычная сводка остаётся доступна на Главной.'));throw e}
    const rub=n=>Number.isFinite(n)?n.toLocaleString('ru',{style:'currency',currency:'RUB'}):'нет данных';
    body.replaceChildren(el('b','Баланс GPTunnel · '+rub(data.balance)),
      el('p','Сегодня потрачено '+rub(data.spentToday)+' из '+rub(data.dailyLimit)),
      el('p','За месяц потрачено '+rub(data.spentMonth)+' из '+rub(data.monthlyLimit)),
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
