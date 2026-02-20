import { readFile, writeFile } from 'fs/promises';
import * as cheerio from 'cheerio';
import { posix } from 'path';
import { getRelativeDepth, isSameOrigin, urlToFilePath } from '../utils/url.js';

/**
 * Rewrite all URLs in generated HTML files to point to local assets.
 * @param {Array} writtenFiles - [{ relativePath, outputPath }]
 * @param {Map} assetMap - url -> { filename, dir }
 * @param {string} baseUrl - the original site URL
 */
export async function rewriteAllUrls(writtenFiles, assetMap, baseUrl) {
  for (const { relativePath, outputPath } of writtenFiles) {
    const html = await readFile(outputPath, 'utf-8');
    const rewritten = rewriteHtml(html, relativePath, assetMap, baseUrl);
    await writeFile(outputPath, rewritten, 'utf-8');
  }
}

function rewriteHtml(html, relativePath, assetMap, baseUrl) {
  const $ = cheerio.load(html);
  const prefix = getRelativeDepth(relativePath);

  // Rewrite img src
  $('img[src]').each((_, el) => {
    const src = $(el).attr('src');
    const localPath = resolveAssetPath(src, assetMap, prefix);
    if (localPath) $(el).attr('src', localPath);
  });

  // Rewrite img/source srcset
  $('img[srcset], source[srcset]').each((_, el) => {
    const srcset = $(el).attr('srcset');
    if (srcset) {
      const rewritten = rewriteSrcset(srcset, assetMap, prefix);
      $(el).attr('srcset', rewritten);
    }
  });

  // Rewrite stylesheet hrefs
  $('link[rel="stylesheet"][href]').each((_, el) => {
    const href = $(el).attr('href');
    const localPath = resolveAssetPath(href, assetMap, prefix);
    if (localPath) $(el).attr('href', localPath);
  });

  // Rewrite inline style url() references
  $('[style*="url("]').each((_, el) => {
    const style = $(el).attr('style');
    if (style) {
      $(el).attr('style', rewriteCssUrls(style, assetMap, prefix));
    }
  });

  // Rewrite <style> block url() references
  $('style').each((_, el) => {
    const css = $(el).html();
    if (css) {
      $(el).html(rewriteCssUrls(css, assetMap, prefix));
    }
  });

  // Rewrite OG/Twitter meta image URLs
  $('meta[property="og:image"], meta[name="twitter:image"]').each((_, el) => {
    const content = $(el).attr('content');
    const localPath = resolveAssetPath(content, assetMap, prefix);
    if (localPath) $(el).attr('content', localPath);
  });

  // Rewrite favicon/icon hrefs
  $('link[rel="icon"][href], link[rel="apple-touch-icon"][href], link[rel="shortcut icon"][href]').each((_, el) => {
    const href = $(el).attr('href');
    const localPath = resolveAssetPath(href, assetMap, prefix);
    if (localPath) $(el).attr('href', localPath);
  });

  // Rewrite internal links to static paths (preserve hash fragments)
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href || !isSameOrigin(href, baseUrl)) return;
    try {
      const parsed = new URL(href, baseUrl);
      const hash = parsed.hash || '';
      // Strip hash before computing file path
      parsed.hash = '';
      const cleanUrl = parsed.href.replace(/\/$/, '');
      const baseClean = baseUrl.replace(/\/$/, '');
      // Same-page hash link — keep as just the hash
      if (cleanUrl === baseClean || cleanUrl === new URL(baseUrl).origin) {
        if (hash) {
          $(el).attr('href', hash);
          return;
        }
      }
      const targetPath = urlToFilePath(cleanUrl, baseUrl);
      $(el).attr('href', `${prefix}/${targetPath}${hash}`);
    } catch {
      // Leave as-is if we can't parse
    }
  });

  return $.html();
}

function resolveAssetPath(url, assetMap, prefix) {
  if (!url) return null;
  const asset = assetMap.get(url);
  if (!asset) return null;
  return `${prefix}/${posix.join(asset.dir, asset.filename)}`;
}

function rewriteSrcset(srcset, assetMap, prefix) {
  return srcset
    .split(',')
    .map(entry => {
      const parts = entry.trim().split(/\s+/);
      const url = parts[0];
      const localPath = resolveAssetPath(url, assetMap, prefix);
      if (localPath) {
        parts[0] = localPath;
      }
      return parts.join(' ');
    })
    .join(', ');
}

function rewriteCssUrls(css, assetMap, prefix) {
  return css.replace(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g, (match, url) => {
    const localPath = resolveAssetPath(url, assetMap, prefix);
    if (localPath) {
      return `url('${localPath}')`;
    }
    return match;
  });
}
