import tls from 'node:tls';
import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync, readFileSync } from 'node:fs';
import { chmod, lstat, mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lock, requestKey } from './key-session.mjs';

export function normalizeOrigin(value) {
  if (typeof value !== 'string' || !/^https?:\/\/[^\s\\/?#@]+\/?$/i.test(value))
    throw new Error('Введите адрес сервера без пути, логина и параметров.');
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
  ) {
    throw new Error('DPAGES_ORIGIN должен содержать HTTPS-адрес хаба. Для localhost допустим HTTP.');
  }
  return url.origin;
}

const home = join(homedir(), '.dpages');
const profile = join(home, 'server.json');
const standard = 'https://dpages.top';
function selectedProfile() {
  if (process.env.DPAGES_ORIGIN) return {origin:normalizeOrigin(process.env.DPAGES_ORIGIN)};
  let info;
  try { info = lstatSync(profile); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!info.isFile() || (process.getuid && (info.uid !== process.getuid() || info.mode & 0o077)))
    throw new Error('Проверьте права доступа к ' + profile);
  const {origin:value, generation} = JSON.parse(readFileSync(profile, 'utf8'));
  const selected = normalizeOrigin(value);
  if (!selected.startsWith('https:')) throw new Error('Для сохранённого адреса нужен HTTPS.');
  return {origin:selected,generation};
}
export function selectedOrigin() {return selectedProfile()?.origin}
const initialProfile=selectedProfile();
export const origin = initialProfile?.origin || standard;
// Each MCP process is pinned to one origin. Never reuse old board actions after switching.
function activeOrigin() {
  const active=selectedProfile();
  if ((active?.origin || standard) !== origin || active?.generation !== initialProfile?.generation)
    throw new Error('Сервер изменился. Перезапустите клиент и заново откройте доску.');
}
export async function discover(value, get = fetch) {
  const target = normalizeOrigin(value);
  let response;
  try {
    response = await get(target + '/api/discovery', {
      redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(12000),
    });
  } catch { throw new Error('Проверьте адрес, сертификат и доступность ' + target); }
  if (response.status !== 200 || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || ''))
    throw new Error('Сервер не подтвердил поддержку delsteg.');
  const data = await response.json().catch(() => null);
  if (data?.product !== 'delsteg' || data.apiVersion !== 1)
    throw new Error('Несовместимый сервер или версия API delsteg.');
  return target;
}
export async function selectServer(value) {
  if (process.env.DPAGES_ORIGIN) throw new Error('Адрес задан через DPAGES_ORIGIN. Измените его в настройках клиента.');
  const target = normalizeOrigin(value);
  if (!target.startsWith('https:')) throw new Error('Для сохранённого адреса нужен HTTPS.');
  await discover(target);
  await privateDirectory(home);
  activeOrigin();
  if (target !== origin) {
    await store('pairing', null);
    await lock((await stored('session'))?.token);
    await store('communications', null);
  }
  const generation=target===origin?initialProfile?.generation:randomUUID();
  const tmp = profile + '.' + randomUUID();
  try {
    await writeFile(tmp, JSON.stringify({origin:target,generation}), {mode:0o600,flag:'wx'});
    await rename(tmp,profile);
  } finally { await rm(tmp,{force:true}); }
  return target;
}
// This standalone Node process owns its TLS defaults, including fetch's HTTPS sockets.
// Strict mode must fail closed before sending even the login request.
if (process.env.DPAGES_REQUIRE_PQ === '1') {
  if (!origin.startsWith('https:')) throw new Error('Для обязательного ML-KEM нужен HTTPS.');
  tls.DEFAULT_MIN_VERSION = 'TLSv1.3';
  tls.DEFAULT_ECDH_CURVE = 'X25519MLKEM768';
  try { tls.createSecureContext(); }
  catch { throw new Error('Для ML-KEM обновите Node.js до версии с OpenSSL 3.5 или новее.'); }
}
const accountId = createHash('sha256').update(origin).digest('hex').slice(0, 16);
const accountDir = join(home, accountId);
export const filesDir = process.env.DPAGES_FILES_DIR || (origin === standard
  ? join(homedir(), 'dpages-files') : join(homedir(), 'delsteg-files',accountId));
