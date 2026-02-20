import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8'));

export const VERSION = pkg.version;

export const DEFAULTS = {
  output: './unframed-output',
  concurrency: 3,
  timeout: 120_000,
  viewport: { width: 1440, height: 1024 },
};
