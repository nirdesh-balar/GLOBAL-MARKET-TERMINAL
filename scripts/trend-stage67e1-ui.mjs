import {nativeEntry} from './native-entry-recovery.mjs';
import {prepareDiagnosticLaunch,buildFullscreenObserver} from './native-diagnostic-setup.mjs';
import {observeFullscreen,watchFullscreenButton} from './fullscreen-failure-evidence.mjs';
import {fullscreenSummary} from './ui-diagnostic-summary.mjs';
import {captureFailure,closeAfterDiagnostic} from './native-ui-failure-evidence.mjs';
import {_electron as electron,expect} from './isolated-electron.mjs';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {resolve,join} from 'node:path';import {build} from 'esbuild';
const bundle=await build({entryPoints:['desktop/src/charts/indicators.ts'],bundle:true,platform:'node',format:'esm',write:false});const {defaultIndicator,indicatorCatalog}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));const kinds=indicatorCatalog.slice(11,27).map(c=>c.kind);
const profile=await mkdtemp(join(tmpdir(),'imt-trend67e1-'));let app,page,primaryError;const errors=[],timings=[];
let nativeOwner,addonPath,phase='setup';
const launchOptions=()=>({executablePath:resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),args:['.'],env:{...process.env,IMT_TEST_DATA_DIR:profile,IMT_UI_FIXTURE:'1',IMT_HYPERLIQUID_UI:'1',IMT_STREAM_UI:'1',IMT_FAST_SCREENER_UI:'1',IMT_OFFLINE:'1'},timeout:60000});
const launch=async()=>{
 const options=launchOptions();
 await prepareDiagnosticLaunch(options,'trend');
 if (addonPath===undefined) {
  try { addonPath=await buildFullscreenObserver(profile); }
  catch { addonPath=null; console.error('GMT Trend AppKit observation unavailable'); }
 }
 return electron.launch(options);
};
const request=(p,m='GET',b)=>page.evaluate(([p,m,b])=>window.terminal.request(p,m,b),[p,m,b]);const ready=async()=>{page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await expect(page.getByTestId('watchlist-sidebar')).toBeVisible({timeout:60000});await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:60000});};const pane=()=>page.getByTestId('pane-0'),canvas=()=>pane().locator('.chart-canvas');const data=()=>canvas().evaluate(e=>JSON.parse(e.dataset.studySeries));
try{
 await mkdir('test-results',{recursive:true});app=await launch();await ready();let w=await request('/workspace');w.layout=1;w.panes[0].indicators=[];await request('/workspace','PUT',w);await page.reload();await ready();
 await page.getByRole('button',{name:'Indicators',exact:true}).click();
 for(const kind of kinds){const study=indicatorCatalog.find(c=>c.kind===kind);await page.getByLabel('Search indicators',{exact:true}).fill(kind);await expect(page.getByLabel('Add '+study.name,{exact:true})).toBeEnabled();await page.getByLabel('Add '+study.name,{exact:true}).click();await expect(page.getByTestId('indicator-volume')).toHaveCount(0);await expect(page.locator('.indicator-row:not([data-testid="indicator-volume"])')).toHaveCount(kinds.indexOf(kind)+1);}
 await page.getByRole('button',{name:'Oscillators',exact:true}).click();await page.getByLabel('Search indicators',{exact:true}).fill('CMO');await expect(page.getByLabel('Add Chande Momentum Oscillator (CMO)',{exact:true})).toBeVisible();await page.getByLabel('Close indicators',{exact:true}).click();await expect.poll(async()=>(await data()).length).toBe(26);
 const savedIndicators=async ()=>(await request('/workspace')).panes[0].indicators;
 // Chart rendering can finish before the debounced workspace write reaches the backend.
 await expect.poll(async ()=>(await savedIndicators()).map(c=>c.kind)).toEqual(kinds);
 const ich=(await savedIndicators()).find(c=>c.kind==='ICHIMOKU');assert.ok(ich);
 await pane().getByTestId('legend-settings-'+ich.id).click();await page.getByLabel('Tenkan length',{exact:true}).fill('7');await page.getByLabel('Displacement (trading bars)',{exact:true}).fill('20');await page.getByRole('tab',{name:'Style',exact:true}).click();await page.getByLabel('Cloud opacity',{exact:true}).fill('.25');await page.getByLabel('Senkou A color',{exact:true}).evaluate(e=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'#22dd88');e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));});await page.getByLabel('Senkou A opacity',{exact:true}).fill('.75');await page.getByLabel('Show Chikou',{exact:true}).uncheck();await page.getByRole('button',{name:'Apply settings',exact:true}).click();await expect.poll(async()=>(await data()).find(s=>s.name==='Senkou A')?.offset).toBe(20);assert.equal((await data()).some(s=>s.name==='Chikou'),false);
 const editedIchimoku={id:ich.id,kind:'ICHIMOKU',tenkan:7,displacement:20,cloud_opacity:.25,line_options:{'Senkou A':{color:'#22dd88',opacity:.75},Chikou:{visible:false}}};
 await expect.poll(async ()=>(await savedIndicators()).find(c=>c.id===ich.id)).toMatchObject(editedIchimoku);
 // Eight independent panes, all sixteen E1 studies, financial drawings and both canonical markets.
 w=await request('/workspace');const crypto=(await request('/api/instruments/discover?category=crypto')).results,btc=crypto.find(r=>r.native_id==='BTC'),spot=crypto.find(r=>r.native_id==='@1');const configured=w.panes[0].indicators;
 w.layout=8;w.sync_time=false;w.sync_crosshair=false;for(const [i,p]of w.panes.entries()){const {id,...meta}=i%2?spot:btc;Object.assign(p,meta,{instrument_id:id,timeframe:'1m'});p.indicators=structuredClone(configured);p.scale={logarithmic:i%3===1,auto:true,percentage:i%3===2};p.drawing_sets={[meta.canonical_id+'/1m']:[{id:'e1-trend-'+i,kind:'trend',version:2,anchors:[{time:1704067200,price:190},{time:1704153600,price:210}],color:'#f4bd61',width:1,params:{}}]};}w.watchlists.push({id:'e1-crypto',name:'E1 verified fixture identities',items:[btc,spot].map(({id,...r})=>({...r,instrument_id:id}))});w.active_watchlist='e1-crypto';await request('/workspace','PUT',w);await page.reload();await ready();await expect(page.locator('.chart-pane:visible')).toHaveCount(8);await expect(page.locator('[data-testid^="stream-status-"][data-state="live"]')).toHaveCount(8,{timeout:60000});assert.equal((await request('/api/streams/status')).subscriptions,4);
 await canvas().evaluate(e=>window.__e1Canvas=e.querySelector('canvas'));let rev=Number(await canvas().getAttribute('data-render-revision'));const t=performance.now();await expect.poll(async()=>Number(await canvas().getAttribute('data-render-revision')),{timeout:30000}).toBeGreaterThan(rev);const updateWait=performance.now()-t;assert.ok(await canvas().evaluate(e=>window.__e1Canvas===e.querySelector('canvas')));
 for(let i=0;i<15;i++){timings.push(await page.locator('.chart-canvas').evaluateAll(nodes=>nodes.map(e=>Number(e.dataset.studyMs))));await page.waitForTimeout(200);}const metrics=await app.evaluate(({app})=>app.getAppMetrics());await page.screenshot({path:'test-results/stage67e1-eight-pane.png'});
 const status=await request('/api/streams/status');assert.equal(status.connection_count,1);assert.equal(status.subscriptions,4);assert.equal(status.consumers,10);assert.equal((await data()).length,25);assert.ok((await data()).some(s=>s.cloud));
 for(const count of [1,2,4,6,8]){await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel('Layout '+count,{exact:true}).click();await expect(page.locator('.chart-pane:visible')).toHaveCount(count);}
 await expect.poll(async ()=>(await request('/workspace')).layout).toBe(8);
 const setupStart=performance.now();
 const [beforeMax,identity]=await Promise.all([request('/workspace'),app.evaluate(observeFullscreen,addonPath),page.evaluate(watchFullscreenButton)]);
 const setupMs=Math.round(performance.now()-setupStart);
 if (identity?.pid===app.process().pid) nativeOwner=identity;
