// Standalone updater, also distributed outside the repository. No npm dependencies.
import * as fs from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const self = fileURLToPath(import.meta.url)
// A login server must never silently become a trusted source of executable updates.
export function updateBase(value = 'https://dpages.top') {
  requireThat(/^https:\/\/[^\s\\/?#@]+\/?$/i.test(value), 'Укажите доверенный HTTPS-адрес DPAGES_UPDATE_ORIGIN без пути')
  return new URL(value).origin + '/downloads/dpages/'
}
const base = updateBase(process.env.DPAGES_UPDATE_ORIGIN)
const canonicalZip = updateBase() + 'dpages-plugin.zip'
function expectedURL(url) { return url===zip || url===canonicalZip }
const zip = base + 'dpages-plugin.zip'
const market = 'dpages-team', id = 'dpages@' + market
const home = homedir(), root = join(home, '.dpages-updates')
const digest = data => createHash('sha256').update(data).digest('hex')
const json = path => JSON.parse(fs.readFileSync(path, 'utf8'))
const mkdir = path => fs.mkdirSync(path, {recursive:true, mode:0o700})
const remove = path => fs.rmSync(path, {recursive:true, force:true})
function requireThat(condition, message) { if (!condition) throw Error(message) }
function write(path, data) {
  mkdir(dirname(path))
  const tmp = path + '.' + process.pid
  fs.writeFileSync(tmp, data, {flag:'wx', mode:0o600})
  fs.renameSync(tmp, path)
}
function run(bin, args, options = {}) {
  const r = spawnSync(bin, args, {cwd:root, timeout:90000, maxBuffer:12e6, ...options})
  if (r.error || r.status !== 0) throw Error([bin,...args.slice(0,3)].join(' ') + ' — ' +
    (r.error?.message || 'код ' + r.status))
  return r.stdout
}
function parts(v) {
  requireThat(typeof v === 'string' && /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(v), 'Ожидается стабильная версия X.Y.Z')
  return v.split('.').map(Number)
}
export function compare(a,b) {
  const x = parts(a), y = parts(b)
  return x[0]-y[0] || x[1]-y[1] || x[2]-y[2]
}
async function download(url, limit) {
  const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(45000), cache:'no-store'})
  requireThat(response.ok, new URL(url).host + ' HTTP ' + response.status)
  let size = 0
  const chunks = []
  for await (const chunk of response.body) {
    size += chunk.length
    requireThat(size <= limit, 'Слишком большой ответ сервера')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
export function unpack(tmp, release, bytes) {
  requireThat(expectedURL(release.url) && digest(bytes) === release.sha256, 'Адрес или SHA-256 архива не совпадает')
  const file = join(tmp, 'release.zip')
  write(file,bytes)
  // Read each entry as data. No archive permissions, symlinks or paths reach an extractor.
  const names = run('unzip',['-Z1',file],{cwd:tmp}).toString().trimEnd().split('\n')
  requireThat(names.length <= 250 && new Set(names).size === names.length,'Некорректный состав ZIP')
  let total = 0
  for (const name of names) {
    requireThat(/^dpages-plugin\/[a-zA-Z0-9._/-]+$/.test(name) &&
      name.split('/').every(p => p && p !== '..' && p !== '.'), 'Небезопасный путь ZIP')
    const data = run('unzip',['-p',file,name],{cwd:tmp})
    requireThat((total += data.length) < 32e6,'Слишком большой архив')
    write(join(tmp,name), data)
  }
  const dir = join(tmp,'dpages-plugin')
  validate(dir,release.version)
  const messages = [
    ['initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'update',version:'1'}}],
    ['notifications/initialized',{}], ['tools/list',{}], ['resources/read',{uri:'ui://dpages/workspace.html'}]
  ].map(([method,params],i)=>JSON.stringify({jsonrpc:'2.0',method,params,id:i===1?undefined:i})).join('\n')+'\n'
  const output = run(process.execPath,['server.mjs'],{cwd:join(dir,'dpages'),input:messages,timeout:20000,
    env:{HOME:tmp,PATH:process.env.PATH,DPAGES_ORIGIN:'http://localhost'}})
  const replies = Object.fromEntries(output.toString().trim().split('\n').map(line=>{
    const msg=JSON.parse(line)
    return [msg.id,msg.result]
  }))
  requireThat(replies[0]?.serverInfo.version === release.version &&
    ['dpages_workspace','dpages_task_get','dpages_finance_summary'].every(name=>replies[2]?.tools.some(t=>t.name===name)) &&
    replies[3]?.contents[0].text.toLowerCase().includes('<html'), 'Проверка MCP не пройдена')
  return dir
}
function validate(dir,version) {
  parts(version)
  for (const type of ['codex','claude']) {
    const m=json(join(dir,type==='codex'?'.agents/plugins/marketplace.json':'.claude-plugin/marketplace.json'))
    const source=m.plugins[0]?.source
    const p=json(join(dir,'dpages','.'+type+'-plugin/plugin.json'))
    requireThat(m.name===market && m.plugins.length===1 && m.plugins[0].name==='dpages' &&
      (type==='codex'?source?.source==='local' && source.path==='./dpages':source==='./dpages') &&
      p.name==='dpages' && p.version===version,'Не совпадает манифест '+type)
  }
  requireThat(json(join(dir,'dpages/package.json')).version===version,'Не совпадает версия пакета')
}
function tree(path) {
  const stat=fs.lstatSync(path)
  if (stat.isFile()) return digest(fs.readFileSync(path))
  requireThat(stat.isDirectory(),'Ссылка или специальный файл в пакете')
  return digest(JSON.stringify(fs.readdirSync(path).sort().filter(n=>n!=='.DS_Store').map(n=>[n,tree(join(path,n))])))
}
const bundled=['/Applications/Codex.app/Contents/Resources/codex',
  '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex']
function binary(name) {
  const path=(process.env.PATH||'').split(':').filter(p=>p.startsWith('/')).map(p=>join(p,name))
  if(name==='codex') path.push(...bundled)
  const found=path.find(p=>{try{fs.accessSync(p,fs.constants.X_OK);return fs.statSync(p).isFile()}catch{return false}})
  requireThat(found,'Не найден '+name)
  return found
}
function clientFor(client) {
  const codex=client==='codex', cli=binary(client)
  const call=(...args)=>run(cli,['plugin',...args])
  function state() {
    const listing=JSON.parse(call('marketplace','list','--json'))
    const m=(codex?listing.marketplaces:listing).find(x=>x.name===market)
    if(!m) return {}
    const result=JSON.parse(call('list',...(codex?['--marketplace',market]:[]),'--json'))
    const item=codex?result.installed.find(x=>x.pluginId===id):result.find(x=>x.id===id && x.scope==='user')
    const kind=codex?m.marketplaceSource.sourceType:m.source
    const git=kind==='git' && codex
    requireThat(git?/^https:\/\/github\.com\/svllvsxprod\/dpages-plugin(?:\.git)?$/.test(m.marketplaceSource.source):
      kind===(codex?'local':'directory'),'Для этого каталога используйте штатное обновление клиента')
    const dir=codex?m.root:m.installLocation
    const cache=item && (codex?join(process.env.CODEX_HOME||join(home,'.codex'),'plugins/cache',market,'dpages',item.version):item.installPath)
    return {dir,git,version:item?.version,enabled:item?.enabled,cache}
  }
  return {state,call,activate:existing=>call(codex?'add':existing?'update':'install',id)}
}
// Stage on the destination filesystem, even when the user's download lives on another volume.
function swap(dest,source) {
  const staging=fs.mkdtempSync(join(dirname(dest),'.dpages-stage-'))
  try {
    fs.cpSync(source,join(staging,'next'),{recursive:true,verbatimSymlinks:true})
    fs.renameSync(dest,join(staging,'old'))
    try { fs.renameSync(join(staging,'next'),dest) }
    catch(error) { fs.renameSync(join(staging,'old'),dest); throw error }
  } finally { if(fs.existsSync(dest)) remove(staging) }
}
// Only migrate the two exact, unmodified manifests distributed before the rename.
// Other files in a local marketplace may belong to its owner.
const legacyCatalogs = {
  '.agents/plugins/marketplace.json':'70c28f518b4350ee5a5358ae925ff520e5513d498bfd1727506a83d3030274ed',
  '.claude-plugin/marketplace.json':'cf7ebd6a822cf28243850564a345a38ebf2eedbd19a53ee2772cbd79efa61a07'
}
function catalogChanges(dir,fresh,git) {
  return Object.keys(legacyCatalogs).filter(name=>{
    const path=join(dir,name)
    requireThat(fs.realpathSync(path)===join(fs.realpathSync(dir),name) && fs.lstatSync(path).isFile(),
      'Недопустимый путь каталога '+name)
    const current=tree(path)
    if(current===tree(join(fresh,name))) return false
    requireThat(git || current===legacyCatalogs[name],'В каталоге есть локальные правки '+name)
    return true
  })
}
export async function apply(client, first, {api=clientFor(client),get=download,store=root}={}) {
  const current=api.state()
  if (!first && !current.enabled) return 'Плагин удалён или выключен. Пропускаю.'
  requireThat(!first || !current.dir,'Каталог уже подключён. Для обновления выполните check.')
  const release=JSON.parse(await get(base+'latest.json',16384))
  parts(release.version)
  requireThat(expectedURL(release.url) && /^[a-f0-9]{64}$/.test(release.sha256),'Некорректный выпуск')
  if (current.version && compare(release.version,current.version)<=0)
    return 'Установлена '+current.version+', более новой версии нет.'
  const tmp=fs.mkdtempSync(join(store,'stage-'))
  try {
    const fresh=unpack(tmp,release,await get(zip,12e6))
    const expected=tree(join(fresh,'dpages'))
    requireThat(JSON.stringify(api.state())===JSON.stringify(current),'Установка изменилась во время проверки')
    const dir=current.dir||join(store,client,'marketplace')
    const plugin=join(dir,'dpages')
    if(first) {
      requireThat(!fs.existsSync(dir),'Папка уже существует '+dir)
      mkdir(dirname(dir))
      fs.renameSync(fresh,dir)
      api.call('marketplace','add',dir)
      api.activate(false)
      const result=api.state()
      requireThat(result.enabled && result.version===release.version && tree(result.cache)===expected,'Проверьте установку в клиенте')
    } else {
      const sourceVersion=json(join(plugin,'package.json')).version
      validate(dir,sourceVersion)
      requireThat(compare(release.version,sourceVersion)>=0,'В каталоге уже более новая версия')
      const same=tree(plugin)===expected
      requireThat(same || tree(plugin)===tree(current.cache),'Исходники изменены. Проверьте локальные правки.')
      const catalogs=catalogChanges(dir,fresh,current.git)
      let replacement=join(fresh,'dpages')
      if(current.git) {
        const metadata=join(dir,'.codex-marketplace-install.json')
        const info=fs.existsSync(metadata)?json(metadata):{}
        requireThat(!info.ref_name && run('git',['branch','--show-current'],{cwd:dir}).toString().trim()==='main','Каталог закреплён на конкретной версии')
        requireThat(!run('git',['status','--porcelain'],{cwd:dir}).toString().split('\n').some(line=>
          line && line!=='?? .codex-marketplace-install.json'),'В каталоге Git есть локальные правки')
        // Codex marketplace upgrade can replace the installed cache immediately.
        // Stage the official checkout separately and verify it before giving it to Codex.
        replacement=join(tmp,'git')
        run('git',['clone','--depth=1','--branch','main','https://github.com/svllvsxprod/dpages-plugin.git',replacement],
          {env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})
        validate(replacement,release.version)
        requireThat(tree(join(replacement,'dpages'))===expected &&
          tree(join(replacement,'.agents'))===tree(join(fresh,'.agents')),'Git и сайт пока содержат разные выпуски')
        if(fs.existsSync(metadata)) {
          info.revision=run('git',['rev-parse','HEAD'],{cwd:replacement}).toString().trim()
          write(join(replacement,'.codex-marketplace-install.json'),JSON.stringify(info,null,2))
        }
      }
      const backup=fs.mkdtempSync(join(store,client+'-'+current.version+'-backup-'))
      const saved=join(backup,'source')
      fs.cpSync(current.git?dir:plugin,saved,{recursive:true,verbatimSymlinks:true})
      fs.cpSync(current.cache,join(backup,'installed'),{recursive:true})
      write(join(backup,'origin.json'),JSON.stringify({dir,git:current.git,version:current.version}))
      if(!current.git) for(const name of catalogs)
        fs.cpSync(join(dir,name),join(backup,'catalogs',name))
      let changed=false, activated=false
      const migrated=[]
      try {
        if(!same || (current.git && catalogs.length)) {
          swap(current.git?dir:plugin,replacement)
          changed=true
        }
        if(!current.git) for(const name of catalogs) {
          requireThat(tree(join(dir,name))===legacyCatalogs[name],'Каталог изменился во время проверки')
          swap(join(dir,name),join(fresh,name))
          migrated.push(name)
        }
        validate(dir,release.version)
        requireThat(tree(plugin)===expected && !catalogChanges(dir,fresh,current.git).length,
          'Каталог отличается от проверенного выпуска')
        requireThat(api.state().enabled,'Плагин был отключён')
        activated=true
        api.activate(true)
        const result=api.state()
        requireThat(result.enabled && result.version===release.version && tree(result.cache)===expected,'Клиент не применил обновление')
      } catch(error) {
        try {
          for(const name of migrated.reverse()) swap(join(dir,name),join(backup,'catalogs',name))
          if(changed) {
            const dest=current.git?dir:plugin
            swap(dest,saved)
          }
          if(activated && api.state().enabled) api.activate(true)
          requireThat(api.state().version===current.version && tree(current.cache)===tree(join(backup,'installed')),'Проверьте клиент')
        } catch(recovery) { throw Error(error.message+'. Нужна ручная проверка. Копия '+backup+' ('+recovery.message+')') }
        throw Error(error.message+'. Сохранена версия '+current.version)
      }
    }
    return 'Установлена '+release.version+'. Перезапустите клиент в удобное время.'
  } finally { remove(tmp) }
}
const xml=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function schedule(client,enable) {
  requireThat(process.platform==='darwin','Автоматическое расписание доступно на macOS')
  const label='top.dpages.update.'+client, domain='gui/'+process.getuid()
  const plist=join(home,'Library/LaunchAgents',label+'.plist')
  const script=join(root,client,'update.mjs'), log=join(root,client,'update.log')
  if(enable) {
    requireThat(clientFor(client).state().enabled,'Сначала установите и включите плагин')
    const node=binary('node')
    const env={PATH:[dirname(node),dirname(binary(client)),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin','/usr/sbin','/sbin'].join(':')}
    env.DPAGES_UPDATE_ORIGIN=new URL(base).origin
    for(const key of ['CODEX_HOME','CLAUDE_CONFIG_DIR']) if(process.env[key]) env[key]=resolve(process.env[key])
    write(script,fs.readFileSync(self))
    write(plist,'<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>'+
      '<key>Label</key><string>'+label+'</string><key>RunAtLoad</key><true/>'+
      '<key>StartInterval</key><integer>21600</integer><key>ProgramArguments</key><array>'+
      [node,script,'check',client].map(v=>'<string>'+xml(v)+'</string>').join('')+'</array>'+
      '<key>EnvironmentVariables</key><dict>'+Object.entries(env).map(([k,v])=>'<key>'+k+'</key><string>'+xml(v)+'</string>').join('')+'</dict>'+
      '<key>StandardOutPath</key><string>'+xml(log)+'</string><key>StandardErrorPath</key><string>'+xml(log)+'</string></dict></plist>')
    run('plutil',['-lint',plist])
  }
  if(loaded(client)) run('launchctl',['bootout',domain+'/'+label])
  if(enable) run('launchctl',['bootstrap',domain,plist])
  else fs.rmSync(plist,{force:true})
  requireThat(loaded(client)===enable,'Проверьте launchd')
  return enable?'Проверка при входе и каждые 6 часов. Журнал '+log:'Расписание выключено.'
}
function loaded(client) {
  return process.platform==='darwin' && spawnSync('launchctl',['print','gui/'+process.getuid()+'/top.dpages.update.'+client]).status===0
}
async function main() {
  const [action,client]=process.argv.slice(2)
  requireThat(process.argv.length===4 && ['codex','claude'].includes(client) &&
    ['install','check','status','enable','disable'].includes(action),'node update.mjs install|check|enable|disable|status codex|claude')
  process.umask(0o077)
  mkdir(root)
  if(action==='status') {
    const current=clientFor(client).state()
    return JSON.stringify({updateOrigin:new URL(base).origin,version:current.version,enabled:current.enabled,source:current.dir,scheduled:loaded(client),log:join(root,client,'update.log')})
  }
  if(['enable','disable'].includes(action)) return schedule(client,action==='enable')
  const lock=join(root,'running')
  // A hard link publishes a fully written owner PID, including after a previous interrupted check.
  const pid=lock+'.'+process.pid
  write(pid,String(process.pid))
  try {
    if(fs.existsSync(lock)) {
      try { process.kill(Number(fs.readFileSync(lock)),0) }
      catch(e) { if(e.code==='ESRCH') fs.unlinkSync(lock) }
    }
    fs.linkSync(pid,lock)
    try { return await apply(client,action==='install') }
    finally { fs.unlinkSync(lock) }
  } finally { fs.unlinkSync(pid) }
}
if(process.argv[1] && resolve(process.argv[1])===self) {
  main().then(message=>console.log(new Date().toISOString(),message)).catch(error=>{
    console.error(new Date().toISOString(),error.message)
    process.exitCode=1
  })
}
