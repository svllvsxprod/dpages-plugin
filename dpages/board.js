const paths={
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
let mine=false,layout='board';
const collapsed=new Map();
function control(label,glyph,action,cls=''){
  const b=btn('',action,cls);b.title=label;b.setAttribute('aria-label',label);b.append(icon(glyph));return b;
}
function taskCard(t,project){
  const card=btn('',()=>read(t.id),'card');
  const top=group('div','card-top',el('span','#'+t.number,'number'),el('span',project,'project-name'));
  if(['high','urgent'].includes(t.priority)){
    const flag=group('span','urgent',icon('flag'));flag.title=t.priority==='urgent'?'Срочно':'Высокий приоритет';flag.setAttribute('aria-label',flag.title);top.append(flag);
  }
  card.append(top,el('span',t.title,'task-title'));
  const meta=el('div',null,'card-meta');
  if(t.dueDate){
    const due=new Date(t.dueDate+'T00:00:00'),now=new Date();now.setHours(0,0,0,0);
    const late=due<now&&t.status!=='done';
    const label=due.getTime()===now.getTime()?'Сегодня':due.toLocaleDateString('ru',{day:'numeric',month:'short',...(due.getFullYear()!==now.getFullYear()?{year:'numeric'}:{})});
    const when=group('span',late?'late':'',icon('calendar'),label);when.title=(late?'Просрочено · ':'Срок · ')+t.dueDate;meta.append(when);
  }
  for(const [glyph,value,title] of [['steps',t.steps&&t.completed+'/'+t.steps,'Чек-лист'],['comment',t.commentCount,'Комментарии'],['clip',t.files,'Вложения']]){
    if(value){const badge=group('span','',icon(glyph),String(value));badge.title=title;meta.append(badge)}
  }
  const faces=group('span','faces',...t.assignees.map(avatar));
  faces.title=t.assignees.join(', ')||'Без исполнителя';
  if(!t.assignees.length)faces.append(icon('user'));
  meta.append(faces);card.append(meta);return card;
}
function show(data){
  board=data;detail=null;
  $('#user').replaceChildren(avatar(data.user),el('span',data.user));
  const names=new Map(projects());
  if(!names.has(filter))filter='';
  const add=control('Новая задача','plus',create,'primary new-task');add.append(el('span','Новая задача'));
  const title=el('h1','Задачи'),count=el('span',null,'count');
  const heading=group('div','heading',title,count,add);
  const project=select('Проект',[['','Все проекты'],...projects().sort((a,b)=>a[1].localeCompare(b[1],'ru'))],filter);
  const search=el('input');search.type='search';search.placeholder='Найти задачу';search.setAttribute('aria-label',search.placeholder);search.value=query;
  const filters=group('div','filters',group('div','project-filter',project),group('label','search',icon('search'),search));
  const grid=el('div',null,'board'),tabs=el('div',null,'scope'),views=el('div',null,'views');
  for(const [label,value] of [['Все задачи',false],['Мои',true]])tabs.append(btn(label,()=>{mine=value;render()}));
  for(const [label,key] of [['Доска','board'],['Список','list']])views.append(control(label,key,()=>{layout=key;render()}));
  function render(){
    [...tabs.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(Boolean(i)===mine)));
    [...views.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(layout===(i?'list':'board'))));
    const needle=query.trim().toLowerCase();
    const visible=board.tasks.filter(t=>(!mine||t.assignees.includes(board.user))&&(!filter||t.projectId===filter)&&[t.title,'#'+t.number,names.get(t.projectId),...t.assignees].join(' ').toLowerCase().includes(needle));
    count.textContent=String(visible.length);grid.className='board '+(layout==='list'?'as-list':'');grid.replaceChildren();
    if(!visible.length){
      const restricted=mine||filter||needle;
      const empty=group('div','no-results',icon('board'),el('b',restricted?'По этим условиям задач нет':'Пока нет задач'));
      if(restricted)empty.append(btn('Сбросить фильтры',()=>{mine=false;query=filter='';show(board)}));
      else empty.append(el('span','Создайте первую задачу и назначьте исполнителей.'));
      grid.append(empty);return;
    }
    for(const [key,[label,color]] of Object.entries(stages)){
      const tasks=visible.filter(t=>t.status===key);
      const col=el('section',null,'lane');col.style.setProperty('--dot',color);
      const body=el('div',null,'stack');body.id='lane-'+key;
      const toggle=btn('',()=>{collapsed.set(key,!body.hidden);fold()},'lane-title');
      toggle.setAttribute('aria-controls',body.id);
      toggle.append(el('span',null,'dot'),el('b',label),el('span',String(tasks.length),'count'),icon('chevron'));
      function fold(){body.hidden=collapsed.get(key)??false;toggle.setAttribute('aria-expanded',String(!body.hidden))}
      fold();col.append(toggle,body);
      for(const t of tasks)body.append(taskCard(t,names.get(t.projectId)||'Без проекта'));
      if(!tasks.length){col.classList.add('empty-lane');body.append(el('div','Нет задач','empty-stage'));toggle.disabled=true;toggle.removeAttribute('aria-expanded')}
      grid.append(col);
    }
  }
  project.onchange=()=>{filter=project.value;render()};search.oninput=()=>{query=search.value;render()};
  main.replaceChildren(heading,group('div','switches',tabs,views),filters,grid);render();
}
async function reload(){show(await call('workspace'))}
