/**
 * Generic animation capture for Framer sites.
 *
 * Five animation types are detected and captured during Puppeteer rendering:
 *   1. Hover effects   — style diffs via unique-keyed hover → pure CSS :hover rules
 *   2. Appear/entrance — broadened MutationObserver for opacity transitions → CSS @keyframes + IntersectionObserver
 *   3. Scroll-linked   — multi-keyframe CDP scroll sampling → piecewise scroll listener
 *   4. Marquee/ticker  — overflow:hidden + duplicate children → CSS @keyframes infinite
 *   5. FAQ accordion   — handled in cleaner.js (max-height CSS transition)
 *
 * Key design: all capture functions stamp data-uf-* attributes directly on the
 * live Puppeteer DOM.  The caller then calls page.content() to capture HTML
 * with attributes already in place — no post-hoc Cheerio matching needed.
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
  'scale',
  'borderRadius',
  'textDecoration',
  'letterSpacing',
  'outline',
  'outlineOffset',
  'width',
  'height',
  'padding',
];

// ---------------------------------------------------------------------------
// 1. Setup — inject observers BEFORE page.goto()
// ---------------------------------------------------------------------------

/**
 * Injects a MutationObserver via evaluateOnNewDocument that records initial
 * state of elements that are invisible and have transitions — broadened
 * beyond just data-framer-appear-id to catch Framer Motion viewport animations.
 */
export async function setupAnimationCapture(page) {
  await page.evaluateOnNewDocument(() => {
    window.__ufAppearCaptures = new Map();
    let candidateCounter = 0;

    function scanForAppearCandidates() {
      const allEls = document.querySelectorAll('*');
      for (const el of allEls) {
        // Skip already-tagged elements
        if (el.hasAttribute('data-uf-appear-candidate')) continue;

        const style = getComputedStyle(el);
        const opacity = parseFloat(style.opacity);

        // Must be invisible (opacity < 0.1) and have a transition that
        // includes 'all' or 'opacity' — hallmark of entrance animations
        if (opacity >= 0.1) continue;

        const transition = style.transition || '';
        const hasTransition =
          transition.includes('all') ||
          transition.includes('opacity') ||
          transition.includes('transform');
        if (!hasTransition) continue;

        // Also skip tiny elements (likely decorative)
        const rect = el.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 10) continue;

        const id = String(candidateCounter++);
        el.setAttribute('data-uf-appear-candidate', id);

        window.__ufAppearCaptures.set(id, {
          id,
          initialOpacity: String(opacity),
          initialTransform: style.transform || 'none',
          appeared: false,
          finalOpacity: null,
          finalTransform: null,
        });
      }
    }

    // Observe attribute/style changes to detect when candidates become visible
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type !== 'attributes' || m.attributeName !== 'style') continue;
        const el = m.target;
        const id = el.getAttribute('data-uf-appear-candidate');
        if (!id) continue;

        const capture = window.__ufAppearCaptures.get(id);
        if (!capture || capture.appeared) continue;

        const style = getComputedStyle(el);
        const opacity = parseFloat(style.opacity);

        // Element transitioned to visible
        if (opacity > 0.5) {
          capture.appeared = true;
          capture.finalOpacity = String(opacity);
          capture.finalTransform = style.transform || 'none';
        }
      }
    });

    // Also handle the legacy data-framer-appear-id path
    const legacyObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type !== 'attributes' || m.attributeName !== 'style') continue;
        const el = m.target;
        const appearId = el.getAttribute('data-framer-appear-id');
        if (!appearId) continue;

        // Avoid double-counting with the broadened scanner
        if (el.hasAttribute('data-uf-appear-candidate')) continue;

        if (!window.__ufAppearCaptures.has('legacy-' + appearId)) {
          const style = getComputedStyle(el);
          const id = String(candidateCounter++);
          el.setAttribute('data-uf-appear-candidate', id);
          window.__ufAppearCaptures.set(id, {
            id,
            initialOpacity: '0',
            initialTransform: m.oldValue
              ? (m.oldValue.match(/transform:\s*([^;]+)/)?.[1]?.trim() || 'none')
              : 'none',
            appeared: false,
            finalOpacity: null,
            finalTransform: null,
          });
        }
      }
    });

    const start = () => {
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style'],
        subtree: true,
      });
      legacyObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style'],
        attributeOldValue: true,
        subtree: true,
      });

      // Scan after a short delay to let initial render complete
      setTimeout(scanForAppearCandidates, 100);
      // Rescan a few more times to catch late-loading elements
      setTimeout(scanForAppearCandidates, 500);
      setTimeout(scanForAppearCandidates, 1500);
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
 * Orchestrates capture of all animation types.
 * Stamps data-uf-* attributes directly on the live DOM.
 * Returns { hovers, appears, scrolls, marquees }.
 */
