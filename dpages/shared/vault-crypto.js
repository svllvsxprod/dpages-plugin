// Version 1 is part of the persisted format (design/vault-format.md).
const utf8 = new TextEncoder();
const format = 'dpages.team-hub/vault/v1';
const wrapContext = utf8.encode(format + '/wrapped-key');
const maxCiphertextBytes = 122880; // Includes the 16-byte authentication tag.

function webCrypto() {
  const api = globalThis.crypto;
  if (!api?.subtle || !api.getRandomValues || !api.randomUUID) {
    throw new Error('Для шифрования откройте хаб по HTTPS или на localhost.');
  }
  return api;
}

function base64(bytes) {
  // Chunk the conversion to stay within mobile engines' function argument limit.
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

function readBase64(value, minBytes, maxBytes = minBytes) {
  if (typeof value !== 'string' || !value.length || value.length > 4 * Math.ceil(maxBytes / 3)) {
    throw new Error('Некорректный формат шифротекста.');
  }
  const binary = atob(value);
  if (binary.length < minBytes || binary.length > maxBytes || btoa(binary) !== value) {
    throw new Error('Некорректный формат шифротекста.');
  }
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function algorithm(iv, additionalData) {
  return { name: 'AES-GCM', iv, additionalData, tagLength: 128 };
}

function recordContext(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
    throw new Error('Некорректный идентификатор записи.');
  }
  return utf8.encode(format + '/record/' + id);
}

async function wrappingKey(api, passphrase, salt) {
  if (typeof passphrase !== 'string' || !passphrase || /[\uD800-\uDFFF]/u.test(passphrase)) {
    throw new Error('Проверьте мастер-фразу.');
  }
  const bytes = utf8.encode(passphrase);
  let material;
  try {
    material = await api.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
  } finally {
    bytes.fill(0);
  }
  return api.subtle.deriveKey({ name: 'PBKDF2', salt, hash: 'SHA-256', iterations: 600000 },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function importDataKey(api, raw) {
  if (raw.length !== 32) throw new Error('Некорректный ключ хранилища.');
  return api.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function createVault(passphrase) {
  if (typeof passphrase !== 'string' || !passphrase.trim() || [...passphrase].length < 14) {
    throw new Error('Задайте мастер-фразу длиной не менее 14 символов.');
  }
  const api = webCrypto();
  const salt = api.getRandomValues(new Uint8Array(16));
  const iv = api.getRandomValues(new Uint8Array(12));
  const kek = await wrappingKey(api, passphrase, salt);
  const raw = api.getRandomValues(new Uint8Array(32));
  try {
    const wrapped = await api.subtle.encrypt(algorithm(iv, wrapContext), kek, raw);
    const key = await importDataKey(api, raw);
    return { key, envelope: { salt: base64(salt), iv: base64(iv), wrappedKey: base64(new Uint8Array(wrapped)) } };
  } finally {
    raw.fill(0);
  }
}

// The local MCP unlock process keeps these bytes in memory only. Callers own
// the returned buffer and must zero it as soon as they finish using it.
export async function unwrapVaultBytes(passphrase, envelope) {
  const api = webCrypto();
  try {
    const salt = readBase64(envelope.salt, 16);
    const iv = readBase64(envelope.iv, 12);
    const wrapped = readBase64(envelope.wrappedKey, 48);
    const kek = await wrappingKey(api, passphrase, salt);
    const raw = new Uint8Array(await api.subtle.decrypt(algorithm(iv, wrapContext), kek, wrapped));
    if (raw.length !== 32) throw new Error('Некорректный ключ хранилища.');
    return raw;
  } catch {
    throw new Error('Не удалось открыть хранилище. Проверьте мастер-фразу и целостность данных.');
  }
}

export async function unlockVault(passphrase, envelope) {
  const raw = await unwrapVaultBytes(passphrase, envelope);
  try {
    return await importDataKey(webCrypto(), raw);
  } finally {
    raw.fill(0);
  }
}

export function newRecordId() {
  return webCrypto().randomUUID();
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function encryptRecord(key, id, record) {
  if (!isRecord(record)) throw new Error('Некорректная запись хранилища.');
  const api = webCrypto();
  const context = recordContext(id);
  const iv = api.getRandomValues(new Uint8Array(12));
  const bytes = utf8.encode(JSON.stringify(record));
  try {
    if (bytes.length + 16 > maxCiphertextBytes) throw new Error('Запись слишком большая. Сократите текст.');
    const encrypted = await api.subtle.encrypt(algorithm(iv, context), key, bytes);
    return { iv: base64(iv), ciphertext: base64(new Uint8Array(encrypted)) };
  } finally {
    bytes.fill(0);
  }
}

export async function decryptRecord(key, id, envelope) {
  const api = webCrypto();
  try {
    const iv = readBase64(envelope.iv, 12);
    const ciphertext = readBase64(envelope.ciphertext, 17, maxCiphertextBytes);
    const plain = new Uint8Array(await api.subtle.decrypt(algorithm(iv, recordContext(id)), key, ciphertext));
    try {
      const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
      if (!isRecord(value)) throw new Error();
      return value;
    } finally {
      plain.fill(0);
    }
  } catch {
    throw new Error('Не удалось расшифровать запись. Проверьте целостность данных.');
  }
}
