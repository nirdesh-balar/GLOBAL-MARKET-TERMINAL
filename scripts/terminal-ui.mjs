import { reportTerminalFailure, terminalMark } from './terminal-ui-evidence.mjs';
import { warmRestoreRecord } from './native-failure-report.mjs';
import { closeAfterDiagnostic } from './native-ui-failure-evidence.mjs';
import { chartMenuAction } from './chart-menu-controls.mjs';
import {_electron as electron,expect} from './isolated-electron.mjs';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
// The UI below verifies drawing interactions. Pure replay/indicator causality is
// independently tested by bundling the calculation engine and prefix function.
const pure=await build({stdin:{contents:"export {replayPrefix} from './desktop/src/charts/ReplayControls';export {calculateIndicators,defaultIndicator} from './desktop/src/charts/indicators';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false});
const {replayPrefix,calculateIndicators,defaultIndicator}=new Function('require','module',pure.outputFiles[0].text+';return module.exports;')(()=>{}, {exports:{}});
const rows=Array.from({length:100},(_,i)=>({time:1704067200+i*900,open:100+i,high:102+i,low:99+i,close:101+i,volume:100+i}));
for(const kind of ['SMA','EMA','WMA','VWMA','RSI','MACD','STOCHRSI','BB','ATR','SUPERTREND','VWAP']){const cfg=[defaultIndicator(kind,kind)],prefix=replayPrefix(rows,49),altered=rows.map((r,i)=>i<50?r:{...r,close:100000,volume:100000});assert.deepEqual(calculateIndicators(prefix,cfg,'15m'),calculateIndicators(replayPrefix(altered,49),cfg,'15m'),`${kind} replay must not see future candles`);assert.ok(calculateIndicators(prefix,cfg,'15m').series.every(s=>s.points.every(p=>p.time<=prefix.at(-1).time)));}
assert.equal(replayPrefix(rows,null).length,100);assert.equal(replayPrefix(rows,0).length,1);
console.log('PASS: all 11 studies calculate only the replay prefix, independent of modified future candles.');
const data=await mkdtemp(join(tmpdir(),'imt-professional-ui-'));let app, page, primaryError;const errors=[];
const launch=()=>electron.launch({executablePath:resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),args:['.'],env:{...process.env,IMT_OFFLINE:'1',IMT_UI_FIXTURE:'1',IMT_TEST_DATA_DIR:data},timeout:60000});
await mkdir('test-results',{recursive:true});
try{
 app=await launch();page=await app.firstWindow();terminalMark('window-available');page.on('pageerror',e=>errors.push(e.stack||e.message));await expect(page.getByRole('button', {name:'Chart layout',exact:true})).toBeVisible({timeout:45000});await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});
 terminalMark('initial-ready');
 const workspace=()=>page.evaluate(()=>window.terminal.request('/workspace')),status=()=>page.evaluate(()=>window.terminal.request('/api/history/status'));
 // Directory metadata refresh must retain independently loaded watchlist snapshots.
 const quote=page.locator('.watch-select').filter({hasText:'RELIANCE'}).locator('.quote strong');await expect(page.locator('.watch-row').filter({hasText:'RELIANCE'})).toHaveAttribute('data-quote-state','ready',{timeout:30000});const closeBefore=await quote.textContent();const directory=process.env.GMT_OFFICIAL_TEST_DIRECTORY || 'backend/resources';
 if(process.env.GMT_SYNTHETIC_DIRECTORY==='1'){
   const workspaceBeforeImport=await workspace();
   // Short test directories must be rejected by the real manual import path.
   const directoryProfile=await mkdtemp(join(data,'short-directory-'));
   const files=await Promise.all(['EQUITY_L.csv','SME_EQUITY_L.csv'].map(async name=>{
     const path=join(directoryProfile,name);
     await writeFile(path,'SYMBOL,NAME OF COMPANY,SERIES,ISIN NUMBER\nGMTTEST,Synthetic,EQ,INTST0000000\n');
     return path;
   }));
   await app.evaluate(({dialog},paths)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:paths});},files);
   await assert.rejects(page.evaluate(()=>window.terminal.selectFiles('directory')),/Incomplete NSE files/i);
   assert.deepEqual(await workspace(),workspaceBeforeImport);
 }else{
   await app.evaluate(({dialog},files)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:files});},[resolve(directory,'EQUITY_L.csv'),resolve(directory,'SME_EQUITY_L.csv')]);await page.evaluate(()=>window.terminal.selectFiles('directory'));
   await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally', {timeout:12000});
 }
 await expect(quote).toHaveText(closeBefore);
 await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout 1',{exact:true}).click();await expect(page.locator('.chart-pane')).toHaveCount(1);
 const canvas=page.getByTestId('pane-0').locator('.chart-canvas');const bbox=await canvas.boundingBox();const x=bbox.x+200,y=bbox.y+200;
 const drawings=async()=>Object.values((await workspace()).panes[0].drawing_sets).flat();
 const requests=(await status()).history_requests;
 const selectTool=async(name,category='lines')=>{await page.getByTestId('drawing-category-'+category).click();await page.getByTestId('drawing-flyout').getByRole('button',{name,exact:true}).click();};
 await selectTool('Horizontal line','lines');await page.mouse.click(x,y);await expect.poll(async()=>(await drawings()).length).toBe(1);
 const first=(await drawings())[0];assert.equal(first.kind,'horizontal');assert.ok(Number.isFinite(first.anchors[0].time)&&first.anchors[0].time>1000000000);assert.ok(first.anchors[0].price>0);
 await selectTool('Vertical line','lines');await page.mouse.click(x+60,y);await selectTool('Trendline','lines');await page.mouse.click(x+100,y+40);await page.mouse.click(x+220,y-30);await selectTool('Rectangle','shapes');await page.mouse.click(x+250,y+40);await page.mouse.click(x+370,y+100);await expect.poll(async()=>(await drawings()).length).toBe(4);
 assert.deepEqual((await drawings()).map(d=>d.kind),['horizontal','vertical','trend','rectangle']);
 await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(3);await page.getByLabel('Redo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(4);
 await page.getByLabel('Cursor / crosshair',{exact:true}).click();await page.mouse.move(x+30,y);await page.mouse.down();await page.mouse.move(x+45,y+30,{steps:6});await page.mouse.up();await expect.poll(async()=>(await drawings())[0].anchors[0].price).not.toBe(first.anchors[0].price);
 await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();await page.getByLabel('Lock drawings',{exact:true}).click();await expect(page.getByRole('dialog',{name:'Drawing settings',exact:true})).toHaveCount(0);await page.getByLabel('Lock drawings',{exact:true}).click();await page.getByLabel('Edit selected drawing pane 0',{exact:true}).click();await page.getByLabel('Drawing width',{exact:true}).selectOption('4');await page.getByLabel('Drawing anchor 1 price',{exact:true}).fill('341');await page.getByRole('button',{name:'Done',exact:true}).click();await expect.poll(async()=>(await drawings())[0].width).toBe(4);await expect.poll(async()=>(await drawings())[0].anchors[0].price).toBe(341);
 await page.getByLabel('Delete drawings',{exact:true}).click();await page.getByRole('button',{name:'Confirm delete drawings',exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(0);await page.getByLabel('Undo drawing',{exact:true}).click();await expect.poll(async()=>(await drawings()).length).toBe(4);const savedDrawings=await drawings();await chartMenuAction(page,'Fit chart to data');assert.deepEqual(await drawings(),savedDrawings,'Zoom does not mutate price/time anchors');await page.getByLabel('RESET pane 0',{exact:true}).click();
 await page.getByLabel('Visibility menu',{exact:true}).click();await page.getByLabel('Hide drawings',{exact:true}).click();await page.keyboard.press('Escape');await expect.poll(async()=>(await workspace()).panes[0].drawings_hidden).toBe(true);await page.getByLabel('Visibility menu',{exact:true}).click();await page.getByLabel('Hide drawings',{exact:true}).click();await page.keyboard.press('Escape');await page.getByLabel('Lock drawings',{exact:true}).click();await page.getByLabel('Delete drawings',{exact:true}).click();assert.equal((await drawings()).length,4);await page.getByLabel('Lock drawings',{exact:true}).click();
 await page.getByLabel('Active timeframe 1w',{exact:true}).click();await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});assert.equal(Object.values((await workspace()).panes[0].drawing_sets).flat().length,4);await page.getByLabel('Active timeframe 1d',{exact:true}).click();await expect(page.locator('.chart-overlay')).toHaveCount(0);
 await page.getByLabel('Chart settings',{exact:true}).click();await page.getByLabel('Candle borders',{exact:true}).check();await page.getByRole('button',{name:'Canvas',exact:true}).click();await page.getByLabel('Symbol watermark',{exact:true}).check();await page.getByLabel('Grid opacity',{exact:true}).fill('.2');await page.getByRole('button',{name:'Time',exact:true}).click();await page.getByLabel('Bar spacing',{exact:true}).fill('9');await page.keyboard.press('Escape');await expect(page.getByRole('dialog',{name:'Chart settings',exact:true})).toHaveCount(0);await expect.poll(async()=>(await workspace()).panes[0].appearance.grid_opacity).toBe(.2);assert.equal((await status()).history_requests,requests+2,'Only explicit timeframe changes fetch history');
 terminalMark('drawings-and-settings');
 const full=Number(await canvas.getAttribute('data-rendered-bars'));const replayRequests=(await status()).history_requests;await page.getByLabel('Historical replay',{exact:true}).click();await expect(canvas).toHaveAttribute('data-replay','true');const initial=Number(await canvas.getAttribute('data-rendered-bars'));assert.ok(initial<full);await page.getByLabel('Step replay',{exact:true}).click();await expect(canvas).toHaveAttribute('data-rendered-bars',String(initial+1));
 await page.getByLabel('Replay date',{exact:true}).fill('1995-02-01');await expect.poll(async()=>Number(await canvas.getAttribute('data-rendered-bars'))).toBeLessThan(50);await page.getByLabel('Replay speed',{exact:true}).selectOption('4');const playedFrom=Number(await canvas.getAttribute('data-rendered-bars'));await page.getByLabel('Play replay',{exact:true}).click();await expect.poll(async()=>Number(await canvas.getAttribute('data-rendered-bars'))).toBeGreaterThan(playedFrom);await page.getByLabel('Pause replay',{exact:true}).click();await page.screenshot({path:'test-results/professional-replay.png'});await page.getByLabel('Exit replay',{exact:true}).click();await expect(canvas).toHaveAttribute('data-rendered-bars',String(full));assert.equal((await status()).history_requests,replayRequests,'Replay never requests provider data');
 terminalMark('replay');
 const file=join(data,'drawings.png');await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},file);await page.getByLabel('Export active chart',{exact:true}).click();await expect.poll(async()=>{try{return (await readFile(file)).subarray(0,8).toString('hex');}catch{return '';}}).toBe('89504e470d0a1a0a');
 terminalMark('export');
 const handle=await page.getByLabel('Resize watchlist',{exact:true}).boundingBox();await page.mouse.move(handle.x+3,handle.y+150);await page.mouse.down();await page.mouse.move(handle.x+63,handle.y+150,{steps:5});await page.mouse.up();await expect.poll(async()=>(await workspace()).sidebar.width).toBeLessThan(300);
 await page.getByLabel('Toggle sidebar',{exact:true}).click();await expect(page.locator('.watchlist')).toHaveCount(0);await page.getByLabel('Toggle sidebar',{exact:true}).click();await expect(page.locator('.watchlist')).toHaveCount(1);
 await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Synchronize time ranges',{exact:true}).check();await page.getByLabel('Synchronize crosshair',{exact:true}).check();await page.getByLabel('Chart layout',{exact:true}).click();await expect.poll(async()=>(await workspace()).sync_time).toBe(true);await expect.poll(async()=>(await workspace()).sync_crosshair).toBe(true);
 await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout 2',{exact:true}).click();await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});await chartMenuAction(page,'Fit chart to data');await expect.poll(async()=>Number(await page.getByTestId('pane-1').locator('.chart-canvas').getAttribute('data-view-from'))).toBeLessThan(10);const b=await canvas.boundingBox();await page.mouse.move(b.x+100,b.y+180);await expect(page.getByTestId('pane-1').locator('.ohlc')).toHaveText(await page.getByTestId('pane-0').locator('.ohlc').textContent());await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout 1',{exact:true}).click();await page.getByLabel('RESET pane 0',{exact:true}).click();
 terminalMark('layout-sync');
 await page.screenshot({path:'test-results/professional-dark.png'});await page.getByLabel('Toggle theme',{exact:true}).click();await page.screenshot({path:'test-results/professional-light.png'});await page.getByLabel('Toggle theme',{exact:true}).click();
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1280,800));
 await expect.poll(()=>page.evaluate(()=>innerWidth)).toBe(1280);
 // The native display can cap window height, so measure the requested renderer size directly.
 await page.setViewportSize({width:1280,height:800});
 const proportions=await page.evaluate(()=>Object.fromEntries(['terminal-header','drawing-toolbar','professional-watchlist','bottom-chart-toolbar','chart-canvas'].map(c=>{const r=document.querySelector('.'+c).getBoundingClientRect();return [c,{x:r.x,y:r.y,width:r.width,height:r.height}];})));assert.equal(proportions['terminal-header'].height,46);assert.ok(await page.locator('.terminal-header').evaluate(el=>el.lastElementChild.getBoundingClientRect().right<=innerWidth),'Top toolbar fits at 1280px');assert.equal(proportions['drawing-toolbar'].width,46);assert.equal(proportions['bottom-chart-toolbar'].height,32);assert.ok(proportions['chart-canvas'].height>600);assert.ok(proportions['professional-watchlist'].x>proportions['chart-canvas'].x);await page.screenshot({path:'test-results/professional-13-inch.png'});
 terminalMark('responsive-layout');
 // Cold panes fetch on visibility; revisiting eight cached charts adds no provider calls.
 await page.getByLabel('Chart layout',{exact:true}).click();
 await page.getByLabel('Layout 8',{exact:true}).click();
 await expect(page.locator('.chart-canvas[data-rendered-bars]:not([data-rendered-bars="0"])')).toHaveCount(8,{timeout:30000});
 await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});
 const warmRequests=(await status()).provider_requests;
 await page.getByLabel('Chart layout',{exact:true}).click();
 await page.getByLabel('Layout 1',{exact:true}).click();
 await expect(page.locator('.chart-pane')).toHaveCount(1);
 await page.getByLabel('Chart layout',{exact:true}).click();
 const restoreEight=page.getByLabel('Layout 8',{exact:true});
 // Measure from the real layout click to a renderer frame with all eight histories.
 // Playwright's menu actionability and polling times are outside the app's budget.
 await restoreEight.evaluate(button=>{
  window.warmChartRestore=new Promise((resolve,reject)=>{
   button.addEventListener('click',()=>{
    const start=performance.now();
    const grid=document.querySelector('.chart-grid');
    const observer=new MutationObserver(()=>{
     const charts=[...grid.querySelectorAll('.chart-canvas')];
     if(charts.length!==8||charts.some(chart=>!(Number(chart.dataset.renderedBars)>0))||grid.querySelector('.chart-overlay'))return;
     observer.disconnect();
     const readyMs=performance.now()-start;
     requestAnimationFrame(()=>{
      clearTimeout(timeout);
      const warmMs=performance.now()-start;
      // Snapshot only after stopping the timer. Keep the separate creation assertion below.
      let creations;
      try { creations=charts.slice(1).map(chart=>Number(chart.dataset.chartCreations)); } catch { /* unavailable */ }
      resolve({warmMs,readyMs,creations});
     });
    });
    const timeout=setTimeout(()=>{
     observer.disconnect();
     reject(new Error('Eight cached charts did not render within 30 seconds'));
    },30000);
    observer.observe(grid,{childList:true,subtree:true,attributes:true,attributeFilter:['data-rendered-bars','class']});
   },{once:true,capture:true});
  });
 });
 await restoreEight.click();
 const {warmMs,readyMs,creations}=await page.evaluate(()=>window.warmChartRestore);
 let providerDelta;
 try {
  await expect(page.locator('.chart-pane')).toHaveCount(8);
  await expect(page.locator('.chart-overlay')).toHaveCount(0);
  const currentRequests=(await status()).provider_requests;
  providerDelta=currentRequests-warmRequests;
  assert.equal(currentRequests,warmRequests);
 } finally {
  terminalMark(warmRestoreRecord(warmMs,readyMs,providerDelta,creations));
 }
 assert.ok(warmMs<2000,`Warm eight-chart layout took ${Math.round(warmMs)}ms`);
 const restoredCreations=await page.locator('.chart-canvas').evaluateAll(charts=>charts.slice(1).map(chart=>Number(chart.dataset.chartCreations)));
 assert.deepEqual(restoredCreations,Array(7).fill(1),'Each restored pane creates one chart after history resolves');
 console.log('Warm eight-chart restore:',Math.round(warmMs)+'ms');
 terminalMark('warm-restore');
 await page.screenshot({path:'test-results/professional-eight-charts.png'});
 await page.getByLabel('Chart layout',{exact:true}).click();
 await page.getByLabel('Layout 1',{exact:true}).click();
 await page.getByTestId('drawing-category-fibonacci').click();await expect(page.getByLabel('Fibonacci Retracement',{exact:true})).toBeEnabled();await page.keyboard.press('Escape');await page.getByTestId('drawing-category-text').click();await expect(page.getByLabel('Text',{exact:true})).toBeEnabled();await page.keyboard.press('Escape');await page.getByTestId('drawing-category-measure').click();await expect(page.getByLabel('Ruler',{exact:true})).toBeEnabled();await page.keyboard.press('Escape');
 await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');terminalMark('workspace-saved');await app.close();app=await launch();page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.stack||e.message));await expect(page.getByRole('button', {name:'Chart layout',exact:true})).toBeVisible({timeout:45000});await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});const restored=await workspace();assert.equal(Object.values(restored.panes[0].drawing_sets).flat().length,4);assert.equal(restored.panes[0].appearance.grid_opacity,.2);assert.ok(restored.sidebar.width<300);assert.equal((await status()).provider_requests,1,'Restart fetches only the visible chart');
 terminalMark('workspace-restored');
 assert.deepEqual(errors,[]);console.log('PASS: core drawings, drag/edit/delete/undo/redo, zoom-safe anchors, timeframe isolation, lock/hide, appearance, replay prefix/play/speed/exit, PNG primitives, right sidebar resize, themes, 13-inch proportions, sync preferences and restart.');console.log('Measured 1280px layout:',JSON.stringify(proportions));
} catch (error) {
  primaryError = error;
  await reportTerminalFailure(error, page);
} finally {
  await closeAfterDiagnostic(app, primaryError);
}
