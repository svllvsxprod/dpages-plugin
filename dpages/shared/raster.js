// Only raster formats can be displayed inline. Names and client MIME types
// are hints for the picker, never authority for serving an uploaded file.
export function rasterType(bytes) {
  const header = String.fromCharCode(...bytes.subarray(0, 16));
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (header.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^GIF8[79]a/.test(header)) return 'image/gif';
  if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return 'image/webp';
  if (/^ftypavi[fs]/.test(header.slice(4))) return 'image/avif';
  return null;
}
