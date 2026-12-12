// Team API only. The server checks the authenticated account on every request.
import { randomBytes, randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { defaultSplitMode, isArchiveGroup, settlementGroups } from './shared/finance-groups.js';
import { paidAmounts, projectedBalance, totals } from './shared/finance.js';
import { documentSizeError, documentVersion, fallbackMime, maxDocumentSize, sealDocument, unsealDocument } from './shared/document-crypto.js';
import { decryptRecord, encryptRecord, newRecordId } from './shared/vault-crypto.js';
import { publishStatuses } from './shared/client-stage-model.js';

export const tools = [];
const str = {type:'string'}, bool = {type:'boolean'}, title = {...str,maxLength:150};
const id = {...str,minLength:1}, revision = {type:'integer',minimum:1};
const projectId = {type:['string','null'],description:'Project ID, or null for unassigned.'};
const inputPath = {...id,description:'Existing file inside the configured dpages files directory.'};
const outputPath = {...id,description:'New file inside the configured dpages files directory. Never overwrite.'};
const choice = (...values) => ({...str,enum:values});
const array = (items,maxItems) => ({type:'array',items,maxItems});
const object = (properties,required=[]) => ({type:'object',properties,required,additionalProperties:false});
const pick = (source,keys) => Object.fromEntries(keys.filter(k=>Object.hasOwn(source,k)).map(k=>[k,source[k]]));

function tool(name,description,fields,required,run,mode='write') {
  tools.push({name:'dpages_'+name,description,inputSchema:object(fields,required),run,
    annotations:{readOnlyHint:mode==='read',destructiveHint:mode==='write',openWorldHint:true}});
}
function segment(value) {
  if (!value || value==='.' || value==='..' || /[/%?#\\]/.test(value)) throw Error('Invalid record ID.');
  return encodeURIComponent(value);
}
function current(rows,{id,revision}) {
  const row = rows.find(r=>r.id===id);
  if (!row) throw Error('Record not found.');
  if (revision!==undefined && row.revision!==revision) throw Error('Revision changed. Read the latest record before editing.');
  return row;
}
const post = (ctx,path,body) => ctx.api(path,{method:'POST',body});
const put = (ctx,path,body) => ctx.api(path,{method:'PUT',body});
const remove = (ctx,path,body) => ctx.api(path,{method:'DELETE',body});
const workspace = ctx => ctx.api('/api/workspace');
const get = async (ctx,kind,args) => current((await workspace(ctx))[kind],args);
const filters = {id,query:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}};
function page(rows,{id,query='',projectId,group,offset=0,limit=25}) {
  const matches = rows.filter(r=>(!id || r.id===id) && (!group || r.group===group) &&
    (projectId===undefined || r.projectId===projectId || r.deployments?.some(d=>d.projectId===projectId)) &&
    JSON.stringify(r).toLowerCase().includes(query.toLowerCase()));
  return {total:matches.length,offset,items:matches.slice(offset,offset+limit)};
}
const group = choice(...settlementGroups.map(([key])=>key));
function collection(name,kind,filter={projectId}) {
  tool(name+'_list','Read '+kind+' with revisions. Filter by ID or search text. Default page size 25.',
    {...filters,...filter},[],async (args,ctx)=>page((await workspace(ctx))[kind],args),'read');
  tool(name+'_delete','Permanently delete one '+name+' by revision.',{id,revision},['id','revision'],
    (args,ctx)=>remove(ctx,'/api/'+kind+'/'+segment(args.id),{revision:args.revision}));
}
function records(name,kind,fields,required,hint,defaults=()=>({})) {
  collection(name,kind,name==='settlement'?{group}:undefined);
  tool(name+'_create','Create a '+name+'. '+hint,fields,required,
    (args,ctx)=>post(ctx,'/api/'+kind,{...defaults(args),...args}),'create');
  tool(name+'_update','Patch one '+name+' at the listed revision. Supplied arrays replace the entire array. '+hint,
    {id,revision,...fields},['id','revision'],async (args,ctx)=>{
      const previous = await get(ctx,kind,args);
      return put(ctx,'/api/'+kind+'/'+segment(args.id),{...pick(previous,Object.keys(fields)),...args});
    });
}
records('note','notes',{title,projectId,body:str,type:choice('text','checklist'),pinned:bool,
  color:choice('default','peach','yellow','mint','blue','lavender'),
  items:array(object({text:str,checked:bool},['text','checked']),150)},[],
  'Provide a title, body or checklist. Keep items in display order.');
records('server','servers',{title,provider:str,description:str,addresses:array(str,64),
  deployments:array(object({projectId:id,role:str,address:str},['projectId']),256)},['title'],
  'Manage inventory and project links via deployments. No remote host changes.');
records('finance','finances',{title,projectId,type:choice('income','expense'),amount:{type:'number'},currency:str,date:str},
  ['title','type','amount','currency','date'],'Separate income/expense ledger. Use a positive amount, ISO currency and YYYY-MM-DD.');
const amount = {type:['number','null'],description:'Rubles to 2 decimals. Null clears a manual value.'};
records('settlement','settlements',{title,group,comment:str,splitMode:choice('half','dima','maxim','manual'),
  balanceMode:choice('auto','manual'),received:amount,contract:amount,maxim:amount,dima:amount,
  remaining:amount,planDima:amount,planMaxim:amount},['title','group'],
  'Contract ledger. Set group to archive or restore. New rows default to the group split and auto balance. Moving preserves modes. Set manual modes for custom payouts or remaining.',
  ({group})=>({splitMode:defaultSplitMode(group),balanceMode:'auto'}));

function subtotal(rows) {
  const cents = projectedBalance(rows);
  const projected = cents && Object.fromEntries(Object.entries(cents).map(([k,v])=>[k,v===null?null:v/100]));
  return {count:rows.length,...totals(rows),projected};
}
tool('finance_summary','Contract totals in RUB matching the Finance page, group splits, archive, projected balances and shared note.',{},[],async (_,ctx)=>{
  const {settlements:rows,settlementNote:note,settlementNoteRevision:revision} = await workspace(ctx);
  const active = subtotal(rows.filter(r=>!isArchiveGroup(r.group)));
  return {currency:'RUB',received:totals(rows).received,contract:active.contract,remaining:active.remaining,
    paidIncludingArchive:paidAmounts(rows),active,archive:subtotal(rows.filter(r=>isArchiveGroup(r.group))),
    groups:settlementGroups.map(([group,label])=>({group,label,...subtotal(rows.filter(r=>r.group===group))})),note,revision};
},'read');
tool('settlement_note','Replace the shared finance note using the revision from finance_summary.',
  {note:str,revision:{type:'integer',minimum:0}},['note','revision'],(args,ctx)=>put(ctx,'/api/settlement-note',args));

collection('document','documents');
async function readDocument(ctx,row,key) {
  const bytes = await ctx.api('/api/documents/'+segment(row.id)+'/download',{binary:true});
  if (row.encryption!==documentVersion) throw Error('Unsupported document encryption.');
  return unsealDocument(key,row,bytes);
}
async function saveDocument(args,ctx) {
  const previous = args.id ? await get(ctx,'documents',args) : null;
  const info = {id:previous?.id ?? randomUUID(),title:args.title ?? previous?.title ?? basename(args.inputPath),
    projectId:args.projectId===undefined ? previous?.projectId ?? null : args.projectId,
    filename:args.filename ?? (args.inputPath ? basename(args.inputPath) : previous.filename),
    mime:args.mime ?? (args.inputPath ? fallbackMime : previous.mime),revision:args.revision};
  if (args.inputPath || ['filename','mime','projectId'].some(k=>info[k]!==previous[k])) {
    const key = await ctx.vaultKey();
    const plain = args.inputPath ? await ctx.upload(args.inputPath,maxDocumentSize,documentSizeError) : await readDocument(ctx,previous,key);
    try {
      info.size = plain.length;
      info.encryption = documentVersion;
      info.envelopeBase64 = Buffer.from(await sealDocument(key,info,plain)).toString('base64');
    } finally { plain.fill(0); }
  }
  return previous ? put(ctx,'/api/documents/'+segment(info.id),info) : post(ctx,'/api/documents',info);
}
const documentFields = {title,projectId,inputPath,filename:str,mime:str};
tool('document_create','Encrypt and upload a local file (up to 50 MiB). Requires unlocked vault.',documentFields,['inputPath'],saveDocument,'create');
tool('document_update','Rename, move or replace a document (up to 50 MiB). Moving and changing file metadata re-encrypt locally.',
  {id,revision,...documentFields},['id','revision'],saveDocument);
tool('document_download','Decrypt one document to a private local file. Requires unlocked vault.',{id,outputPath},['id','outputPath'],async (args,ctx)=>{
  const bytes = await readDocument(ctx,await get(ctx,'documents',args),await ctx.vaultKey());
  try { return {path:await ctx.save(args.outputPath,bytes)}; } finally { bytes.fill(0); }
},'create');

// Keep credentials out of tool arguments and results. Only explicit file export
// can reveal a single unlocked entry, and the transport restricts the destination.
const limits = {title:150,projectId:150,login:500,url:2048,password:4096,passwordLabel:150,
  secondPassword:4096,secondPasswordLabel:150,notes:8000};
function fieldsOf(raw) {
  const plain = {};
  for (const [k,max] of Object.entries(limits)) {
    const value = raw[k] ?? '';
    if (typeof value!=='string' || value.length>max) throw Error('Invalid vault field or length.');
    plain[k] = value;
  }
  plain.title = plain.title.trim();
  if (!plain.title) throw Error('A vault entry needs a title.');
  return plain;
}
function metadata({id,revision},plain) {
  return {id,revision,title:plain.title,projectId:plain.projectId || null,hasLogin:!!plain.login,
    hasPassword:!!plain.password,hasSecondPassword:!!plain.secondPassword,hasNotes:!!plain.notes,hasUrl:!!plain.url};
}
async function vaultEntry(ctx,args,key) {
  const row = current((await ctx.api('/api/vault')).records,args);
  return fieldsOf(await decryptRecord(key,row.id,row));
}
async function readPrivateFields(ctx,path) {
  const bytes = await ctx.upload(path,160*1024);
  try {
    const data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if (!data || typeof data!=='object' || Array.isArray(data) || Object.keys(data).some(k=>!Object.hasOwn(limits,k))) {
      throw Error();
    }
    return data;
  } catch {
    // JSON.parse errors may include pieces of the input.
    throw Error('Invalid private JSON. Use a single object containing only supported vault fields.');
  } finally { bytes.fill(0); }
}
async function saveEntry(args,ctx) {
  const key = await ctx.vaultKey();
  const previous = args.id ? await vaultEntry(ctx,args,key) : {};
  const fields = args.inputPath ? await readPrivateFields(ctx,args.inputPath) : {};
  if (args.generatePassword && Object.hasOwn(fields,'password')) throw Error('Choose either a supplied or generated password.');
  if (args.generateSecondPassword && Object.hasOwn(fields,'secondPassword')) throw Error('Choose either a supplied or generated second password.');
  const plain = fieldsOf({...previous,...fields,...pick(args,['title','projectId'])});
  if (args.generatePassword) plain.password = randomBytes(24).toString('base64url');
  if (args.generateSecondPassword) plain.secondPassword = randomBytes(24).toString('base64url');
  if (plain.projectId && plain.projectId!==previous.projectId) await get(ctx,'projects',{id:plain.projectId});
  const id = args.id ?? newRecordId();
  const sealed = await encryptRecord(key,id,plain);
  const result = args.id
    ? await put(ctx,'/api/vault/records/'+segment(id),{revision:args.revision,...sealed})
    : await post(ctx,'/api/vault/records',{id,...sealed});
  return metadata(result,plain);
}
function publicHost(value) {
  // Paths, user info, fragments and query strings may contain private tokens.
  try { return new URL(value.includes('://') ? value : 'https://'+value).host; }
  catch { return ''; }
}
async function privateQuery(ctx,path) {
  const bytes = await ctx.upload(path,16384);
  try {
    const value = new TextDecoder('utf-8',{fatal:true}).decode(bytes).trim();
    if (!value) throw Error();
    return value;
  } catch { throw Error('Provide nonempty UTF-8 text in the private search file.'); }
  finally { bytes.fill(0); }
}
tool('vault_list','Search unlocked vault entries locally. Returns metadata only. Never send private login values or sensitive URLs in chat. Passwords and notes are never searched.',
  {...filters,projectId,
    query:{...str,description:'Case-insensitive title, ID, project ID, login or URL host substring. Use only non-sensitive terms.'},
    queryPath:{...inputPath,description:'Instead of query, read private search text from a UTF-8 file. Also searches the full URL locally.'}},
  [],async ({query,queryPath,...args},ctx)=>{
    if (queryPath && query!==undefined) throw Error('Choose either query or queryPath.');
    const key = await ctx.vaultKey();
    const needle = (queryPath ? await privateQuery(ctx,queryPath) : query ?? '').trim().toLocaleLowerCase('ru');
    const matches = (...values) => !needle || values.some(value=>value.toLocaleLowerCase('ru').includes(needle));
    const rows = [];
    for (const row of (await ctx.api('/api/vault')).records) {
      if (args.id && row.id!==args.id) continue;
      let plain;
      try { plain = fieldsOf(await decryptRecord(key,row.id,row)); }
      catch {
        if (matches(row.id)) rows.push({id:row.id,revision:row.revision,unreadable:true});
        continue;
      }
      if (matches(row.id,plain.title,plain.projectId,plain.login,queryPath ? plain.url : publicHost(plain.url))) {
        rows.push(metadata(row,plain));
      }
    }
    return page(rows,args);
  },'read');
const privateFields = {title,projectId,generatePassword:{...bool,description:'Generate a new 32-character primary password. Replaces the current value.'},
  generateSecondPassword:{...bool,description:'Generate an independent 32-character secondary password. Replaces only the secondary value. Can be combined with generatePassword.'},
  inputPath:{...inputPath,description:'Private UTF-8 JSON object. Allowed fields: '+Object.keys(limits).join(', ')+'. Never paste credentials into chat.'}};
tool('vault_create','Create an encrypted entry. Supply title directly or inside private JSON. Requires local vault unlock.',
  privateFields,[],saveEntry,'create');
tool('vault_update','Patch an unlocked entry. Omitted fields survive. Explicit title/project override JSON. Empty strings clear fields.',
  {id,revision,...privateFields},['id','revision'],saveEntry);
tool('vault_delete','Permanently delete an unlocked vault entry.',{id,revision},['id','revision'],async (args,ctx)=>{
  await ctx.vaultKey();
  return remove(ctx,'/api/vault/records/'+segment(args.id),{revision:args.revision});
});
tool('vault_export','Sensitive. Only when explicitly requested, decrypt one entry into a new local plaintext file. Exports JSON or one raw field. Never read secrets back into chat.',
  {id,revision,outputPath,field:choice(...Object.keys(limits))},['id','outputPath'],async (args,ctx)=>{
    const plain = await vaultEntry(ctx,args,await ctx.vaultKey());
    const bytes = Buffer.from(args.field ? plain[args.field] : JSON.stringify(plain,null,2));
    try { return {path:await ctx.save(args.outputPath,bytes)}; } finally { bytes.fill(0); }
  });

const rooms = '/api/client-rooms';
const room = ({roomId}) => rooms+'/'+segment(roomId);
const stage = args => room(args)+'/stages/'+segment(args.stageId);
const roomId = id, stageId = id;
const requestId = {...str,pattern:'^[a-zA-Z0-9_-]{1,64}$',description:'Unique per operation. Reuse on retries to prevent duplicates.'};
const date = {...str,description:'YYYY-MM-DD or empty string to clear.'};
const status = choice(...publishStatuses);
const stageFields = {title,text:str,url:{...str,description:'Public HTTPS link, or empty string.'},
  doneText:str,nextText:str,needsText:str,startDate:date,dueDate:date,targetStatus:status,
  images:array(object({id,caption:str},['id']),8)};
const withLink = (ctx,row)=>({...row,clientUrl:new URL('/client#room='+segment(row.id),ctx.origin).href});
tool('client_support_count','Count open and overdue support tickets across all team customer rooms without retrieving private reports.',{},[],
  (_,ctx)=>ctx.api(rooms+'/support-count'),'read'),
tool('client_list','List customer rooms, their open and overdue support counts, latest updates and mail readiness.',{},[],async (_,ctx)=>{
  const data = await ctx.api(rooms);
  return {...data,rooms:data.rooms.map(row=>withLink(ctx,row))};
},'read');
tool('client_get','Read room deadlines, support tickets, private SLA settings, reports, private drafts, revisions, comments, decisions and history. Never share drafts with customers.',
  {roomId},['roomId'],async (args,ctx)=>withLink(ctx,await ctx.api(room(args))),'read');
tool('client_create','Create a private customer room for one email address.',
  {title,email:str,dueDate:date,requestId},['title','email'],async (args,ctx)=>withLink(ctx,await post(ctx,rooms,args)),'create');
tool('client_deadline','Set or clear the customer project deadline. Supply its previous value.',
  {roomId,dueDate:date,previousDueDate:date},['roomId','dueDate','previousDueDate'],
  ({roomId,...body},ctx)=>put(ctx,room({roomId})+'/deadline',body));
tool('client_revoke','Revoke customer access permanently and cancel queued room mail.',{roomId},['roomId'],
  (args,ctx)=>post(ctx,room(args)+'/revoke',{}));
tool('client_delete','Permanently delete a room, all reports, support tickets, comments and screenshots. Confirm the exact title.',
  {roomId,confirmedTitle:title},['roomId','confirmedTitle'],(args,ctx)=>remove(ctx,room(args),{confirmedTitle:args.confirmedTitle}));
tool('client_image_upload','Upload a still WebP screenshot up to 1 MiB and 4096 px. Add its returned ID to draft images.',
  {roomId,inputPath,id:{...id,description:'Optional lowercase UUID v4. Reuse on retry.'}},['roomId','inputPath'],async (args,ctx)=>
    post(ctx,room(args)+'/images',{id:args.id ?? randomUUID(),data:(await ctx.upload(args.inputPath,1024*1024)).toString('base64')}),'create');
tool('client_image_download','Save a customer screenshot as a local WebP file.',
  {roomId,imageId:id,outputPath},['roomId','imageId','outputPath'],async (args,ctx)=>({
    path:await ctx.save(args.outputPath,await ctx.api(room(args)+'/images/'+segment(args.imageId),{binary:true}))
  }),'create');
tool('client_stage_create','Save a private report draft. No publication or email.',
  {roomId,...stageFields,requestId},['roomId','title'],(args,ctx)=>
    post(ctx,room(args)+'/stages',pick(args,[...Object.keys(stageFields),'requestId'])),'create');
tool('client_stage_update','Patch a private draft at the observed revision. Supplied images replace the ordered list. No publication or email.',
  {roomId,stageId,revision,...stageFields},['roomId','stageId','revision'],async (args,ctx)=>{
    const previous = current((await ctx.api(room(args))).stages,{id:args.stageId,revision:args.revision});
    const keys = Object.keys(stageFields);
    return put(ctx,stage(args),{...pick(previous.draft,keys),...pick(args,keys),revision:args.revision});
  });
tool('client_publish','Externally visible. Publish this exact draft and queue a customer email. Requires explicit authorization. includeImages attaches screenshots to email.',
  {roomId,stageId,revision,status,includeImages:bool},['roomId','stageId','revision'],(args,ctx)=>
    post(ctx,stage(args)+'/publish',pick(args,['revision','status','includeImages'])));
tool('client_comment','Externally visible. Post to a published stage and queue a customer email. Requires explicit authorization.',
  {roomId,stageId,text:str,requestId},['roomId','stageId','text'],(args,ctx)=>
    post(ctx,stage(args)+'/comments',pick(args,['text','requestId'])));

// Keep the customer conversation separate from private reports and other tickets.
const ticket = args => room(args)+'/tickets/'+segment(args.ticketId);
const ticketStatus = choice('open','doing','waiting','resolved','closed');
const ticketPriority = choice('low','normal','high','urgent');
const assignee = {...str,description:'Team username. Empty string unassigns.'};
const ticketText = {...str,maxLength:6000};
const ticketImages = {type:'array',maxItems:4,items:inputPath,
  description:'Local paths to WebP screenshots, up to 1 MiB each. Visible to the customer.'};
const hours = {type:['integer','null'],minimum:1,maximum:8760,description:'Whole hours, or null to disable this target.'};
function ticketResult(data,ticketId=data.savedTicketId) {
  return {roomId:data.id,ticket:current(data.tickets,{id:ticketId})};
}
async function ticketMessage(ctx,{roomId,ticketId,imagePaths=[],...fields}) {
  const images = await Promise.all(imagePaths.map(async path=>({
    data:(await ctx.upload(path,1024*1024)).toString('base64')
  })));
  return {...fields,images};
}
tool('client_ticket_list','Search one customer room’s support conversations. Returns private SLA settings, ticket summaries, revisions and reply counts. Query searches title, message and replies. Use client_ticket_get for the thread.',
  {roomId,query:str,offset:filters.offset,limit:filters.limit,status:ticketStatus,priority:ticketPriority,assignee,
    openOnly:{...bool,description:'Only open, doing and waiting tickets.'},
    overdueOnly:{...bool,description:'Only currently overdue open, doing or waiting tickets, matching the room counter.'},
    breachedOnly:{...bool,description:'Include only tickets that missed a first response or resolution target, including historical breaches.'}},
  ['roomId'],async (args,ctx)=>{
    const data = await ctx.api(room(args));
    const needle = args.query?.trim().toLowerCase();
    const rows = data.tickets.filter(t=>
      (!args.status || t.status===args.status) && (!args.priority || t.priority===args.priority) &&
      (args.assignee===undefined || t.assignee===args.assignee) &&
      (!(args.openOnly || args.overdueOnly) || ['open','doing','waiting'].includes(t.status)) &&
      (!args.overdueOnly || (t.sla.responseBreached && !t.sla.firstResponseAt) || t.sla.resolutionBreached) &&
      (!args.breachedOnly || t.sla.responseBreached || t.sla.resolutionBreached) &&
      (!needle || ['#'+t.number,'№'+t.number,t.title,t.text,...t.replies.map(r=>r.text)].some(s=>s.toLowerCase().includes(needle)))
    ).map(({text,replies,...t})=>({...t,preview:text.slice(0,240),replyCount:replies.length}));
    return {roomId:data.id,sla:data.sla,...page(rows,{offset:args.offset,limit:args.limit})};
  },'read');
tool('client_ticket_get','Read a support conversation with replies, screenshot IDs, revision and internal SLA timings.',
  {roomId,ticketId:id},['roomId','ticketId'],async (args,ctx)=>ticketResult(await ctx.api(room(args)),args.ticketId),'read');
tool('client_ticket_create','Externally visible. Open a support ticket as the team and queue customer email. Requires explicit authorization.',
  {roomId,title,text:ticketText,priority:ticketPriority,assignee,imagePaths:ticketImages,requestId},
  ['roomId','title','text'],async (args,ctx)=>ticketResult(await post(ctx,room(args)+'/tickets',await ticketMessage(ctx,args))));
tool('client_ticket_reply','Externally visible. Reply as the team and queue customer email. Supply text or screenshots. Requires explicit authorization.',
  {roomId,ticketId:id,text:ticketText,imagePaths:ticketImages,requestId},['roomId','ticketId'],
  async (args,ctx)=>ticketResult(await post(ctx,ticket(args)+'/replies',await ticketMessage(ctx,args))));
tool('client_ticket_update','Change a support ticket at its observed revision. The customer sees status, assignee and priority. Status changes queue email and require explicit authorization.',
  {roomId,ticketId:id,revision,status:ticketStatus,priority:ticketPriority,assignee},['roomId','ticketId','revision'],
  async (args,ctx)=>ticketResult(await put(ctx,ticket(args),pick(args,['revision','status','priority','assignee']))));
tool('client_ticket_image_download','Save one support screenshot from a ticket or reply to a new local WebP file.',
  {roomId,imageId:id,outputPath},['roomId','imageId','outputPath'],async (args,ctx)=>({
    path:await ctx.save(args.outputPath,await ctx.api(room(args)+'/ticket-images/'+segment(args.imageId),{binary:true}))
  }),'create');
tool('client_sla_update','Set private response and resolution targets for new support tickets in this room. Read the SLA revision with client_ticket_list. Existing deadlines stay unchanged.',
  {roomId,revision:{type:'integer',minimum:0},responseHours:hours,resolutionHours:hours},
  ['roomId','revision','responseHours','resolutionHours'],async ({roomId,...body},ctx)=>
    (await put(ctx,room({roomId})+'/sla',body)).sla);
