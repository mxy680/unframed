import * as cheerio from 'cheerio';
import { FRAMER_SELECTORS } from '../constants.js';
import { getAssetFilename, getAssetDir } from '../utils/url.js';

/**
 * Clean rendered HTML with Cheerio pipeline.
 * Returns cleaned HTML and a map of discovered asset URLs.
 */
export function cleanHtml(html, pageUrl, baseUrl) {
  const $ = cheerio.load(html);
  const discoveredAssets = new Map();

  // 1. Remove Framer badge and editor bar iframe
  $(FRAMER_SELECTORS.badge).remove();
  $(FRAMER_SELECTORS.editorBar).remove();

  // 2. Remove scripts (keep JSON-LD structured data)
  $('script').each((_, el) => {
    const type = $(el).attr('type');
    if (type !== 'application/ld+json') {
      $(el).remove();
    }
  });

  // 3. Strip data-framer-* and data-redirect-timezone attributes
  $('*').each((_, el) => {
    const attribs = $(el).attr();
    if (attribs) {
      for (const attr of Object.keys(attribs)) {
        if (FRAMER_SELECTORS.dataAttributes.test(attr) || attr === 'data-redirect-timezone') {
          $(el).removeAttr(attr);
        }
      }
    }
  });

  // 4. Clean head — remove modulepreload, preload scripts, Framer-specific meta
  $('link[rel="modulepreload"]').remove();
  $('link[as="script"]').remove();
  for (const selector of FRAMER_SELECTORS.framerMeta) {
    $(selector).remove();
  }

  // 4b. Remove Framer editor bar styles
  $('style').each((_, el) => {
    const css = $(el).html();
    if (css && css.includes('#__framer-editorbar')) {
      $(el).remove();
    }
  });

  // 4c. Remove Framer HTML comments
  removeFramerComments($);

  // 5. Discover assets
  // Images from src
  $('img[src]').each((_, el) => {
    const src = $(el).attr('src');
    if (src && isAssetUrl(src)) {
      collectAsset(discoveredAssets, src);
    }
  });

  // Images from srcset
  $('img[srcset], source[srcset]').each((_, el) => {
    const srcset = $(el).attr('srcset');
    if (srcset) {
      parseSrcset(srcset).forEach(src => {
        if (isAssetUrl(src)) {
          collectAsset(discoveredAssets, src);
        }
      });
    }
  });

  // Background images in inline styles
  $('[style*="url("]').each((_, el) => {
    const style = $(el).attr('style');
    if (style) {
      extractUrlsFromCss(style).forEach(src => {
        if (isAssetUrl(src)) {
          collectAsset(discoveredAssets, src);
        }
      });
    }
  });

  // Font-face and background-image URLs in <style> blocks
  $('style').each((_, el) => {
    const css = $(el).html();
    if (css) {
      extractUrlsFromCss(css).forEach(src => {
        if (isAssetUrl(src)) {
          collectAsset(discoveredAssets, src);
        }
      });
    }
  });

  // External stylesheets
  $('link[rel="stylesheet"][href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href && isAssetUrl(href)) {
      collectAsset(discoveredAssets, href);
    }
  });

  // OG and Twitter images
  $('meta[property="og:image"], meta[name="twitter:image"]').each((_, el) => {
    const content = $(el).attr('content');
    if (content && isAssetUrl(content)) {
      collectAsset(discoveredAssets, content);
    }
  });

  // Favicons and apple-touch-icon
  $('link[rel="icon"][href], link[rel="apple-touch-icon"][href], link[rel="shortcut icon"][href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href && isAssetUrl(href)) {
      collectAsset(discoveredAssets, href);
    }
  });

  // 6. Consolidate repeated inline styles
  consolidateStyles($);

  // 7. Clean empty wrappers (divs with no content, no attributes)
  $('div').each((_, el) => {
    const $el = $(el);
    if (
      $el.children().length === 0 &&
      $el.text().trim() === '' &&
      Object.keys($el.attr() || {}).length === 0
    ) {
      $el.remove();
    }
  });

  // 8. Ensure viewport meta
  if ($('meta[name="viewport"]').length === 0) {
    $('head').prepend('<meta name="viewport" content="width=device-width, initial-scale=1">');
  }

  return {
    cleanedHtml: $.html(),
    discoveredAssets,
  };
}

function isAssetUrl(url) {
  if (!url || url.startsWith('data:') || url.startsWith('blob:')) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

function collectAsset(map, url) {
  if (map.has(url)) return;
  const filename = getAssetFilename(url);
  const dir = getAssetDir(url);
  map.set(url, { filename, dir });
}

function parseSrcset(srcset) {
  return srcset
    .split(',')
    .map(entry => entry.trim().split(/\s+/)[0])
    .filter(Boolean);
}

function extractUrlsFromCss(css) {
  const urls = [];
  const regex = /url\(\s*['"]?([^'")]+)['"]?\s*\)/g;
  let match;
  while ((match = regex.exec(css)) !== null) {
    urls.push(match[1]);
  }
  return urls;
}

function removeFramerComments($) {
  // Cheerio exposes comment nodes as type 'comment'
  const root = $.root();
  root.find('*').contents().filter(function () {
    return this.type === 'comment';
  }).each((_, node) => {
    const text = node.data || '';
    if (/framer|Published\s/i.test(text)) {
      $(node).remove();
    }
  });
  // Also check top-level comments (direct children of root)
  root.contents().filter(function () {
    return this.type === 'comment';
  }).each((_, node) => {
    const text = node.data || '';
    if (/framer|Published\s/i.test(text)) {
      $(node).remove();
    }
  });
}

function consolidateStyles($) {
  const styleCount = new Map();

  $('[style]').each((_, el) => {
    const style = $(el).attr('style');
    if (style) {
      const count = styleCount.get(style) || 0;
      styleCount.set(style, count + 1);
    }
  });

  const repeatedStyles = new Map();
  let classIndex = 0;
  for (const [style, count] of styleCount) {
    if (count >= 3) {
      repeatedStyles.set(style, `uf-s${classIndex++}`);
    }
  }

  if (repeatedStyles.size === 0) return;

  let css = '\n';
  for (const [style, className] of repeatedStyles) {
    css += `.${className} { ${style} }\n`;
  }

  $('head').append(`<style>${css}</style>`);

  $('[style]').each((_, el) => {
    const style = $(el).attr('style');
    const className = repeatedStyles.get(style);
    if (className) {
      $(el).removeAttr('style');
      const existing = $(el).attr('class') || '';
      $(el).attr('class', (existing ? existing + ' ' : '') + className);
    }
  });
}
