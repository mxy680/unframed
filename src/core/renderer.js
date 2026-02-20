/**
 * Render a page with Puppeteer, including auto-scrolling
 * to trigger lazy-loaded images.
 *
 * When captureAnimations is true, renderPage does NOT call page.content()
 * — the caller is responsible for extracting HTML after animation capture
 * has stamped data-uf-* attributes on the live DOM.
 */
export async function renderPage(page, url, { viewport, timeout, logger, captureAnimations = false }) {
  logger.debug(`Rendering: ${url}`);

  await page.setViewport(viewport);
  await page.goto(url, {
    waitUntil: 'networkidle2',
    timeout,
  });

  // Auto-scroll to trigger lazy-loaded images (slow when capturing animations)
  await autoScroll(page, captureAnimations);

  // Wait a moment for any final images to load
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 1000)));

  // Wait for all images to finish loading
  await page.evaluate(async () => {
    const images = Array.from(document.querySelectorAll('img'));
    await Promise.allSettled(
      images
        .filter(img => !img.complete)
        .map(img => new Promise((resolve, reject) => {
          img.addEventListener('load', resolve);
          img.addEventListener('error', resolve); // Don't block on failed images
          setTimeout(resolve, 5000); // 5s max wait per image
        }))
    );
  });

  // Expand all Framer accordion/FAQ items to capture answer content
  await expandAccordions(page);

  // When not capturing animations, return HTML directly (legacy path)
  if (!captureAnimations) {
    return await page.content();
  }
  // Otherwise return nothing — caller will get HTML after captureAnimations()
}

async function expandAccordions(page) {
  // Framer accordion items use data-framer-name="Close" for collapsed state.
  // Must use Puppeteer's native click (not page.evaluate el.click()) because
  // Framer's React synthetic event handlers don't fire from JS-dispatched clicks.
  // Must re-query each iteration because React replaces DOM nodes on state change,
  // invalidating previously-collected ElementHandles.
  let expanded = 0;
  const MAX = 50; // Safety limit
  while (expanded < MAX) {
    const item = await page.$('[data-framer-name="Close"]');
    if (!item) break;
    try {
      await item.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await new Promise(r => setTimeout(r, 200));
      await item.click();
      await new Promise(r => setTimeout(r, 500));
      expanded++;
    } catch {
      // Element might have been removed during React re-render
      break;
    }
  }
}

async function autoScroll(page, slow = false) {
  const distance = slow ? 200 : 400;
  const delay = slow ? 200 : 100;

  await page.evaluate(async (distance, delay) => {
    await new Promise((resolve) => {
      let totalHeight = 0;
      const timer = setInterval(() => {
        const scrollHeight = document.body.scrollHeight;
        window.scrollBy(0, distance);
        totalHeight += distance;
        if (totalHeight >= scrollHeight) {
          clearInterval(timer);
          // Scroll back to top
          window.scrollTo(0, 0);
          resolve();
        }
      }, delay);
    });
  }, distance, delay);
}