if (!isAbsolute(filesDir)) throw new Error('Укажите абсолютный путь DPAGES_FILES_DIR.');
const cookieName = origin.startsWith('https:') ? '__Host-hub_session' : 'hub_local_session';
export function cli(command) {
  return 'node "' + fileURLToPath(new URL('./server.mjs', import.meta.url)) + '" ' + command;
}

async function privateDirectory(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid())) {
    throw new Error('Проверьте владельца и тип каталога ' + dir);
  }
  if (process.platform !== 'win32' && info.mode & 0o077) await chmod(dir, 0o700);
}

export async function store(name, value) {
  await privateDirectory(home);
  await privateDirectory(accountDir);
  const target = join(accountDir, name + '.json');
  if (value === null) return rm(target, { force: true });
  const temporary = target + '.' + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function stored(name) {
  const target = join(accountDir, name + '.json');
  try {
    const info = await lstat(target);
    if (!info.isFile() || (process.getuid && (info.uid !== process.getuid() || info.mode & 0o077))) {
      throw new Error('Закройте доступ других пользователей к файлу ' + target);
    }
    return JSON.parse(await readFile(target, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) throw new Error('Повреждён файл настроек ' + target);
    throw error;
  }
}

function below(base, path) {
  const part = relative(base, path);
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}

export async function prepareFiles() {
  await mkdir(filesDir, { recursive: true, mode: 0o700 });
  if (!(await lstat(filesDir)).isDirectory()) throw new Error('Выберите обычную папку для обмена файлами.');
  const base = await realpath(filesDir);
  const privateHome = join(await realpath(homedir()), '.dpages');
  if (below(base, privateHome) || below(privateHome, base)) {
    throw new Error('Выберите отдельную папку для обмена файлами в DPAGES_FILES_DIR.');
  }
  return base;
}

async function filePath(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Укажите путь к файлу.');
  const base = await prepareFiles();
  const path = resolve(filesDir, input);
  // macOS maps /var and /tmp to /private. Accept both configured and
  // canonical paths so a previously returned download path can be reused.
  const root = below(filesDir, path) ? resolve(filesDir) : base;
  if (!below(root, path) || path === root) throw new Error('Файл должен быть в ' + filesDir);
  const parent = await realpath(dirname(path));
  if (!below(base, parent) || relative(base, parent) !== relative(root, dirname(path))) {
    throw new Error('Используйте обычную папку внутри ' + filesDir);
  }
  return join(parent, basename(path));
}

export async function upload(input, maxBytes, sizeError = 'Превышен допустимый размер файла.') {
  const path = await filePath(input);
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1) throw new Error('Выберите обычный файл без ссылок.');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = await file.stat();
    if (actual.ino !== info.ino || actual.dev !== info.dev || !actual.isFile())
      throw new Error('Файл изменился, выберите его заново.');
    if (!Number.isSafeInteger(maxBytes) || actual.size > maxBytes)
      throw new Error(sizeError);
    const data = await file.readFile();
    if (data.length > maxBytes) throw new Error(sizeError);
    return data;
  } finally {
    await file.close();
  }
}

export async function save(input, bytes) {
  const path = await filePath(input);
  const file = await open(path, 'wx', 0o600);
  try {
    await file.writeFile(bytes);
    await file.close();
    return path;
  } catch (error) {
    await file.close().catch(() => {});
    await rm(path, { force: true });
    throw error;
  }
}

export function loginRequired() {
  return Object.assign(new Error(
    'Для входа вызовите dpages_login. Подтвердите подключение на сайте delsteg. Пароль и код в чат не отправляйте.',
  ),{status:401});
}

