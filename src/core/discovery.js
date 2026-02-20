import { XMLParser } from 'fast-xml-parser';
import { normalizeUrl, isSameOrigin } from '../utils/url.js';

/**
 * Discover all pages on a Framer site.
 * Tier 1: Parse /sitemap.xml
 * Tier 2: Crawl links from the homepage
 * Tier 3: Fall back to the single URL
 */
export async function discoverPages(baseUrl, page, logger) {
  // Tier 1: Try sitemap.xml
  const sitemapUrls = await fetchSitemap(baseUrl, logger);
  if (sitemapUrls.length > 0) {
    logger.success(`Found ${sitemapUrls.length} pages from sitemap.xml`);
    return sitemapUrls;
  }

  // Tier 2: Crawl links from homepage
  logger.debug('No sitemap found, crawling homepage for links...');
  const crawledUrls = await crawlLinks(baseUrl, page, logger);
  if (crawledUrls.length > 1) {
    logger.success(`Found ${crawledUrls.length} pages from link crawling`);
    return crawledUrls;
  }

  // Tier 3: Single page
  logger.info('Using single page mode (no sitemap or links found)');
  return [baseUrl];
}

async function fetchSitemap(baseUrl, logger) {
  const sitemapUrl = `${baseUrl}/sitemap.xml`;
  logger.debug(`Fetching sitemap: ${sitemapUrl}`);

  try {
    const response = await fetch(sitemapUrl, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return [];

    const xml = await response.text();
    const parser = new XMLParser();
    const result = parser.parse(xml);

    const urlset = result?.urlset?.url;
    if (!urlset) return [];

    const urls = Array.isArray(urlset) ? urlset : [urlset];
    const base = new URL(baseUrl);
    return urls
      .map(entry => entry.loc)
      .filter(Boolean)
      .map(loc => {
        // Remap sitemap URLs to the user-provided base URL
        // (Framer sitemaps often use the underlying framer.app domain)
        try {
          const parsed = new URL(loc);
          if (parsed.origin !== base.origin) {
            return `${base.origin}${parsed.pathname}`;
          }
          return loc;
        } catch {
          return loc;
        }
      })
      .map(normalizeUrl);
  } catch (err) {
    logger.debug(`Sitemap fetch failed: ${err.message}`);
    return [];
  }
}

async function crawlLinks(baseUrl, page, logger) {
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle2', timeout: 30_000 });

    const hrefs = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('a[href]'))
        .map(a => a.href);
    });

    const urls = new Set([baseUrl]);
    for (const href of hrefs) {
      const normalized = normalizeUrl(href);
      if (isSameOrigin(normalized, baseUrl)) {
        urls.add(normalized);
      }
    }

    return [...urls];
  } catch (err) {
    logger.debug(`Link crawling failed: ${err.message}`);
    return [baseUrl];
  }
}
