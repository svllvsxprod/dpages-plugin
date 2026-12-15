import { randomBytes, createHash } from 'node:crypto';
import { context, discover, origin, request, stored, store, loginRequired, prepareFiles } from './core.mjs';
import { lock } from './key-session.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const post = (action, body, signal) => request('/api/plugin-login/'+action, null, {method:'POST',body,signal});
const valid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const describe = ({id}) => ({
  url: origin + '/?plugin#plugin-login=' + id,
  match: id.slice(0,8).toUpperCase(),
  message: 'Откройте ссылку на этом компьютере, сверьте метку и нажмите «Подключить». Затем вернитесь в чат. Ссылка действует пять минут.'
});

// Only the public request ID is exposed to the host. The proof survives
// stdio restarts and is never taken from a tool argument or the browser.
async function connect(start, signal) {
  const prior = await stored('session');
  if (prior) {
    try { return {ctx:await context(signal)}; }
    catch (e) { if (e.status !== 401) throw e; }
  }
  let pending = await stored('pairing');
  if (pending && pending.until > Date.now() && valid(pending.verifier) && valid(pending.id)) {
    const {id,verifier} = pending;
    const result = await post('exchange',{id,verifier},signal).catch(e=>{
      if (e.status !== 410) throw e;
      return null;
    });
    if (result?.pending) return describe(pending);
    if (result) {
      if (!valid(result.token) || typeof result.user !== 'string' || !result.user) throw loginRequired();
      if ((await stored('pairing'))?.id !== id || (await stored('session'))?.token !== prior?.token ||
          (prior?.user && prior.user !== result.user)) {
        await request('/api/logout',result.token,{method:'POST',body:{}});
        throw Error('Учётная запись изменилась. Проверьте профиль в браузере и запросите вход заново.');
      }
      await prepareFiles();
      await lock(prior?.token);
      await store('communications',null);
      await store('session',{user:result.user,token:result.token});
      await store('pairing',null);
      return {ctx:await context(signal)};
    }
    // Another process may already have redeemed this proof.
    if ((await stored('session'))?.token !== prior?.token) return {ctx:await context(signal)};
  }
  if (!start) throw loginRequired();
  await discover(origin);
  await prepareFiles();
  const verifier = randomBytes(32).toString('hex');
  const {id,expiresIn} = await post('start',{challenge:digest(verifier),user:prior?.user},signal);
  if (!valid(id) || expiresIn !== 300) throw Error('Сервер не поддерживает вход по ссылке.');
  pending = {id,verifier,until:Date.now()+expiresIn*1000};
  await store('pairing',pending);
  return describe(pending);
}

// Serialize pairing, not the actual tool operations. Never replay a write.
let queue = Promise.resolve();
let poll;
function watch(link) {
  clearTimeout(poll);
  // Finish if the user leaves the tab open and returns to chat later. Never
  // hold a closed stdio host open or silently start a new request on expiry.
  poll = setTimeout(async()=>{
    try {
      const result = await authenticate(false,AbortSignal.timeout(12000));
      if (result.url === link) watch(link);
    } catch { /* Next explicit command can resume after a connection loss. */ }
  },5000);
  poll.unref();
}
export function authenticate(start, signal) {
  const result = queue.then(()=>connect(start,signal));
  queue = result.then(()=>{},()=>{});
  return result.then(value=>{
    if (start && value.url) watch(value.url);
    if (value.ctx) clearTimeout(poll);
    return value;
  });
}
export const loginTool = {
  name:'dpages_login', title:'Войти в delsteg',
  description:'Start or finish delsteg browser sign-in. Show the returned link and matching label to the user. Only the user confirms in the browser. Never ask for credentials.',
  inputSchema:{type:'object',properties:{},additionalProperties:false}
};
