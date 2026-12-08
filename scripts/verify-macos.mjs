if(process.platform!=='darwin'||process.arch!=='arm64')throw Error('Native Apple Silicon macOS is required');
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { runNativeScript,persistNativeResult } from './native-script-runner.mjs';
const calculations=['release-unit.mjs','alerts-stage6-notifications.mjs','macos-platform-tests.mjs','loading-stage7-unit.mjs','refresh-stage66-math.mjs','drawing-math.mjs','drawing-stage2-math.mjs','drawing-stage3-math.mjs','drawing-stage4-math.mjs','screener-stage5-math.mjs','streams-stage67c-math.mjs','analysis-stage67d-math.mjs','trend-stage67e1-math.mjs','momentum-stage67e2-math.mjs','volume-stage67e3a-math.mjs','custom-stage67e3b-math.mjs','layout-stage67f-math.mjs','audit-stage67f.mjs','chart-grid-unit.mjs','chart-clock-unit.mjs'];
const interactions=['release-ui.mjs','replay-series-lifecycle-ui.mjs','providers-stage67-ui.mjs','refresh-stage66-ui.mjs','smoke.mjs','watchlist-ui.mjs','global-ui.mjs','terminal-ui.mjs','drawing-stage1-ui.mjs','drawing-stage2-ui.mjs','drawing-stage3-ui.mjs','drawing-stage4-ui.mjs','drawing-stage4-future-ui.mjs','screener-stage5-ui.mjs','alerts-stage6-ui.mjs','watchlists-stage65-files.mjs','watchlists-stage65-ui.mjs','refresh-stage66-viewport.mjs','hyperliquid-stage67b-ui.mjs','streams-stage67c-ui.mjs','analysis-stage67d-ui.mjs','analysis-stage67d-navigation.mjs','trend-stage67e1-ui.mjs','trend-stage67e1-settings.mjs','momentum-stage67e2-settings.mjs','momentum-stage67e2-ui.mjs','volume-stage67e3a-ui.mjs','custom-stage67e3b-ui.mjs','layout-stage67f-ui.mjs','cleanup-stage67e11-ui.mjs','drawing-stage7-live-gesture.mjs','lifecycle-stage7-ui.mjs','chart-grid-ui.mjs','order-flow-ui.mjs','study-pane-resize-ui.mjs','study-legend-ui.mjs','watchlist-panel-ui.mjs','watchlist-management-ui.mjs','symbol-search-ui.mjs'];
interactions.push('watchlist-refresh-race-ui.mjs');
interactions.push('watchlist-actions-ui.mjs');
interactions.push('interval-favorites-ui.mjs', 'toolbar-polish-ui.mjs', 'advanced-timeframes-ui.mjs');
calculations.push('advanced-timeframes-math.mjs', 'reference-analysis-math.mjs', 'volume-candles-math.mjs', 'renko-math.mjs', 'kagi-math.mjs', 'point-and-figure-math.mjs', 'range-bars-math.mjs', 'candle-revision-unit.mjs', 'benchmark-revision-unit.mjs');
interactions.push('reference-analysis-ui.mjs');
interactions.push('index-chart-ui.mjs');
calculations.push('pine-study-math.mjs');
calculations.push('b1-indicator-math.mjs','envelope-math.mjs');
interactions.push('pine-workspace-ui.mjs');
interactions.push('chart-menu-ui.mjs');
interactions.push('chart-ui-cleanup.mjs');
interactions.push('volume-indicator-ui.mjs');
interactions.push('volume-redesign-ui.mjs');
interactions.push('volume-legend-ui.mjs');
interactions.push('reference-study-legend-ui.mjs');
calculations.push('performance-diagnostics-unit.mjs');
calculations.push('source-revision-unit.mjs');
calculations.push('fullscreen-coordination-unit.mjs');
calculations.push('native-runner-regression.mjs');
interactions.push('performance-diagnostics-ui.mjs');
calculations.push('object-inspection-math.mjs');
interactions.push('object-inspection-ui.mjs','b1-settings-ui.mjs','envelope-ui.mjs','balance-of-power-ui.mjs');
const args = process.argv.slice(2);
const hosted = process.env.GITHUB_ACTIONS === 'true';
const resume = args.includes('--resume');
const rerun = new Set((args.find(arg => arg.startsWith('--rerun='))?.slice(8) || '').split(',').filter(Boolean));
const focused = args.includes('--cleanup-focused');
if (hosted && (resume || rerun.size || focused)) throw Error('Hosted acceptance requires a fresh complete suite');
const mode = focused ? 'cleanup-focused' : args.includes('--math') ? 'math' : args.includes('--ui') ? 'ui' : 'all';
const selected = focused ? [
  'custom-stage67e3b-ui.mjs', 'volume-legend-ui.mjs', 'analysis-stage67d-ui.mjs',
  'volume-stage67e3a-ui.mjs', 'custom-stage67e3b-ui.mjs', 'layout-stage67f-ui.mjs',
] : mode === 'math' ? calculations : mode === 'ui' ? interactions : [...calculations, ...interactions];
const file = 'test-results/macos-' + mode + '.json';
const checkpointPath = file.replace(/\.json$/, '-checkpoints.jsonl');
const runId = randomUUID();
const deadline = Date.now() + (mode === 'math' ? 6 : 48) * 60 * 1000;
const interrupted = new AbortController();
for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal, () => interrupted.abort(signal));
await mkdir('test-results', { recursive: true });
let previous = [];
if (resume) {
  try { previous = JSON.parse(await readFile(file, 'utf8')).results; }
  catch { /* A missing local result starts a new suite. */ }
}
await writeFile(checkpointPath, '');
const mark = event => appendFileSync(checkpointPath, JSON.stringify({ ...event, runId }) + '\n');
const results = [];
const saveResults = complete => persistNativeResult(file, {
  run_id:runId, complete, expected_scripts:selected.length,
  host_platform:process.platform, host_architecture:process.arch,
  results, fixtures_not_live_market_acceptance:true,
});
await saveResults(false);
for (const script of selected) {
  const old = previous.find(row => row.script === script && row.exit_code === 0);
  if (old && !rerun.has(script)) {
    results.push({ ...old, reused:true });
    await saveResults(false);
    continue;
  }
  mark({ event:'dispatch', at:Date.now(), script });
  console.log('RUN ' + process.platform + ' ' + script);
  const row = await runNativeScript(script, { mark, deadline, interrupted:interrupted.signal });
  results.push(row);
  await saveResults(false);
  mark({ event:'result-persisted', at:Date.now(), script, exit_code:row.exit_code });
  if (row.failure && row.failure.kind !== 'child-nonzero') break;
}
const complete = results.length === selected.length;
await saveResults(complete);
const failed = results.filter(row => row.exit_code !== 0);
if (failed.length || !complete) {
  console.error(`FAIL ${failed.length}/${selected.length} scripts on ${process.platform}: ${failed.map(row => row.script).join(', ')}`);
  if (!complete) console.error(`Native suite stopped after ${results.length}/${selected.length} scripts.`);
  process.exitCode = 1;
} else {
  console.log('PASS ' + results.length + ' scripts on ' + process.platform + '; fixtures do not establish live-provider or native release acceptance.');
}
