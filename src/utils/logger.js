import chalk from 'chalk';
import ora from 'ora';

export function createLogger(verbose = false) {
  return {
    info(msg) {
      console.log(chalk.blue('ℹ'), msg);
    },

    success(msg) {
      console.log(chalk.green('✓'), msg);
    },

    warn(msg) {
      console.log(chalk.yellow('⚠'), msg);
    },

    error(msg) {
      console.error(chalk.red('✖'), msg);
    },

    debug(msg) {
      if (verbose) {
        console.log(chalk.gray('  [debug]'), msg);
      }
    },

    spinner(text) {
      return ora({ text, color: 'cyan' }).start();
    },
  };
}
