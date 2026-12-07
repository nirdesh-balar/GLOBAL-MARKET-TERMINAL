import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron, expect, sourceElectron} from './isolated-electron.mjs';
import {openInspectionTab,selectChartStyle} from './chart-menu-controls.mjs';

const profile = await mkdtemp(join(tmpdir(),'gmt-advanced-interval-'));
const shots = 'test-results/advanced-timeframes';
const errors = [];
let app, page;
const button = name => page.getByRole('button',{name,exact:true});
const canvas = id => page.getByTestId('pane-'+id).locator('.chart-canvas');
const api = path => page.evaluate(p=>window.terminal.request(p),path);
const workspace = () => api('/workspace');
const menu = () => button('Active timeframe menu');
const custom = () => button('Add custom interval');
const select = frame => button('Select '+frame+' interval');
const favorite = frame => button('Favorite interval '+frame);
const remove = frame => button('Delete custom interval '+frame);
const instances = () => page.locator('.chart-canvas').evaluateAll(nodes=>nodes.map(n=>n.dataset.chartInstance));
async function launch() {
  app=await _electron.launch({executablePath:sourceElectron,args:['.'],env:{...process.env,IMT_TEST_DATA_DIR:profile,
    IMT_OFFLINE:'1',IMT_UI_FIXTURE:'1',IMT_ADVANCED_INTERVAL_UI:'1'}});
  page=await app.firstWindow();
  page.on('pageerror',err=>errors.push(err.message));
  await page.setViewportSize({width:1440,height:850});
  await expect(canvas('0')).toHaveAttribute('data-rendered-bars',/^[1-9]/,{timeout:45000});
}
try {
  await mkdir(shots,{recursive:true});
  await launch();
  await button('Chart layout').click(); await button('Layout 2').click();
  await expect(canvas('1')).toHaveAttribute('data-rendered-bars',/^[1-9]/,{timeout:45000});
  // The Watchlist owns an independent quote queue. Close it before measuring chart requests.
  await button('Toggle sidebar').click();
  await expect(page.getByTestId('watchlist-sidebar')).toHaveCount(0);
  const before=await workspace(), instance=await instances();
  await expect.poll(async()=>{const s=await api('/api/history/status');return s.queued+s.active;},{timeout:30000}).toBe(0);
  const stats=await api('/api/history/status');
  const header=()=>page.locator('.terminal-header');
  assert.equal((await header().boundingBox()).height,46);
  await menu().focus();await menu().press('ArrowDown');await custom().click();
  await page.getByLabel('Interval count').fill('2');await page.getByLabel('Interval unit').selectOption('d');
  await expect(page.getByRole('status').filter({hasText:'trading-day anchor'})).toBeVisible();
  await expect(button('Add interval')).toBeDisabled();
  await page.getByLabel('Interval unit').selectOption('m');
  await page.getByLabel('Interval count').fill('0');await expect(button('Add interval')).toBeDisabled();
  await page.getByLabel('Interval count').fill('5');await expect(button('Add interval')).toBeDisabled();
  await page.getByLabel('Interval count').fill('10');
  await expect(page.getByText(/10m from 5m/)).toBeVisible();
  await page.screenshot({path:join(shots,'custom-dark.png')});
  await button('Add interval').click();await favorite('10m').click();await select('10m').press('Escape');
  await expect(menu()).toBeFocused();
  await expect.poll(async()=>(await workspace()).custom_intervals).toEqual(['10m']);
  assert.equal((await api('/api/history/status')).provider_requests,stats.provider_requests);
  assert.equal((await api('/api/history/status')).history_requests,stats.history_requests);
  assert.deepEqual(await instances(),instance);
  await button('Active timeframe 10m').click();
  await expect(canvas('0')).toHaveAttribute('data-history-interval','10m',{timeout:30000});
  await expect(canvas('0')).toHaveAttribute('data-rendered-bars',/^[1-9]/);
  await expect(page.getByTestId('pane-0')).toContainText('derived · 5m source · Historical only');
  await expect.poll(async()=>(await workspace()).panes[0].timeframe).toBe('10m');
  assert.equal((await workspace()).panes[1].timeframe,before.panes[1].timeframe);
  const symbol=(await workspace()).panes[0].canonical_id;
  const history=await api('/api/history?interval=10m&symbol='+encodeURIComponent(symbol));
  const bars=history.candles;
  assert.equal(Number(await canvas('0').getAttribute('data-last-close')), bars.at(-1).close);
  assert.ok(Number(await canvas('0').getAttribute('data-study-count'))>0);
  await openInspectionTab(page,'Data Window');
  await canvas('0').hover({position:{x:160,y:180}});
  const inspector=page.getByTestId('chart-data-window');
  await expect(inspector).toContainText('Crosshair bar');
  const at=Number(await inspector.getAttribute('data-candle-time'));
  const inspected=bars.find(r=>r.time===at);
  for (const key of ['open','high','low','close'])
    assert.ok(Math.abs(Number((await inspector.getByTestId('inspect-'+key).innerText()).replaceAll(',',''))-inspected[key])<0.0051);
  await button('Close inspection dock').click();
  await page.getByTestId('drawing-category-lines').click();await page.getByTestId('drawing-tool-horizontal').click();
  await canvas('0').click({position:{x:150,y:170}});
  const drawings=async()=>Object.values((await workspace()).panes[0].drawing_sets).flat();
  await expect.poll(async()=>(await drawings()).length).toBe(1);
  const anchor=(await drawings())[0].anchors[0];
  assert.ok(bars.some(r=>r.time===anchor.time));
  for (const style of ['renko','kagi','point-and-figure','range-bars','candles']) {
    await selectChartStyle(page,style);
    await expect.poll(async()=>(await workspace()).panes[0].chart_type).toBe(style);
    assert.equal(Number(await canvas('0').getAttribute('data-last-close')),bars.at(-1).close);
  }
  await button('Historical replay').click();
  await expect(canvas('0')).toHaveAttribute('data-replay','true');
  assert.ok(Number(await canvas('0').getAttribute('data-rendered-bars'))<bars.length);
  await button('Exit replay').click();
  await app.close();app=undefined;await launch();
  await expect(canvas('0')).toHaveAttribute('data-history-interval','10m',{timeout:30000});
  await expect(button('Active timeframe 10m')).toHaveAttribute('aria-pressed','true');
  assert.deepEqual((await drawings())[0].anchors[0],anchor);
  await button('Toggle theme').click();await menu().click();await custom().click();
  await page.screenshot({path:join(shots,'custom-light.png')});
  await expect(remove('10m')).toBeDisabled();
  await favorite('10m').click();await expect.poll(async()=>(await workspace()).favorite_intervals.includes('10m')).toBe(false);
  assert.equal((await workspace()).panes[0].timeframe,'10m');
  await select('1d').click();await menu().click();await remove('10m').click();
  await expect.poll(async()=>(await workspace()).custom_intervals).toEqual([]);
  assert.deepEqual((await drawings())[0].anchors[0],anchor);
  assert.equal((await header().boundingBox()).height,46);
  assert.deepEqual(errors,[]);
  console.log('PASS custom validation, provenance, 46px toolbar, favorites, restart, independent panes, presentation budgets, crosshair OHLC, studies, drawing anchor, price styles and replay.');
} finally {
  await app?.close();
  await rm(profile,{recursive:true,force:true});
}
