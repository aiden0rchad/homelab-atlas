import { isUploadReference } from './uploads.js';

export const CUSTOM_LOGO_LIMITS = {
  count: 32,
  uploadBytes: 2_000_000,
  sourceSide: 4096,
  sourcePixels: 16_000_000,
  storedSide: 512,
  dataUrlChars: 200_000,
  svgDataUrlChars: 400_000,
  totalDataUrlChars: 1_200_000,
};

const ID_RE = /^custom-[a-zA-Z0-9][a-zA-Z0-9_-]{0,56}$/;
const DATA_RE = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
const SVG_DATA_RE = /^data:image\/svg\+xml;base64,([A-Za-z0-9+/]+={0,2})$/;
const EMBEDDED_RASTER_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
export const PNG_INFLATED_LIMIT = 2_200_000;

const fail = message => { throw new Error(message); };

function decodedLength(base64) {
  return Math.floor(base64.length * 3 / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
}

function parsePng(dataUrl, collectImageData = false) {
  if (typeof dataUrl !== 'string' || dataUrl.length > CUSTOM_LOGO_LIMITS.dataUrlChars) fail('Custom logo PNG is too large.');
  const match = DATA_RE.exec(dataUrl);
  if (!match || match[1].length % 4) fail('Custom logo must be a canonical PNG data URL.');
  const base64 = match[1];
  const length = decodedLength(base64);
  if (length < 45 || length > 150_000) fail('Custom logo PNG has invalid data.');
  let binary;
  try { binary = atob(base64); } catch { fail('Custom logo PNG has invalid base64 data.'); }
  if (binary.length !== length || btoa(binary) !== base64) fail('Custom logo PNG is not canonically encoded.');
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (!PNG_SIGNATURE.every((value, index) => bytes[index] === value)) fail('Custom logo has an invalid PNG signature.');
  const view = new DataView(bytes.buffer);
  let offset = 8;
  let width;
  let height;
  let hasImageData = false;
  let ended = false;
  const imageData = [];
  while (offset + 12 <= bytes.length) {
    const size = view.getUint32(offset);
    const end = offset + 12 + size;
    if (end > bytes.length) fail('Custom logo PNG is truncated.');
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (offset === 8 && (type !== 'IHDR' || size !== 13)) fail('Custom logo PNG has an invalid header.');
    if (type === 'IHDR') {
      if (width !== undefined) fail('Custom logo PNG has duplicate headers.');
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      if (!width || !height || width > CUSTOM_LOGO_LIMITS.storedSide || height > CUSTOM_LOGO_LIMITS.storedSide) fail('Custom logo PNG dimensions exceed 512px.');
    }
    if (type === 'IDAT') {
      hasImageData = true;
      if (collectImageData) imageData.push(bytes.subarray(offset + 8, offset + 8 + size));
    }
    offset = end;
    if (type === 'IEND') {
      if (size || offset !== bytes.length) fail('Custom logo PNG has an invalid terminator.');
      ended = true;
      break;
    }
  }
  if (!ended || width === undefined || !hasImageData) fail('Custom logo PNG is incomplete.');
  return { info: { width, height, bytes: length }, imageData };
}

export function pngInfo(dataUrl) {
  return parsePng(dataUrl).info;
}

const isUploadedLogo = value => ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.ico'].some(extension => isUploadReference(value, extension));

export function svgLogoDataUrlIsSafe(value) {
  if (typeof value !== 'string' || value.length > CUSTOM_LOGO_LIMITS.svgDataUrlChars) return false;
  const match = SVG_DATA_RE.exec(value);
  if (!match) return false;
  let text;
  try { text = atob(match[1]); } catch { return false; }
  if (!/^\s*<svg[\s>]/i.test(stripSafeSvgDoctype(text)) || svgTextHasUnsafeContent(text)) return false;
  const href = /(?:href|xlink:href)\s*=\s*["']([^"']*)["']/gi;
  let attribute;
  while ((attribute = href.exec(text))) {
    const target = attribute[1].trim();
    if (!target || target.startsWith('#') || EMBEDDED_RASTER_RE.test(target)) continue;
    return false;
  }
  return true;
}

export function validateCustomLogo(logo) {
  if (!logo || typeof logo !== 'object' || Array.isArray(logo) || Object.keys(logo).sort().join(',') !== 'background,dataUrl,id,label') fail('Custom logo has an invalid structure.');
  if (typeof logo.id !== 'string' || !ID_RE.test(logo.id) || logo.id.length > 64) fail('Custom logo has an invalid ID.');
  if (typeof logo.label !== 'string' || !logo.label.trim() || logo.label !== logo.label.trim() || logo.label.length > 120) fail('Custom logo name must be trimmed text under 121 characters.');
  if (!['none', 'light', 'dark'].includes(logo.background)) fail('Custom logo background is invalid.');
  if (isUploadedLogo(logo.dataUrl)) return true;
  if (svgLogoDataUrlIsSafe(logo.dataUrl)) return true;
  pngInfo(logo.dataUrl);
  return true;
}

export function validateCustomLogos(logos, usedIds = new Set()) {
  if (!Array.isArray(logos) || logos.length > CUSTOM_LOGO_LIMITS.count) fail('Project contains too many custom logos.');
  if (logos.reduce((total, logo) => total + (typeof logo?.dataUrl === 'string' && !isUploadedLogo(logo.dataUrl) ? logo.dataUrl.length : 0), 0) > CUSTOM_LOGO_LIMITS.totalDataUrlChars) fail('Custom logo data exceeds the project limit.');
  const ids = new Set(usedIds);
  const customIds = new Set();
  for (const logo of logos) {
    if (typeof logo?.id === 'string' && ids.has(logo.id)) fail(`Custom logo ID collides with another ID: ${logo.id}.`);
    ids.add(logo.id);
    customIds.add(logo.id);
  }
  logos.forEach(validateCustomLogo);
  return customIds;
}

export async function verifyPngImageData(dataUrl) {
  const { imageData } = parsePng(dataUrl, true);
  if (typeof DecompressionStream !== 'function') throw new Error('Custom logos require a current browser with native PNG decompression support.');
  let reader;
  try {
    reader = new Blob(imageData).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    let inflated = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      inflated += value.byteLength;
      if (inflated > PNG_INFLATED_LIMIT) {
        await reader.cancel();
        throw new Error('Custom logo PNG image data exceeds the decoded size limit.');
      }
    }
    if (!inflated) throw new Error('Custom logo PNG image data is empty.');
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Custom logo')) throw error;
    throw new Error('Custom logo PNG image data is invalid or truncated.');
  } finally {
    reader?.releaseLock();
  }
}