export async function request(path, token, { method = 'GET', body, binary = false, signal } = {}) {
  activeOrigin();
  const url = new URL(path, origin);
  if (url.origin !== origin || !url.pathname.startsWith('/api/') || url.username || url.password) {
    throw new Error('Ожидается адрес API текущего хаба.');
  }
  const headers = { Origin: origin, 'X-Delsteg-Task-Statuses': '2' };
  if (token) headers.Cookie = cookieName + '=' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const transferringDocument = (url.pathname === '/api/documents' || url.pathname.startsWith('/api/documents/'))
    && (binary || body?.envelopeBase64 !== undefined);
  const timeout = AbortSignal.timeout(transferringDocument ? 300_000 : 90_000);
  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      redirect: 'error',
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (cause) {
    const reason=cause.cause || cause;
    const retryable=!signal?.aborted && (timeout.aborted ||
      /^(?:E(?:AI_AGAIN|CONNRESET|CONNREFUSED|HOSTUNREACH|NETDOWN|NETUNREACH|NOTFOUND|TIMEDOUT|PIPE)|UND_ERR_(?:CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|SOCKET))$/.test(reason.code));
    throw Object.assign(new Error('Соединение с ' + origin + ' прервалось. Перед повтором изменения проверьте результат.'),{retryable});
  }
  if (!response.ok) {
    const message = (await response.json().catch(() => null))?.error;
    const error =
      response.status === 401 && path !== '/api/login'
        ? loginRequired()
        : new Error(typeof message === 'string' ? message : 'Хаб ответил HTTP ' + response.status);
    error.status = response.status;
    error.retryable = [502,503,504].includes(response.status) && (path==='/api/session' || typeof message!=='string');
    throw error;
  }
  let value;
  try { value=binary ? Buffer.from(await response.arrayBuffer()) : await response.json(); }
  catch(cause) {
    if(!signal?.aborted && (timeout.aborted || cause.cause?.code==='UND_ERR_SOCKET' || cause.cause?.code==='ECONNRESET'))
      throw Object.assign(Error('Соединение прервалось при получении ответа.'),{retryable:true});
    throw cause;
  }
  if (path !== '/api/login') return value;
  const cookie = response.headers.getSetCookie().find((item) => item.startsWith(cookieName + '='));
  const session = cookie?.split(';')[0].slice(cookieName.length + 1);
  if (!/^[a-f0-9]{64}$/.test(session) || !value.user) throw new Error('Хаб не вернул сессию.');
  return { user: value.user, token: session };
}

export async function context(signal) {
  activeOrigin();
  const saved = await stored('session');
  if (!saved || !/^[a-f0-9]{64}$/.test(saved.token)) throw loginRequired();
  const api = (path, options) => request(path, saved.token, { ...options, signal });
  const { user, users, sessionBinding } = await api('/api/session');
  if (!user || user !== saved.user || !sessionBinding) throw loginRequired();
  // A new login invalidates grants even for the same username. Profile generation
  // also invalidates an earlier grant when returning to a previously used server.
  const binding = createHash('sha256').update(JSON.stringify([origin, initialProfile?.generation, user, sessionBinding, saved.token])).digest('hex');
  const requireCurrentSession = async () => {
    activeOrigin();
    const current = await stored('session');
    if (current?.token !== saved.token || current.user !== user) throw loginRequired();
  };
  const commsScopes = async () => {
    await requireCurrentSession();
    const grant = await stored('communications');
    return grant?.binding === binding && Array.isArray(grant.scopes) ? grant.scopes : [];
  };
  const setCommsScopes = async scopes => {
    await requireCurrentSession();
    await store('communications', scopes.length ? {binding,scopes} : null);
  };
  const requireCommsScope = async scope => {
    if (!(await commsScopes()).includes(scope)) throw Object.assign(Error('Разрешение '+scope+' отключено. Настройте его в личном терминале: '+cli('permissions')),{status:403});
  };
  const vaultKey = async () => {
    const { config } = await api('/api/vault/config');
    if (!config) throw new Error('Настройте хранилище в терминале командой ' + cli('setup-vault'));
    const key = await requestKey(saved.token, config);
    if (!key)
      throw new Error(
        'Разблокируйте хранилище в терминале командой ' + cli('unlock') + '. Оставьте терминал открытым.',
      );
    return key;
  };
  return { origin, filesDir, api, upload:(...args)=>{activeOrigin();return upload(...args)}, save:(...args)=>{activeOrigin();return save(...args)}, session: { user, users }, vaultKey, commsScopes, setCommsScopes, requireCommsScope };
}
