/**
 * Generic animation capture for Framer sites.
 *
 * Three animation types are detected and captured during Puppeteer rendering:
 *   1. Hover effects — captured via el.hover() style diffs → pure CSS :hover rules
 *   2. Appear/entrance — captured via MutationObserver on data-framer-appear-id elements → CSS @keyframes + IntersectionObserver
 *   3. Scroll-linked — captured via CDP mouseWheel + MutationObserver → data-driven scroll listener
 */

// ---------------------------------------------------------------------------
// Properties tracked for hover diffs
// ---------------------------------------------------------------------------
const HOVER_PROPERTIES = [
  'opacity',
  'transform',
  'boxShadow',
  'backgroundColor',
  'color',
  'filter',
  'borderColor',
];

// ---------------------------------------------------------------------------
// 1. Setup — inject observers BEFORE page.goto()
// ---------------------------------------------------------------------------

/**
 * Injects a MutationObserver via evaluateOnNewDocument that records initial
 * inline styles of elements with `data-framer-appear-id` before Framer JS
 * animates them.
 */
export async function setupAnimationCapture(page) {
  await page.evaluateOnNewDocument(() => {
    window.__ufAppearCaptures = new Map();

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type !== 'attributes' || m.attributeName !== 'style') continue;
        const el = m.target;
        const appearId = el.getAttribute('data-framer-appear-id');
        if (!appearId) continue;

        // Only record the first observed old value (the SSR initial state)
        if (!window.__ufAppearCaptures.has(appearId)) {
          window.__ufAppearCaptures.set(appearId, {
            appearId,
            oldStyle: m.oldValue || '',
            className: el.className || '',
            framerName: el.getAttribute('data-framer-name') || '',
          });
        }
      }
    });

    // Start observing as soon as body exists
    const start = () => {
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style'],
        attributeOldValue: true,
        subtree: true,
      });
    };

    if (document.documentElement) {
      start();
    } else {
      document.addEventListener('DOMContentLoaded', start);
    }
  });
}

// ---------------------------------------------------------------------------
// 2. Capture — read data while page is still live
// ---------------------------------------------------------------------------

/**
 * Orchestrates capture of all three animation types.
 * Returns { hovers, appears, scrolls }.
 */
export async function captureAnimations(page, logger) {
  const hovers = await captureHovers(page, logger);
  const appears = await captureAppears(page, logger);
  const scrolls = await captureScrolls(page, logger);

  logger.debug(
    `Animations captured: ${hovers.length} hover, ${appears.length} appear, ${scrolls.length} scroll`
  );

  return { hovers, appears, scrolls };
}

// ---------------------------------------------------------------------------
// 3. Generate — produce CSS + JS from captured data
// ---------------------------------------------------------------------------

/**
 * Generates CSS and JS strings from captured animation data.
 * Returns { css, script }.
 */
