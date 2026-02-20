/**
 * Render a page with Puppeteer, including auto-scrolling
 * to trigger lazy-loaded images.
 */
export async function renderPage(page, url, { viewport, timeout, logger }) {
  logger.debug(`Rendering: ${url}`);

  await page.setViewport(viewport);
  await page.goto(url, {
    waitUntil: 'networkidle2',
    timeout,
  });

  // Auto-scroll to trigger lazy-loaded images
  await autoScroll(page);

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

  const html = await page.content();
  return html;
}

async function autoScroll(page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      let totalHeight = 0;
      const distance = 400;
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
      }, 100);
    });
  });
}
