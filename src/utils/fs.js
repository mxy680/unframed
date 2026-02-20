import { mkdir, writeFile as fsWriteFile } from 'fs/promises';
import { dirname } from 'path';

export async function ensureDir(dirPath) {
  await mkdir(dirPath, { recursive: true });
}

export async function writeFile(filePath, content) {
  await ensureDir(dirname(filePath));
  await fsWriteFile(filePath, content, typeof content === 'string' ? 'utf-8' : undefined);
}
