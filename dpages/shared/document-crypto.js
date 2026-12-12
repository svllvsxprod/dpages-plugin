// V1 wire format: 8 magic bytes, a 96-bit IV, then AES-GCM ciphertext and its 128-bit tag.
const magic = new TextEncoder().encode('DPH-DOC1');
export const maxDocumentSize = 50 * 1024 * 1024;
export const documentSizeError = 'Максимальный размер документа — 50 МБ.';
export const documentOverhead = 36;
export const documentVersion = 1;
export const fallbackMime = 'application/octet-stream';
export const validMime = /^[a-z0-9!#$&^_.+~-]+\/[a-z0-9!#$&^_.+~-]+$/i;
export const validDocumentId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function documentIV(envelope, size) {
  if (!Number.isSafeInteger(size) || size < 1 || size > maxDocumentSize ||
      envelope.length !== size + documentOverhead || !magic.every((byte, i) => envelope[i] === byte)) {
    throw new Error('Повреждён формат зашифрованного документа.');
  }
  return envelope.subarray(magic.length, magic.length + 12);
}
function algorithm(info, iv) {
  const context = ['dpages.team-hub/document/v1', info.id, info.projectId || null, info.filename, info.mime, info.size];
  return { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(JSON.stringify(context)), tagLength: 128 };
}
export async function sealDocument(key, info, plain) {
  if (plain.byteLength !== info.size || info.size < 1 || info.size > maxDocumentSize || !validDocumentId.test(info.id)) {
    throw new Error(info.size > maxDocumentSize ? documentSizeError : 'Проверьте выбранный файл.');
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt(algorithm(info, iv), key, plain));
  const envelope = new Uint8Array(plain.byteLength + documentOverhead);
  envelope.set(magic);
  envelope.set(iv, magic.length);
  envelope.set(encrypted, magic.length + iv.length);
  return envelope;
}
export async function unsealDocument(key, info, envelope) {
  try {
    const iv = documentIV(envelope, info.size);
    return new Uint8Array(await crypto.subtle.decrypt(algorithm(info, iv), key, envelope.subarray(magic.length + iv.length)));
  } catch {
    throw new Error('Не удалось расшифровать файл. Проверьте мастер-фразу и целостность документа.');
  }
}
export function encodeEnvelope(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  // Older engines: encode whole Base64 triplets without building a second full binary string.
  const chunk = 3 * 2048;
  let encoded = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  }
  return encoded;
}
