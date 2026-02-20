import { posix } from 'path';

export function validateUrl(input) {
  try {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new Error('URL must use http or https protocol');
    }
    return url.href.replace(/\/$/, '');
  } catch (err) {
    if (err.code === 'ERR_INVALID_URL') {
      throw new Error(`Invalid URL: "${input}"`);
    }
    throw err;
  }
}

export function normalizeUrl(urlString) {
  try {
    const url = new URL(urlString);
    url.hash = '';
    url.search = '';
    return url.href.replace(/\/$/, '');
  } catch {
    return urlString;
  }
}

export function isSameOrigin(urlString, baseUrl) {
  try {
    const url = new URL(urlString, baseUrl);
    const base = new URL(baseUrl);
    return url.origin === base.origin;
  } catch {
    return false;
  }
}

export function urlToFilePath(urlString, baseUrl) {
  const url = new URL(urlString);
  const base = new URL(baseUrl);
  let pathname = url.pathname;

  // Remove trailing slash
  pathname = pathname.replace(/\/$/, '');

  // Root becomes index.html
  if (!pathname || pathname === '/') {
    return 'index.html';
  }

  // Remove leading slash and return as dir/index.html
  const segments = pathname.replace(/^\//, '').split('/');
  return posix.join(...segments, 'index.html');
}

export function getRelativeDepth(filePath) {
  const segments = filePath.split('/').filter(Boolean);
  // Subtract 1 for the filename itself (index.html)
  const depth = segments.length - 1;
  if (depth <= 0) return '.';
  return Array(depth).fill('..').join('/');
}

export function getAssetFilename(urlString) {
  try {
    const url = new URL(urlString);
    const pathname = url.pathname;
    const filename = pathname.split('/').pop() || 'asset';
    // Create a short hash from the full URL for uniqueness
    const hash = simpleHash(urlString);
    return `${hash}-${filename}`;
  } catch {
    return `${simpleHash(urlString)}-asset`;
  }
}

export function getAssetDir(urlString) {
  const ext = getExtension(urlString).toLowerCase();
  const fontExts = ['.woff2', '.woff', '.ttf', '.otf', '.eot'];
  const cssExts = ['.css'];
  if (fontExts.includes(ext)) return 'assets/fonts';
  if (cssExts.includes(ext)) return 'assets/css';
  return 'assets/images';
}

function getExtension(urlString) {
  try {
    const pathname = new URL(urlString).pathname;
    const match = pathname.match(/\.[a-zA-Z0-9]+$/);
    return match ? match[0] : '';
  } catch {
    return '';
  }
}

function simpleHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  return Math.abs(hash).toString(36).slice(0, 8).padStart(8, '0');
}
