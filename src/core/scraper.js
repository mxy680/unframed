import puppeteer from 'puppeteer';
import pLimit from 'p-limit';
import { resolve, join } from 'path';
import { discoverPages } from './discovery.js';
import { renderPage } from './renderer.js';
import { cleanHtml } from './cleaner.js';
import { setupAnimationCapture, captureAnimations } from './animations.js';
import { downloadAssets } from './assets.js';
import { rewriteAllUrls } from './rewriter.js';
import { urlToFilePath } from '../utils/url.js';
import { writeFile, ensureDir } from '../utils/fs.js';
import { DEFAULTS } from '../constants.js';

export async function scrape(options) {
  const {
    url,
    output,
    concurrency,
    timeout,
    assets: downloadAssetsFlag,
    singlePage,
    noAnimations,
    viewport,
    logger,
  } = options;

  const outputDir = resolve(output);
  await ensureDir(outputDir);

  const spinner = logger.spinner('Launching browser...');
  let browser;

  const stats = { pages: 0, totalPages: 0, assets: 0, warnings: 0 };

  try {
    browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    spinner.text = 'Discovering pages...';

    let pageUrls;
    if (singlePage) {
      pageUrls = [url];
    } else {
      const discoveryPage = await browser.newPage();
      pageUrls = await discoverPages(url, discoveryPage, logger);
      await discoveryPage.close();
    }

    stats.totalPages = pageUrls.length;
    spinner.succeed(`Discovered ${pageUrls.length} page(s)`);

    // Render pages concurrently
    const limit = pLimit(concurrency);
    const assetMap = new Map(); // url -> { dir, filename }
    const writtenFiles = []; // { filePath, outputPath }

    const renderSpinner = logger.spinner(`Rendering 0/${pageUrls.length} pages...`);
    let rendered = 0;

    await Promise.all(
      pageUrls.map(pageUrl =>
        limit(async () => {
          try {
            const page = await browser.newPage();
            const wantAnimations = !noAnimations;

            if (wantAnimations) {
              await setupAnimationCapture(page);
            }

            // renderPage scrolls slowly when capturing animations so
            // entrance animations have time to trigger and settle.
            await renderPage(page, pageUrl, {
              viewport, timeout, logger,
              captureAnimations: wantAnimations,
            });

            // captureAnimations stamps data-uf-* attributes on the live DOM,
            // so page.content() must come AFTER to capture them in the HTML.
            let animData = null;
            if (wantAnimations) {
              animData = await captureAnimations(page, logger);
            }

            const html = await page.content();
            await page.close();

            const { cleanedHtml, discoveredAssets } = cleanHtml(html, pageUrl, url, animData);

            // Collect assets
            for (const [assetUrl, assetInfo] of discoveredAssets) {
              if (!assetMap.has(assetUrl)) {
                assetMap.set(assetUrl, assetInfo);
              }
            }

            // Write HTML
            const relativePath = urlToFilePath(pageUrl, url);
            const outputPath = join(outputDir, relativePath);
            await writeFile(outputPath, cleanedHtml);
            writtenFiles.push({ relativePath, outputPath });

            stats.pages++;
            rendered++;
            renderSpinner.text = `Rendering ${rendered}/${pageUrls.length} pages...`;
          } catch (err) {
            stats.warnings++;
            logger.warn(`Failed to render ${pageUrl}: ${err.message}`);
          }
        })
      )
    );

    renderSpinner.succeed(`Rendered ${stats.pages}/${stats.totalPages} pages`);

    // Download assets
    if (downloadAssetsFlag && assetMap.size > 0) {
      const assetSpinner = logger.spinner(`Downloading ${assetMap.size} assets...`);
      const downloadResult = await downloadAssets(assetMap, outputDir, logger);
      stats.assets = downloadResult.downloaded;
      stats.warnings += downloadResult.failed;
      assetSpinner.succeed(`Downloaded ${stats.assets}/${assetMap.size} assets`);
    }

    // Rewrite URLs in all HTML files
    if (downloadAssetsFlag && assetMap.size > 0) {
      const rewriteSpinner = logger.spinner('Rewriting URLs...');
      await rewriteAllUrls(writtenFiles, assetMap, url);
      rewriteSpinner.succeed('URLs rewritten to local paths');
    }

    // Summary
    console.log('');
    logger.success(
      `Done! ${stats.pages} of ${stats.totalPages} pages processed. ` +
      `${stats.assets} assets downloaded. ${stats.warnings} warning(s).`
    );
    logger.info(`Output: ${outputDir}`);
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}
