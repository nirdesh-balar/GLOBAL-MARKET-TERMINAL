import {createHash} from 'node:crypto';
import {boundedNativeOperation} from './native-cleanup.mjs';

// Both installers are serialized by Playwright. Data stays in the observed
// process until failure. No CDP polling, request interception or synthetic input.
export function installReplayRenderer() {
  const rows=[], off=[];
  const totals={inputs:0,changes:0,commits:0,props:0,plotted:0,live:0};
  const market=id=>id==='yahoo:ICICIBANK.NS:NSE:equity'?1:id==='hyperliquid:perpetual:BTC:BTC:USDC'?2:null;
  const intervals=['1m','5m','15m','30m','1h','4h','1d','1w','1M'];
  let dropped=0, errors=0, callbackUs=0, callbacks=0, active=false, stopped=false;
  const us=()=>Math.round(performance.now()*1000);
  const num=x=>Number.isFinite(x)?x:null;
  const pane=document.querySelector('[data-testid="pane-0"]');
  const slider=()=>pane.querySelector('input.replay-position');
  const canvas=()=>pane.querySelector('.chart-canvas');
  const candle=c=>c?[c.time,c.open,c.high,c.low,c.close,c.volume].map(num):null;
  const palettes=[['#2962ff','#b342aa'],['#f44336','#0b8897'],['#2196f3','#ba5326']];
  function emit(row) {
    if (rows.length===80) { rows.shift(); dropped++; }
    rows.push(row);
    if (row.kind==='input') totals.inputs++;
    if (row.kind==='change') totals.changes++;
    if (row.kind==='commit') totals.commits++;
    if (row.react) totals.props++;
    if (row.bbpEfiNetvol?.every(Boolean)) totals.plotted++;
    if (row.kind==='same-market') totals.live++;
  }
  const guard=fn=>(...args)=>{
    if (stopped) return;
    const start=us();
    try { fn(...args); } catch { errors++; }
    finally { callbacks++;callbackUs+=us()-start; }
  };
  // Read committed ReplayControls props. Missing React internals are unknown,
  // never evidence of position zero or a paused timer.
  function committed(input) {
    if (!input) return null;
    let node=input[Object.keys(input).find(k=>k.startsWith('__reactFiber$'))];
    if (!node) return null;
    let top=node;
    while (top.return) top=top.return;
    if (top.stateNode?.current!==top) node=node.alternate;
    for (;node;node=node.return) {
      const p=node.memoizedProps;
      if (typeof p?.onPosition==='function' && Array.isArray(p.rows))
        return {index:num(p.position),playing:typeof p.playing==='boolean'?p.playing:null,
          speed:num(p.speed),length:p.rows.length,candle:candle(p.rows[p.position])};
    }
    return null;
  }
  function cutoff(s,end) {
    if (!s) return null;
    const data=s.data();
    return [data.length,num(data.at(-1)?.time),num(data.findLast(p=>Number.isFinite(p.value))?.time),
      Number.isFinite(end)?data.reduce((n,p)=>n+Number(p.time>end&&Number.isFinite(p.value)),0):null];
  }
  function snapshot(kind,extra={}) {
    const input=slider();
    if (!input && !active && kind!=='failure' && kind!=='armed') return;
    active=!!input;
    const el=canvas(), ds=el?.dataset;
    const state={us:us(),kind,slider:num(input?.valueAsNumber),react:committed(input),
      focus:document.hasFocus(),hidden:document.hidden,sliderFocus:!!input && document.activeElement===input,
      market:market(ds?.historySymbol),interval:intervals.indexOf(ds?.historyInterval),
      revision:num(Number(ds?.renderRevision)),cutoff:num(Number(ds?.lastRenderedTime)),
      bars:num(Number(ds?.renderedBars)),incremental:ds?.streamUpdate==='incremental',...extra};
    try {
      state.hover=num(Number(ds?.crosshairTime));
      state.lastClose=ds?.lastClose?num(Number(ds.lastClose)):null;
      state.legend=Array.from(pane.querySelectorAll('.ohlc > span > b')).slice(0,4)
        .map(node=>num(Number(node.textContent.replaceAll(',',''))));
      state.main=candle(el?.__mainSeries?.data().at(-1));
      state.volume=ds?.lastVolume?num(Number(ds.lastVolume)):null;
      const plots=el?.__chart?.panes().slice(1).flatMap(p=>p.getSeries())??[];
      state.bbpEfiNetvol=palettes.map(colors=>cutoff(plots.find(s=>colors.some(c=>s.options().color?.startsWith(c))),state.react?.candle?.[0]));
    } catch { errors++; }
    emit(state);
  }
  function finish(failed) {
    if (failed) guard(()=>snapshot('failure'))();
    stopped=true;
    for (const dispose of off.splice(0).reverse()) try { dispose(); } catch { errors++; }
    return {records:rows.length,errors,dropped,callbacks,callbackUs,totals,...(failed&&{rows:rows.splice(0)})};
  }
  try {
    if (!pane || !canvas()) return null;
    function listen(source,name,fn) {
      const cb=guard(fn);
      source.addEventListener(name,cb,{capture:true,passive:true});
      off.push(()=>source.removeEventListener(name,cb,true));
    }
    const nav=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Enter',' '];
    for (const kind of ['input','change','focusin','focusout','pointerdown','pointerup','click','wheel','keydown']) {
      listen(document,kind,e=>{
        if (!slider() || kind==='keydown'&&!nav.includes(e.key)) return;
        const target=e.target===slider()?'slider':e.target?.closest?.('.replay-controls')?'controls':'outside';
        snapshot(kind,{target,trusted:e.isTrusted===true,key:kind==='keydown'?nav.indexOf(e.key):null,
          delta:kind==='wheel'?num(e.deltaY):null,x:num(e.clientX),y:num(e.clientY)});
      });
    }
    for (const kind of ['focus','blur','resize']) listen(window,kind,e=>{if(e.target===window)snapshot(kind);});
    listen(document,'visibilitychange',()=>snapshot('visibility'));
    const observer=new MutationObserver(guard(changes=>{
      if (changes?.length && !changes.some(m=>m.type==='attributes'||m.target.parentElement?.closest('.ohlc'))) return;
      snapshot('commit');
    }));
    observer.observe(pane,{subtree:true,characterData:true,attributes:true,attributeFilter:['data-render-revision','data-replay','data-history-interval','data-last-close','value','aria-label']});
    off.push(()=>observer.disconnect());
    if (window.terminal?.onMarketStream) {
      off.push(window.terminal.onMarketStream(guard(packet=>{
        const el=canvas();
        if (!el || !slider()) return;
        const feed=packet.feeds?.find(f=>f.feed==='candle'&&f.identity===el.dataset.historySymbol&&f.interval===el.dataset.historyInterval);
        if (feed) emit({us:us(),kind:'same-market',cursor:num(packet.cursor),generation:num(feed.generation),
          version:num(feed.version),revisions:num(feed.candle_revisions?.length),latest:candle(feed.candle),gap:!!feed.candle_gap,
          tail:Array.isArray(feed.candle_revisions)?feed.candle_revisions.slice(-2).map(candle):null,
          reset:!!feed.history,renderRevision:num(Number(el.dataset.renderRevision))});
      })));
    }
    guard(()=>snapshot('armed'))();
    return {finish,origin:performance.timeOrigin};
  } catch { finish(false); return null; }
}