export function generateAnimationCode(animData) {
  const cssParts = [];
  const jsParts = [];

  // --- Hover CSS ---
  for (let i = 0; i < animData.hovers.length; i++) {
    const h = animData.hovers[i];
    const props = Object.entries(h.properties)
      .map(([prop, { to }]) => `${camelToCss(prop)}: ${to}`)
      .join('; ');
    if (props) {
      cssParts.push(`[data-uf-hover="${i}"]:hover { ${props}; transition: ${h.transition}; }`);
      cssParts.push(`[data-uf-hover="${i}"] { transition: ${h.transition}; }`);
    }
  }

  // --- Appear CSS + JS ---
  if (animData.appears.length > 0) {
    for (let i = 0; i < animData.appears.length; i++) {
      const a = animData.appears[i];
      const fromProps = [];
      const toProps = [];

      if (a.initial.opacity !== a.final.opacity) {
        fromProps.push(`opacity: ${a.initial.opacity}`);
        toProps.push(`opacity: ${a.final.opacity}`);
      }
      if (a.initial.transform !== a.final.transform) {
        fromProps.push(`transform: ${a.initial.transform || 'none'}`);
        toProps.push(`transform: ${a.final.transform || 'none'}`);
      }

      if (fromProps.length === 0) continue;

      cssParts.push(
        `@keyframes uf-appear-${i} { from { ${fromProps.join('; ')} } to { ${toProps.join('; ')} } }`
      );
      // Initial hidden state
      cssParts.push(`[data-uf-appear="${i}"] { ${fromProps.join('; ')}; }`);
      // After observed
      cssParts.push(
        `[data-uf-appear="${i}"].uf-appeared { animation: uf-appear-${i} 0.6s ease forwards; }`
      );
    }

    jsParts.push(`
(function() {
  var els = document.querySelectorAll('[data-uf-appear]');
  if (!els.length) return;
  var io = new IntersectionObserver(function(entries) {
    entries.forEach(function(e) {
      if (e.isIntersecting) {
        e.target.classList.add('uf-appeared');
        io.unobserve(e.target);
      }
    });
  }, { threshold: 0.1 });
  els.forEach(function(el) { io.observe(el); });
})();`);
  }

  // --- Scroll JS ---
  if (animData.scrolls.length > 0) {
    const scrollData = animData.scrolls.map((s, i) => ({
      idx: i,
      startY: s.startScrollY,
      endY: s.endScrollY,
      startT: s.startTransform,
      endT: s.endTransform,
    }));

    jsParts.push(`
(function() {
  var data = ${JSON.stringify(scrollData)};
  function parseMatrix(t) {
    var m = t.match(/[-+]?[0-9]*\\.?[0-9]+/g);
    return m ? m.map(Number) : [];
  }
  function lerpTransform(a, b, p) {
    var va = parseMatrix(a), vb = parseMatrix(b);
    if (!va.length || va.length !== vb.length) return p < 0.5 ? a : b;
    var r = va.map(function(v, i) { return v + (vb[i] - v) * p; });
    if (a.indexOf('matrix3d') !== -1) return 'matrix3d(' + r.join(',') + ')';
    return 'matrix(' + r.join(',') + ')';
  }
  function onScroll() {
    var y = window.scrollY;
    data.forEach(function(d) {
      var el = document.querySelector('[data-uf-scroll="' + d.idx + '"]');
      if (!el) return;
      if (y <= d.startY) { el.style.transform = d.startT; return; }
      if (y >= d.endY) { el.style.transform = d.endT; return; }
      var p = (y - d.startY) / (d.endY - d.startY);
      el.style.transform = lerpTransform(d.startT, d.endT, p);
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
})();`);
  }

  return {
    css: cssParts.join('\n'),
    script: jsParts.join('\n'),
  };
}

// ---------------------------------------------------------------------------
// Hover capture
// ---------------------------------------------------------------------------

