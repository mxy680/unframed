import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8'));

export const VERSION = pkg.version;

export const DEFAULTS = {
  output: './unframed-output',
  concurrency: 3,
  assetConcurrency: 10,
  timeout: 120_000,
  assetTimeout: 30_000,
  viewport: { width: 1440, height: 1024 },
  retries: 2,
};

export const FRAMER_SELECTORS = {
  badge: '#__framer-badge-container, [id*="framer-badge"]',
  editorBar: '#__framer-editorbar, iframe[id*="framer-editorbar"]',
  dataAttributes: /^data-framer-/,
  framerMeta: [
    'meta[name="framer-search-index"]',
    'meta[name="framer-search-index-fallback"]',
    'meta[name="framer-html-plugin"]',
    'meta[name="generator"][content*="Framer"]',
  ],
};

export const ASSET_DIRS = {
  images: 'assets/images',
  fonts: 'assets/fonts',
  css: 'assets/css',
};
