import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { boundedNativeOperation, CLEANUP_BUDGET_MS } from './native-cleanup.mjs';
import { nativeScriptBudget } from './native-script-runner.mjs';

// This helper is called only from a failing test. Detailed state stays on the runner.
export async function captureFailure({ script, directory, error, context, page, observations, errors, consoleErrors, screenshotPath }) {
  const started = performance.now();
  // Reserve directory creation, record persistence and the B4 summary before cleanup.
  const reserve = CLEANUP_BUDGET_MS + 600;
  const budget = Math.min(1500, nativeScriptBudget(script) - process.uptime() * 1000 - reserve,
    Number(process.env.GMT_UI_EVIDENCE_DEADLINE || Infinity) - Date.now() - reserve);
  if (!(budget > 100)) {
    console.error('GMT local evidence unavailable: insufficient time for screenshot and state');
    return;
  }
  const record = { phase:'post-failure', error:String(error.stack ?? error), callLog:error.log,
    context, rendererErrors:errors, consoleErrors, unavailable:[] };
  try {
    await boundedNativeOperation('Prepare failure directory', () => mkdir(directory,{recursive:true}), 100);
    await Promise.all(Object.entries({
      screenshot:() => page.screenshot({path:screenshotPath ?? join(directory,'failure.png'),timeout:Math.floor(budget)}),
      ...observations,
    }).map(async ([key, operation]) => {
      try {
        const value = await boundedNativeOperation(key, operation, budget);
        record[key] = key === 'screenshot' ? (screenshotPath ?? 'failure.png') : value;
      } catch {
        record.unavailable.push(key);
      }
    }));
    record.elapsedMs = Math.round(performance.now() - started);
    await boundedNativeOperation('Write failure record', () =>
      writeFile(join(directory,'failure.json'),JSON.stringify(record,null,2),{mode:0o600}), 250);
    return record;
  } catch {
    console.error('GMT local evidence unavailable: failure record could not be written');
  }
}

// Both snapshots execute inside the renderer and return only fields used for attribution.
export function watchlistSnapshot(requested) {
  const element = node => {
    if (!node) return null;
    const r=node.getBoundingClientRect(), style=getComputedStyle(node);
    const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return {type:node.tagName, enabled:!node.matches(':disabled'), visible:r.width>0 && r.height>0 && style.visibility==='visible',
      rect:r.toJSON(), hit:hit?.closest('[data-testid]')?.dataset.testid ?? hit?.tagName, centerWithin:node.contains(hit)};
  };
  const trigger=document.querySelector('[data-testid="watchlist-dropdown"]');
  const choices=[...document.querySelectorAll('[data-testid^="watchlist-choice-"]')];
  return {trigger:element(trigger), expanded:trigger?.getAttribute('aria-expanded'), active:trigger?.dataset.activeList,
    generation:document.querySelector('[data-testid="watchlist-sidebar"]')?.dataset.quoteGeneration,
    popover:element(document.querySelector('.watchlist-popover')), choices:choices.map(n=>n.dataset.testid),
    requested:element(choices.find(n=>n.dataset.testid==='watchlist-choice-'+requested)),
    focus:document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName};
}

export function crosshairSnapshot({time,id}) {
  const host=document.querySelector('[data-testid="pane-0"] .chart-canvas'), chart=host?.__chart;
  const dock=document.querySelector('[data-testid="chart-data-window"]');
  const output=dock?.querySelector('[data-inspected-study="'+id+'"] [data-output]');
  const scale=chart?.timeScale();
  return {actual:host?.dataset.crosshairTime,last:host?.dataset.lastRenderedTime,
    logical:scale?.timeToIndex(time,false), coordinate:scale?.timeToCoordinate(time), visibleLogical:scale?.getVisibleLogicalRange(),
    visibleTime:scale?.getVisibleRange(), scroll:scale?.scrollPosition(), chart:host?.getBoundingClientRect().toJSON(),
    panes:chart?.panes().map((p,i)=>({size:chart.paneSize(i),bounds:p.getHTMLElement()?.getBoundingClientRect().toJSON()})),
    dockTime:dock?.dataset.candleTime,reading:output?.getAttribute('data-value'),formatted:output?.textContent};
}

// If both the test and close fail, preserve the original thrown assertion.
// isolated-electron independently journals the cleanup error for runner acceptance.
export async function closeAfterDiagnostic(app, primaryError) {
  try { await app?.close(); }
  catch (error) {
    if (!primaryError) throw error;
    console.error('GMT native diagnostic cleanup also failed');
  }
}
