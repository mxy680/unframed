import * as cheerio from 'cheerio';
import { FRAMER_SELECTORS } from '../constants.js';
import { getAssetFilename, getAssetDir } from '../utils/url.js';
import { generateAnimationCode } from './animations.js';

/**
 * Clean rendered HTML with Cheerio pipeline.
 * Returns cleaned HTML and a map of discovered asset URLs.
 */
export function cleanHtml(html, pageUrl, baseUrl, animData = null) {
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

  // 3a. Mark FAQ accordion elements with data-uf-* before stripping data-framer-*
  markFaqElements($);

  // 3b. Strip data-framer-* and data-redirect-timezone attributes
  // (data-uf-* attributes are already stamped on the live DOM by captureAnimations)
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

  // 6. Ensure SVG sprite container stays hidden (icons reference it via <use>)
  const $svgTemplates = $('#svg-templates');
  if ($svgTemplates.length) {
    $svgTemplates.attr('style', 'position:absolute;overflow:hidden;width:0;height:0;z-index:0;contain:strict');
    $svgTemplates.attr('aria-hidden', 'true');
  }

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

  // 9. Inject FAQ accordion script and animation code (if needed)
  injectInteractivityScript($, animData);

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

function markFaqElements($) {
  // Framer expanded FAQ items have data-framer-name="Open"
  // Structure: Open > wrapper(pm3del) > [header-row(retxf7), answer-row(1lvqxd3)]
  $('[data-framer-name="Open"]').each((_, el) => {
    const $item = $(el);
    $item.attr('data-uf-faq-item', '');

    // The first wrapper child contains header + answer as siblings
    const $outerWrapper = $item.children().first();
    if ($outerWrapper.children().length >= 2) {
      $outerWrapper.children().eq(0).attr('data-uf-faq-header', '');
      $outerWrapper.children().eq(1).attr('data-uf-faq-answer', '');
    }

    // Mark the arrow for rotation
    $item.find('[data-framer-name="arrow"]').attr('data-uf-faq-arrow', '');
  });
}

function injectInteractivityScript($, animData) {
  const hasFaq = $('[data-uf-faq-item]').length > 0;
  const hasAnimations = animData &&
    (animData.hovers.length > 0 || animData.appears.length > 0 ||
     animData.scrolls.length > 0 || animData.marquees.length > 0);

  if (!hasFaq && !hasAnimations) return;

  // Inject animation CSS
  if (hasAnimations) {
    const { css, script: animScript } = generateAnimationCode(animData);
    if (css) {
      $('head').append(`<style>${css}</style>`);
    }
    if (animScript) {
      $('body').append(`<script>${animScript}</script>`);
    }
  }

  // Inject FAQ accordion with CSS transitions (max-height + opacity)
  if (hasFaq) {
    const faqCss = `
<style>
[data-uf-faq-answer] { max-height: 0; overflow: hidden; transition: max-height 0.3s ease, opacity 0.3s ease; opacity: 0; }
[data-uf-faq-answer].uf-faq-open { opacity: 1; }
[data-uf-faq-arrow] { transition: transform 0.3s ease; }
</style>`;
    $('head').append(faqCss);

    const script = `
<script>
(function() {
  /* Accordion toggle for FAQ components — CSS transition version */
  document.querySelectorAll('[data-uf-faq-item]').forEach(function(item) {
    var answer = item.querySelector('[data-uf-faq-answer]');
    if (!answer) return;
    var expanded = false;
    var arrow = item.querySelector('[data-uf-faq-arrow]');
    item.style.cursor = 'pointer';
    item.addEventListener('click', function() {
      expanded = !expanded;
      if (expanded) {
        answer.style.maxHeight = answer.scrollHeight + 'px';
        answer.classList.add('uf-faq-open');
      } else {
        answer.style.maxHeight = '0';
        answer.classList.remove('uf-faq-open');
      }
      if (arrow) arrow.style.transform = expanded ? 'rotate(90deg)' : '';
    });
  });
})();
</script>`;
    $('body').append(script);
  }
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