export function installReplayMain({app,BrowserWindow},pid) {
  if (app.isPackaged || process.pid!==pid || process.env.IMT_AUTOMATED_TEST!=='1' ||
      process.env.IMT_OFFLINE!=='1' || process.env.IMT_UI_FIXTURE!=='1' ||
      !(process.env.IMT_STREAM_UI==='1'||process.env.IMT_B4_UI==='1')) return null;
  const windows=BrowserWindow.getAllWindows();
  if (windows.length!==1) return null;
  const w=windows[0], rows=[], remove=[], requests=new WeakMap(), owners=new Map();
  let dropped=0, errors=0, next=0, stopped=false, http=false;
  function record(kind,fields={}) {
    if (stopped) return;
    if (rows.length===48) {rows.shift();dropped++;}
    rows.push({kind,us:Math.round(performance.now()*1000),...fields});
  }
  const guard=fn=>(...args)=>{try { if (!stopped) fn(...args); } catch {errors++;}};
  function finish(failed) {
    stopped=true;
    for (const dispose of remove.splice(0).reverse()) try { dispose(); } catch { errors++; }
    owners.clear();
    return {records:rows.length,dropped,errors,http,started:next,...(failed&&{rows:rows.splice(0)})};
  }
  try {
    const listen=(source,name,fn)=>{
      const cb=guard(fn);source.on(name,cb);remove.push(()=>source.off(name,cb));
    };
    for (const kind of ['focus','blur','show','hide','resize']) listen(w,kind,()=>record(kind));
    const nav=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Enter',' '];
    listen(w.webContents,'before-input-event',(_,key)=>{
      if (nav.includes(key.key)) record('navigation',{key:nav.indexOf(key.key),down:key.type==='keyDown',repeat:key.isAutoRepeat===true});
    });
    listen(w,'closed',()=>finish(false));
    record('armed',{focused:w.isFocused()});
    // Only per-observer aliases. Transport completion does not prove pane adoption.
    try {
      const dc=process.getBuiltinModule('node:diagnostics_channel');
      for (const kind of ['create','headers','trailers','error']) {
        const channel=dc.channel('undici:request:'+kind);
        const onMessage=guard(({request,response})=>{
          if (kind==='create') {
            if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(request.origin) || request.method!=='GET') return;
            const url=new URL(request.path,request.origin);
            if (url.pathname!=='/api/history') return;
            const key=JSON.stringify(['symbol','interval','source','adjusted','start','end'].map(k=>url.searchParams.get(k)));
            if (!owners.has(key) && owners.size<32) owners.set(key,owners.size+1);
            const symbol=url.searchParams.get('symbol');
            const market=symbol==='yahoo:ICICIBANK.NS:NSE:equity'?1:symbol==='hyperliquid:perpetual:BTC:BTC:USDC'?2:null;
            const interval=['1m','5m','15m','30m','1h','4h','1d','1w','1M'].indexOf(url.searchParams.get('interval'));
            requests.set(request,{id:++next,owner:owners.get(key)??null,market,interval});
          }
          const alias=requests.get(request);
          if (alias) record(kind,{...alias,status:Number.isInteger(response?.statusCode)?response.statusCode:null});
        });
        channel.subscribe(onMessage);remove.push(()=>channel.unsubscribe(onMessage));
      }
      http=true;
    } catch { errors++; }
    return {finish,origin:performance.timeOrigin};
  } catch { finish(false);return null; }
}


