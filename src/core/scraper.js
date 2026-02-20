import puppeteer from 'puppeteer';
import pLimit from 'p-limit';
import { resolve, join } from 'path';
import { discoverPages } from './discovery.js';
import { rewriteHtml } from './rewriter.js';
import { urlToFilePath } from '../utils/url.js';
import { writeFile, ensureDir } from '../utils/fs.js';

export async function scrape(options) {
  const {
    url,
    output,
    concurrency,
    timeout,
    singlePage,
    viewport,
    logger,
  } = options;

  const outputDir = resolve(output);
  await ensureDir(outputDir);

  const spinner = logger.spinner('Launching browser...');
  let browser;

  const stats = { pages: 0, totalPages: 0, warnings: 0 };

  try {
    browser = await puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-web-security',
        '--disable-features=VizDisplayCompositor',
      ],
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

    // Build filename mapping: pathname -> local filename
    const siteOrigin = new URL(url).origin;
    const pathToFilename = new Map();
    for (const u of pageUrls) {
      const { pathname } = new URL(u);
      pathToFilename.set(pathname, urlToFilePath(u, url));
    }

    // Render pages concurrently
    const limit = pLimit(concurrency);
    const renderSpinner = logger.spinner(`Rendering 0/${pageUrls.length} pages...`);
    let rendered = 0;

    await Promise.all(
      pageUrls.map(pageUrl =>
        limit(async () => {
          try {
            const page = await browser.newPage();

            await page.setViewport({
              width: viewport.width,
              height: viewport.height,
              deviceScaleFactor: 1,
            });

            await page.goto(pageUrl, {
              waitUntil: 'networkidle0',
              timeout,
            });

            // Give Framer time to settle animations/lazy code
            await new Promise(resolve => setTimeout(resolve, 1000));

            // Grab the full rendered DOM as-is
            const html = await page.evaluate(
              () => document.documentElement.outerHTML
            );

            await page.close();

            // Minimal rewrite: strip badge, rewrite links
            const rewritten = rewriteHtml(html, siteOrigin, pathToFilename);

            // Write HTML
            const relativePath = urlToFilePath(pageUrl, url);
            const outputPath = join(outputDir, relativePath);
            await writeFile(outputPath, '<!DOCTYPE html>\n<html ' + rewritten.slice(rewritten.indexOf('<html') + 5));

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

    // Summary
    console.log('');
    logger.success(
      `Done! ${stats.pages} of ${stats.totalPages} pages converted. ` +
      `${stats.warnings} warning(s).`
    );
    logger.info(`Output: ${outputDir}`);
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}