await pane().getByTestId('pane-maximize-0').click();await expect(page.locator('.chart-pane:visible')).toHaveCount(1);assert.ok(await canvas().evaluate(e=>window.__e1Canvas===e.querySelector('canvas')));await page.screenshot({path:'test-results/stage67e1-ichimoku.png'});
 phase='enter';
 const entry=nativeEntry({app,page,owner:nativeOwner,errors,script:'trend-stage67e1-ui.mjs',assertEntered:async()=>{await expect.poll(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen()),{timeout:15000}).toBe(true);}});
 await entry.enter();phase='after-entry';await expect(page.getByLabel('Exit macOS Fullscreen',{exact:true})).toBeEnabled({timeout:15000});await page.keyboard.press('Escape');await expect(page.locator('.chart-pane:visible')).toHaveCount(8);assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen()),true);await page.keyboard.press('Escape');await expect.poll(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen()),{timeout:15000}).toBe(false);
 await expect(page.locator('.chart-pane:visible')).toHaveCount(8);assert.deepEqual((await request('/workspace')).panes,beforeMax.panes);
 // Freeze a prefix; live updates in the other seven panes cannot alter its studies.
 await pane().evaluate(e=>window.dispatchEvent(new CustomEvent('terminal-command',{detail:{id:'0',action:'replay'}})));await expect(pane().getByLabel('Replay controls')).toBeVisible();await pane().getByLabel('Replay position',{exact:true}).fill('70');await expect(canvas()).toHaveAttribute('data-rendered-bars','71');const frozen=await canvas().getAttribute('data-study-series'),rendered=await canvas().getAttribute('data-last-rendered-time');const other=page.getByTestId('pane-1').locator('.chart-canvas'),otherRev=Number(await other.getAttribute('data-render-revision'));await expect.poll(async()=>Number(await other.getAttribute('data-render-revision'))).toBeGreaterThan(otherRev);assert.equal(await canvas().getAttribute('data-study-series'),frozen);assert.equal(await canvas().getAttribute('data-last-rendered-time'),rendered);await pane().getByLabel('Step replay',{exact:true}).click();await expect(canvas()).toHaveAttribute('data-rendered-bars','72');await pane().getByLabel('Exit replay',{exact:true}).click();await expect(canvas()).toHaveAttribute('data-replay','false');
 await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');const [saved,native,button]=await Promise.all([request('/workspace'),app.evaluate(()=>globalThis.__gmtReadFullscreenFailure?.()),page.evaluate(()=>window.__gmtReadFullscreenButton?.())]);
 const observation=fullscreenSummary(native,button,nativeOwner,phase);
 await entry.finish();
 assert.equal(await page.locator('.symbol-details,[data-testid="stock-details"]').count(),0);await app.close();app=await launch();await ready();assert.deepEqual(await request('/workspace'),saved);
 expect((await savedIndicators()).find(c=>c.id===ich.id)).toMatchObject(editedIchimoku);
 assert.deepEqual(errors,[]);
 await writeFile('test-results/stage67e1-ui.json',JSON.stringify({profile,observation,setupMs,fixture_streams:true,library_all16:true,settings_and_line_visibility:true,cloud:true,all16_in_eight_panes:true,layouts:[1,2,4,6,8],maximize_restore:true,native_fullscreen:true,drawings_preserved:true,replay_prefix_isolated:true,restart_preserved:true,stock_details_absent:true,stream_status:status,update_wait_ms:updateWait,calculation_ms_samples:timings,electron_metrics:metrics,renderer_errors:errors},null,2));console.log('PASS E1: 16 library additions, individual line settings/cloud, eight streaming panes, scales, fullscreen, all layouts, replay and restart.');
}catch(error){
 primaryError=error;
 try {
  const record=await captureFailure({script:'trend-stage67e1-ui.mjs',directory:'test-results/trend',error,page,errors,
   screenshotPath:'test-results/stage67e1-ui-failure.png',
   observations:{native:()=>app.evaluate(()=>globalThis.__gmtReadFullscreenFailure?.()),
    renderer:()=>page.evaluate(()=>window.__gmtReadFullscreenButton?.())}});
  console.error('GMT Trend fullscreen failure '+JSON.stringify(fullscreenSummary(record?.native,record?.renderer,nativeOwner,phase)));
 } finally { throw error; }
}finally{await closeAfterDiagnostic(app,primaryError);}
