// The foreground unlock process is the sole long-lived owner of the key.
// The socket descriptor contains no secret. Wrap replies for the current
// login + vault envelope, even on systems without Unix socket permissions.
import {
  createHmac,
  randomUUID,
  randomBytes,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import { createServer, createConnection } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { store, stored } from './core.mjs';

function proof(token, path, config) {
  return createHmac('sha256', token)
    .update(JSON.stringify([path, config?.salt, config?.iv, config?.wrappedKey]))
    .digest();
}

function exchange(path, bytes) {
  return new Promise((resolve) => {
    const socket = createConnection(path);
    let result = Buffer.alloc(0);
    socket.setTimeout(2500, () => socket.destroy());
    socket.on('error', () => resolve(null));
    socket.on('close', () => resolve(result));
    socket.on('data', (chunk) => {
      if (result.length + chunk.length > 60) return socket.destroy();
      result = Buffer.concat([result, chunk]);
    });
    socket.once('connect', () => socket.write(bytes));
  });
}

export async function requestKey(token, config) {
  const path = (await stored('vault'))?.path;
  if (!path) return null;
  const secret = proof(token, path, config);
  const response = await exchange(path, createHmac('sha256', secret).update('read').digest());
  if (response?.length !== 60) return null;
  const decipher = createDecipheriv('aes-256-gcm', secret, response.subarray(0, 12));
  decipher.setAuthTag(response.subarray(12, 28));
  const raw = decipher.update(response.subarray(28));
  try {
    decipher.final();
    return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  } finally {
    raw.fill(0);
  }
}

export async function lock(token) {
  const path = (await stored('vault'))?.path;
  if (!path) return;
  if (token) await exchange(path, proof(token, path, null));
  if ((await stored('vault'))?.path === path) await store('vault', null);
}

export async function serveKey(token, config, raw, ready, idleMs = 15 * 60 * 1000) {
  const dir = process.platform === 'win32' ? null : await mkdtemp('/tmp/dpages-');
  const path = dir ? dir + '/key' : '\\\\.\\pipe\\dpages-' + randomUUID();
  const secret = proof(token, path, config);
  const read = createHmac('sha256', secret).update('read').digest();
  const stop = proof(token, path, null);
  const timer = setTimeout(close, idleMs);
  const server = createServer((socket) => {
    let data = Buffer.alloc(0);
    socket.on('error', () => socket.destroy());
    socket.setTimeout(2000, () => socket.destroy());
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (data.length < 32) return;
      if (data.length !== 32 || !server.listening) return socket.destroy();
      if (timingSafeEqual(data, stop)) {
        close();
        socket.end();
      } else if (timingSafeEqual(data, read)) {
        timer.refresh();
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', secret, iv);
        const bytes = Buffer.concat([cipher.update(raw), cipher.final()]);
        socket.end(Buffer.concat([iv, cipher.getAuthTag(), bytes]));
      } else socket.destroy();
    });
  });
  function close() {
    raw.fill(0);
    if (server.listening) server.close();
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  try {
    server.listen(path);
    await once(server, 'listening');
    const closed = once(server, 'close');
    for (const signal of signals) process.once(signal, close);
    await lock(token);
    await store('vault', { path });
    ready();
    await closed;
  } finally {
    close();
    clearTimeout(timer);
    for (const signal of signals) process.off(signal, close);
    if (dir) await rm(dir, { recursive: true, force: true });
    if ((await stored('vault'))?.path === path) await store('vault', null);
  }
}