async function captureHovers(page, logger) {
  const hovers = [];

  try {
    // Find interactive elements (cursor: pointer)
    const candidates = await page.evaluate(() => {
      const results = [];
      const els = document.querySelectorAll('a, button, [role="button"], [data-framer-name]');
      const seen = new Set();

      for (const el of els) {
        const style = getComputedStyle(el);
        if (style.cursor !== 'pointer') continue;
        // Deduplicate by a stable key
        const key = (el.className || '') + '|' + (el.getAttribute('data-framer-name') || '');
        if (seen.has(key) || !key) continue;
        seen.add(key);

        results.push({
          selector: buildSelector(el),
          className: el.className || '',
          framerName: el.getAttribute('data-framer-name') || '',
        });
      }
      return results;

      function buildSelector(el) {
        if (el.id) return '#' + CSS.escape(el.id);
        // Use data-framer-name if available
        const name = el.getAttribute('data-framer-name');
        if (name) return `[data-framer-name="${CSS.escape(name)}"]`;
        // Fallback to class-based selector
        if (el.className && typeof el.className === 'string') {
          const cls = el.className.trim().split(/\s+/).map(c => '.' + CSS.escape(c)).join('');
          if (cls) return cls;
        }
        return null;
      }
    });

    // Limit to avoid excessive time
    const maxHovers = 20;
    const limited = candidates.slice(0, maxHovers);
    logger.debug(`Hover candidates: ${candidates.length} (checking ${limited.length})`);

    for (const cand of limited) {
      if (!cand.selector) continue;

      try {
        const el = await page.$(cand.selector);
        if (!el) continue;

        // Record pre-hover styles
        const before = await el.evaluate((node, props) => {
          const s = getComputedStyle(node);
          const result = {};
          for (const p of props) result[p] = s[p];
          return result;
        }, HOVER_PROPERTIES);

        // Hover
        await el.hover();
        await new Promise(r => setTimeout(r, 300));

        // Record post-hover styles
        const after = await el.evaluate((node, props) => {
          const s = getComputedStyle(node);
          const result = {};
          for (const p of props) result[p] = s[p];
          return result;
        }, HOVER_PROPERTIES);

        // Move mouse away to reset hover state
        await page.mouse.move(0, 0);
        await new Promise(r => setTimeout(r, 100));

        // Compute diff
        const properties = {};
        for (const prop of HOVER_PROPERTIES) {
          if (before[prop] !== after[prop]) {
            properties[prop] = { from: before[prop], to: after[prop] };
          }
        }

        if (Object.keys(properties).length > 0) {
          hovers.push({
            className: cand.className,
            framerName: cand.framerName,
            properties,
            transition: 'all 0.2s ease',
          });
        }
      } catch {
        // Element may have been removed or not hoverable
      }
    }
  } catch (err) {
    logger.debug(`Hover capture error: ${err.message}`);
  }

  return hovers;
}

// ---------------------------------------------------------------------------
// Appear capture
// ---------------------------------------------------------------------------

async function captureAppears(page, logger) {
  const appears = [];

  try {
    const raw = await page.evaluate(() => {
      const captures = window.__ufAppearCaptures;
      if (!captures || !(captures instanceof Map)) return [];

      const result = [];
      for (const [appearId, data] of captures) {
        const el = document.querySelector(`[data-framer-appear-id="${appearId}"]`);
        if (!el) continue;

        result.push({
          appearId,
          oldStyle: data.oldStyle,
          currentStyle: el.getAttribute('style') || '',
          className: data.className,
          framerName: data.framerName,
        });
      }
      return result;
    });

    for (const r of raw) {
      const initial = parseStyleProps(r.oldStyle);
      const final = parseStyleProps(r.currentStyle);

      // Only include if there's a meaningful animation
      const opacityChanged = initial.opacity !== final.opacity;
      const transformChanged = initial.transform !== final.transform;

      if (opacityChanged || transformChanged) {
        appears.push({
          appearId: r.appearId,
          className: r.className,
          framerName: r.framerName,
          initial: {
            opacity: initial.opacity || '0',
            transform: initial.transform || 'none',
          },
          final: {
            opacity: final.opacity || '1',
            transform: final.transform || 'none',
          },
        });
      }
    }
  } catch (err) {
    logger.debug(`Appear capture error: ${err.message}`);
  }

  return appears;
}

// ---------------------------------------------------------------------------
// Scroll-linked capture
// ---------------------------------------------------------------------------

