import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron, expect, sourceElectron} from './isolated-electron.mjs';
import {moveCrosshairToCandle} from './chart-crosshair.mjs';
import {openInspectionTab} from './chart-menu-controls.mjs';

const profile = await mkdtemp(join(tmpdir(), 'gmt-bop-'));
const output = 'test-results/balance-of-power';
const errors = [];
let app, page;
const button = name => page.getByRole('button', {name, exact:true});
const canvas = () => page.getByTestId('pane-0').locator('.chart-canvas');
const request = path => page.evaluate(p => window.terminal.request(p), path);
async function launch() {
  app = await _electron.launch({executablePath:sourceElectron, args:['.'], env:{
    ...process.env, IMT_TEST_DATA_DIR:profile, IMT_UI_FIXTURE:'1', IMT_VOLUME_REDESIGN_UI:'1', IMT_OFFLINE:'1',
  }});
  page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({width:1440, height:834});
  await expect(button('Indicators')).toBeVisible({timeout:45000});
}
async function counters() {
  const {history_requests,provider_requests} = await request('/api/history/status');
  return [history_requests, provider_requests, await canvas().getAttribute('data-chart-creations')];
}
function plotted(color) {
  return canvas().evaluate((el, color) => el.__chart.panes().slice(1)
    .flatMap(p => p.getSeries()).find(s => s.options().color?.startsWith(color))?.data() ?? [], color);
}
await mkdir(output, {recursive:true});
try {
  await launch();
  await button('Chart layout').click();
  await button('Layout 1').click();
  await page.getByTestId('watchlist-symbol-ICICIBANK-EQ').click();
  await button('Active timeframe 15m').click();
  await expect(canvas()).toHaveAttribute('data-history-interval','15m',{timeout:30000});
  await expect.poll(() => canvas().evaluate(el => el.__mainSeries.data().length)).toBeGreaterThan(20);
  const before = await counters();
  await button('Indicators').click();
  for (const term of ['BOP','Balance of Power']) {
    await page.getByLabel('Search indicators').fill(term);
    await expect(page.locator('.indicator-catalog button[aria-label^="Add "]')).toHaveCount(1);
    await expect(button('Add Balance of Power')).toBeEnabled();
  }
  await button('Add Balance of Power').click();
  await page.getByRole('button',{name:/^Active indicators/}).click();
  const id = (await page.locator('.active-indicators .indicator-row').last().getAttribute('data-testid')).slice('indicator-'.length);
  await button('Settings '+id).click();
  const dialog = page.getByRole('dialog',{name:'Indicator settings',exact:true});
  await dialog.getByRole('tab',{name:'Inputs',exact:true}).click();
  for (const name of ['Length','Indicator source']) await expect(dialog.getByLabel(name,{exact:true})).toHaveCount(0);
  await dialog.getByRole('tab',{name:'Style',exact:true}).click();
  const color = dialog.getByLabel('Balance of Power color',{exact:true});
  await expect(color).toHaveValue('#ff5252');
  await color.fill('#22abcd');
  await dialog.getByLabel('Precision',{exact:true}).selectOption('4');
  await button('Apply settings').click();
  await button('Close indicators').click();
  await expect.poll(async () => (await plotted('#22abcd')).length).toBeGreaterThan(20);
  const bars = await canvas().evaluate(el => el.__mainSeries.data());
  const points = new Map((await plotted('#22abcd')).map(p => [p.time,p.value]));
  for (const bar of bars) {
    if (bar.high===bar.low) assert.equal(points.get(bar.time),undefined);
    else assert.ok(Math.abs(points.get(bar.time)-(bar.close-bar.open)/(bar.high-bar.low))<1e-10);
  }
  assert.deepEqual(await counters(),before);
  await openInspectionTab(page,'Data Window');
  const target = bars.slice(0,-5).filter(b=>b.high>b.low).at(-1);
  await moveCrosshairToCandle(page,canvas(),target.time);
  const inspector = page.getByTestId('chart-data-window');
  await expect(inspector).toHaveAttribute('data-candle-time',String(target.time));
  const reading = inspector.locator('[data-inspected-study="'+id+'"] [data-output="Balance of Power"]');
  await expect(reading).toHaveCount(1);
  await expect.poll(async () => Number(await reading.getAttribute('data-value'))).toBeCloseTo(points.get(target.time),4);
  await page.screenshot({path:join(output,'historical-reading.png')});
  await expect.poll(async () => (await request('/workspace')).panes[0].indicators.find(c=>c.id===id)?.line_options?.['Balance of Power']?.color).toBe('#22abcd');
  await app.close();
  await launch();
  await expect.poll(async () => (await plotted('#22abcd')).length).toBeGreaterThan(20);
  await expect(page.getByTestId('study-controls-0-'+id).locator('.study-legend-name')).toHaveText('Balance of Power');
  assert.deepEqual(errors,[]);
  console.log('PASS Balance of Power catalogue, settings, signed plot, historical reading, request counts and restart.');
} finally {
  try { await app?.close(); } finally { await rm(profile,{recursive:true,force:true}); }
}
