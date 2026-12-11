import { chartMenuAction, openInspectionTab } from './chart-menu-controls.mjs';
import {_electron as electron,expect} from './isolated-electron.mjs';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {build} from 'esbuild';
const bundle=await build({entryPoints:['desktop/src/drawings/registry.ts'],bundle:true,platform:'node',format:'esm',write:false});const {implementedTools:allTools}=await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const implementedTools=allTools.filter(t=>t.stage===2);
const profile=await mkdtemp(join(tmpdir(),'imt-stage2-drawings-'));let app,page;const errors=[];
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
  if(t.variable)await page.keyboard.press('Enter');
  await expect.poll(async()=>(await drawings()).length).toBe(n+1);const d=(await drawings()).at(-1);assert.equal(d.kind,t.id);assert.equal(d.anchors.length,t.anchors);assert.equal(d.version,2);
  if(['text','note','price_note'].includes(t.id)){await expect(page.getByRole('dialog',{name:'Drawing settings',exact:true})).toBeVisible();await page.getByLabel('Annotation text',{exact:true}).fill(`${t.name}: <img src=x onerror="window.pwned=1">`);await page.getByRole('button',{name:'Done',exact:true}).click();}
 }
 assert.equal(await page.evaluate(()=>window.pwned),undefined,'Annotation HTML is plain canvas text');
 await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();await page.getByLabel('Drawing width',{exact:true}).selectOption('4');await page.getByLabel('Drawing line style',{exact:true}).selectOption('dot');await page.getByLabel('Drawing opacity',{exact:true}).fill('.65');await page.getByLabel('Drawing fill opacity',{exact:true}).fill('.2');await page.getByLabel('Drawing visible',{exact:true}).uncheck();await expect.poll(async()=>(await drawings()).at(-1).visible).toBe(false);await page.getByLabel('Drawing visible',{exact:true}).check();await page.getByLabel('Drawing locked',{exact:true}).check();await expect(page.getByLabel('Drawing width',{exact:true})).toBeDisabled();await page.getByRole('button',{name:'Delete selected',exact:true}).isDisabled().then(v=>assert.equal(v,true));await page.getByLabel('Drawing locked',{exact:true}).uncheck();await page.getByRole('button',{name:'Done',exact:true}).click();await expect.poll(async()=>(await drawings()).at(-1).dash).toBe('dot');
 await page.getByLabel('Cursor / crosshair',{exact:true}).click();await page.getByTestId('drawing-category-lines').click();await page.getByLabel('Search drawing tools').fill('Ray');await expect(page.getByTestId('drawing-tool-ray')).toBeEnabled();await page.getByLabel('Favourite tool Ray',{exact:true}).click();await page.getByLabel('Search drawing tools').fill('Extended Line');await page.keyboard.press('Enter');await expect(page.getByTestId('drawing-flyout')).toHaveCount(0);await expect.poll(async()=>(await workspace()).drawing_tools.last_used.lines).toBe('extended');
 await page.getByTestId('drawing-category-lines').dblclick();await expect(page.getByTestId('drawing-flyout')).toHaveCount(0);
 await page.getByTestId('drawing-category-lines').click();await page.getByLabel('Search drawing tools').fill('');await page.screenshot({path:'test-results/stage2-lines-dark.png'});const bounds=await page.getByTestId('drawing-flyout').boundingBox();assert.ok(bounds.y>=72&&bounds.y+bounds.height<=await page.evaluate(()=>innerHeight)-24);
 await page.keyboard.press('Escape');await expect(page.getByTestId('drawing-flyout')).toHaveCount(0);await page.getByTestId('drawing-category-text').click();await page.locator('.titlebar').click();await expect(page.getByTestId('drawing-flyout')).toHaveCount(0);
 // New drawings are scoped by the canonical key; old aliases are covered by migration tests.
 const w=await workspace();assert.ok(Object.keys(w.panes[0].drawing_sets).every(k=>k.startsWith(w.panes[0].canonical_id+'/')));assert.equal(Object.values(w.panes[1].drawing_sets).flat().length,0);
 await page.getByLabel('LOG pane 0',{exact:true}).click();const saved=await drawings();await chartMenuAction(page,'Fit chart to data');await page.getByLabel('RESET pane 0',{exact:true}).click();assert.deepEqual(await drawings(),saved);await page.getByLabel('Percent pane 0',{exact:true}).click();assert.deepEqual(await drawings(),saved);await page.getByLabel('Percent pane 0',{exact:true}).click();
 await page.getByLabel('Visibility menu',{exact:true}).click();await page.getByLabel('Hide indicators',{exact:true}).click();await expect.poll(async()=>(await workspace()).panes[0].indicators_hidden).toBe(true);await expect(page.getByTestId('pane-0').locator('.studies-legend')).not.toContainText('EMA');
 await page.getByLabel('Visibility menu',{exact:true}).click();assert.equal(await page.getByText('Hide positions and orders',{exact:true}).count(),0);await page.getByLabel('Hide all',{exact:true}).click();await expect.poll(async()=>(await workspace()).panes[0].drawings_hidden).toBe(true);
 await page.getByLabel('Visibility menu',{exact:true}).click();await page.getByLabel('Hide all',{exact:true}).click();await expect.poll(async()=>(await workspace()).panes[0].drawings_hidden).toBe(false);await expect.poll(async()=>(await workspace()).panes[0].indicators_hidden).toBe(false);
 await page.getByLabel('Delete drawings',{exact:true}).click();await expect(page.getByRole('alertdialog',{name:'Delete all drawings'})).toBeVisible();await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal((await drawings()).length,14);
 await page.getByLabel('Delete drawings',{exact:true}).click();await page.getByRole('button',{name:'Confirm delete drawings',exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(0);await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(14);await page.getByLabel('Redo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(0);await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(14);
 // Fibonacci editor, individual level style, custom ratios and reverse persist.
 await choose(implementedTools.find(t=>t.id==='fib_retracement'));for(const point of points.slice(0,2))await page.mouse.click(point.x,point.y);await expect.poll(async()=>(await drawings()).length).toBe(15);
 await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();await page.getByLabel('Custom Fibonacci ratio',{exact:true}).fill('1.272');await page.getByRole('button',{name:'Add Fibonacci level',exact:true}).click();await page.getByLabel('Reverse direction',{exact:true}).check();await page.getByLabel('Extend left',{exact:true}).check();await page.getByLabel('Level 1 style',{exact:true}).selectOption('dot');await page.getByLabel('Level 1 width',{exact:true}).selectOption('4');await page.getByRole('button',{name:'Done',exact:true}).click();await expect.poll(async()=>(await drawings()).at(-1).params.levels.length).toBe(8);await expect.poll(async()=>(await drawings()).at(-1).params.reverse).toBe(true);
 // Drag the first financial anchor through real pointer events; restore with undo.
 await page.getByLabel('Cursor / crosshair',{exact:true}).click();const fibBeforeDrag=(await drawings()).at(-1);await page.mouse.move(points[0].x,points[0].y);await page.mouse.down();await page.mouse.move(points[0].x+40,points[0].y+25,{steps:8});await page.mouse.up();await expect.poll(async()=>JSON.stringify((await drawings()).at(-1).anchors)).not.toBe(JSON.stringify(fibBeforeDrag.anchors));await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>JSON.stringify((await drawings()).at(-1).anchors)).toBe(JSON.stringify(fibBeforeDrag.anchors));
 await page.mouse.click(points[0].x,points[0].y);
 // Edit an anchor using its stored price; persistence is independent of scale.
 await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();await page.getByLabel('Drawing anchor 2 price',{exact:true}).fill('123.45');await page.getByRole('button',{name:'Done',exact:true}).click();await expect.poll(async()=>(await drawings()).at(-1).anchors[1].price).toBe(123.45);
 // Prepare a named style on the first instance without committing its draft.
 const dialog=()=>page.getByRole('dialog',{name:'Drawing settings',exact:true});
 const editSelected=()=>page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();
 const action=name=>dialog().getByRole('button',{name,exact:true});
 const savedDrawing=(await drawings()).at(-1);
 await editSelected();await action('Two-point extension levels').click();
 await dialog().getByLabel('Drawing width',{exact:true}).selectOption('3');
 await dialog().locator('summary').filter({hasText:'Drawing presets'}).click();
 await dialog().getByLabel('Drawing preset name').fill('Swing projection');
 await action('Save new preset').click();
 await expect.poll(async()=>(await workspace()).drawing_presets?.length).toBe(1);
 await dialog().getByLabel('Drawing preset name').fill('Daily projection');await action('Rename preset').click();
 await expect.poll(async()=>(await workspace()).drawing_presets[0].name).toBe('Daily projection');
 await page.screenshot({path:'test-results/b6-save-preset.png'});
 await action('Cancel').click();assert.deepEqual((await drawings()).at(-1),savedDrawing);
 // Native-dialog selection is stubbed only in this isolated test. Actual main-process file IO and codec run.
 const jsonPath=join(profile,'round-trip.json');await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},jsonPath);
 await page.getByLabel('Drawing files and templates',{exact:true}).click();await page.getByRole('button',{name:'Export drawings JSON',exact:true}).click();await expect(page.getByRole('status')).toContainText('Drawing JSON saved.');
 await page.getByRole('button',{name:'Import drawings JSON',exact:true}).click();await expect(page.getByRole('alertdialog',{name:'Confirm drawing import'})).toBeVisible();assert.equal((await drawings()).length,15);await page.getByRole('button',{name:'Cancel import',exact:true}).click();assert.equal((await drawings()).length,15);
 await page.getByRole('button',{name:'Load drawing template',exact:true}).click();await page.getByRole('button',{name:'Confirm replace current drawings',exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(15);await page.getByRole('button',{name:'Save drawing template',exact:true}).click();await expect(page.getByRole('status')).toContainText('Drawing template saved.');
 await writeFile(jsonPath,'{"version":99,"drawings":[]}');await page.getByRole('button',{name:'Import drawings JSON',exact:true}).click();await expect(page.getByRole('status')).toContainText('Unsupported drawing document');assert.equal((await drawings()).length,15);
 await page.getByRole('button',{name:'Close drawing files',exact:true}).click();await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).at(-1).anchors[1].price).toBe(123.45);
 const after=await page.evaluate(()=>window.terminal.request('/api/history/status'));assert.equal(after.history_requests,initialRequests.history_requests,'Tool/settings/visibility changes do not fetch candles');
 await page.getByLabel('Toggle theme',{exact:true}).click();await page.getByTestId('drawing-category-lines').click();await page.screenshot({path:'test-results/stage2-lines-light.png'});await page.keyboard.press('Escape');await page.getByLabel('Toggle theme',{exact:true}).click();
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1280,800));await page.getByTestId('drawing-category-text').click();await page.screenshot({path:'test-results/stage2-text-13-inch.png'});await page.keyboard.press('Escape');
 await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout 8',{exact:true}).click();await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});assert.equal(Object.values((await workspace()).panes[0].drawing_sets).flat().length,15);for(const p of (await workspace()).panes.slice(1))assert.equal(Object.values(p.drawing_sets).flat().length,0);
 await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout 1',{exact:true}).click();await page.getByTestId('drawing-category-fibonacci').click();await expect(page.getByLabel('Fibonacci Retracement',{exact:true})).toBeEnabled();await page.keyboard.press('Escape');
 await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');const before=await workspace();await page.screenshot({path:'test-results/stage2-working-tools.png'});await app.close();app=await launch();page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.stack||e.message));await expect(page.getByRole('button', {name:'Chart layout',exact:true})).toBeVisible({timeout:45000});await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});assert.deepEqual(await workspace(),before);assert.deepEqual(errors,[]);
 const restoredDrawings=await drawings();
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1280,800));
 await expect.poll(()=>page.evaluate(()=>window.innerWidth)).toBeLessThanOrEqual(1280);
 const restoredCanvas=page.getByTestId('pane-0').locator('.chart-canvas');
 const restoredBox=await restoredCanvas.boundingBox();await choose(implementedTools.find(t=>t.id==='fib_retracement'));
 await page.mouse.click(restoredBox.x+180,restoredBox.y+150);await page.mouse.click(restoredBox.x+310,restoredBox.y+215);
 await expect.poll(async()=>(await drawings()).length).toBe(restoredDrawings.length+1);
 const target=(await drawings()).at(-1);assert.notEqual(target.id,savedDrawing.id);
 const counters=async()=>{
   const history=await page.evaluate(()=>window.terminal.request('/api/history/status'));
   const stream=await page.evaluate(()=>window.terminal.request('/api/streams/status'));
   return [history.history_requests,history.provider_requests,stream.subscriptions,stream.metrics.sent_subscribe,await restoredCanvas.getAttribute('data-chart-creations')];
 };
 const beforeStyle=await counters();
 async function loadSaved(){
   await dialog().locator('summary').filter({hasText:'Drawing presets'}).click();
   await dialog().getByLabel('Compatible drawing presets').selectOption({label:'Daily projection'});
   await action('Load into draft').click();
 }
 await editSelected();await loadSaved();await page.keyboard.press('Escape');await expect(dialog()).toHaveCount(0);
 assert.deepEqual((await drawings()).at(-1),target);
 await editSelected();await loadSaved();await page.screenshot({path:'test-results/b6-load-preset-1280.png'});
 await action('Apply').click();
 await expect.poll(async()=>(await drawings()).at(-1).params.levels.map(l=>l.ratio)).toEqual([0,1,1.618]);
 const applied=(await drawings()).at(-1);
 assert.equal(applied.width,3);assert.equal(applied.id,target.id);assert.deepEqual(applied.anchors,target.anchors);
 assert.equal(applied.params.reverse,true);assert.deepEqual((await drawings()).slice(0,-1),restoredDrawings);
 await action('Reset appearance').click();await expect(dialog().getByLabel('Drawing width',{exact:true})).toHaveValue('2');
 await action('Cancel').click();assert.deepEqual((await drawings()).at(-1),applied);
 await page.screenshot({path:'test-results/b6-two-point-extension.png'});
 await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).at(-1)).toEqual(target);
 await page.getByLabel('Redo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).at(-1)).toEqual(applied);
 // Redo clears selection. Pick the restored instance from the existing inspection dock.
 await openInspectionTab(page,'Object Tree');await page.locator('[data-object-id="'+target.id+'"]').getByTitle(/^Edit /).click();
 await dialog().locator('summary').filter({hasText:'Drawing presets'}).click();
 await dialog().getByLabel('Compatible drawing presets').selectOption({label:'Daily projection'});await action('Remove preset').click();
 await expect.poll(async()=>(await workspace()).drawing_presets??[]).toEqual([]);await action('Done').click();
 assert.deepEqual(await counters(),beforeStyle);assert.deepEqual(errors,[]);
 await writeFile('test-results/stage2-drawing-verification.json',JSON.stringify({tools:implementedTools.map(t=>t.name),profile,renderer_errors:errors,native_json_io:true,invalid_import_preserves_drawings:true,replace_confirmation:true,template_save_load:true,fibonacci_custom_styles:true,anchor_pointer_drag:true,canonical_persistence:true,restart:true,history_requests_added:after.history_requests-initialRequests.history_requests},null,2));
 console.log('PASS: all 14 enabled tools placed and persisted, safe text, flyout keyboard/favourites/recent/reuse/outside/Escape, LOG/% stability, independent eight panes, hide indicators/all, delete confirmation/undo/redo, themes, 13-inch fit, canonical keys and exact restart.');
}catch(e){await page?.screenshot({path:'test-results/stage2-failure.png'});console.error('Renderer errors:',errors);throw e;}finally{await app?.close();}
