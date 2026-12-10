// Test-only. Playwright serializes these observers into the fixture processes.
import { boundedNativeOperation, CLEANUP_BUDGET_MS } from './native-cleanup.mjs';
import { nativeScriptBudget } from './native-script-runner.mjs';

export function paneHistoryState() {
  const pane = document.querySelector('[data-testid="pane-0"]');
  if (!pane) return null;
  const canvas = pane.querySelector('.chart-canvas');
  const loading = pane.querySelector('[data-testid="chart-loading-0"]');
  const identity = canvas?.dataset.chartInstance;
  return {
    selected: pane.querySelector('.legend-timeframe')?.textContent?.split('·')[0].trim(),
    accepted: canvas?.dataset.historyInterval,
    absent: canvas ? !canvas.hasAttribute('data-history-interval') : null,
    dailyIdentity: identity ? identity.startsWith('yahoo:ICICIBANK.NS:NSE:equity/1d/') : null,
    creations: canvas?.dataset.chartCreations ? Number(canvas.dataset.chartCreations) : null,
    loading: Boolean(loading), waiting: Boolean(loading?.textContent.includes('Waiting for provider')),
    error: Boolean(pane.querySelector('[data-testid="chart-error-0"]')),
  };
}

// Observe main-process fetch without intercepting, reading bodies or retaining URL/header values.
export function startHistoryProbe() {
  const dc = process.getBuiltinModule('node:diagnostics_channel');
  const created = dc.channel('undici:request:create');
  const headers = dc.channel('undici:request:headers');
  const requests = new WeakSet();
  const state = { requests: 0, headersObserved: false };
  function create({ request }) {
    if (typeof request?.path !== 'string' || !request.path.startsWith('/api/history?')) return;
    let url;
    try { url = new URL(request.path, request.origin); } catch { return; }
    if (url.hostname === '127.0.0.1' && url.pathname === '/api/history' &&
        url.searchParams.get('symbol') === 'yahoo:ICICIBANK.NS:NSE:equity' && url.searchParams.get('interval') === '1d') {
      requests.add(request);
      state.requests++;
    }
  }
  function response({ request }) {
    if (requests.has(request)) state.headersObserved = true;
  }
  created.subscribe(create);
  headers.subscribe(response);
  function stop() {
    created.unsubscribe(create);
    headers.unsubscribe(response);
    clearTimeout(timer);
    delete globalThis.__gmtBopProbe;
  }
  // Also detach if the test driver or its transport disappears.
  const timer = setTimeout(stop, 35000);
  timer.unref();
  globalThis.__gmtBopProbe = () => { stop(); return state; };
}

const interval = v => ['1m','5m','10m','15m','30m','1h','4h','1d','1w','1M','1Y'].includes(v) ? v : null;
const integer = v => Number.isSafeInteger(v) && v >= 0 && v <= 1000000 ? v : null;
const flag = v => typeof v === 'boolean' ? v : null;

export function bopHistorySummary({phase, capture, before, after, network, elapsedMs, rendererErrors}) {
  return {
    test: 'bop-restart-daily', phase: ['click','history-assertion'].includes(phase) ? phase : null,
    capture: ['observed','partial','unavailable','budget'].includes(capture) ? capture : 'unavailable',
    requested: '1d', previous: interval(before?.accepted), selected: interval(after?.selected),
    accepted: interval(after?.accepted), attributeAbsent: flag(after?.absent), dailyIdentity: flag(after?.dailyIdentity),
    requestObserved: integer(network?.requests) === null ? null : network.requests > 0,
    matchingRequests: integer(network?.requests), responseHeadersObserved: flag(network?.headersObserved),
    // The renderer lease order and decoded response body are private to the application.
    requestOrder: null, responseInterval: null, responseCandles: null,
    loading: flag(after?.loading), waiting: flag(after?.waiting), error: flag(after?.error),
    creations: integer(after?.creations), rendererErrors: integer(rendererErrors), elapsedMs: integer(elapsedMs),
  };
}

export const bopProbeBudget = () => Math.floor(Math.min(450,
  nativeScriptBudget('balance-of-power-ui.mjs') - process.uptime()*1000 - CLEANUP_BUDGET_MS - 600,
  Number(process.env.GMT_UI_EVIDENCE_DEADLINE || Infinity) - Date.now() - CLEANUP_BUDGET_MS - 600));

export async function readBopEvidence(operation, budget = bopProbeBudget()) {
  if (!(budget > 0)) return null;
  try { return await boundedNativeOperation('Read BOP observation', operation, budget); }
  catch { return null; }
}

export async function reportBopFailure(error, context, observe, emit = console.error, budget = bopProbeBudget()) {
  try {
    const observed = await readBopEvidence(observe, budget);
    const capture = budget <= 0 ? 'budget' : !observed ? 'unavailable' :
      observed.after && observed.network ? 'observed' : 'partial';
    const summary = bopHistorySummary({...context, after:observed?.after, network:observed?.network, capture});
    emit('GMT BOP history failure ' + JSON.stringify(summary));
  } finally {
    throw error;
  }
}