export async function captureAnimations(page, logger) {
  const hovers = await captureHovers(page, logger);
  const appears = await captureAppears(page, logger);
  const scrolls = await captureScrolls(page, logger);
  const marquees = await captureMarquees(page, logger);

  logger.debug(
    `Animations captured: ${hovers.length} hover, ${appears.length} appear, ${scrolls.length} scroll, ${marquees.length} marquee`
  );

  return { hovers, appears, scrolls, marquees };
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
      const transition = h.transition || 'all 0.3s ease';
      cssParts.push(`[data-uf-hover="${i}"] { transition: ${transition}; }`);
      cssParts.push(`[data-uf-hover="${i}"]:hover { ${props}; }`);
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
      cssParts.push(`[data-uf-appear="${i}"] { ${fromProps.join('; ')}; }`);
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

  // --- Scroll JS (piecewise multi-keyframe interpolation) ---
  if (animData.scrolls.length > 0) {
    const scrollData = animData.scrolls.map((s, i) => ({
      idx: i,
      keyframes: s.keyframes,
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
  function lerpValue(a, b, p) { return a + (b - a) * p; }
  function findBracket(kfs, y) {
    if (y <= kfs[0].scrollY) return { lo: 0, hi: 0, p: 0 };
    if (y >= kfs[kfs.length - 1].scrollY) return { lo: kfs.length - 1, hi: kfs.length - 1, p: 0 };
    for (var i = 1; i < kfs.length; i++) {
      if (y <= kfs[i].scrollY) {
        var range = kfs[i].scrollY - kfs[i - 1].scrollY;
        var p = range > 0 ? (y - kfs[i - 1].scrollY) / range : 0;
        return { lo: i - 1, hi: i, p: p };
      }
    }
    return { lo: kfs.length - 1, hi: kfs.length - 1, p: 0 };
  }
  function onScroll() {
    var y = window.scrollY;
    data.forEach(function(d) {
      var el = document.querySelector('[data-uf-scroll="' + d.idx + '"]');
      if (!el || !d.keyframes.length) return;
      var b = findBracket(d.keyframes, y);
      var lo = d.keyframes[b.lo], hi = d.keyframes[b.hi];
      el.style.transform = lerpTransform(lo.transform, hi.transform, b.p);
      var opA = parseFloat(lo.opacity), opB = parseFloat(hi.opacity);
      if (!isNaN(opA) && !isNaN(opB) && opA !== opB) {
        el.style.opacity = lerpValue(opA, opB, b.p);
      }
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
})();`);
  }

  // --- Marquee CSS ---
  if (animData.marquees.length > 0) {
    for (let i = 0; i < animData.marquees.length; i++) {
      const m = animData.marquees[i];
      const duration = m.duration || 20;
      cssParts.push(
        `@keyframes uf-marquee-${i} { from { transform: translateX(0) } to { transform: translateX(-50%) } }`
      );
      cssParts.push(
        `[data-uf-marquee="${i}"] > * { animation: uf-marquee-${i} ${duration}s linear infinite; }`
      );
      if (m.maskImage) {
        cssParts.push(
          `[data-uf-marquee="${i}"] { mask-image: ${m.maskImage}; -webkit-mask-image: ${m.maskImage}; }`
        );
      }
    }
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
    // Assign unique data-uf-hover-candidate="N" to each interactive element
    const candidateCount = await page.evaluate((hoverProps) => {
      let counter = 0;
      const els = document.querySelectorAll('a, button, [role="button"], [data-framer-name]');

      for (const el of els) {
        const style = getComputedStyle(el);
        if (style.cursor !== 'pointer') continue;
        // Skip tiny/invisible elements
        const rect = el.getBoundingClientRect();
        if (rect.width < 5 || rect.height < 5) continue;

        el.setAttribute('data-uf-hover-candidate', String(counter));
        counter++;
      }
      return counter;
    }, HOVER_PROPERTIES);

    const maxHovers = 30;
    const count = Math.min(candidateCount, maxHovers);
    logger.debug(`Hover candidates: ${candidateCount} (checking ${count})`);

    for (let n = 0; n < count; n++) {
      try {
        const el = await page.$(`[data-uf-hover-candidate="${n}"]`);
        if (!el) continue;

        // Record pre-hover computed styles + inline style
        const before = await el.evaluate((node, props) => {
          const s = getComputedStyle(node);
          const result = {};
          for (const p of props) result[p] = s[p];
          result.__inline = node.getAttribute('style') || '';
          return result;
        }, HOVER_PROPERTIES);

        // Set up inline style watcher before hovering
        await page.evaluate((idx) => {
          const el = document.querySelector(`[data-uf-hover-candidate="${idx}"]`);
          if (!el) return;
          window.__ufHoverInlineChanges = {};
          window.__ufHoverObserver = new MutationObserver((mutations) => {
            for (const m of mutations) {
              if (m.attributeName === 'style') {
                const style = el.getAttribute('style') || '';
                window.__ufHoverInlineChanges = { style };
              }
            }
          });
          window.__ufHoverObserver.observe(el, { attributes: true, attributeFilter: ['style'] });
        }, n);

        // Hover and wait for transition to settle
        await el.hover();
        await new Promise(r => setTimeout(r, 500));

        // Record post-hover computed styles + inline style changes
        const after = await el.evaluate((node, props) => {
          const s = getComputedStyle(node);
          const result = {};
          for (const p of props) result[p] = s[p];
          result.__inline = node.getAttribute('style') || '';
          result.__transition = s.transition || '';
          // Disconnect observer
          if (window.__ufHoverObserver) {
            window.__ufHoverObserver.disconnect();
            window.__ufHoverObserver = null;
          }
          return result;
        }, HOVER_PROPERTIES);

        // Second check at 700ms to confirm stability
        await new Promise(r => setTimeout(r, 200));
        const afterConfirm = await el.evaluate((node, props) => {
          const s = getComputedStyle(node);
          const result = {};
          for (const p of props) result[p] = s[p];
          return result;
        }, HOVER_PROPERTIES);

        // Move mouse away to reset hover state
        await page.mouse.move(0, 0);
        await new Promise(r => setTimeout(r, 150));

        // Compute diff using the confirmed (stable) values
        const properties = {};
        for (const prop of HOVER_PROPERTIES) {
          const beforeVal = before[prop];
          const afterVal = afterConfirm[prop] || after[prop];
          if (beforeVal !== afterVal) {
            properties[prop] = { from: beforeVal, to: afterVal };
          }
        }

        if (Object.keys(properties).length > 0) {
          // Read actual transition from the element — fall back if it has
          // no real duration (e.g. "all", "all 0s ease 0s", "none 0s ease 0s")
          let transition = after.__transition || '';
          const hasRealDuration = /\d+\.?\d*m?s/.test(transition) &&
            !(/^(all|none)\s+0s\b/.test(transition)) &&
            !(/^(all|none)$/.test(transition.trim()));
          if (!transition || !hasRealDuration) {
            transition = 'all 0.3s ease';
          }

          hovers.push({ index: n, properties, transition });
        }
      } catch {
        // Element may have been removed or not hoverable
      }
    }

    // Rename data-uf-hover-candidate → data-uf-hover on matched elements,
    // and clean up unmatched candidates
    const matchedIndices = hovers.map(h => h.index);
    await page.evaluate((matched) => {
      // Set data-uf-hover on matched candidates
      for (let i = 0; i < matched.length; i++) {
        const el = document.querySelector(`[data-uf-hover-candidate="${matched[i]}"]`);
        if (el) {
          el.setAttribute('data-uf-hover', String(i));
        }
      }
      // Remove all candidate attributes
      document.querySelectorAll('[data-uf-hover-candidate]').forEach(el => {
        el.removeAttribute('data-uf-hover-candidate');
      });
    }, matchedIndices);

    // Re-index hovers (strip internal .index field)
    return hovers.map(h => ({
      properties: h.properties,
      transition: h.transition,
    }));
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
      for (const [id, data] of captures) {
        if (!data.appeared) continue;
        result.push({
          id: data.id,
          initialOpacity: data.initialOpacity || '0',
          initialTransform: data.initialTransform || 'none',
          finalOpacity: data.finalOpacity || '1',
          finalTransform: data.finalTransform || 'none',
        });
      }
      return result;
    });

    logger.debug(`Appear candidates that animated: ${raw.length} of ${await page.evaluate(() => window.__ufAppearCaptures ? window.__ufAppearCaptures.size : 0)} total`);

    // Stamp data-uf-appear on live DOM and clean up candidates
    for (let i = 0; i < raw.length; i++) {
      const r = raw[i];
      const opacityChanged = r.initialOpacity !== r.finalOpacity;
      const transformChanged = r.initialTransform !== r.finalTransform;

      if (opacityChanged || transformChanged) {
        appears.push({
          initial: {
            opacity: r.initialOpacity,
            transform: r.initialTransform,
          },
          final: {
            opacity: r.finalOpacity,
            transform: r.finalTransform,
          },
        });
      }
    }

    // Set data-uf-appear attributes on live DOM and strip conflicting inline styles
    await page.evaluate((appearsData) => {
      const captures = window.__ufAppearCaptures;
      if (!captures) return;

      let appearIdx = 0;
      for (const [id, data] of captures) {
        if (!data.appeared) continue;
        const el = document.querySelector(`[data-uf-appear-candidate="${data.id}"]`);
        if (el) {
          const opDiff = data.initialOpacity !== data.finalOpacity;
          const tDiff = data.initialTransform !== data.finalTransform;
          if (opDiff || tDiff) {
            el.setAttribute('data-uf-appear', String(appearIdx));
            appearIdx++;

            // Strip inline opacity/transform so our CSS rule controls initial state.
            // Framer leaves inline "opacity: 1; transform: none;" which overrides
            // the [data-uf-appear] { opacity: 0 } CSS rule.
            const style = el.getAttribute('style') || '';
            const cleaned = style
              .replace(/opacity:\s*[^;]+;?\s*/g, '')
              .replace(/transform:\s*[^;]+;?\s*/g, '')
              .replace(/will-change:\s*[^;]+;?\s*/g, '')
              .trim();
            if (cleaned) {
              el.setAttribute('style', cleaned);
            } else {
              el.removeAttribute('style');
            }
          }
        }
      }

      // Clean up all candidate attributes
      document.querySelectorAll('[data-uf-appear-candidate]').forEach(el => {
        el.removeAttribute('data-uf-appear-candidate');
      });
    }, appears);
  } catch (err) {
    logger.debug(`Appear capture error: ${err.message}`);
  }

  return appears;
}

// ---------------------------------------------------------------------------
// Scroll-linked capture (multi-keyframe)
// ---------------------------------------------------------------------------

async function captureScrolls(page, logger) {
  const scrolls = [];

  try {
    // Assign unique data-uf-scroll-candidate to elements with will-change + perspective
    const candidateCount = await page.evaluate(() => {
      let counter = 0;
      const els = document.querySelectorAll('[style*="will-change"]');
      for (const el of els) {
        const style = el.getAttribute('style') || '';
        if (
          style.includes('will-change') &&
          style.includes('transform') &&
          style.includes('perspective')
        ) {
          el.setAttribute('data-uf-scroll-candidate', String(counter));
          counter++;
        }
      }
      return counter;
    });

    if (candidateCount === 0) return scrolls;

    logger.debug(`Scroll candidates: ${candidateCount}`);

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
          const key = el.getAttribute('data-uf-scroll-candidate');
          if (key === null) continue;

          if (!window.__ufScrollSamples.has(key)) {
            window.__ufScrollSamples.set(key, []);
          }

          const samples = window.__ufScrollSamples.get(key);
          const cs = getComputedStyle(el);
          const transform = cs.transform;
          const opacity = cs.opacity;
          const scrollY = window.scrollY;

          // Deduplicate consecutive identical samples
          const last = samples.length > 0 ? samples[samples.length - 1] : null;
          if (!last || last.scrollY !== scrollY || last.transform !== transform || last.opacity !== opacity) {
            samples.push({ scrollY, transform, opacity });
          }
        }
      });

      document.querySelectorAll('[data-uf-scroll-candidate]').forEach((el) => {
        window.__ufScrollObserver.observe(el, {
          attributes: true,
          attributeFilter: ['style'],
        });
      });
    });

    // Measure actual page height (cap at 8000px)
    const pageHeight = await page.evaluate(() => Math.min(document.body.scrollHeight, 8000));

    // Scroll incrementally using CDP with 25px steps for fine sampling
    const cdp = await page.createCDPSession();
    const scrollStep = 25;

    for (let y = 0; y < pageHeight; y += scrollStep) {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: 400,
        y: 300,
        deltaX: 0,
        deltaY: scrollStep,
      });
      await new Promise(r => setTimeout(r, 30));
    }

    // Wait for last animations to settle
    await new Promise(r => setTimeout(r, 500));

    // Read samples and build keyframes
    const samplesMap = await page.evaluate(() => {
      const result = {};
      if (window.__ufScrollSamples) {
        for (const [key, samples] of window.__ufScrollSamples) {
          result[key] = samples;
        }
      }
      if (window.__ufScrollObserver) window.__ufScrollObserver.disconnect();
      return result;
    });

    // Analyze samples for each candidate
    let scrollIdx = 0;
    for (let c = 0; c < candidateCount; c++) {
      const key = String(c);
      const samples = samplesMap[key];
      if (!samples || samples.length < 2) continue;

      const first = samples[0];
      const last = samples[samples.length - 1];
      if (first.transform === last.transform && first.opacity === last.opacity) continue;

      // Find start and end of animation range
      let startIdx = 0;
      let endIdx = samples.length - 1;

      for (let i = 1; i < samples.length; i++) {
        if (samples[i].transform !== first.transform || samples[i].opacity !== first.opacity) {
          startIdx = Math.max(0, i - 1);
          break;
        }
      }
      for (let i = samples.length - 2; i >= 0; i--) {
        if (samples[i].transform !== last.transform || samples[i].opacity !== last.opacity) {
          endIdx = Math.min(samples.length - 1, i + 1);
          break;
        }
      }

      // Extract keyframes in the active range, deduplicating adjacent identical
      const keyframes = [];
      for (let i = startIdx; i <= endIdx; i++) {
        const s = samples[i];
        const prev = keyframes.length > 0 ? keyframes[keyframes.length - 1] : null;
        if (!prev || prev.transform !== s.transform || prev.opacity !== s.opacity) {
          keyframes.push({
            scrollY: s.scrollY,
            transform: s.transform,
            opacity: s.opacity,
          });
        }
      }

      if (keyframes.length >= 2) {
        // Stamp data-uf-scroll on live DOM
        await page.evaluate((candidateIdx, scrollIndex) => {
          const el = document.querySelector(`[data-uf-scroll-candidate="${candidateIdx}"]`);
          if (el) el.setAttribute('data-uf-scroll', String(scrollIndex));
        }, c, scrollIdx);

        scrolls.push({ keyframes });
        scrollIdx++;
      }
    }

    // Clean up candidate attributes
    await page.evaluate(() => {
      document.querySelectorAll('[data-uf-scroll-candidate]').forEach(el => {
        el.removeAttribute('data-uf-scroll-candidate');
      });
    });

    // Scroll back to top
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: 400,
      y: 300,
      deltaX: 0,
      deltaY: -pageHeight,
    });
    await new Promise(r => setTimeout(r, 300));

    await cdp.detach();
  } catch (err) {
    logger.debug(`Scroll capture error: ${err.message}`);
  }

  return scrolls;
}

// ---------------------------------------------------------------------------
// Marquee/ticker capture
// ---------------------------------------------------------------------------

async function captureMarquees(page, logger) {
  const marquees = [];

  try {
    // Find containers: overflow:hidden + 2+ children with identical textContent
    const candidates = await page.evaluate(() => {
      const results = [];
      const allEls = document.querySelectorAll('*');

      for (const el of allEls) {
        const style = getComputedStyle(el);
        if (style.overflow !== 'hidden' && style.overflowX !== 'hidden') continue;

        const children = Array.from(el.children);
        if (children.length < 2) continue;

        // Check if children have identical text content (duplicate lists)
        const texts = children.map(c => c.textContent.trim());
        const allSame = texts.length >= 2 && texts.every(t => t === texts[0]) && texts[0].length > 0;
        if (!allSame) continue;

        // Verify children have transform in computed or inline style
        const hasTransform = children.some(c => {
          const cs = getComputedStyle(c);
          return cs.transform !== 'none' || (c.getAttribute('style') || '').includes('translate');
        });
        if (!hasTransform) continue;

        // Measure child width
        const childRect = children[0].getBoundingClientRect();
        if (childRect.width < 50) continue;

        // Get mask-image for edge fade
        const maskImage = style.webkitMaskImage || style.maskImage || '';

        results.push({
          index: results.length,
          childWidth: childRect.width,
          maskImage: maskImage !== 'none' ? maskImage : '',
          childCount: children.length,
        });

        // Tag for later identification
        el.setAttribute('data-uf-marquee-detect', String(results.length - 1));
      }
      return results;
    });

    if (candidates.length === 0) return marquees;

    logger.debug(`Marquee candidates: ${candidates.length}`);

    // Measure speed: snapshot translateX at t=0 and t=1s
    for (const cand of candidates) {
      try {
        const t0 = await page.evaluate((idx) => {
          const el = document.querySelector(`[data-uf-marquee-detect="${idx}"]`);
          if (!el || !el.children[0]) return null;
          const cs = getComputedStyle(el.children[0]);
          const transform = cs.transform;
          // Parse translateX from matrix
          const m = transform.match(/matrix\(([^)]+)\)/);
          if (m) {
            const vals = m[1].split(',').map(Number);
            return vals[4] || 0; // translateX is matrix element [4]
          }
          return 0;
        }, cand.index);

        await new Promise(r => setTimeout(r, 1000));

        const t1 = await page.evaluate((idx) => {
          const el = document.querySelector(`[data-uf-marquee-detect="${idx}"]`);
          if (!el || !el.children[0]) return null;
          const cs = getComputedStyle(el.children[0]);
          const transform = cs.transform;
          const m = transform.match(/matrix\(([^)]+)\)/);
          if (m) {
            const vals = m[1].split(',').map(Number);
            return vals[4] || 0;
          }
          return 0;
        }, cand.index);

        if (t0 === null || t1 === null) continue;

        const speed = Math.abs(t1 - t0); // px/sec
        if (speed < 5) continue; // Not actually moving

        const duration = cand.childWidth / speed;

        // Stamp data-uf-marquee on live DOM and reset children's inline transforms
        await page.evaluate((idx, marqueeIdx) => {
          const el = document.querySelector(`[data-uf-marquee-detect="${idx}"]`);
          if (!el) return;
          el.setAttribute('data-uf-marquee', String(marqueeIdx));
          el.removeAttribute('data-uf-marquee-detect');

          // Reset children's inline transforms so CSS animation takes over
          for (const child of el.children) {
            const style = child.getAttribute('style') || '';
            // Remove transform from inline style
            const cleaned = style.replace(/transform:[^;]+;?/g, '').trim();
            if (cleaned) {
              child.setAttribute('style', cleaned);
            } else {
              child.removeAttribute('style');
            }
          }
        }, cand.index, marquees.length);

        marquees.push({
          duration: Math.max(5, Math.round(duration * 10) / 10),
          maskImage: cand.maskImage,
        });
      } catch {
        // Skip failed marquee candidates
      }
    }

    // Clean up remaining detect attributes
    await page.evaluate(() => {
      document.querySelectorAll('[data-uf-marquee-detect]').forEach(el => {
        el.removeAttribute('data-uf-marquee-detect');
      });
    });
  } catch (err) {
    logger.debug(`Marquee capture error: ${err.message}`);
  }

  return marquees;
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function camelToCss(str) {
  return str.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
}
