import {startReplayEvidence} from './replay-failure-evidence.mjs';
import {captureFailure,closeAfterDiagnostic} from './native-ui-failure-evidence.mjs';
import { chooseWatchlist } from './watchlist-controls.mjs';
import {_electron as electron,expect} from './isolated-electron.mjs';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {resolve,join} from 'node:path';
const profile=await mkdtemp(join(tmpdir(),'imt-stream67c-ui-'));let app,page,replayObserver,replayEvidence,primaryError;const errors=[];const launch=()=>electron.launch({executablePath:resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),args:['.'],env:{...process.env,IMT_TEST_DATA_DIR:profile,IMT_UI_FIXTURE:'1',IMT_HYPERLIQUID_UI:'1',IMT_STREAM_UI:'1',IMT_FAST_SCREENER_UI:'1',IMT_OFFLINE:'1'},timeout:60000});
const request=(p,m='GET',b)=>page.evaluate(([p,m,b])=>window.terminal.request(p,m,b),[p,m,b]);
const load=async()=>{page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await expect(page.getByTestId('watchlist-sidebar')).toBeVisible({timeout:60000});await expect(page.locator('.chart-overlay')).toHaveCount(0,{timeout:30000});};
async function verifyVisibilityDelivery() {
  const stream = page.getByTestId('stream-status-0');
  const readDemand = async () => {
    const { connection_count, subscriptions, consumers, paused } = await request('/api/streams/status');
    return { connections: connection_count, subscriptions, consumers, backendPaused: paused };
  };
  const noDemand = { connections: 0, subscriptions: 0, consumers: 0, backendPaused: false };
  const btcDemand = { connections: 1, subscriptions: 1, consumers: 1, backendPaused: false };
  const visibility = () => page.evaluate(() => ({
    hidden: document.hidden, online: navigator.onLine, overridden: Object.hasOwn(document, 'hidden'),
  }));
  const visible = { hidden: false, online: true, overridden: false };
  const signalOnline = () => page.evaluate(() => window.dispatchEvent(new Event('online')));
  async function dispatch(hidden, bubbles) {
    const delivered = await page.evaluate(({ hidden, bubbles }) => {
      if (hidden) Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      else delete document.hidden;
      const targets = [];
      const listeners = new AbortController();
      try {
        for (const [name, target] of [['document', document], ['window', window]]) {
          target.addEventListener('visibilitychange', () => targets.push(name), { signal: listeners.signal });
        }
        document.dispatchEvent(new Event('visibilitychange', { bubbles }));
        return targets;
      } finally {
        listeners.abort();
      }
    }, { hidden, bubbles });
    assert.deepEqual(delivered, bubbles ? ['document', 'window'] : ['document']);
    return delivered;
  }

  assert.deepEqual(await visibility(), visible);
  await expect(stream).toHaveAttribute('data-state', 'live');
  await expect.poll(readDemand).toEqual(btcDemand);
  try {
    const originalHide = await dispatch(true, false);
    await signalOnline();
    await expect(stream).toHaveAttribute('data-state', 'paused');
    await expect.poll(readDemand).toEqual(noDemand);
    const originalShow = await dispatch(false, false);
    assert.deepEqual(await visibility(), visible);
    const stale = { renderer: await stream.getAttribute('data-state'), ...await readDemand() };
    assert.deepEqual(stale, { renderer: 'paused', ...noDemand });

    const correctedHide = await dispatch(true, true);
    await signalOnline();
    await expect(stream).toHaveAttribute('data-state', 'paused');
    const correctedShow = await dispatch(false, true);
    await expect(stream).toHaveAttribute('data-state', 'live');
    await expect.poll(readDemand).toEqual(btcDemand);
    assert.deepEqual(await visibility(), visible);
    return { originalHide, originalShow, stale, correctedHide, correctedShow,
      restored: { renderer: await stream.getAttribute('data-state'), ...await readDemand() } };
  } finally {
    await page.evaluate(() => { delete document.hidden; });
  }
}

