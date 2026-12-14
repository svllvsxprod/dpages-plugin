const paths={
  expand:'M4 14v6h6M20 10V4h-6M4 20 20 4',
  shrink:'M10 20v-6H4M14 4v6h6M10 14 4 20M14 10l6-6',
  theme:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 3v18m3-15v12m3-10v8',
  sliders:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  up:'M12 20V4m-7 7 7-7 7 7',star:'m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',
  bell:'M5 10a7 7 0 1 1 14 0v4l2 3H3l2-3Zm5 10q2 3 4 0',
  branch:'M5 3v12a3 3 0 0 0 3 3h11M5 8h14m-3-3 3 3-3 3m0 4 3 3-3 3',
  wait:'M12 3a9 9 0 1 1-9 9 9 9 0 0 1 9-9ZM9 9v6m6-6v6',
  plus:'M12 5v14M5 12h14',back:'m11 5-7 7 7 7M4 12h16',check:'m5 12 4 4L19 6',
  calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM8 3v4m8-4v4M3 10h18',
  send:'m3 3 18 9-18 9 3-9-3-9ZM6 12h15',arrow:'m9 6 6 6-6 6',chevron:'m6 9 6 6 6-6',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  edit:'m4 16 12-12 4 4-12 12H4v-4ZM14 6l4 4',close:'M6 6l12 12M18 6 6 18',
  folder:'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  comment:'M21 11a8 8 0 0 1-8 8H9l-6 3 1.5-6A9 9 0 1 1 21 11Z',
  refresh:'M20 5v5h-5M4 19v-5h5M5 9a8 8 0 0 1 15 1M19 15a8 8 0 0 1-15-1',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  board:'M4 4h16v16H4zM9 4v16m6-16v16',list:'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  external:'M6 18 18 6M8 6h10v10',user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 8 0 0 1 16 0',
  flag:'M5 21V4q4-2 7 0t7 0v10q-4 2-7 0t-7 0',
  clip:'m20 11-9 9a6 6 0 0 1-8-8L13 2a4 4 0 0 1 6 6L9 18a2 2 0 0 1-3-3l9-9',
  steps:'m3 6 2 2 3-4M11 6h10M3 15l2 2 3-4m3 2h10'
};
function icon(name){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  for(const [k,v] of Object.entries({viewBox:'0 0 24 24',width:18,height:18,fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(k,v);
  path.setAttribute('d',paths[name]||paths.arrow);svg.append(path);return svg;
}
function avatar(name){
  const a=el('span',name.slice(0,1).toUpperCase(),'avatar');
  a.title=name;a.setAttribute('aria-label',name);
  a.dataset.tone=String(Math.max(0,board.users.indexOf(name))%4);return a;
}
let scope='main',layout='board';
function followStage(status){
  if(scope==='backlog'&&status!=='backlog'){
    scope='main';
    if(stateFilter==='backlog')stateFilter='';
  }
}
const collapsed=new Map();
function control(label,glyph,action,cls=''){
  const b=btn('',action,cls);b.title=label;b.setAttribute('aria-label',label);b.append(icon(glyph));return b;
}
const isActiveStage=status=>['todo','doing','review'].includes(status);
function taskCard(t,project,index,children){
  const card=btn('',()=>read(t.id),'card');
  const symbol=el('span',t.projectId?Array.from(project)[0]?.toLocaleUpperCase():'','project-symbol');
  if(!t.projectId)symbol.append(icon('folder'));
  symbol.dataset.tone=String([...project].reduce((sum,ch)=>sum+ch.codePointAt(0),0)%6);
  symbol.setAttribute('aria-hidden','true');
  const projectLabel=el('span',project,'project-name');projectLabel.title=project;
  const top=group('div','card-top',symbol,projectLabel,el('span','· '+t.number,'number'));
  if(['high','urgent'].includes(t.priority)){
    const flag=group('span','urgent',icon('flag'));flag.title=t.priority==='urgent'?'Срочно':'Высокий приоритет';flag.setAttribute('aria-label',flag.title);top.append(flag);
  }
  const summary=group('span','card-summary',el('span',t.title,'task-title'));
  if(!preferences.hide && t.description) {
    const runs = t.preview || markdownPreviewRuns(t.description);
    const parts = renderPreviewRuns((tag, attrs, child) => group(tag, '', child), runs);
    summary.append(group('span', 'card-description', ...parts));
  }
  if(t.tags?.length)summary.append(group('span','task-tags',...t.tags.map(tag=>{
    const badge=el('span',tag);badge.dataset.tone=String([...tag].reduce((sum,ch)=>sum+ch.codePointAt(0),0)%6);
    return badge;
  })));
  card.append(top,summary);
  const meta=el('div',null,'card-meta');
  const parent=index.get(t.parentId),subs=children.get(t.id)||[];
  const pending=(t.dependsOn||[]).map(id=>index.get(id)).filter(p=>p&&p.status!=='done');
  function badge(glyph,label,hint){
    const node=group('span','',icon(glyph),label);
    node.title=hint;node.setAttribute('aria-label',hint);meta.append(node);
  }
  if(parent)badge('branch','№'+parent.number,'Родительская задача №'+parent.number+' · '+parent.title);
  if(subs.length){
    const progress=subs.filter(c=>c.status==='done').length+'/'+subs.length;
    badge('branch','Подзадачи '+progress,'Выполнено подзадач '+progress);
  }
  if(pending.length)badge('wait','Ожидает '+pending.length,'Ожидает выполнения '+pending.map(p=>'№'+p.number+' '+p.title).join(', '));
  if(t.dueDate){
    const due=new Date(t.dueDate+'T00:00:00'),now=new Date();now.setHours(0,0,0,0);
    const late=due<now&&isActiveStage(t.status);
    const label=due.getTime()===now.getTime()?'Сегодня':due.toLocaleDateString('ru',{day:'numeric',month:'short',...(due.getFullYear()!==now.getFullYear()?{year:'numeric'}:{})});
    const when=group('span',late?'late':'',icon('calendar'),label);when.title=(late?'Просрочено · ':'Срок · ')+t.dueDate;meta.append(when);
  }
  for(const [glyph,value,title] of [['steps',t.steps&&t.completed+'/'+t.steps,'Чек-лист'],['comment',t.commentCount,'Комментарии'],['clip',t.files,'Вложения']]){
    if(value){const badge=group('span','',icon(glyph),String(value));badge.title=title;meta.append(badge)}
  }
  const faces=group('span','faces',...t.assignees.map(avatar));
  faces.title=t.assignees.join(', ')||'Без исполнителя';
  if(!t.assignees.length)faces.append(icon('user'));
  meta.append(faces);card.append(meta);
  if(!parent)return card;
  const jump=control('Открыть родительскую задачу №'+parent.number+' · '+parent.title,'up',()=>read(parent.id),'parent-jump');
  return group('div','child-card',card,jump);
}
function setup(data){
  board=data;detail=null;preferences??=loadPreferences();refreshBadge(data.unreadCount);
  $('#user').replaceChildren(avatar(data.user),el('span',data.user));
}
function show(data){
  currentPage='tracker';
  setup(data);
  const names=new Map(projects()),index=new Map(),children=new Map();
  for(const t of data.tasks){
    index.set(t.id,t);
    if(!t.parentId)continue;
    if(!children.has(t.parentId))children.set(t.parentId,[]);
    children.get(t.parentId).push(t);
  }
  if(filter!=='@none'&&!names.has(filter))filter='';
  const add=control('Новая задача','plus',create,'primary new-task');add.append(el('span','Новая задача'));
  const title=el('h1','Задачи'),count=el('span',null,'count');
  const heading=group('div','heading',title,count,add);
  const project=select('Проект',[['','Все проекты'],['@none','Без проекта'],...data.projects.slice().sort((a,b)=>Number(b.favorite)-Number(a.favorite)||a.title.localeCompare(b.title,'ru')).map(p=>[p.id,(p.favorite?'★ ':'')+p.title])],filter,{searchable:true});
  const search=el('input');search.type='search';search.placeholder='Найти задачу';search.setAttribute('aria-label',search.placeholder);search.value=query;
  const actions=el('div',null,'project-actions');projectActions(actions);
  const filters=group('div','filters',group('div','project-filter',project,actions),group('label','search',icon('search'),search));
  const grid=el('div',null,'board'),tabs=el('div',null,'scope'),views=el('div',null,'views');
  const backlogCount=el('span',null,'count');
  const explanation=el('p','Здесь хранятся идеи и задачи без обязательств по срокам. Чтобы запланировать задачу, откройте её и выберите этап «В планах».','backlog-hint');
  for(const [label,value] of [['Основные','main'],['Мои','mine'],['Бэклог','backlog']]){
    const tab=btn(label,()=>{
      if(value==='backlog'||scope==='backlog'||stateFilter==='cancelled'){
        stateFilter=value==='backlog'?'backlog':'';
        scope=value;show(board);
      }else{scope=value;render()}
    });
    tab.dataset.scope=value;
    if(value==='backlog')tab.append(backlogCount);
    tabs.append(tab);
  }
  for(const [label,key] of [['Доска','board'],['Список','list']])views.append(control(label,key,()=>{layout=key;render()}));
  const options=boardOptions(render);options.id='board-options';
  const toggleOptions=control('Фильтры и сортировка','sliders',()=>{optionsOpen=!optionsOpen;render()},'filter-toggle');
  toggleOptions.setAttribute('aria-controls',options.id);
  const active=el('span',null,'filter-count');toggleOptions.append(active);
  filters.append(toggleOptions);
  const clear=btn('Сбросить фильтры',()=>{
    scope='main';
    query=filter=assignedTo=priorityFilter=stateFilter='';activeTags=[];tagMode='any';favoritesOnly=false;show(board);
  },'clear-filters');
  const applied=group('div','applied',el('span'),clear);
  function render(){
    const backlog=scope==='backlog',mine=scope==='mine';
    explanation.hidden=!backlog;
    for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.scope===scope));
    [...views.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(layout===(i?'list':'board'))));
    const needle=query.trim().toLowerCase().replace(/^[#№]\s*/,'');
    const now=new Date();
    const today=data.home?.today||[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    const soon=new Date(Date.parse(today)+3*86400000).toISOString().slice(0,10);
    const selected=[
      assignedTo&&(assignedTo==='@none'?'Без исполнителя':assignedTo),
      priorityFilter&&priorityLabels[priorityFilter],stateFilter&&stateLabels[stateFilter],
      favoritesOnly&&'Избранные',tagMode==='untagged'?'Без тегов':activeTags.join(tagMode==='all'?' + ':', ')
    ].filter(Boolean);
    active.textContent=selected.length||'';active.hidden=!selected.length;
    toggleOptions.setAttribute('aria-expanded',String(optionsOpen));options.hidden=!optionsOpen;
    applied.firstChild.textContent=selected.join(' · ');
    applied.hidden=!selected.length&&!filter&&!needle&&!mine;
    const matchesState=t=>{
      const active=isActiveStage(t.status);
      if(stateFilter==='active')return active;
      if(stateFilter==='blocked')return active&&t.dependsOn?.some(id=>index.has(id)&&index.get(id).status!=='done');
      if(stateFilter==='late')return active&&t.dueDate&&t.dueDate<today;
      if(stateFilter==='today')return active&&t.dueDate===today;
      if(stateFilter==='soon')return active&&t.dueDate>today&&t.dueDate<=soon;
      return !stateFilter||t.status===stateFilter;
    };
    const favorites=new Set(board.projects.filter(p=>p.favorite).map(p=>p.id));
    const matching=board.tasks.filter(t=>(!filter||(filter==='@none'?!t.projectId:t.projectId===filter))&&
      (!assignedTo||(assignedTo==='@none'?!t.assignees.length:t.assignees.includes(assignedTo)))&&
      (!priorityFilter||(t.priority||'none')===priorityFilter)&&(!favoritesOnly||favorites.has(t.projectId))&&
      (tagMode==='untagged'?!t.tags?.length:!activeTags.length||activeTags[tagMode==='all'?'every':'some'](tag=>t.tags?.includes(tag)))&&
      [t.title,t.description,'#'+t.number,names.get(t.projectId),...t.assignees,...(t.tags||[])].join(' ').toLowerCase().includes(needle)).sort(compareTasks);
    backlogCount.textContent=String(matching.filter(t=>t.status==='backlog').length);
    const includeStage=key=>{
      if(Object.hasOwn(stages,stateFilter))return key===stateFilter;
      return key!=='backlog'&&key!=='cancelled';
    };
    const visible=matching.filter(t=>includeStage(t.status)&&matchesState(t)&&(!mine||t.assignees.includes(board.user)));
    count.textContent=String(visible.length);grid.className='board '+(layout==='list'?'as-list':'');grid.replaceChildren();
    if(!visible.length && (layout==='list'||(!applied.hidden&&!Object.hasOwn(stages,stateFilter)))){
      const restricted=!applied.hidden;
      const empty=group('div','no-results',icon('board'),el('b',restricted?'По этим условиям задач нет':'Пока нет задач'));
      if(restricted)empty.append(el('span','Измените условия поиска или сбросьте фильтры.'));
      else empty.append(el('span',backlog?'Нажмите «Новая задача», чтобы сохранить идею.':'Создайте первую задачу и назначьте исполнителей.'));
      grid.append(empty);return;
    }
    for(const [key,[label,color]] of Object.entries(stages)){
      if(!includeStage(key))continue;
      const tasks=visible.filter(t=>t.status===key);
      const col=el('section',null,'lane');col.dataset.stage=key;col.style.setProperty('--dot',color);
      const body=el('div',null,'stack');body.id='lane-'+key;
      const toggle=btn('',()=>{collapsed.set(key,!body.hidden);fold()},'lane-title');
      toggle.setAttribute('aria-controls',body.id);
      toggle.append(el('span',null,'dot'),el('b',label),el('span',String(tasks.length),'count'),icon('chevron'));
      function fold(){body.hidden=collapsed.get(key)??false;toggle.setAttribute('aria-expanded',String(!body.hidden))}
      const plus=control('Добавить задачу · '+label,'plus',()=>create(key),'lane-add');
      fold();col.append(group('div','lane-head',toggle,plus),body);
      for(const t of tasks)body.append(taskCard(t,names.get(t.projectId)||'Без проекта',index,children));
      if(!tasks.length){col.classList.add('empty-lane');body.append(el('div','Нет задач','empty-stage'));toggle.disabled=true;toggle.removeAttribute('aria-expanded')}
      grid.append(col);
    }
  }
  project.onchange=()=>{filter=project.value;projectActions(actions);render()};search.oninput=()=>{query=search.value;render()};
  main.replaceChildren(pageTabs(),heading,group('div','switches',tabs,views),filters,options,applied,explanation,grid);render();
}
async function reload(){
  const tracker=currentPage==='tracker';
  const data=await call('workspace',{view:tracker&&!['today','soon','late'].includes(stateFilter)?'tracker':'overview'});
  if(tracker)show(data);else landing(data);
}
