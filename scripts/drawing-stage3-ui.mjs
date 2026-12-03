import { chartMenuAction, closeChartData, openChartData } from './chart-menu-controls.mjs';
import {_electron as electron,expect} from './isolated-electron.mjs';import assert from 'node:assert/strict';import {mkdtemp,writeFile,mkdir} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {build} from 'esbuild';
const bundle=await build({entryPoints:['desktop/src/drawings/registry.ts'],bundle:true,platform:'node',format:'esm',write:false});const {implementedTools}=await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const milestone=process.argv.find(v=>v.startsWith('--milestone='))?.split('=')[1];const groups={A:['Pitchforks','Fibonacci'],B:['Gann','Chart Patterns'],C:['Elliott Waves','Cycles'],D:['Brushes','Shapes','Text and Notes','Local Content']};const tools=implementedTools.filter(t=>t.stage===3&&(!milestone||groups[milestone].includes(t.group))),profile=await mkdtemp(join(tmpdir(),'imt-stage3-'));let app,page;const errors=[],checks=[];
const launch=()=>electron.launch({executablePath:resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),args:['.'],env:{...process.env,IMT_OFFLINE:'1',IMT_UI_FIXTURE:'1',IMT_TEST_DATA_DIR:profile},timeout:60000});
const workspace=()=>page.evaluate(()=>window.terminal.request('/workspace'));const drawings=async()=>Object.values((await workspace()).panes[0].drawing_sets).flat();const last=async()=>(await drawings()).at(-1);
async function visibleAnchor(canvas,anchor){
 const point=await canvas.evaluate((node,anchor)=>{
  const rect=node.getBoundingClientRect(),chart=node.__chart;
  const x=chart.timeScale().timeToCoordinate(anchor.time),y=node.__mainSeries.priceToCoordinate(anchor.price);
  const {width,height}=chart.paneSize(0);
  return x!==null&&y!==null&&x>=0&&x<width&&y>=0&&y<height?{x:rect.x+x,y:rect.y+y}:null;
 },anchor);
 assert.ok(point,'The persisted financial anchor must be visible in the price pane');
 return point;
}
const choose=async t=>{await page.getByTestId('drawing-category-'+t.category).click();await expect(page.getByTestId('drawing-tool-'+t.id)).toBeEnabled();await page.getByTestId('drawing-tool-'+t.id).click();};
try{await mkdir('test-results',{recursive:true});app=await launch();page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await expect(page.getByRole('button', {name:'Chart layout',exact:true})).toBeVisible({timeout:45000});await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout 1',{exact:true}).click();
 // Only drawing gestures should contribute requests during this long test.
 const autoRefresh=(await openChartData(page)).getByRole('checkbox',{name:'Automatic refresh pane 0',exact:true});
 await expect(autoRefresh).toBeChecked();
 await autoRefresh.uncheck();
 await closeChartData(page);
 await expect.poll(async()=>(await workspace()).panes[0].auto_refresh).toBe(false);
 const canvas=page.getByTestId('pane-0').locator('.chart-canvas'),box=await canvas.boundingBox(),points=Array.from({length:9},(_,i)=>({x:box.x+320+i*45,y:box.y+(i%2?250:350)-(i===2?90:0)}));const imagePath=join(profile,'annotation.png');const imageBytes=await app.evaluate(({nativeImage})=>nativeImage.createFromBitmap(Buffer.from([0,120,240,255,240,120,0,255,120,240,0,255,240,0,120,255]),{width:2,height:2}).toPNG().toString('base64'));await writeFile(imagePath,Buffer.from(imageBytes,'base64'));await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},imagePath);const beforeRequests=await page.evaluate(()=>window.terminal.request('/api/history/status'));