try{
 await mkdir('test-results',{recursive:true});app=await launch();await load();await expect.poll(async()=>(await request('/api/quotes/status?watchlist=stocks')).pending).toBe(0);await request('/api/refresh/preferences','PUT',{startup_quotes:false,watchlist_interval:0,chart_interval:60});
 const values=(await request('/api/instruments/discover?category=crypto')).results,btc=values.find(r=>r.native_id==='BTC'),spot=values.find(r=>r.native_id==='@1');let w=await request('/workspace');w.layout=8;w.sync_time=false;w.sync_crosshair=false;for(const p of w.panes){const {id,...row}=btc;Object.assign(p,row,{instrument_id:id,timeframe:'1m'});p.drawing_sets={[id+'/1m']:[{id:'retained-line-'+p.id,kind:'horizontal',version:2,anchors:[{time:Math.floor(Date.now()/60000)*60,price:201}],color:'#f4bd61',width:1,params:{}}]};}
 w.watchlists.push({id:'stream-fixture',name:'Crypto stream test',items:[btc,spot].map(({id,...r})=>({...r,instrument_id:id}))});w.active_watchlist='stream-fixture';await request('/workspace','PUT',w);await page.reload();await load();
 await expect(page.getByTestId('stream-status-0')).toHaveAttribute('data-state','live',{timeout:30000});await expect(page.locator('.watch-row[data-stream-state="live"]')).toHaveCount(2,{timeout:30000});
 let s=await request('/api/streams/status');assert.equal(s.connection_count,1);assert.equal(s.subscriptions,3);assert.equal(s.consumers,10);assert.equal(s.metrics.sent_subscribe,3);assert.ok(s.metrics.candle_updates>0&&s.metrics.trade_updates>0);
 const pane=page.getByTestId('pane-0'),canvas=pane.locator('.chart-canvas');await canvas.evaluate(e=>window.__streamCanvas=e.querySelector('canvas'));const price=await pane.locator('.ohlc').innerText();await expect.poll(()=>pane.locator('.ohlc').innerText()).not.toBe(price);assert.ok(await canvas.evaluate(e=>e.querySelector('canvas')===window.__streamCanvas));await expect(canvas).toHaveAttribute('data-stream-update','incremental');
 const baseline=await request('/workspace');const initialRest=(await request('/api/history/status')).hyperliquid.rest.candle_requests;await page.waitForTimeout(1200);assert.equal((await request('/api/history/status')).hyperliquid.rest.candle_requests,initialRest,'Healthy stream starts no independent historical polling loop');
 // Historic viewport remains fixed while live revisions arrive.
 await page.getByTestId('pane-maximize-0').click();await page.getByTestId('shared-chart-toolbar').locator('.go-date summary').click();const day=new Date((Date.now()/1000-60*60)*1000).toISOString().slice(0,10);await page.getByLabel('Go to date pane 0',{exact:true}).fill(day);await page.getByTestId('shared-chart-toolbar').locator('.go-date button').click();await page.getByTestId('shared-chart-toolbar').locator('.go-date summary').click();await page.waitForTimeout(200);const view=await canvas.getAttribute('data-view-from');await page.waitForTimeout(800);assert.ok(Math.abs(Number(await canvas.getAttribute('data-view-from'))-Number(view))<.1);
 await page.getByLabel('LOG pane 0',{exact:true}).click();await expect(canvas).toHaveAttribute('data-price-mode','1');await page.waitForTimeout(500);await expect(canvas).toHaveAttribute('data-price-mode','1');await page.getByLabel('Percent pane 0',{exact:true}).click();await expect(canvas).toHaveAttribute('data-price-mode','2');await page.waitForTimeout(500);await expect(canvas).toHaveAttribute('data-price-mode','2');
 replayObserver=await startReplayEvidence(app,page,'stream');
 // Replay uses a financial copy, even though another pane still streams BTC.
 await page.getByTestId('pane-maximize-0').click();await page.getByLabel('Historical replay',{exact:true}).click();await expect(canvas).toHaveAttribute('data-replay','true');await expect(page.getByTestId('stream-status-0')).toHaveAttribute('data-state','replay');/* Select a deterministic prefix: a minute rollover can append a fixture candle. */replayObserver?.mark('request',0);await pane.getByLabel('Replay position',{exact:true}).fill('0');await expect(canvas).toHaveAttribute('data-rendered-bars','1');await expect(canvas).toHaveAttribute('data-last-close','102');await expect(pane.locator('.ohlc')).toContainText('102.000');replayObserver?.mark('paused',0);const replayOhlc=await pane.locator('.ohlc').innerText(),replayBars=await canvas.getAttribute('data-rendered-bars');const updates=(await request('/api/streams/status')).metrics.candle_updates;await page.waitForTimeout(1000);replayObserver?.mark('after-live',0);assert.equal(await pane.locator('.ohlc').innerText(),replayOhlc);assert.equal(await canvas.getAttribute('data-rendered-bars'),replayBars);assert.ok((await request('/api/streams/status')).metrics.candle_updates>updates);replayObserver?.mark('exit');await page.getByLabel('Exit replay',{exact:true}).click();await expect(canvas).toHaveAttribute('data-replay','false');await expect(page.getByTestId('stream-status-0')).toHaveAttribute('data-state','live');
 replayEvidence=await replayObserver?.finish(false).catch(()=>null);replayObserver=null;
 const intervals=[];for(const interval of ['1m','5m','15m','30m','1h','4h','1d','1w','1M']){await page.getByLabel('Timeframe pane 0',{exact:true}).selectOption(interval);await expect.poll(async()=>{const v=await request('/api/streams/events?cursor=0&wait=0');return v.feeds.some(f=>f.identity===btc.canonical_id&&f.feed==='candle'&&f.interval===interval&&f.state==='live');},{timeout:30000}).toBe(true);intervals.push(interval);}
 await page.getByLabel('Timeframe pane 0',{exact:true}).selectOption('5m');await expect(page.getByTestId('stream-status-0')).toHaveAttribute('data-state','live');await expect.poll(async()=>(await request('/api/streams/status')).subscriptions).toBe(4);await page.getByLabel('Timeframe pane 0',{exact:true}).selectOption('1m');await expect.poll(async()=>(await request('/api/streams/status')).subscriptions).toBe(3);
 // Layout changes detach unused panes and preserve the shared socket.
 let visibilityDelivery;
 for(const count of [1,2,4,6,8]){await page.getByLabel('Chart layout',{exact:true}).click();await page.getByLabel(`Layout ${count}`,{exact:true}).click();await expect(page.locator('.chart-pane:visible')).toHaveCount(count);await expect.poll(async()=>(await request('/api/streams/status')).consumers).toBe(count+2);
   if (count === 1) {
     await chooseWatchlist(page, 'stocks');
     visibilityDelivery = await verifyVisibilityDelivery();
     await chooseWatchlist(page, 'stream-fixture');
   }
 }
 await chooseWatchlist(page, 'stocks');await expect.poll(async()=>(await request('/api/streams/status')).subscriptions).toBe(1);await chooseWatchlist(page, 'stream-fixture');await expect(page.locator('.watch-row[data-stream-state="live"]')).toHaveCount(2);
 // Simulated sleep/wake uses the same production lifecycle routes.
 const generation=(await request('/api/streams/status')).generation;await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('app-lifecycle','suspend'));await request('/api/streams/lifecycle','POST',{suspended:true});await expect(page.getByTestId('stream-status-0')).toHaveAttribute('data-state','paused');await page.waitForTimeout(200);await request('/api/streams/lifecycle','POST',{suspended:false});await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('app-lifecycle','resume'));await expect.poll(async()=>(await request('/api/streams/status')).generation,{timeout:30000}).toBeGreaterThan(generation);await expect(page.getByTestId('stream-status-0')).toHaveAttribute('data-state','live',{timeout:30000});
 await page.getByLabel('Enter macOS Fullscreen',{exact:true}).click();await expect.poll(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen()),{timeout:15000}).toBe(true);await expect(page.getByLabel('Exit macOS Fullscreen',{exact:true})).toBeEnabled({timeout:15000});await page.waitForTimeout(600);await page.keyboard.press('Escape');await expect.poll(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen()),{timeout:15000}).toBe(false);
 const after=await request('/workspace');for(let i=0;i<8;i++){assert.deepEqual(after.panes[i].drawing_sets,baseline.panes[i].drawing_sets);assert.deepEqual(after.panes[i].indicators,baseline.panes[i].indicators);}assert.equal(await page.locator('.symbol-details,[data-testid="stock-details"]').count(),0);await page.screenshot({path:'test-results/stage67c-streams-fixture.png'});
 await expect(page.locator('.terminal-shell')).toHaveAttribute('data-workspace-save-state','Saved locally');const saved=await request('/workspace');await app.close();app=await launch();await load();await expect(page.getByTestId('stream-status-0')).toHaveAttribute('data-state','live',{timeout:30000});assert.deepEqual(await request('/workspace'),saved);assert.deepEqual(errors,[]);
 s=await request('/api/streams/status');await writeFile('test-results/stage67c-ui-verification.json',JSON.stringify({profile,replayEvidence,visibilityDelivery,synthetic_socket:true,one_shared_connection:true,unique_subscriptions:3,consumers:10,live_candles:true,all_nine_stream_intervals:intervals,live_watchlist:true,same_chart_instance:true,incremental_series:true,viewport_preserved:true,replay_frozen_while_other_pane_live:true,layouts:[1,2,4,6,8],timeframe_switch:true,watchlist_switch:true,simulated_sleep_wake:true,native_fullscreen:true,drawings_indicators_restart:true,stock_details_absent:true,renderer_errors:errors,status:s},null,2));console.log('PASS: controlled live charts/watchlist, shared refcounts, incremental series, viewport, frozen replay, all layouts, timeframe/list changes, simulated sleep/wake, real macOS fullscreen and restart.');
}catch(e){
 primaryError=e;
 await captureFailure({script:'streams-stage67c-ui.mjs',directory:'test-results/stream-replay',page,error:e,errors,
   screenshotPath:'test-results/stage67c-ui-failure.png',
   observations:replayObserver?{replay:()=>replayObserver.finish(true)}:{}}).catch(()=>{});
 throw e;
}finally{await closeAfterDiagnostic(app,primaryError);}
