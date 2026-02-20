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

  // 3a. Mark interactive elements with data-uf-* before stripping data-framer-*
  markFaqElements($);
  markHeroImageWrapper($);

  // 3b. Strip data-framer-* and data-redirect-timezone attributes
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

  // 9. Inject interactivity script (accordion toggle + scroll animations)
  injectInteractivityScript($);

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

function markHeroImageWrapper($) {
  // In Framer, the hero section contains a wrapper div around the hero image
  // that has a scroll-linked 3D perspective animation. Mark it before data-framer-*
  // attributes are stripped so the interactivity script can target it.
  $('[data-framer-name="hero"], [data-framer-name="Hero"]').each((_, hero) => {
    $(hero).find('[data-framer-name="wrapper"]').each((_, wrapper) => {
      const $wrapper = $(wrapper);
      // The image wrapper contains an img but does NOT have data-framer-appear-id
      // (the text wrapper has the appear animation, the image wrapper has the scroll tilt)
      if ($wrapper.find('img').length > 0 && !$wrapper.attr('data-framer-appear-id')) {
        $wrapper.attr('data-uf-hero-image', '');
      }
    });
  });
}

function injectInteractivityScript($) {
  const hasFaq = $('[data-uf-faq-item]').length > 0;

  const script = `
<script>
(function() {
  ${hasFaq ? `/* Accordion toggle for FAQ components */
  document.querySelectorAll('[data-uf-faq-item]').forEach(function(item) {
    var answer = item.querySelector('[data-uf-faq-answer]');
    if (!answer) return;
    /* Start collapsed — display:none so flex gap doesn't add height */
    answer.style.display = 'none';
    var expanded = false;
    var arrow = item.querySelector('[data-uf-faq-arrow]');
    item.style.cursor = 'pointer';
    item.addEventListener('click', function() {
      expanded = !expanded;
      answer.style.display = expanded ? '' : 'none';
      if (arrow) arrow.style.transform = expanded ? 'rotate(90deg)' : '';
    });
  });` : ''}

  /* Button hover press effect — neo-brutalist shadow reduction + translate */
  document.querySelectorAll('a, button, [data-uf-faq-item]').forEach(function(el) {
    var s = window.getComputedStyle(el);
    var shadow = s.boxShadow;
    if (shadow && shadow !== 'none') {
      var m = shadow.match(/(-?[\\d.]+)px\\s+(-?[\\d.]+)px/);
      if (m) {
        var ox = parseFloat(m[1]);
        var oy = parseFloat(m[2]);
        if (ox !== 0 || oy !== 0) {
          var hx = Math.round(ox / 2);
          var hy = Math.round(oy / 2);
          var dx = ox - hx;
          var dy = oy - hy;
          var hoverShadow = shadow.replace(/(-?[\\d.]+)px\\s+(-?[\\d.]+)px/, hx + 'px ' + hy + 'px');
          el.style.transition = 'box-shadow 0.15s ease, transform 0.15s ease';
          el.addEventListener('mouseenter', function() {
            el.style.boxShadow = hoverShadow;
            el.style.transform = 'translate(' + dx + 'px, ' + dy + 'px)';
          });
          el.addEventListener('mouseleave', function() {
            el.style.boxShadow = shadow;
            el.style.transform = '';
          });
          return; /* Already has shadow hover, skip opacity hover */
        }
      }
    }
    /* Opacity hover for links/buttons without box-shadow */
    if (el.tagName === 'A' || el.tagName === 'BUTTON') {
      el.style.transition = (el.style.transition ? el.style.transition + ', ' : '') + 'opacity 0.15s ease';
      el.addEventListener('mouseenter', function() { el.style.opacity = '0.5'; });
      el.addEventListener('mouseleave', function() { el.style.opacity = ''; });
    }
  });

  /* Scroll-reveal animations */
  var style = document.createElement('style');
  style.textContent = '.uf-reveal { opacity: 0; transform: translateY(30px); transition: opacity 0.6s ease, transform 0.6s ease; } .uf-reveal.uf-visible { opacity: 1; transform: none; }';
  document.head.appendChild(style);
  var sections = document.querySelectorAll('[class*="framer-"] > [class*="framer-"]');
  var targets = [];
  sections.forEach(function(el) {
    var rect = el.getBoundingClientRect();
    /* Only animate sizable sections below the fold, skip small inline elements */
    if (rect.top > window.innerHeight * 0.5 && rect.height > 80) {
      el.classList.add('uf-reveal');
      targets.push(el);
    }
  });
  if ('IntersectionObserver' in window) {
    var observer = new IntersectionObserver(function(entries) {
      entries.forEach(function(entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('uf-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.1 });
    targets.forEach(function(el) { observer.observe(el); });
  }

  /* Hero image 3D perspective tilt — flattens as user scrolls down */
  var heroImg = document.querySelector('[data-uf-hero-image]');
  if (heroImg) {
    var vh = window.innerHeight;
    var absTop = heroImg.getBoundingClientRect().top + window.scrollY;
    var startFrac = absTop / vh;
    var endFrac = 0.2;
    var range = startFrac - endFrac;
    if (range > 0) {
      var maxRotate = 14;
      var minScale = 0.94;
      heroImg.style.willChange = 'transform';
      function updateTilt() {
        var frac = (absTop - window.scrollY) / vh;
        var p = Math.min(1, Math.max(0, (startFrac - frac) / range));
        if (p >= 1) {
          heroImg.style.transform = '';
        } else {
          var r = (maxRotate * (1 - p)).toFixed(1);
          var s = (minScale + (1 - minScale) * p).toFixed(4);
          heroImg.style.transform = 'perspective(1200px) scale(' + s + ') rotateX(' + r + 'deg)';
        }
      }
      updateTilt();
      window.addEventListener('scroll', updateTilt, { passive: true });
    }
  }

  /* Smooth scroll for anchor links */
  document.querySelectorAll('a[href^="#"]').forEach(function(a) {
    a.addEventListener('click', function(e) {
      var target = document.querySelector(a.getAttribute('href'));
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth' });
      }
    });
  });
})();
</script>`;
  $('body').append(script);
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