// Keep a fixed price viewport for pointer assertions; AUTO can move a restored
// financial anchor when an earlier LOG/% mode change settles asynchronously.
await page.getByLabel('AUTO pane 0',{exact:true}).click();
await expect(canvas).toHaveAttribute('data-auto-scale','false');
await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
for(const [n,t] of tools.entries()){
 console.log('Stage 3 pointer checks:',t.id);
 // Each tool uses real historical coordinates. Earlier anchor drags and scale
 // transitions may shift the time viewport; do not click an empty future area.
 await chartMenuAction(page,'Fit chart to data');
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 await choose(t);
 if(t.gesture==='freehand'){await page.mouse.move(points[0].x,points[0].y);await page.mouse.down();for(const p of points.slice(1,5))await page.mouse.move(p.x,p.y,{steps:5});await page.mouse.up();}
 else{for(const p of points.slice(0,t.anchors))await page.mouse.click(p.x,p.y);if(t.variable)await page.keyboard.press('Enter');}
 await expect.poll(async()=>(await drawings()).length).toBe(n+1);
 if(await page.getByRole('dialog',{name:'Drawing settings',exact:true}).count()){if(await page.getByLabel('Annotation text',{exact:true}).count())await page.getByLabel('Annotation text',{exact:true}).fill(t.id==='table'?'Metric|Value\nSafe|<img src=x onerror=window.pwned=1>':'Local <svg onload=window.pwned=1> note');if(await page.getByLabel('Confirm price/bar calibration',{exact:true}).count())await page.getByLabel('Confirm price/bar calibration',{exact:true}).check();await page.getByRole('button',{name:'Done',exact:true}).click();}
 await page.getByLabel('Cursor / crosshair',{exact:true}).click();const placed=await last();assert.equal(placed.kind,t.id);
 // Drawings store time and price, so project the handle against the current chart after placement.
 const handle=await visibleAnchor(canvas,placed.anchors[0]);
 await page.mouse.move(handle.x,handle.y);await page.mouse.down();await page.mouse.move(handle.x+14,handle.y+18,{steps:6});await page.mouse.up();await expect.poll(async()=>JSON.stringify((await last()).anchors)).not.toBe(JSON.stringify(placed.anchors));const dragged=(await last()).anchors;
 await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>JSON.stringify((await last()).anchors)).toBe(JSON.stringify(placed.anchors));await page.getByLabel('Redo drawing',{exact:true}).click();await expect.poll(async()=>JSON.stringify((await last()).anchors)).toBe(JSON.stringify(dragged));await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>JSON.stringify((await last()).anchors)).toBe(JSON.stringify(placed.anchors));
 const restoredHandle=await visibleAnchor(canvas,placed.anchors[0]);
 await page.mouse.click(restoredHandle.x,restoredHandle.y);await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();await page.getByLabel('Drawing anchor 1 price',{exact:true}).fill(String(placed.anchors[0].price+.125));await page.getByLabel('Drawing width',{exact:true}).selectOption('3');await page.getByLabel('Drawing line style',{exact:true}).selectOption('dash');await page.getByLabel('Drawing locked',{exact:true}).check();await expect(page.getByLabel('Drawing width',{exact:true})).toBeDisabled();await page.getByLabel('Drawing locked',{exact:true}).uncheck();await page.getByRole('button',{name:'Done',exact:true}).click();await expect.poll(async()=>(await last()).anchors[0].price).toBe(placed.anchors[0].price+.125);
 await expect.poll(async()=>(await last()).locked).toBe(false);if(t.id==='image')assert.match((await last()).params.image_data,/^data:image\/png;base64,/);assert.equal(await page.evaluate(()=>window.pwned),undefined);await expect.poll(async()=>(await last()).dash).toBe('dash');
 if(t.id==='image'){
  const jpegPath=join(profile,'annotation.jpg'),jpeg=await app.evaluate(({nativeImage},png)=>nativeImage.createFromBuffer(Buffer.from(png,'base64')).toJPEG(90).toString('base64'),imageBytes);await writeFile(jpegPath,Buffer.from(jpeg,'base64'));await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},jpegPath);assert.match(await page.evaluate(()=>window.terminal.selectDrawingImage()),/^data:image\/png;base64,/);
  const svg=join(profile,'malicious.svg');await writeFile(svg,'<svg xmlns="http://www.w3.org/2000/svg"><script>window.pwned=1</script></svg>');await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},svg);assert.equal(await page.evaluate(()=>window.terminal.selectDrawingImage().then(()=>false,()=>true)),true);await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},imagePath);
 }
 const stable=await drawings();for(const label of ['LOG pane 0','Percent pane 0']){await page.getByLabel(label,{exact:true}).click();assert.deepEqual(await drawings(),stable);await page.getByLabel(label,{exact:true}).click();}
 await page.screenshot({path:`test-results/stage3-${t.id}.png`});
 await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();await page.getByLabel('Drawing visible',{exact:true}).uncheck();await page.getByRole('button',{name:'Done',exact:true}).click();await expect.poll(async()=>(await last()).visible).toBe(false);
 checks.push({tool:t.id,toolbar:true,placement:true,anchor_pointer_drag:true,anchor_edit:true,undo_redo:true,lock_hide_style:true,log_percentage:true});
}
assert.equal((await page.evaluate(()=>window.terminal.request('/api/history/status'))).history_requests,beforeRequests.history_requests,'Drawings reuse fetched history');await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout 8',{exact:true}).click();await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});for(const p of (await workspace()).panes.slice(1))assert.equal(Object.values(p.drawing_sets).flat().length,0);await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout 1',{exact:true}).click();await expect.poll(async()=>(await workspace()).layout).toBe(1);const history=await page.evaluate(()=>window.terminal.request('/api/history/status'));assert.equal(history.history_requests,beforeRequests.history_requests+7,'Seven remounted/new panes request history; drawing edits add none');
await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');const saved=await workspace();await app.close();app=await launch();page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await expect(page.getByRole('button', {name:'Chart layout',exact:true})).toBeVisible({timeout:45000});await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});assert.deepEqual(await workspace(),saved);assert.deepEqual(errors,[]);await writeFile('test-results/stage3-ui-verification'+(milestone?'-'+milestone:'')+'.json',JSON.stringify({tools:checks,count:checks.length,restart:true,eight_pane_independence:true,renderer_errors:errors,profile},null,2));console.log(`PASS: ${checks.length} Stage 3 tools individually placed, dragged/edited, undo/redo, styled/locked/hidden, LOG/%, toolbar; exact restart and eight-pane independence.`);
}catch(e){if(page&&!page.isClosed()){console.log(await page.getByRole('button',{name:'Done',exact:true}).evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return {rect:{x:r.x,y:r.y,width:r.width,height:r.height},atCenter:document.elementsFromPoint(r.x+r.width/2,r.y+r.height/2).slice(0,4).map(e=>e.className)}})));}if(page&&!page.isClosed())await page.screenshot({path:'test-results/stage3-failure.png'});throw e;}finally{await app?.close();}