async function captureScrolls(page, logger) {
  const scrolls = [];

  try {
    // Find candidates: elements with will-change: transform AND inline perspective
    const candidates = await page.evaluate(() => {
      const results = [];
      const els = document.querySelectorAll('[style*="will-change"]');
      for (const el of els) {
        const style = el.getAttribute('style') || '';
        if (
          style.includes('will-change') &&
          style.includes('transform') &&
          style.includes('perspective')
        ) {
          results.push({
            className: el.className || '',
            framerName: el.getAttribute('data-framer-name') || '',
            initialTransform: getComputedStyle(el).transform,
          });
        }
      }
      return results;
    });

    if (candidates.length === 0) return scrolls;

    logger.debug(`Scroll candidates: ${candidates.length}`);

    // Scroll back to top first
    await page.evaluate(() => window.scrollTo(0, 0));
    await new Promise(r => setTimeout(r, 200));

    // Set up mutation observer for scroll candidates
    await page.evaluate(() => {
      window.__ufScrollSamples = new Map();
      window.__ufScrollObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type !== 'attributes' || m.attributeName !== 'style') continue;
          const el = m.target;
          const key = el.className || '';
          if (!key) continue;

          if (!window.__ufScrollSamples.has(key)) {
            window.__ufScrollSamples.set(key, []);
          }

          const samples = window.__ufScrollSamples.get(key);
          const transform = getComputedStyle(el).transform;
          const scrollY = window.scrollY;

          // Avoid duplicate scroll positions
          if (samples.length === 0 || samples[samples.length - 1].scrollY !== scrollY) {
            samples.push({ scrollY, transform });
          }
        }
      });

      document.querySelectorAll('[style*="will-change"]').forEach((el) => {
        const style = el.getAttribute('style') || '';
        if (style.includes('perspective')) {
          window.__ufScrollObserver.observe(el, {
            attributes: true,
            attributeFilter: ['style'],
          });
        }
      });
    });

    // Scroll incrementally using CDP to trigger Framer Motion handlers
    const cdp = await page.createCDPSession();
    const scrollStep = 50;
    const maxScroll = 2000;

    for (let y = 0; y < maxScroll; y += scrollStep) {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: 400,
        y: 300,
        deltaX: 0,
        deltaY: scrollStep,
      });
      await new Promise(r => setTimeout(r, 50));
    }

    // Wait for last animations to settle
    await new Promise(r => setTimeout(r, 300));

    // Read samples
    const samplesMap = await page.evaluate(() => {
      const result = {};
      if (window.__ufScrollSamples) {
        for (const [key, samples] of window.__ufScrollSamples) {
          result[key] = samples;
        }
      }
      // Cleanup
      if (window.__ufScrollObserver) window.__ufScrollObserver.disconnect();
      return result;
    });

    // Analyze samples for each candidate
    for (const cand of candidates) {
      const samples = samplesMap[cand.className];
      if (!samples || samples.length < 2) continue;

      // Find the range where transform actually changes
      const first = samples[0];
      const last = samples[samples.length - 1];

      if (first.transform === last.transform) continue;

      // Find start and end of the animation range
      let startIdx = 0;
      let endIdx = samples.length - 1;

      for (let i = 1; i < samples.length; i++) {
        if (samples[i].transform !== first.transform) {
          startIdx = Math.max(0, i - 1);
          break;
        }
      }

      for (let i = samples.length - 2; i >= 0; i--) {
        if (samples[i].transform !== last.transform) {
          endIdx = Math.min(samples.length - 1, i + 1);
          break;
        }
      }

      scrolls.push({
        className: cand.className,
        framerName: cand.framerName,
        startScrollY: samples[startIdx].scrollY,
        endScrollY: samples[endIdx].scrollY,
        startTransform: samples[startIdx].transform,
        endTransform: samples[endIdx].transform,
      });
    }

    // Scroll back to top
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: 400,
      y: 300,
      deltaX: 0,
      deltaY: -maxScroll,
    });
    await new Promise(r => setTimeout(r, 300));

    await cdp.detach();
  } catch (err) {
    logger.debug(`Scroll capture error: ${err.message}`);
  }

  return scrolls;
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function parseStyleProps(styleStr) {
  const props = {};
  if (!styleStr) return props;

  // Extract opacity
  const opacityMatch = styleStr.match(/(?:^|;)\s*opacity:\s*([^;]+)/);
  if (opacityMatch) props.opacity = opacityMatch[1].trim();

  // Extract transform
  const transformMatch = styleStr.match(/(?:^|;)\s*transform:\s*([^;]+)/);
  if (transformMatch) props.transform = transformMatch[1].trim();

  return props;
}

function camelToCss(str) {
  return str.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
}
