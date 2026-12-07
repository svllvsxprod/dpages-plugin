const uri = 'ui://dpages/workspace.html';
export const tools = [{
  name:'dpages_workspace',
  description:'Open the interactive dpages project and task board. Use the individual tools for detailed queries and changes.',
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:true},
  _meta:{ui:{resourceUri:uri},'openai/outputTemplate':uri},
  async run(_,ctx) {
    const data = await ctx.api('/api/workspace');
    const projects = data.projects.map(({id,title})=>({id,title}));
    const tasks = data.tasks.map(({id,title,number,status,projectId,assignees,dueDate,priority,assignee})=>
      ({id,title,number,status,projectId,assignees:assignees??(assignee?[assignee]:[]),dueDate,priority}));
    const url = ctx.origin + '/#tracker';
    const open = tasks.filter(t=>t.status!=='done').length;
    return {content:[{type:'text',text:'dpages · '+projects.length+' проектов · '+open+' открытых задач. '+url}],
      structuredContent:{url,projects:projects.length,open,total:tasks.length},
      _meta:{board:{projects,tasks,url,user:ctx.session.user,users:ctx.session.users}}};
  }
}];
