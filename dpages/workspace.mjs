import {readFileSync} from 'node:fs';

const icon = readFileSync(new URL('./assets/sidebar.png', import.meta.url)).toString('base64');
export const icons = [{src:'data:image/png;base64,'+icon,mimeType:'image/png',sizes:['48x48']}];
const uri = 'ui://dpages/workspace.html';
export const tools = [{
  name:'dpages_workspace',title:'Delsteg',icons,
  description:'Open the interactive Delsteg project and task board. Use the individual tools for detailed queries and changes.',
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:true},
  _meta:{
    ui:{resourceUri:uri},
    'openai/outputTemplate':uri,
    'openai/ui':{entrypoints:[{type:'global'},{type:'thread'}]},
  },
  async run(_,ctx) {
    const [data,{unreadCount}] = await Promise.all([ctx.api('/api/tracker/workspace'),ctx.api('/api/tracker/inbox/count')]);
    const projects = data.projects.map(({id,title,revision,favorite=false,watchers=[]})=>({id,title,revision,favorite,watchers}));
    const tasks = data.tasks.map(({id,title,number,createdAt,status,revision,description="",tags=[],watchers=[],parentId=null,dependsOn=[],relatedIds=[],projectId,assignees,dueDate,priority,assignee,checklist=[],commentCount=0,attachments=[]})=>
      ({id,title,number,createdAt,status,revision,description:description.slice(0,240),tags,watchers,parentId,dependsOn,relatedIds,projectId,assignees:assignees??(assignee?[assignee]:[]),dueDate,priority,commentCount,files:attachments.length,steps:checklist.length,completed:checklist.filter(step=>step.done).length}));
    const url = ctx.origin + '/#tracker';
    const backlog = tasks.filter(t=>t.status==='backlog').length;
    const open = tasks.filter(t=>t.status!=='done'&&t.status!=='backlog').length;
    return {content:[{type:'text',text:'Delsteg · '+projects.length+' проектов · '+open+' открытых задач · в бэклоге '+backlog+'. '+url}],
      structuredContent:{url,projects:projects.length,open,backlog,unreadCount,total:tasks.length},
      _meta:{board:{projects,tasks,tags:data.tags??[],unreadCount,url,user:ctx.session.user,users:ctx.session.users}}};
  }
}];
