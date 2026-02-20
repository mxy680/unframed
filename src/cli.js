import { Command } from 'commander';
import { VERSION, DEFAULTS } from './constants.js';
import { validateUrl } from './utils/url.js';
import { createLogger } from './utils/logger.js';
import { scrape } from './core/scraper.js';

export function run() {
  const program = new Command();

  program
    .name('unframed')
    .description('Convert Framer websites to clean, static HTML')
    .version(VERSION)
    .argument('<url>', 'Framer site URL to convert')
    .option('-o, --output <dir>', 'Output directory', DEFAULTS.output)
    .option('-c, --concurrency <n>', 'Max concurrent page renders', parseInt, DEFAULTS.concurrency)
    .option('-t, --timeout <ms>', 'Per-page timeout in milliseconds', parseInt, DEFAULTS.timeout)
    .option('--no-assets', 'Skip downloading images and fonts')
    .option('--single-page', 'Only convert the given URL', false)
    .option('--no-animations', 'Skip capturing hover, appear, and scroll animations')
    .option('--viewport <WxH>', 'Browser viewport size', `${DEFAULTS.viewport.width}x${DEFAULTS.viewport.height}`)
    .option('--verbose', 'Enable debug logging', false)
    .action(async (url, options) => {
      const logger = createLogger(options.verbose);

      try {
        const validUrl = validateUrl(url);
        const viewport = parseViewport(options.viewport);

        await scrape({
          url: validUrl,
          output: options.output,
          concurrency: options.concurrency,
          timeout: options.timeout,
          assets: options.assets,
          singlePage: options.singlePage,
          noAnimations: !options.animations,
          viewport,
          verbose: options.verbose,
          logger,
        });
      } catch (err) {
        logger.error(err.message);
        process.exit(1);
      }
    });

  program.parse();
}

function parseViewport(value) {
  const match = value.match(/^(\d+)x(\d+)$/);
  if (!match) {
    throw new Error(`Invalid viewport format "${value}". Expected WxH (e.g. 1440x1024)`);
  }
  return { width: parseInt(match[1]), height: parseInt(match[2]) };
}
