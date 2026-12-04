export const SCREENSHOT_MAX_BYTES = 6 * 1024 * 1024;
export const CAPTURE_MAX_BYTES = 64 * 1024 * 1024;
export const SCREENSHOT_MAX_WIDTH = 1600;
const DATA_URL = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/;
const DRIVE_FILE_URL = /^https:\/\/drive\.google\.com\/file\/d\/([\w-]+)\/view$/;

function bodies(annotation) {
  const body = annotation?.body;
  return Array.isArray(body) ? body : body ? [body] : [];
}

export function noteText(annotation) {
  return bodies(annotation).find((b) => b?.type === 'TextualBody')?.value || '';
}

export function screenshotFileIds(annotation) {
  return bodies(annotation)
    .filter((b) => b?.type === 'Image')
    .map((b) => DRIVE_FILE_URL.exec(b.id || '')?.[1])
    .filter(Boolean);
}

export function screenshotSources(annotation) {
  const maxChars = Math.ceil(SCREENSHOT_MAX_BYTES * 4 / 3) + 64;
  return bodies(annotation).filter((body) => body?.type === 'Image').map((body) => {
    const fileId = DRIVE_FILE_URL.exec(body.id || '')?.[1];
    if (fileId) return fileId;
    return typeof body.id === 'string' && body.id.length <= maxChars && DATA_URL.test(body.id) ? body.id : null;
  }).filter(Boolean);
}

export function imageBody(fileId, width, height) {
  return { type: 'Image', id: `https://drive.google.com/file/d/${fileId}/view`, format: 'image/jpeg', width, height };
}

export function dataUrlToBlob(dataUrl, maxBytes = SCREENSHOT_MAX_BYTES) {
  const maxChars = Math.ceil((maxBytes * 4) / 3) + 64;
  const match = typeof dataUrl === 'string' && dataUrl.length <= maxChars ? DATA_URL.exec(dataUrl) : null;
  if (!match) throw new Error('Invalid image data');
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: match[1] });
}

export async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(binary)}`;
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Maps a CSS-pixel rect in the viewport onto the captured bitmap (which is in device pixels).
export function cropBox(rect, viewport, image, maxWidth = SCREENSHOT_MAX_WIDTH) {
  const numbers = [rect?.x, rect?.y, rect?.width, rect?.height, viewport?.width, image?.width, image?.height];
  if (!numbers.every(Number.isFinite) || viewport.width <= 0) return null;
  const scale = image.width / viewport.width;
  const x0 = clamp(Math.round(rect.x * scale), 0, image.width);
  const y0 = clamp(Math.round(rect.y * scale), 0, image.height);
  const x1 = clamp(Math.round((rect.x + rect.width) * scale), 0, image.width);
  const y1 = clamp(Math.round((rect.y + rect.height) * scale), 0, image.height);
  const sw = x1 - x0;
  const sh = y1 - y0;
  if (sw < 8 || sh < 8) return null;
  const out = Math.min(1, maxWidth / sw);
  return { sx: x0, sy: y0, sw, sh, dw: Math.round(sw * out), dh: Math.max(1, Math.round(sh * out)) };
}
