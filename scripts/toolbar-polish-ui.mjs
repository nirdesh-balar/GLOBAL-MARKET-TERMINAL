import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron, expect, sourceElectron} from './isolated-electron.mjs';
import {openInspectionTab,chartMenuAction, selectChartPane, selectChartStyle} from './chart-menu-controls.mjs';

const profile = await mkdtemp(join(tmpdir(), 'gmt-toolbar-'));
const shots = 'test-results/toolbar-polish';
const errors = [];
let app;
try {
  await mkdir(shots, {recursive:true});
  app = await _electron.launch({executablePath:sourceElectron, args:['.'], env:{
    ...process.env, IMT_TEST_DATA_DIR:profile, IMT_UI_FIXTURE:'1', IMT_OFFLINE:'1',
  }});
  const page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', {name, exact:true});
  const more = page.getByLabel('More chart options', {exact:true});
  const help = page.getByRole('dialog', {name:'Keyboard Shortcuts'});
  const pane = n => page.getByTestId('pane-' + n);
  const api = path => page.evaluate(path => window.terminal.request(path), path);
  const creations = () => page.locator('.chart-canvas').evaluateAll(cs => cs.map(c => c.dataset.chartCreations));
  async function layout(n) {
    await button('Chart layout').click();
    await button('Layout ' + n).click();
    await expect(page.locator('.chart-pane:visible')).toHaveCount(n);
  }
  async function verifyToolbar() {
    const problems = await page.locator('.terminal-header').evaluate(header => {
      const box = header.getBoundingClientRect();
      const visible = [...header.querySelectorAll('button,summary')].filter(el =>
        el.checkVisibility() && !el.closest('.tool-more-panel,.layout-menu,[popover]'));
      return visible.filter(el => {
        const b = el.getBoundingClientRect();
        const hit = document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
        return !el.contains(hit) || b.x < 0 || b.right > innerWidth || b.y < box.y || b.bottom > box.bottom;
      }).map(el => el.getAttribute('aria-label') || el.textContent);
    });
    assert.deepEqual(problems, []);
    assert.equal(await page.locator('.terminal-header').evaluate(el => el.offsetHeight), 46);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.setViewportSize({width:1440,height:850});
  await layout(2);
  for(const id of [0,1]) await expect(pane(id).locator('.chart-canvas')).toHaveAttribute('data-rendered-bars', /^[1-9]/, {timeout:45000});
  await selectChartPane(page, '1');
  const previous = await api('/workspace');
  const symbol = previous.panes[1].symbol.replace(/-EQ$/, '');
  const requests = (await api('/api/history/status')).provider_requests;
  const created = await creations();
  await more.focus();
  await more.press('ArrowDown');
  await expect(button('Save workspace')).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByTestId('provider-status')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await chartMenuAction(page, 'Keyboard Shortcuts');
  await expect(help).toBeVisible();
  assert.deepEqual(await help.locator('[scope="rowgroup"]').allTextContents(),
    ['Navigation and search','Chart controls','Indicators','Drawings and editing','Watchlist','Replay','Layout and fullscreen']);
  await expect(help.getByRole('row', {name:/Toggle native fullscreen/})).toContainText('F11');
  await expect(help.getByRole('row', {name:/Toggle native fullscreen/})).toContainText('⌃ ⌘ F');
  for(const key of ['i','f','Meta+k','Backspace']) await page.keyboard.press(key);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.screenshot({path:join(shots,'keyboard-shortcuts.png')});
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);
  await expect(more).toBeFocused();
  await chartMenuAction(page, 'Keyboard Shortcuts');
  await page.mouse.click(5,82);
  await expect(help).toHaveCount(0);
  await expect(more).toBeFocused();
  await button('Indicators').click();
  await expect(page.getByRole('dialog', {name:'Indicator manager'})).toHaveCount(1);
  await expect(button('Add SMA')).toHaveAttribute('title', /chart 2/);
  await button('Close indicators').click();
  await button('Chart settings').click();
  await expect(page.getByRole('dialog', {name:'Chart settings'})).toContainText('Chart 2');
  await button('Close chart settings').click();
  await button('Create price alert').click();
  const name = page.getByLabel('Alert name',{exact:true});
  await expect(name).toHaveValue(new RegExp(symbol));
  await name.fill('if');
  await name.press('Meta+k');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(name).toHaveValue('if');
  await button('Close alert dialog').click();
  await openInspectionTab(page,'Data Window');
  await expect(page.getByTestId('chart-data-window').locator('.data-window-body > strong')).toHaveText(symbol);
  await button('Close inspection dock').click();
  assert.deepEqual(await creations(), created);
  assert.equal((await api('/api/history/status')).provider_requests, requests);
  await page.evaluate(() => {
    window.toolbarCommands = [];
    window.addEventListener('terminal-command', event => window.toolbarCommands.push([event.detail.id,event.detail.action]));
  });
  await button('Undo drawing').click();
  await button('Redo drawing').click();
  await chartMenuAction(page, 'Fit chart to data');
  const png = join(profile,'selected.png');
  await app.evaluate(({dialog},filePath) => {dialog.showSaveDialog=async()=>({canceled:false,filePath});}, png);
  await button('Export active chart').click();
  await expect.poll(() => readFile(png).then(b=>b.subarray(0,8).toString('hex')).catch(()=>null)).toBe('89504e470d0a1a0a');
  await button('Historical replay').click();
  await expect(pane(1).locator('.replay-controls')).toBeVisible();
  await expect(pane(0).locator('.replay-controls')).toHaveCount(0);
  await button('Exit replay').click();
  assert.deepEqual(await page.evaluate(() => window.toolbarCommands), ['undo','redo','fit','screenshot','replay'].map(a=>['1',a]));
  await selectChartStyle(page,'hlc-area');
  await button('Active timeframe 5m').click();
  await expect.poll(async () => (await api('/workspace')).panes[1].timeframe).toBe('5m');
  const updated = await api('/workspace');
  assert.equal(updated.panes[1].chart_type,'hlc-area');
  assert.deepEqual(updated.panes[0], previous.panes[0]);
  await page.getByTestId('pane-maximize-1').click();
  await verifyToolbar();
  await page.getByTestId('pane-maximize-1').click();
  for (const width of [1440,1050]) {
    await page.setViewportSize({width,height:850});
    for (const n of [1,2,4,6,8]) {
      await layout(n);
      for (const side of [false,true]) {
        if ((await button('Toggle sidebar').getAttribute('aria-expanded')==='true')!==side) await button('Toggle sidebar').click();
        for (const data of [false,true]) {
          if (data) await openInspectionTab(page,'Data Window');
          else if (await button('Object Tree & Data Window').getAttribute('aria-expanded')==='true') await button('Close inspection dock').click();
          await verifyToolbar();
        }
      }
    }
    await more.click();
    if(width===1050) {
      await expect(button('Export active chart')).toHaveCount(1);
      await expect(page.locator('.tool-more-panel').getByRole('button',{name:'Export active chart'})).toBeVisible();
      await page.screenshot({path:join(shots,'narrow-overflow.png')});
    }
    const bounds = await page.locator('.tool-more-panel').boundingBox();
    assert.ok(bounds && bounds.x>=0 && bounds.x+bounds.width<=width && bounds.y+bounds.height<=850);
    await page.locator('.terminal-brand').click();
    await expect(page.locator('.tool-more-panel')).toBeHidden();
    await button('Toggle theme').click();
  }
  assert.deepEqual(errors, []);
  console.log('PASS single-row hit targets at 1440/1050, five layouts, sidebar/Data Window combinations, maximized pane, shortcut focus and dismissal, selected-pane commands and PNG, zero presentation-only provider requests or chart creations.');
} finally {
  await app?.close();
  await rm(profile,{recursive:true,force:true});
}
