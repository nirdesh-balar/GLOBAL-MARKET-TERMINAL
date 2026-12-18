import { _electron as electron, expect } from './isolated-electron.mjs';
import {chooseWatchlist, filterWatchlist, openWatchlistOptions} from './watchlist-controls.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const profile = await mkdtemp(join(tmpdir(), 'gmt-actions-ui-'));
await mkdir('test-results', { recursive: true });
const errors = [];
let app, page;

const launch = () => electron.launch({
  executablePath: resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
  args: ['.'],
  env: { ...process.env, IMT_TEST_DATA_DIR: profile, IMT_UI_FIXTURE: '1', IMT_OFFLINE: '1' },
  timeout: 60000,
});

const request = (p, m = 'GET', b) => page.evaluate(([p, m, b]) => window.terminal.request(p, m, b), [p, m, b]);

try {
  console.log('STARTING WATCHLIST ROW ACTIONS UI TEST...');
  app = await launch();
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));

  await expect(page.getByTestId('watchlist-sidebar')).toBeVisible({ timeout: 60000 });
  await expect(page.locator('.chart-overlay')).toHaveCount(0, { timeout: 45000 });

  // 1. Populate custom watchlist 'favourites' with 3 real instruments from stocks
  console.log('1. Verifying Custom Watchlist Row Actions for favourites...');
  let w = await request('/workspace');
  const sampleItems = w.watchlists.find(l => l.id === 'stocks')?.items.slice(0, 3) || [];
  assert.ok(sampleItems.length >= 3, 'Must have at least 3 stocks in sample');
  let fav = w.watchlists.find(l => l.id === 'favourites');
  if (!fav) {
    fav = { id: 'favourites', name: 'Favourites', items: [] };
    w.watchlists.push(fav);
  }
  fav.items = sampleItems;
  const chart = w.panes[0];
  assert.ok(chart.indicators.length > 0);
  chart.drawing_sets[chart.canonical_id + '/' + chart.timeframe] = [{
    id: 'watchlist-recovery-line', kind: 'horizontal', version: 2,
    anchors: [{time: 1704067200, price: 100}], color: '#f4bd61', width: 1, params: {},
  }];
  w.active_watchlist = 'favourites';
  w.sidebar.sort = 'manual';
  await request('/workspace', 'PUT', w);
  await page.reload();
  await expect(page.getByTestId('watchlist-sidebar')).toBeVisible({ timeout: 60000 });
  await expect(page.locator('.chart-overlay')).toHaveCount(0, { timeout: 45000 });

  const symbol0 = sampleItems[0].symbol;
  const symbol1 = sampleItems[1].symbol;
  const symbol2 = sampleItems[2].symbol;

  // Verify rows are present
  await expect(page.locator('.watch-row')).toHaveCount(3);

  // 2. Test row 0: Alert button MUST NOT exist anywhere in watchlist rows
  console.log('2. Verifying Alert button is removed from watchlist rows...');
  await expect(page.locator('.watch-alert-button')).toHaveCount(0);
  await expect(page.locator('.watch-row button:has-text("Alert")')).toHaveCount(0);
  console.log('PASS: No Alert button exists in watchlist rows.');

  // 3. Test Up, Down, Remove buttons on row 0
  console.log(`3. Verifying Up, Down, and Remove buttons on row 0 (${symbol0})...`);
  const row0 = page.locator('.watch-row').filter({ has: page.getByTestId(`watchlist-symbol-${symbol0}`) });
  const row0Up = page.getByLabel(`Move up ${symbol0}`, { exact: true });
  const row0Down = page.getByLabel(`Move down ${symbol0}`, { exact: true });
  const row0Remove = page.getByLabel(`Remove ${symbol0}`, { exact: true });

  await expect(row0Up).toBeVisible();
  await expect(row0Down).toBeVisible();
  await expect(row0Remove).toBeVisible();

  // Check tooltips
  assert.equal(await row0Up.getAttribute('title'), 'Move up');
  assert.equal(await row0Down.getAttribute('title'), 'Move down');
  assert.equal(await row0Remove.getAttribute('title'), 'Remove from watchlist');

  // row 0 is first row (n=0), so Move Up must be disabled
  await expect(row0Up).toBeDisabled();
  // Move Down must be enabled
  await expect(row0Down).toBeEnabled();

  // 4. Test row 2: Last row, so Move Down must be disabled
  console.log(`4. Verifying boundary disable on last row (${symbol2})...`);
  const row2Up = page.getByLabel(`Move up ${symbol2}`, { exact: true });
  const row2Down = page.getByLabel(`Move down ${symbol2}`, { exact: true });
  await expect(row2Up).toBeEnabled();
  await expect(row2Down).toBeDisabled();
  console.log('PASS: First row Up is disabled, last row Down is disabled.');

  // 5. Check Non-overlapping Layout & Bounding Boxes
  console.log('5. Verifying actions do not overlap price columns, symbol, or exchange name...');
  await row0.hover();
  const row0ActionsBox = await row0.locator('.watch-row-actions').boundingBox();
  const row0SymbolBox = await row0.locator('.watch-select > span:first-child').boundingBox();
  const row0QuoteBox = await row0.locator('.watch-select .quote').boundingBox();
  const row0ChangeBox = await row0.locator('.watch-select .watch-change').boundingBox();

  assert.ok(row0ActionsBox && row0SymbolBox && row0QuoteBox && row0ChangeBox);
  // Actions must be strictly to the right of Change box (or dedicated right area)
  assert.ok(row0ActionsBox.x >= row0ChangeBox.x + row0ChangeBox.width - 2, 
    `Actions box (${row0ActionsBox.x}) should not overlap Change box (${row0ChangeBox.x} + ${row0ChangeBox.width})`);
  assert.ok(row0QuoteBox.x + row0QuoteBox.width <= row0ChangeBox.x + 2,
    `Quote box should be to the left of Change box`);
  console.log('PASS: Actions reside in dedicated right-side area with ZERO numeric data overlap.');

  const targets = await Promise.all([row0Up,row0Down,row0Remove].map(button => button.boundingBox()));
  assert.ok(targets.every(box => box && box.width >= 20 && box.height >= 24));
  assert.ok(targets[0].x + targets[0].width < targets[1].x);
  assert.ok(targets[1].x + targets[1].width < targets[2].x);
  for (const cell of ['.quote','.watch-num-change','.watch-change']) {
    const box=await row0.locator(cell).boundingBox();
    assert.ok(box && box.x + box.width <= targets[0].x);
  }
  const rows = page.locator('.watch-row');
  const sidebar = page.getByTestId('watchlist-sidebar');
  const order = () => rows.evaluateAll(elements => elements.map(row => row.dataset.identity));
  const rowFor = id => rows.locator(`xpath=self::*[@data-identity="${id}"]`);
  const storedOrder = async (listId = 'favourites') => (await request('/workspace')).watchlists
    .find(list => list.id === listId).items.map(row => row.canonical_id);
  const settled = () => expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');
  const clickArrow = async (id, direction) => {
    const row = rowFor(id);
    await row.hover();
    await row.getByRole('button', {name:new RegExp('^Move '+direction+' ')}).click();
  };
  const originalPanes = (await request('/workspace')).panes;
  const originalOrder = sampleItems.map(row => row.canonical_id);
  // Automatic ordering supplies the initial visible sequence for the first move.
  for (const [column, direction] of [['Last Price','down'], ['Last Price','up'], ['Symbol','down'], ['Change %','up']]) {
    await page.getByLabel('Sort by '+column,{exact:true}).click();
    const visible = await order();
    const id = visible[1], target = direction === 'down' ? 2 : 0;
    const expected = [...visible];
    [expected[1], expected[target]] = [expected[target], expected[1]];
    await expect(rowFor(id).getByRole('button',{name:new RegExp('^Move '+direction+' ')})).toHaveAttribute('title',/switch to Manual order/);
    await clickArrow(id, direction);
    await expect.poll(order).toEqual(expected);
    await expect.poll(storedOrder).toEqual(expected);
    await expect(sidebar.locator('.sort-arrow')).toHaveCount(0);
    await expect(sidebar.locator('.status-text').filter({hasText:'Switched to Manual order'})).toBeVisible();
    assert.equal((await request('/workspace')).sidebar.sort,'manual');
    if (column==='Last Price' && direction==='down') {
      await rowFor(id).hover();
      await sidebar.screenshot({path:'test-results/watchlist-after-last.png'});
    }
  }
  // Restore initial positions through the controls before the manual boundary checks.
  for (const [i,id] of originalOrder.entries()) {
    while ((await order()).indexOf(id) > i) {
      const before = (await order()).indexOf(id);
      await clickArrow(id,'up');
      await expect.poll(async ()=>(await order()).indexOf(id)).toBe(before-1);
    }
  }
  console.log('PASS both LAST directions, symbol and percentage sort to Manual; visible order equals saved order.');
  // 7. Test Move Down / Move Up reordering
  console.log('7. Verifying Move Down reordering...');
  await row0.hover();
  await row0Down.click();
  await expect.poll(async () => {
    const list = (await request('/workspace')).watchlists.find(l => l.id === 'favourites');
    return list.items[1].symbol;
  }).toBe(symbol0);
  console.log(`PASS: Move Down shifted ${symbol0} to index 1.`);

  // Move it back up
  const row1 = page.locator('.watch-row').filter({ has: page.getByTestId(`watchlist-symbol-${symbol0}`) });
  await row1.hover();
  await page.getByLabel(`Move up ${symbol0}`, { exact: true }).click();
  await expect.poll(async () => {
    const list = (await request('/workspace')).watchlists.find(l => l.id === 'favourites');
    return list.items[0].symbol;
  }).toBe(symbol0);
  console.log(`PASS: Move Up restored ${symbol0} to index 0.`);

  // 8. Test Colored Watchlist: Hide Up/Down, Show Remove Flag Only
  console.log('8. Verifying Colored Watchlist row actions...');
  // Assign Red flag to symbol0
  await page.getByTestId(`watchlist-flag-${symbol0}`).click();
  await expect(page.locator('.color-flag-picker-popover')).toBeVisible();
  await page.locator('[data-testid="flag-color-red"]').click();
  await page.waitForTimeout(300);
  // Switch to Red List
  await chooseWatchlist(page,'color:red');
  await page.waitForTimeout(400);
  await expect(page.locator('.watch-row')).toHaveCount(1);

  // In colored list: Up and Down MUST NOT exist
  await expect(page.getByLabel(`Move up ${symbol0}`)).toHaveCount(0);
  await expect(page.getByLabel(`Move down ${symbol0}`)).toHaveCount(0);
  // Remove button must exist with tooltip "Remove flag"
  const coloredRow = page.locator('.watch-row').first();
  await coloredRow.hover();
  const coloredRemove = page.getByLabel(`Remove ${symbol0}`, { exact: true });
  await expect(coloredRemove).toBeVisible();
  assert.equal(await coloredRemove.getAttribute('title'), 'Remove flag');
  console.log('PASS: Colored list hides Up/Down and shows Remove Flag only.');

  // Click remove flag
  await coloredRemove.click();
  await expect(page.locator('.watch-row')).toHaveCount(0);
  console.log('PASS: Remove in colored list clears flag and removes ticker from colored list.');

  // 9. Test Market / System Lists: Up, Down hidden; Remove (X) available to hide ticker
  console.log('9. Verifying System Market List row actions and local hide...');
  await chooseWatchlist(page,'stocks');
  await expect(page.locator('.watch-row').first()).toBeVisible();
  const firstStockSymbol = await page.locator('.watch-row').first().locator('.watch-select > span:first-child > strong').innerText();
  await expect(page.getByLabel(`Move up ${firstStockSymbol}`)).toHaveCount(0);
  await expect(page.getByLabel(`Move down ${firstStockSymbol}`)).toHaveCount(0);
  await expect(page.getByLabel(`Remove ${firstStockSymbol}`)).toHaveCount(1);
  console.log('PASS: System market lists provide Remove (X) while protecting reordering.');

  // 10. Test Context Menu: Create alert option is available
  console.log('10. Verifying Context Menu has Create Alert and proper actions...');
  await page.locator('.watch-row').first().locator('.watch-select').click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'Instrument actions' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Create alert', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  console.log('PASS: Context menu provides Create Alert.');

  // 11. Verify the Alerts workspace can still create an analytical alert.
  console.log('11. Verifying the Alerts workspace can open the alert dialog...');
  await page.getByLabel('Alerts workspace', { exact: true }).click();
  const alerts = page.getByTestId('alerts-page');
  await expect(alerts).toBeVisible();
  await alerts.getByRole('button', { name: 'Create alert', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Create historical alert', exact: true })).toBeVisible();
  await page.getByLabel('Close alert dialog', { exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Return to charts', exact: true }).click();
  await expect(page.getByTestId('alerts-page')).toBeHidden();
  console.log('PASS: Global Alert feature works properly.');

  // 12. Switch back to favourites and take screenshot with hover
  console.log('12. Capturing screenshot with hover actions on custom watchlist...');
  await chooseWatchlist(page,'favourites');
  await expect(page.locator('.watch-row')).toHaveCount(3);
  const hoverRow = page.locator('.watch-row').filter({ has: page.getByTestId(`watchlist-symbol-${symbol1}`) });
  await hoverRow.hover();
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/watchlist-row-actions.png' });
  console.log('PASS: Saved screenshot to test-results/watchlist-row-actions.png');

  assert.deepEqual((await request('/workspace')).panes, originalPanes);
  await settled();
  const setup = await request('/workspace');
  const [a,b,c] = sampleItems;
  const index = setup.watchlists.find(list=>list.id==='indices').items[0];
  // Unavailable legacy rows may share a display ticker while retaining distinct stored IDs.
  const fixtureEquity = (symbol, venue, native) => {
    const id = 'yahoo:'+native+':'+venue+':equity';
    return {...a, token:'0', symbol, exchange:venue, name:'Watchlist fixture', native_id:native, instrument_id:id, canonical_id:id};
  };
  const twin1=fixtureEquity('GMTTEST','BSE','GMTTEST.BO'), twin2=fixtureEquity('GMTTEST','NSE','GMTTEST.NS');
  const mixed='row-actions-mixed';
  setup.watchlists.push({id:mixed,name:'Nifty 2 (fixture)',items:[a,index,b,twin1,c,twin2]});
  const longItems=Array.from({length:48},(_,i)=>fixtureEquity('GMTROW'+i,'NSE','GMTROW'+i+'.NS'));
  setup.watchlists.push({id:'scroll-check', name:'Scroll check',items:longItems});
  setup.active_watchlist=mixed;
  setup.sidebar.groups={...setup.sidebar.groups,[mixed]:['indices_funds']};
  setup.hidden_symbols={...setup.hidden_symbols,[mixed]:[b.canonical_id]};
  await request('/workspace','PUT',setup);
  await page.reload();
  await expect(sidebar).toHaveAttribute('data-watchlist',mixed);
  await expect(sidebar.getByRole('button',{name:'Indices & ETFs'})).toHaveAttribute('aria-expanded','false');
  const query=await filterWatchlist(page);
  await query.fill('GMTTEST');
  await expect(rows).toHaveCount(2);
  await page.getByLabel('Sort by Symbol',{exact:true}).click();
  await expect(rowFor(twin1.canonical_id).getByRole('button',{name:'Move up GMTTEST'})).toBeDisabled();
  await expect(rowFor(twin2.canonical_id).getByRole('button',{name:'Move down GMTTEST'})).toBeDisabled();
  await rowFor(twin2.canonical_id).locator('.watch-select').focus();
  await page.keyboard.press('Control+Shift+ArrowUp');
  const mixedExpected=[a,index,b,twin2,c,twin1].map(r=>r.canonical_id);
  await expect.poll(()=>storedOrder(mixed)).toEqual(mixedExpected);
  await expect.poll(order).toEqual([twin2.canonical_id,twin1.canonical_id]);
  await query.fill('');
  await expect(rows).toHaveCount(4);
  await sidebar.getByRole('button',{name:'Indices & ETFs'}).click();
  await expect(rowFor(index.canonical_id).getByRole('button',{name:/Move (up|down)/})).toHaveCount(2);
  for (const direction of ['up','down']) await expect(rowFor(index.canonical_id).getByRole('button',{name:new RegExp('Move '+direction)})).toBeDisabled();
  // The two unavailable GMTTEST listings tie on LAST, so their saved order
  // breaks the tie inside the Stocks group. Other slots stay filtered or hidden.
  await query.fill('GMTTEST');
  const activePane = page.locator('.chart-pane.active:visible');
  const activePaneId = await activePane.getAttribute('data-testid');
  await page.getByLabel('Sort by Last Price',{exact:true}).click();
  await settled();
  const prior=await request('/workspace');
  assert.equal(prior.sidebar.sort, 'price_desc');
  const beforeFailure = [twin2.canonical_id, twin1.canonical_id];
  await expect.poll(order).toEqual(beforeFailure);
  await app.evaluate(()=>{
    const fetchBefore=globalThis.fetch;
    globalThis.fetch=async(input,options)=>{
      if(new URL(String(input)).pathname==='/api/watchlists/mutate'){
        globalThis.fetch=fetchBefore;
        return Response.json({detail:'Fixture write failure'},{status:503});
      }
      return fetchBefore(input,options);
    };
  });
  const arrow=rowFor(twin1.canonical_id).locator('.watch-row-actions button[aria-label^="Move "]:enabled').first();
  await rowFor(twin1.canonical_id).hover();
  await arrow.focus();
  await arrow.press('Enter');
  await expect(sidebar.locator('.status-text')).toHaveText('Fixture write failure');
  await expect.poll(order).toEqual(beforeFailure);
  assert.deepEqual(await storedOrder(mixed),mixedExpected);
  assert.equal((await request('/workspace')).sidebar.sort,prior.sidebar.sort);
  await settled();
  await expect(page.getByLabel('Sort by Last Price', {exact:true}).locator('.sort-arrow')).toHaveText('▼');
  assert.equal((await request('/workspace')).watchlist_revision, prior.watchlist_revision);
  console.log('PASS watchlist write failure: saved and visible canonical order, revision and LAST sort preserved.');

  // A second writer removes a stock and reverses the surviving membership.
  const removal = await request('/api/watchlists/mutate','POST',{
    action:'remove', id:mixed, instrument:c.canonical_id, revision:prior.watchlist_revision,
  });
  const external = [twin1, twin2, b, index, a].map(row => row.canonical_id);
  const writer = await request('/api/watchlists/mutate','POST',{
    action:'reorder', id:mixed, order:external, revision:removal.watchlist_revision,
  });
  const stockRow=rowFor(twin1.canonical_id);
  await stockRow.hover();
  await stockRow.locator('.watch-row-actions button[aria-label^="Move "]:enabled').first().click();
  await expect(sidebar.locator('.status-text')).toContainText(/changed|reload|conflict/i);
  assert.deepEqual(await storedOrder(mixed),external);
  await expect(sidebar.locator('.sort-arrow')).toHaveCount(1);
  await expect.poll(order).toEqual([twin1.canonical_id, twin2.canonical_id]);
  await expect(page.getByLabel('Sort by Last Price', {exact:true}).locator('.sort-arrow')).toHaveText('▼');
  await settled();
  const reconciled = await request('/workspace');
  assert.equal(reconciled.watchlist_revision, writer.watchlist_revision);
  assert.equal(reconciled.sidebar.sort, prior.sidebar.sort);
  await query.fill('');
  await expect.poll(async () => (await order()).sort()).toEqual(
    [a, index, twin1, twin2].map(row => row.canonical_id).sort());
  assert.equal((await order())[0], index.canonical_id);
  console.log('PASS watchlist revision conflict: external membership and order persisted; UI reconciled under LAST sort and grouping.');

  await query.fill('GMTTEST');
  await expect.poll(order).toEqual([twin1.canonical_id, twin2.canonical_id]);
  await clickArrow(twin1.canonical_id, 'down');
  const recovered = [twin2, twin1, b, index, a].map(row => row.canonical_id);
  await expect.poll(() => storedOrder(mixed)).toEqual(recovered);
  await expect.poll(order).toEqual([twin2.canonical_id, twin1.canonical_id]);
  await expect(sidebar.locator('.sort-arrow')).toHaveCount(0);
  await settled();
  const afterRecovery = await request('/workspace');
  assert.equal(afterRecovery.watchlist_revision, writer.watchlist_revision + 1);
  assert.equal(afterRecovery.sidebar.sort, 'manual');
  assert.deepEqual(afterRecovery.panes, originalPanes);
  await expect(activePane).toHaveAttribute('data-testid', activePaneId);
  console.log('PASS watchlist next reorder: refreshed revision committed once; active chart, indicators and drawing preserved.');
  await query.fill('');
  await chooseWatchlist(page,'scroll-check');
  await expect(page.getByTestId('watchlist-total')).toHaveText(String(longItems.length));
  await expect.poll(()=>storedOrder('scroll-check')).toEqual(longItems.map(item=>item.canonical_id));
  const scrollArea=page.getByTestId('watchlist-rows');
  await scrollArea.evaluate(el=>{el.scrollTop=360;});
  const beforeScrollOrder=await storedOrder('scroll-check');
  const middle=sidebar.locator('.watch-row[data-row-index="17"]');
  await middle.hover();
  const middleId=await middle.getAttribute('data-identity');
  const scrollTop=await scrollArea.evaluate(el=>el.scrollTop);
  assert.ok(scrollTop>0);
  await clickArrow(middleId,'down');
  await expect.poll(async()=>(await storedOrder('scroll-check')).indexOf(middleId)).toBe(beforeScrollOrder.indexOf(middleId)+1);
  assert.equal(await scrollArea.evaluate(el=>el.scrollTop),scrollTop);
  await chooseWatchlist(page,'favourites');
  await expect.poll(order).toHaveLength(3);
  await page.getByLabel('Sort by Last Price',{exact:true}).click();
  await settled();
  const sorted=await order(), expected=[sorted[1],sorted[0],sorted[2]];
  // Hold just the reorder request while a real fixture quote refresh completes.
  await app.evaluate(()=>{
    const fetchBefore=globalThis.fetch;
    globalThis.fetch=async(input,options)=>{
      if(new URL(String(input)).pathname==='/api/watchlists/mutate' && JSON.parse(options.body).action==='reorder'){
        globalThis.fetch=fetchBefore;
        await new Promise(resolve=>{globalThis.resumeWatchlistMove=resolve;});
      }
      return fetchBefore(input,options);
    };
  });
  await clickArrow(sorted[1],'up');
  await expect.poll(()=>app.evaluate(()=>typeof globalThis.resumeWatchlistMove)).toBe('function');
  const previousJob=await sidebar.getAttribute('data-quote-job');
  await openWatchlistOptions(page);
  await page.getByLabel('Refresh watchlist prices',{exact:true}).click();
  await expect.poll(async()=>{
    const job=await sidebar.getAttribute('data-quote-job');
    return Boolean(job && job!==previousJob);
  }).toBe(true);
  await expect(page.getByTestId('quote-refresh-status')).not.toContainText('Loading');
  await expect.poll(async()=>(await request('/api/quotes/status?watchlist=favourites&timeframe=1d')).pending).toBe(0);
  assert.deepEqual(await storedOrder(),originalOrder);
  await app.evaluate(()=>globalThis.resumeWatchlistMove());
  await expect.poll(storedOrder).toEqual(expected);
  await expect.poll(order).toEqual(expected);
  await settled();
  await page.getByLabel('Toggle theme',{exact:true}).click();
  await expect(page.locator('.theme-light')).toBeVisible();
  await rowFor(sorted[1]).hover();
  await sidebar.screenshot({path:'test-results/watchlist-after-light.png'});
  await settled();
  const final=await request('/workspace');
  await app.close();
  app=await launch(); page=await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await expect(page.getByTestId('watchlist-sidebar')).toBeVisible({timeout:60000});
  await expect.poll(()=>page.locator('.watch-row').evaluateAll(nodes=>nodes.map(row=>row.dataset.identity))).toEqual(expected);
  assert.deepEqual((await request('/workspace')).panes,originalPanes);
  assert.deepEqual((await request('/workspace')).watchlists,final.watchlists);
  assert.equal((await request('/workspace')).sidebar.sort,'manual');
  console.log('PASS duplicate identities, filter, hidden slots, groups, keyboard, conflict, concurrent refresh, chart state and restart.');
  assert.deepEqual(errors, [], 'No uncaught page errors allowed');
  console.log('ALL WATCHLIST ROW ACTIONS TESTS PASSED SUCCESSFULLY!');
} catch (e) {
  if (page && !page.isClosed()) await page.screenshot({ path: 'test-results/watchlist-actions-failure.png' }).catch(() => {});
  throw e;
} finally {
  if (app) await app.evaluate(()=>globalThis.resumeWatchlistMove?.()).catch(()=>{});
  await app?.close();
}