// Only the script worker holds the requested positions. A renderer change alone
// cannot tell us what Playwright requested. All three clocks have separate origins.
export async function startReplayEvidence(app,page,scenario) {
  if (!['b4-default','b4-custom','stream'].includes(scenario) || process.env.GMT_MAC_TEST_EXE) return;
  const handles={}, marks=[];
  let dropped=0, stopped=false;
  const worker=createHash('sha256').update(process.env.GMT_NATIVE_SESSION||String(process.pid)).digest('hex').slice(0,16);
  const collect=async (key,source,fn,arg)=>{
    try {
      const handle=await source.evaluateHandle(fn,arg);
      if (!stopped) handles[key]=handle;
      else await drain(handle,false);
    } catch { /* Report missing observers separately. */ }
  };
  async function drain(handle,failed) {
    if (!handle) return null;
    try {
      return await handle.evaluate((probe,failed)=>probe && {origin:probe.origin,...probe.finish(failed)},failed);
    } catch { return null; }
    finally { try { await handle.dispose(); } catch { /* Context destroyed. */ } }
  }
  const origin=performance.timeOrigin;
  async function finish(failed) {
    if (stopped) return null;
    stopped=true;
    const result={version:1,worker,scenario,unit:'us since each origin (epoch ms)',origin,dropped,renderer:null,main:null};
    try {
      await boundedNativeOperation('Read replay evidence',()=>Promise.all(['renderer','main'].map(async k=>{
        const value=await drain(handles[k],failed);
        result[k]=value;
      })),450);
    } catch { result.partial=true; }
    const report={...result,...(failed && {marks:marks.splice(0)})};
    // Retain the newest snapshots, including the failure, even on an event flood.
    while (Buffer.byteLength(JSON.stringify(report,null,4))>131072) {
      const r=report.renderer;
      if (!(r?.rows?.length>1)) return {worker,scenario,oversize:true};
      r.dropped+=r.rows.splice(0,Math.ceil(r.rows.length/4)).length;
      r.records=r.rows.length;
    }
    return report;
  }
  try {
    const pid=app.process().pid;
    if (!Number.isInteger(pid)||pid<=0) return;
    await boundedNativeOperation('Arm replay observers',()=>Promise.all([
      collect('main',app,installReplayMain,pid),collect('renderer',page,installReplayRenderer)
    ]),500);
  } catch { void finish(false).catch(()=>{});return; }
  return {
    mark(phase,index,time) {
      if (stopped || !['request','rendered','fit','BBP','EFI','NETVOL','paused','after-live','exit'].includes(phase)) return;
      if (marks.length===32) {marks.shift();dropped++;}
      marks.push({us:Math.round(performance.now()*1000),phase,
        index:Number.isSafeInteger(index)?index:null,time:Number.isSafeInteger(time)?time:null});
    },
    finish
  };
}
