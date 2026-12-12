import { writeSync } from 'node:fs';
import { captureFailure } from './native-ui-failure-evidence.mjs';

// The parent independently validates these small records before publishing a failure.
export function terminalMark(record) {
  try { writeSync(2, 'GMT terminal ' + record + '\n'); } catch { /* diagnostic sink closed */ }
}

export async function reportTerminalFailure(error, page, capture = captureFailure, mark = terminalMark) {
  try {
    const kind = error?.code === 'ERR_ASSERTION' ? 'AssertionError' : error?.name;
    const category = ['AssertionError','ExpectError','TimeoutError','TypeError','Error'].includes(kind) ? kind : 'other';
    const matcher = error?.matcherResult?.name ?? error?.operator;
    const detail = ['strictEqual','deepStrictEqual','toBe','toEqual','toHaveCount','toHaveText','toHaveAttribute',
      'toBeVisible','toBeEnabled','toBeLessThan','toBeGreaterThan'].includes(matcher) ? matcher : 'unspecified';
    const location = String(error?.stack ?? '').slice(0, 8192).match(/(?:^|\n)\s*at [^\n]*[/\\]terminal-ui\.mjs:(\d{1,7}):(\d{1,7})\)?(?:\n|$)/);
    mark('failure ' + [category, detail, location?.[1] ?? '-', location?.[2] ?? '-'].join(' '));
    let screenshot = 'unavailable', inspection = 'unavailable';
    try {
      if (page) {
        const record = await capture({script:'terminal-ui.mjs', directory:'test-results/terminal-diagnostics', error:{stack:category}, page,
          screenshotPath:'test-results/professional-failure.png',
          observations:{chartCount:() => page.locator('.chart-canvas').count()}});
        if (record) {
          screenshot = record.unavailable.includes('screenshot') ? 'failed' : 'ok';
          inspection = record.unavailable.includes('chartCount') ? 'failed' : 'ok';
        }
      }
    } finally {
      mark('collection ' + screenshot + ' ' + inspection);
    }
  } finally {
    throw error;
  }
}