async function verifyNativeImageDecode(logo) {
  const image = new Image();
  try {
    if (typeof image.decode === 'function') {
      image.src = logo.dataUrl;
      await image.decode();
    } else {
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = logo.dataUrl;
      });
    }
    if (!image.naturalWidth || !image.naturalHeight) throw new Error();
  } catch {
    throw new Error(`Custom logo cannot be decoded: ${logo.label}.`);
  }
}

export async function verifyCustomLogoDecodes(logos) {
  await Promise.all(logos.filter(logo => !isUploadedLogo(logo.dataUrl)).map(async logo => {
    if (typeof logo.dataUrl === 'string' && logo.dataUrl.startsWith('data:image/svg+xml;base64,')) {
      await verifyNativeImageDecode(logo);
      return;
    }
    await verifyPngImageData(logo.dataUrl);
    await verifyNativeImageDecode(logo);
  }));
}

export function hasExternalSvgUrl(value) {
  const url = /url\(\s*(?:(['"])(.*?)\1|([^'"]*?))\s*\)/gi;
  let match;
  let remainder = value;
  while ((match = url.exec(value))) {
    if (!(match[2] ?? match[3]).trim().startsWith('#')) return true;
    remainder = remainder.replace(match[0], '');
  }
  return /url\s*\(/i.test(remainder);
}

const SAFE_SVG_DOCTYPE = /^\s*(?:<\?xml[^>]*\?>\s*)?<!DOCTYPE\s+svg\s+PUBLIC\s+"-\/\/W3C\/\/DTD SVG 1\.1\/\/EN"\s+"http:\/\/www\.w3\.org\/Graphics\/SVG\/1\.1\/DTD\/svg11\.dtd"\s*>/i;

export function stripSafeSvgDoctype(text) {
  return String(text).replace(SAFE_SVG_DOCTYPE, '');
}

export const svgTextHasUnsafeContent = text => /<!DOCTYPE|<!ENTITY|<script\b|\son[a-z]+\s*=|<foreignObject\b|<(?:animate|animateMotion|animateTransform|set)\b|<\?xml-stylesheet|@import/i.test(stripSafeSvgDoctype(text)) || hasExternalSvgUrl(text);

