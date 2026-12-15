import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { discover, selectServer, selectedOrigin, context, request, store, stored, origin, prepareFiles, cli } from './core.mjs';
import { scopeLabels } from './comms.mjs';
import { lock, serveKey } from './key-session.mjs';
import { createVault, unwrapVaultBytes } from './shared/vault-crypto.js';

async function prompt(label, hidden = true) {
  if (!process.stdin.isTTY || !process.stderr.isTTY)
    throw new Error('Откройте команду в личном интерактивном терминале.');
  const muted = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const input = createInterface({
    input: process.stdin,
    output: hidden ? muted : process.stderr,
    terminal: true,
    historySize: 0,
  });
  const cancel = new AbortController();
  input.once('SIGINT', () => cancel.abort());
  input.once('close', () => cancel.abort());
  try {
    if (hidden) process.stderr.write(label + ' (ввод скрыт) ');
    return await input.question(hidden ? '' : label + ' ', { signal: cancel.signal });
  } finally {
    input.close();
    if (hidden) process.stderr.write('\n');
  }
}

export async function command(action) {
  if (action==='check-pq') {
    const {connect}=await import('node:tls');
    const url=new URL(origin);
    if(url.protocol!=='https:') throw Error('Для проверки нужен HTTPS.');
    await new Promise((resolve,reject)=>{
      const socket=connect({host:url.hostname,servername:url.hostname,port:Number(url.port||443),
        minVersion:'TLSv1.3',ecdhCurve:'X25519MLKEM768',rejectUnauthorized:true},()=>{
        console.log(origin+' · TLS 1.3 · X25519MLKEM768 · сертификат проверен');
        socket.destroy();resolve();
      });
      socket.setTimeout(12000,()=>socket.destroy(Error('Истекло время подключения.')));
      socket.once('error',reject);
    });
    return;
  }
  let verified = false;
  if (action === 'server' || (action === 'login' && !selectedOrigin())) {
    if (process.env.DPAGES_ORIGIN) throw new Error('Измените DPAGES_ORIGIN в настройках клиента.');
    const input = (await prompt('Адрес доверенного сервера HTTPS [' + origin + ']', false)).trim();
    const next = await selectServer(input || origin);
    verified = true;
    console.log('Сервер delsteg проверен · ' + next);
    if (next !== origin) console.log('Перезапустите Codex или Claude и заново откройте доску.');
    if (action === 'server') {
      console.log('Для входа выполните ' + cli('login'));
      return;
    }
    if (next !== origin) {
      const child = spawnSync(process.execPath, [process.argv[1], 'login'], {stdio:'inherit'});
      if (child.error) throw child.error;
      process.exitCode = child.status ?? 1;
      return;
    }
  }
  const saved = await stored('session');
  if (action === 'login') {
    if (!verified) await discover(origin);
    const dir = await prepareFiles();
    console.log('Вход в ' + origin);
    const info = await request('/api/session');
    const username = (await prompt('Логин', false)).trim();
    const password = await prompt('Пароль');
    const otp = info.requiresSecondFactor
      ? (await prompt(info.secondFactorOptional ? 'Код 2FA, если есть' : 'Код 2FA')).trim()
      : undefined;
    const session = await request('/api/login', saved?.token, {
      method: 'POST',
      body: { username, password, otp },
    });
    await lock(saved?.token);
    await store('communications', null);
    await store('pairing', null);
    await store('session', session);
    console.log('Вход выполнен. ' + session.user + ' · Папка обмена ' + dir);
    return;
  }
  if (action === 'lock' || action === 'logout') {
    await lock(saved?.token);
    if (action === 'logout') {
      await store('pairing', null);
      if (saved)
        await request('/api/logout', saved.token, { method: 'POST', body: {} }).catch((error) => {
          if (error.status !== 401)
            throw new Error('Не удалось завершить сессию на сервере. Повторите logout при наличии связи.');
        });
      await store('communications', null);
      await store('session', null);
      console.log('Сессия завершена.');
    } else console.log('Хранилище заблокировано.');
    return;
  }
  if (action === 'permissions') {
    const ctx = await context();
    const current = await ctx.commsScopes();
    console.log('Разрешения интеграции для '+ctx.session.user+' · '+ctx.origin);
    for (const [scope, label] of Object.entries(scopeLabels)) {
      console.log((current.includes(scope) ? '[✓] ' : '[ ] ')+scope+' · '+label);
    }
    const line = (await prompt('Введите нужные разрешения через пробел, «нет» для отзыва всех или Enter для выхода.',false)).trim();
    if (!line) return;
    const scopes = line === 'нет' ? [] : [...new Set(line.split(/[,\s]+/))];
    if (scopes.some(scope => !Object.hasOwn(scopeLabels,scope))) throw Error('Неизвестное разрешение.');
    await ctx.setCommsScopes(scopes);
    console.log('Разрешения обновлены.');
    return;
  }
  if (action === 'mail-connect') {
    const ctx = await context();
    await ctx.requireCommsScope('mail.manage');
    console.log('Личный почтовый ящик · '+ctx.session.user+' · '+ctx.origin);
    const label = (await prompt('Название ящика',false)).trim();
    const address = (await prompt('Почтовый адрес',false)).trim();
    const username = (await prompt('Логин почтового сервера ['+address+']',false)).trim() || address;
    const imapHost = (await prompt('Сервер IMAP',false)).trim();
    const imapPort = Number((await prompt('Порт IMAP TLS [993]',false)).trim() || '993');
    const smtpHost = (await prompt('Сервер SMTP',false)).trim();
    const smtpPort = Number((await prompt('Порт SMTP TLS [465] или STARTTLS 587',false)).trim() || '465');
    const password = await prompt('Пароль приложения почтового сервера');
    // Provider diagnostics can contain authentication details. Never echo them here.
    try {
      await ctx.api('/api/mail/accounts',{method:'POST',body:{address,label,username,password,imapHost,imapPort,smtpHost,smtpPort,sharing:'private'}});
    } catch {
      throw Error('Подключение не подтверждено. Проверьте список ящиков перед повтором, параметры TLS и пароль приложения.');
    }
    console.log('Личный ящик подключён.');
    return;
  }
  if (!['status', 'unlock', 'setup-vault'].includes(action)) {
    console.log(
      'node server.mjs [check-pq | server | login | status | logout | setup-vault | unlock | lock | permissions | mail-connect]\nБез аргументов запускается сервер MCP через stdio.',
    );
    if (!['help', '--help', '-h'].includes(action)) process.exitCode = 1;
    return;
  }
  const ctx = await context();
  console.log(origin + ' · ' + ctx.session.user + ' · ' + ctx.filesDir);
  if (action === 'status') return;
  const { config } = await ctx.api('/api/vault/config');
  if (action === 'setup-vault') {
    if (config) throw new Error('Общее хранилище уже настроено. Используйте ' + cli('unlock'));
    const phrase = await prompt('Новая общая мастер-фраза, минимум 14 символов');
    if (phrase !== (await prompt('Повторите мастер-фразу'))) throw new Error('Фразы различаются.');
    const { envelope } = await createVault(phrase);
    await ctx.api('/api/vault/setup', { method: 'POST', body: envelope });
    console.log('Хранилище создано. Для доступа выполните ' + cli('unlock'));
    return;
  }
  if (!config) throw new Error('Создайте хранилище командой ' + cli('setup-vault'));
  const raw = await unwrapVaultBytes(await prompt('Мастер-фраза'), config);
  try {
    await serveKey(saved.token, config, raw, () =>
      console.log(
        'Хранилище открыто для MCP. Оставьте терминал открытым. Блокировка через 15 минут бездействия или по Ctrl+C.',
      ),
    );
  } finally {
    raw.fill(0);
  }
}
