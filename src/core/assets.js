import { join } from 'path';
import pLimit from 'p-limit';
import { writeFile, ensureDir } from '../utils/fs.js';
import { retry } from '../utils/retry.js';
import { DEFAULTS } from '../constants.js';

/**
 * Download all discovered assets concurrently.
 * @param {Map} assetMap - url -> { filename, dir }
 * @param {string} outputDir - root output directory
 * @param {object} logger
 * @returns {{ downloaded: number, failed: number }}
 */
export async function downloadAssets(assetMap, outputDir, logger) {
  const limit = pLimit(DEFAULTS.assetConcurrency);
  let downloaded = 0;
  let failed = 0;

  const tasks = [...assetMap.entries()].map(([url, { filename, dir }]) =>
    limit(async () => {
      try {
        const buffer = await retry(
          () => fetchAsset(url),
          { retries: DEFAULTS.retries, label: filename }
        );

        const assetDir = join(outputDir, dir);
        await ensureDir(assetDir);
        await writeFile(join(assetDir, filename), buffer);
        downloaded++;
        logger.debug(`Downloaded: ${filename}`);
      } catch (err) {
        failed++;
        logger.warn(`Failed to download asset: ${url} — ${err.message}`);
      }
    })
  );

  await Promise.all(tasks);
  return { downloaded, failed };
}

async function fetchAsset(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(DEFAULTS.assetTimeout),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}
