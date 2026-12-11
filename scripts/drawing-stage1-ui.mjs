import {startLayoutReport, saveLayoutFailure} from './layout-menu-evidence.mjs';
import {closeAfterDiagnostic} from './native-ui-failure-evidence.mjs';
import { chartMenuAction } from './chart-menu-controls.mjs';
import {_electron as electron,expect} from './isolated-electron.mjs';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {build} from 'esbuild';
const bundle=await build({entryPoints:['desktop/src/drawings/registry.ts'],bundle:true,platform:'node',format:'esm',write:false});const {implementedTools:allTools}=await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const implementedTools=allTools.filter(t=>t.stage===1);
const profile=await mkdtemp(join(tmpdir(),'imt-stage1-drawings-'));let app,page;const errors=[];
let layoutReport, layoutFailed, layoutSummary, primaryError;
const launch=()=>electron.launch({executablePath:resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),args:['.'],env:{...process.env,IMT_OFFLINE:'1',IMT_UI_FIXTURE:'1',IMT_TEST_DATA_DIR:profile},timeout:60000});
const workspace=()=>page.evaluate(()=>window.terminal.request('/workspace'));const drawings=async()=>Object.values((await workspace()).panes[0].drawing_sets).flat();
const choose=async(tool)=>{await page.getByTestId('drawing-category-'+tool.category).click();await page.getByTestId('drawing-tool-'+tool.id).click();};
try{
 app=await launch();page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.stack||e.message));await expect(page.getByRole('button', {name:'Chart layout',exact:true})).toBeVisible({timeout:45000});await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});
 await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout 1',{exact:true}).click();const canvas=page.getByTestId('pane-0').locator('.chart-canvas');const box=await canvas.boundingBox();
 const points=[[220,220],[390,180],[300,270],[430,245]].map(([x,y])=>({x:box.x+x,y:box.y+y}));
 const initialRequests=await page.evaluate(()=>window.terminal.request('/api/history/status'));
 for(const [n,t] of implementedTools.entries()){
  await choose(t);for(let a=0;a<t.anchors;a++){await page.mouse.move(points[a].x,points[a].y);await page.mouse.click(points[a].x,points[a].y);}
  await expect.poll(async()=>(await drawings()).length).toBe(n+1);const d=(await drawings()).at(-1);assert.equal(d.kind,t.id);assert.equal(d.anchors.length,t.anchors);assert.equal(d.version,2);
  if(['text','note','price_note'].includes(t.id)){await expect(page.getByRole('dialog',{name:'Drawing settings',exact:true})).toBeVisible();await page.getByLabel('Annotation text',{exact:true}).fill(`${t.name}: <img src=x onerror="window.pwned=1">`);await page.getByRole('button',{name:'Done',exact:true}).click();}
 }
 assert.equal(await page.evaluate(()=>window.pwned),undefined,'Annotation HTML is plain canvas text');
 await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();await page.getByLabel('Drawing width',{exact:true}).selectOption('4');await page.getByLabel('Drawing line style',{exact:true}).selectOption('dot');await page.getByLabel('Drawing opacity',{exact:true}).fill('.65');await page.getByLabel('Drawing fill opacity',{exact:true}).fill('.2');await page.getByLabel('Drawing visible',{exact:true}).uncheck();await expect.poll(async()=>(await drawings()).at(-1).visible).toBe(false);await page.getByLabel('Drawing visible',{exact:true}).check();await page.getByLabel('Drawing locked',{exact:true}).check();await expect(page.getByLabel('Drawing width',{exact:true})).toBeDisabled();await page.getByRole('button',{name:'Delete selected',exact:true}).isDisabled().then(v=>assert.equal(v,true));await page.getByLabel('Drawing locked',{exact:true}).uncheck();await page.getByRole('button',{name:'Done',exact:true}).click();await expect.poll(async()=>(await drawings()).at(-1).dash).toBe('dot');
 await page.getByLabel('Cursor / crosshair',{exact:true}).click();await page.getByTestId('drawing-category-lines').click();await page.getByLabel('Search drawing tools').fill('Ray');await expect(page.getByTestId('drawing-tool-ray')).toBeEnabled();await page.getByLabel('Favourite tool Ray',{exact:true}).click();await page.getByLabel('Search drawing tools').fill('Extended Line');await page.keyboard.press('Enter');await expect(page.getByTestId('drawing-flyout')).toHaveCount(0);await expect.poll(async()=>(await workspace()).drawing_tools.last_used.lines).toBe('extended');
 await page.getByTestId('drawing-category-lines').dblclick();await expect(page.getByTestId('drawing-flyout')).toHaveCount(0);
 await page.getByTestId('drawing-category-lines').click();await page.getByLabel('Search drawing tools').fill('');await page.screenshot({path:'test-results/stage1-lines-dark.png'});const bounds=await page.getByTestId('drawing-flyout').boundingBox();assert.ok(bounds.y>=72&&bounds.y+bounds.height<=await page.evaluate(()=>innerHeight)-24);
 await page.keyboard.press('Escape');await expect(page.getByTestId('drawing-flyout')).toHaveCount(0);await page.getByTestId('drawing-category-text').click();await page.locator('.titlebar').click();await expect(page.getByTestId('drawing-flyout')).toHaveCount(0);
 // New drawings are scoped by the canonical key; old aliases are covered by migration tests.
 const w=await workspace();assert.ok(Object.keys(w.panes[0].drawing_sets).every(k=>k.startsWith(w.panes[0].canonical_id+'/')));assert.equal(Object.values(w.panes[1].drawing_sets).flat().length,0);
 await page.getByLabel('LOG pane 0',{exact:true}).click();const saved=await drawings();await chartMenuAction(page,'Fit chart to data');await page.getByLabel('RESET pane 0',{exact:true}).click();assert.deepEqual(await drawings(),saved);await page.getByLabel('Percent pane 0',{exact:true}).click();assert.deepEqual(await drawings(),saved);await page.getByLabel('Percent pane 0',{exact:true}).click();
 await page.getByLabel('Visibility menu',{exact:true}).click();await page.getByLabel('Hide indicators',{exact:true}).click();await expect.poll(async()=>(await workspace()).panes[0].indicators_hidden).toBe(true);await expect(page.getByTestId('pane-0').locator('.studies-legend')).not.toContainText('EMA');
 await page.getByLabel('Visibility menu',{exact:true}).click();assert.equal(await page.getByText('Hide positions and orders',{exact:true}).count(),0);await page.getByLabel('Hide all',{exact:true}).click();await expect.poll(async()=>(await workspace()).panes[0].drawings_hidden).toBe(true);
 await page.getByLabel('Visibility menu',{exact:true}).click();await page.getByLabel('Hide all',{exact:true}).click();await expect.poll(async()=>(await workspace()).panes[0].drawings_hidden).toBe(false);await expect.poll(async()=>(await workspace()).panes[0].indicators_hidden).toBe(false);
 await page.getByLabel('Delete drawings',{exact:true}).click();await expect(page.getByRole('alertdialog',{name:'Delete all drawings'})).toBeVisible();await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal((await drawings()).length,17);
 await page.getByLabel('Delete drawings',{exact:true}).click();await page.getByRole('button',{name:'Confirm delete drawings',exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(0);await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(17);await page.getByLabel('Redo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(0);await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(17);
 const after=await page.evaluate(()=>window.terminal.request('/api/history/status'));assert.equal(after.history_requests,initialRequests.history_requests,'Tool/settings/visibility changes do not fetch candles');
 await page.getByLabel('Toggle theme',{exact:true}).click();await page.getByTestId('drawing-category-lines').click();await page.screenshot({path:'test-results/stage1-lines-light.png'});await page.keyboard.press('Escape');await page.getByLabel('Toggle theme',{exact:true}).click();
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1280,800));await page.getByTestId('drawing-category-text').click();await page.screenshot({path:'test-results/stage1-text-13-inch.png'});await page.keyboard.press('Escape');
 await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout 8',{exact:true}).click();await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});assert.equal(Object.values((await workspace()).panes[0].drawing_sets).flat().length,17);for(const p of (await workspace()).panes.slice(1))assert.equal(Object.values(p.drawing_sets).flat().length,0);
 layoutReport = await startLayoutReport(page);
 layoutReport.mark('openerStart');
 try {
   await page.getByLabel('Chart layout',{exact:true}).click();
   layoutReport.mark('openerEndOptionStart');
   await page.getByLabel('Layout 1',{exact:true}).click();
   layoutReport.mark('optionEnd');
 } catch (error) {
   layoutReport.mark('actionFailed');
   layoutFailed = await layoutReport.finish(true);
   throw error;
 }
 layoutSummary = await layoutReport.finish(false);
 await page.getByTestId('drawing-category-fibonacci').click();await expect(page.getByLabel('Fibonacci Retracement',{exact:true})).toBeEnabled();await page.keyboard.press('Escape');
 await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');const before=await workspace();await page.screenshot({path:'test-results/stage1-working-tools.png'});await app.close();app=await launch();page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.stack||e.message));await expect(page.getByRole('button', {name:'Chart layout',exact:true})).toBeVisible({timeout:45000});await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});assert.deepEqual(await workspace(),before);assert.deepEqual(errors,[]);
 await writeFile('test-results/stage1-drawing-verification.json',JSON.stringify({tools:implementedTools.map(t=>t.name),profile,renderer_errors:errors,layout_transition:layoutSummary,canonical_persistence:true,restart:true,history_requests_added:after.history_requests-initialRequests.history_requests},null,2));
 console.log('PASS: all 17 enabled tools placed and persisted, safe text, flyout keyboard/favourites/recent/reuse/outside/Escape, LOG/% stability, independent eight panes, hide indicators/all, delete confirmation/undo/redo, themes, 13-inch fit, canonical keys and exact restart.');
} catch (error) {
 primaryError = error;
 if (layoutFailed) layoutReport.mark('screenshotStart');
 try {
   await page?.screenshot({path:'test-results/stage1-failure.png'});
   if (layoutFailed) layoutReport.mark('screenshotSaved');
 } catch {
   if (layoutFailed) layoutReport.mark('screenshotFailed');
   console.error('Stage 1 failure screenshot unavailable');
 }
 if (layoutFailed) await saveLayoutFailure(layoutFailed,error);
 console.error('Renderer errors:',errors);
 throw error;
} finally { await closeAfterDiagnostic(app,primaryError); }
