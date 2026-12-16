import {replayEvidenceRegressions} from './replay-evidence-regression.mjs';
import {observeLayoutReturn,startLayoutReport,encodeLayoutFailure,saveLayoutFailure} from './layout-menu-evidence.mjs';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFile,chmod,mkdtemp,realpath,rm,stat,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createContext,runInContext} from 'node:vm';
import {b4Lifecycle,observeB4Input} from './b4-lifecycle-evidence.mjs';
import {startBbpEvidence} from './bbp-crosshair-evidence.mjs';
import {captureFailure,closeAfterDiagnostic} from './native-ui-failure-evidence.mjs';
import {modalSummary,fullscreenSummary} from './ui-diagnostic-summary.mjs';
import {prepareDiagnosticOutput,verifyDiagnosticSource} from './native-diagnostic-setup.mjs';
import {observeFullscreen} from './fullscreen-failure-evidence.mjs';

import {exerciseEntry,entryClassification,nativeEntry,synchronizeNativeExit} from './native-entry-recovery.mjs';

async function recoveryRegressions() {
  const original=Object.assign(Error('native entry assertion'),{matcherResult:{
    name:'toBe',pass:false,message:'Expected: true\nReceived: false\nTimeout 15000ms exceeded while waiting on the predicate',
  }});
  const settled={matchedCancellation:true,cancelObserved:true,oneWindow:true,clicks:1,pending:false,
    controllerFull:false,nativeFull:false,windowValid:true,actionable:true,healthy:true,used:false,remaining:40000,scriptRemainingMs:40000,partitionRemainingMs:70000,
    orderedFailure:true,sameOwner:true,window:1,enterCalls:1,exitCalls:0,entries:0,leaves:0,beginnings:1,failures:1,
    failureMs:200,elapsedMs:15100,clicked:true,sawPending:true,visible:true,electronFull:false,rendererPending:false,controllerPending:false};
  Object.freeze(settled);
  async function trial({firstFails=true,secondFails=false,state=settled,persist=true,grant=true,reportFails=false}={}) {
    const clicks=[],attempts=[],events=[];
    const records=[];let saved,thrown,claims=0,inspections=0;
    try {
      await exerciseEntry({
        click:async second=>clicks.push(second),
        assertEntered:async(second=false)=>{
          attempts.push(second);
          if (second && secondFails) throw Error('second');
          if (!second && firstFails) throw original;
        },
        saveOriginal:async error=>{if (!persist) throw Error('disk full');saved=error;},
        script:'momentum-stage67e2-ui.mjs',
        inspect:async()=>{inspections++;return state;},claim:()=>{claims++;return grant;},
        emit:event=>events.push('GMT native entry '+event),
        report:value=>{
          if (reportFails) throw Error('private sink error');
          records.push(JSON.parse(JSON.stringify(value)));
        },
      });
    } catch (error) { thrown=error; }
    assert.deepEqual(attempts,clicks);
    const output=events.join('\n');
    assert.equal(records.length,reportFails?0:1);
    assert.equal(inspections,firstFails&&persist?1:0);
    return {clicks,saved,thrown,claims,record:records[0],output,classify:(passed,finished=true)=>entryClassification(output+(finished?'\nGMT native entry transitions-verified':''),passed)};
  }
  const first=await trial({firstFails:false});
  assert.deepEqual(first.clicks,[false]);assert.equal(first.saved,undefined);
  assert.equal(first.classify(true),'PASS_FIRST_ATTEMPT');
  const recovered=await trial();
  assert.deepEqual(recovered.clicks,[false,true]);assert.equal(recovered.saved,original);
  assert.equal(recovered.thrown,undefined);
  assert.equal(recovered.classify(true),'PASS_WITH_CONFIRMED_NATIVE_ENTRY_RECOVERY');
  assert.equal(recovered.classify(true,false),'FAIL_SUBSEQUENT_ASSERTION');
  for (const stage of ['escape','exit','restart','cleanup']) {
    const check=async()=>{throw Error(stage);};
    await assert.rejects(check(),new RegExp(stage));
    assert.equal(recovered.classify(false),'FAIL_SUBSEQUENT_ASSERTION');
  }
  assert.deepEqual([first.record.reason,first.record.eligible,first.record.claimed,first.claims],['not-required',null,null,0]);
  assert.equal(first.record.settledWindowed,null);
  assert.deepEqual(recovered.record.inputs,settled);
  assert.deepEqual([recovered.record.version,recovered.record.transition,recovered.record.script,recovered.record.initial],
    [1,1,'momentum-stage67e2-ui.mjs','entry-timeout']);
  assert.deepEqual([recovered.record.eligible,recovered.record.claimed,recovered.record.reason,recovered.claims],
    [true,true,'granted',1]);
  assert.equal(recovered.record.settledWindowed,true);
  assert.equal(recovered.record.requiredMs,36500);
  const denied=await trial({grant:false});
  assert.equal(denied.thrown,original);
  assert.deepEqual([denied.record.eligible,denied.record.claimed,denied.record.reason,denied.claims],[true,false,'claim-rejected',1]);
  const changes=[
    {orderedFailure:undefined,matchedCancellation:false},{clicks:3},{actionable:false},{actionable:undefined},
    {healthy:false},{remaining:36499.75,scriptRemainingMs:36499.75},
    {remaining:-1,partitionRemainingMs:-1},{oneWindow:false,sameOwner:false},
    {beginnings:2,matchedCancellation:false},{used:true},
  ];
  for (const change of changes) {
    const state=Object.freeze({...settled,...change});
    const rejected=await trial({state});
    assert.equal(rejected.thrown,original);
    assert.deepEqual([rejected.record.eligible,rejected.record.claimed,rejected.claims],[false,null,0]);
    for (const [key,value] of Object.entries(state)) assert.equal(rejected.record.inputs[key],value??null);
  }
  const unsafe=await trial({state:{...settled,privatePath:'/secret/fixture',env:'unrelated',
    window:'private title',elapsedMs:Infinity,failures:1e50,unused:'x'.repeat(8192)}});
  const encoded=JSON.stringify(unsafe.record);
  assert.ok(Buffer.byteLength(encoded)<2048 && !/secret|private title|privatePath|unrelated|xxxxx/.test(encoded));
  for (const key of ['window','elapsedMs','failures']) assert.equal(unsafe.record.inputs[key],null);
  for (const firstFails of [true,false]) {
    const missing=await trial({firstFails,reportFails:true});
    assert.equal(missing.thrown,undefined);assert.match(missing.output,/decision-report-unavailable/);
    assert.equal(missing.classify(true),'FAIL_SUBSEQUENT_ASSERTION');
    assert.deepEqual(missing.clicks,firstFails?[false,true]:[false]);
  }
  console.log('PASS decision reporting: exact inputs, claim outcomes, separate budgets, immutable fixtures, privacy and sink failure');
  const failed=await trial({secondFails:true});
  assert.equal(failed.thrown.cause,original);assert.equal(failed.thrown.errors.length,2);
  assert.deepEqual(failed.clicks,[false,true]);assert.equal(failed.classify(false),'FAIL_RECOVERY_ATTEMPT');
  for (const change of [{matchedCancellation:false},{oneWindow:false},{clicks:2},{pending:true},
    {nativeFull:true},{controllerFull:true},{windowValid:false},{actionable:false},{healthy:false},
    {used:true},{remaining:36499},{remaining:NaN}]) {
    const rejected=await trial({state:{...settled,...change}});
    assert.deepEqual(rejected.clicks,[false]);assert.equal(rejected.thrown,original);
    assert.equal(rejected.classify(false),'FAIL_RECOVERY_INELIGIBLE');
  }
  for (const options of [{state:null},{persist:false},{state:{...settled,matchedCancellation:false,cancelObserved:false}}]) {
    const rejected=await trial(options);
    assert.deepEqual(rejected.clicks,[false]);assert.equal(rejected.thrown,original);
    assert.equal(rejected.classify(false),'FAIL_UNATTRIBUTED_ENTRY_TIMEOUT');
  }
  assert.equal(entryClassification('private text',true),'FAIL_SUBSEQUENT_ASSERTION');
  console.log('PASS bounded entry policy, initial error identity, attempt counts, eligibility and final lifecycle classifications');
}

async function exitRegressions() {
  const owner={pid:21,window:7};
  const complete={...owner,oneWindow:true,enterCalls:1,entries:1,exitCalls:1,leaves:1,
    exitRequestedAt:110,leftAt:220,full:false};
  const settled={fullscreen:false,transitioning:false};
  async function trial(samples, pressMs=10) {
    let time=100, presses=0, reads=0;
    try {
      return await synchronizeNativeExit({owner,expectedEnterCalls:1,now:()=>time,
        pressEscape:async()=>{presses++;time+=pressMs;},
        read:async()=>{
          assert.ok(reads<samples.length, 'Unexpected extra exit sample');
          const [at,raw,status]=samples[reads++];
          time=at;
          return {raw:{...complete,...raw},status:{...settled,...status}};
        }});
    } finally { assert.equal(presses,1); }
  }
  const waiting={fullscreen:true,transitioning:true};
  const early={leaves:0,leftAt:null};
  const result=await trial([[180,early,waiting],[221,{},waiting],[250,{},{}]]);
  assert.deepEqual(result,{window:7,requestMs:10,windowedMs:80,leaveMs:120,settledMs:150});
  for (const [raw,message] of [
    [{window:8},/lost its window/],[{pid:22},/lost its window/],[{oneWindow:false},/lost its window/],
    [{leaves:2},/Duplicate/],[{exitCalls:2},/Duplicate/],[{exitRequestedAt:99},/Stale/],
    [{leftAt:109},/Unmatched/],[{exitCalls:0},/Unmatched/],
  ]) await assert.rejects(trial([[250,raw,{}]]),message);
  for (const [raw,status] of [[early,waiting],[{},waiting],[{full:true},{}]]) {
    await assert.rejects(trial([[15099,raw,status],[15101,{},{}]]),/original Escape deadline/);
  }
  await assert.rejects(trial([[15101,{leftAt:15101},{}]],14990),/original Escape deadline/);
  await assert.rejects(trial([],15001),/original Escape deadline/);
  const entry=nativeEntry({app:{},page:{getByLabel:()=>({})},owner,errors:[],script:'momentum-stage67e2-ui.mjs'});
  await assert.rejects(entry.finish(),/Cannot finalize/);
  console.log('PASS shared native exit, event order and ownership, controller settlement, one Escape deadline and finalization guard');
}

async function bbpReportingRegressions() {
  // Drive the renderer observer itself. Only the fixture scale changes mapping.
  const bars = Array.from({length:100},(_,i)=>1796183100+i*900);
  bars[68]=1796372100; bars[99]=1796636700;
  const current = bars[23], wrong = bars[68], latest = bars[99];
  const primary = Error('original BBP timestamp assertion');
  function fixture({failSetup=false}={}) {
    let offset=0, invalid=false, overlay=false, closeCount=0;
    const listeners=new Map();
    const on=(key,f)=>listeners.set(key,f);
    const off=(key,f)=>{assert.equal(listeners.get(key),f); listeners.delete(key);};
    const scale={getVisibleLogicalRange:()=>({from:offset,to:offset+106}),
      getVisibleRange:()=>({from:bars[offset],to:latest}),
      coordinateToLogical:x=>offset+Math.round(x/10),coordinateToTime:x=>bars[offset+Math.round(x/10)],
      subscribeVisibleLogicalRangeChange:f=>on('range',f),unsubscribeVisibleLogicalRangeChange:f=>off('range',f)};
    const canvas={tagName:'CANVAS',nodeType:1},cover={tagName:'PRIVATE',textContent:'private fixture'};
    const plot={contains:n=>n===canvas,getBoundingClientRect:()=>({left:0,top:0,right:1100,bottom:200,width:1100,height:200})};
    const chart={timeScale:()=>scale,panes:()=>[{getHTMLElement:()=>({cells:[null,plot]})}],
      subscribeCrosshairMove:f=>on('callback',f),unsubscribeCrosshairMove:f=>off('callback',f)};
    const host={contains:n=>n===canvas,__chart:chart,__mainSeries:{},dataset:{crosshairTime:String(current)}};
    const dock={dataset:{candleTime:String(current)},querySelector:()=>({getAttribute:()=>'-0.25'})};
    const doc={querySelector:s=>s.includes('chart-canvas')?host:dock,
      elementFromPoint:()=>overlay?cover:canvas,addEventListener:(k,f)=>on(k,f),removeEventListener:off};
    function observer(key) {
      return class {constructor(fn){this.fn=fn;} observe(){on(key,this.fn);} disconnect(){off(key,this.fn);}};
    }
    doc.hasFocus=()=>true;
    const win={addEventListener:on,removeEventListener:off};
    const globals={window:win,document:doc,performance,CSS:{escape:s=>s},ResizeObserver:observer('resize'),
      MutationObserver:observer('mutation'),JSON:{stringify:v=>{if(invalid)throw primary;return JSON.stringify(v);}}};
    if(failSetup)delete globals.ResizeObserver;
    const ctx=createContext(globals);
    const page={evaluate:async(fn,arg)=>{ctx.arg=arg;return runInContext('('+fn.toString()+')(arg)',ctx);},
      screenshot:async()=>{},close:async()=>{closeCount++;}};
    return {page, listeners, leave(){
      win.event={type:'mouseleave',target:canvas,relatedTarget:cover,currentTarget:canvas,isTrusted:true};
      listeners.get('mouseleave')(win.event);
      listeners.get('callback')({point:undefined,logical:undefined});
      win.event=undefined;
    }, closed:()=>closeCount,
      pointer:()=>listeners.get('pointermove')({isTrusted:true,clientX:230,clientY:40,target:overlay?cover:canvas}),
      cross:time=>listeners.get('callback')({time,logical:time===null?null:bars.indexOf(time)}),
      shift:()=>{offset=45;listeners.get('range')(scale.getVisibleLogicalRange());},
      display:t=>{host.dataset.crosshairTime=dock.dataset.candleTime=String(t);listeners.get('mutation')();},
      cover:()=>{overlay=true;},invalid:v=>{invalid=v;}, resize:()=>listeners.get('resize')()};
  }
  // Exercise the original driver with a failed timestamp. The callback may
  // record the target, but it cannot send a mouse event or restart the wait.
  const driver=await readFile(new URL('./chart-crosshair.mjs',import.meta.url),'utf8');
  const move=runInContext('('+driver.slice(driver.indexOf('async function moveCrosshairToCandle'))+')',
    createContext({candlePointerTarget:async()=>({x:230,y:40}),expect:()=>({
      toHaveAttribute:async(...args)=>{actions.push(args);throw primary;}
    })}));
  const actions=[], actionFixture=fixture(), instrument=await startBbpEvidence(actionFixture.page,'fixture');
  await assert.rejects(move({mouse:{move:(x,y)=>actions.push(['move',x,y])}},null,current,p=>{
    actions.push(['target']);instrument.mark('target',{time:current,sourceIndex:23,label:'below-zero'},p);
  }),e=>e===primary);
  assert.deepEqual(actions,[['target'],['move',230,40],['data-crosshair-time',String(current)]]);
  await instrument.finish(true);
  const f=fixture(), observer=await startBbpEvidence(f.page,'fixture');
  const context={time:current,sourceIndex:23,label:'below-zero',raw:'private fixture'};
  observer.mark('target',context,{x:230,y:40,plotWidth:1100,plotHeight:200});
  f.pointer(); f.cross(current); f.display(current);
  observer.mark('shot-start',context); observer.mark('shot-end',context);
  f.shift(); f.cross(wrong); f.pointer(); f.display(wrong);
  f.cover(); f.pointer(); f.cross(null); f.display(latest);
  observer.mark('assertion-failed',context);
  const root=await mkdtemp(join(tmpdir(),'gmt-bbp-report-'));
  try {
    await assert.rejects(async()=>{
      try {throw primary;}
      catch(error) {
        await captureFailure({script:'b4-indicators-ui.mjs',directory:root,page:f.page,error,
          observations:{bbpContinuous:()=>observer.finish(true)}});
        throw error;
      } finally {await closeAfterDiagnostic(f.page,primary);}
    },e=>e===primary);
    const {bbpContinuous:r}=JSON.parse(await readFile(join(root,'failure.json'),'utf8'));
    const rows=r.renderer.rows, pointers=rows.filter(v=>v.kind==='pointermove');
    assert.equal(r.complete,true); assert.equal(f.listeners.size,0); assert.equal(f.closed(),1);
    assert.deepEqual(rows.filter(v=>v.kind==='callback').map(v=>v.native),[current,wrong,null]);
    assert.deepEqual(pointers.map(v=>[v.target,v.hit,v.index,v.mapped,v.trusted]),[
      ['canvas','canvas',23,current,true],['canvas','canvas',68,wrong,true],['other','other',68,wrong,true]]);
    assert.deepEqual(rows.find(v=>v.kind==='range').emitted,[45,151]);
    assert.ok(rows.findIndex(v=>v.kind==='range')<rows.findIndex(v=>v.native===wrong));
    assert.deepEqual(rows.filter(v=>v.kind==='display-sample').map(v=>[v.displayed,v.dock,v.reading]),
      [[current,current,-.25],[wrong,wrong,-.25],[latest,latest,-.25]]);
    assert.equal(rows.at(-2).native,null);assert.equal(rows.at(-1).displayed,latest);
    assert.deepEqual(r.markers.map(v=>v.phase),['target','shot-start','shot-end','assertion-failed']);
    assert.equal(r.markers[0].index,23);assert.equal(r.markers[0].x,230);
    assert.ok(r.markers.every((v,i)=>!i||v.ms>=r.markers[i-1].ms));
    assert.ok(rows.every(v=>v.chart===rows[0].chart && v.series===rows[0].series));
    assert.notEqual(rows[0].chart,rows[0].series);
    assert.ok(!JSON.stringify(r).includes('private fixture') && !JSON.stringify(r).includes('PRIVATE'));
  } finally {await rm(root,{recursive:true});}

  for(const event of ['resize','pointer']) {
    const long=fixture(), obs=await startBbpEvidence(long.page,'fixture');
    for(let i=0;i<200;i++)long[event]();
    const result=await obs.finish(true), data=result.renderer;
    assert.equal(data.records+data.dropped,201);assert.ok(data.dropped>0 && !result.complete);
    assert.ok(data.records<=96 && data.bytes<=24576 && Buffer.byteLength(JSON.stringify({bbpContinuous:result},null,2))<=65536);
    assert.equal(data.bytes,Buffer.byteLength(JSON.stringify(data.rows)));assert.equal(long.listeners.size,0);
  }
  const leave=fixture(), monitor=await startBbpEvidence(leave.page,'fixture');
  for(let i=0;i<120;i++) leave.pointer();
  leave.leave();
  const trace=await monitor.finish(true);
  const [boundary,empty]=trace.renderer.rows.slice(-2);
  assert.equal(boundary.event,'mouseleave');assert.equal(boundary.target,'canvas');
  assert.equal(empty.event.current,boundary.node);assert.equal(empty.event.related,boundary.related);
  assert.equal(empty.indexKind,'missing');assert.equal(empty.point,null);assert.ok(Array.isArray(empty.frames));
  assert.ok(!JSON.stringify(trace).includes('PRIVATE') && trace.renderer.dropped>0);
  assert.equal(leave.listeners.size,0);
  const success=fixture(), clean=await startBbpEvidence(success.page,'fixture');
  success.pointer();const summary=await clean.finish(false);
  assert.ok(summary.complete && !('rows' in summary.renderer) && !('markers' in summary));
  assert.equal(success.listeners.size,0);
  assert.equal(await success.page.evaluate(()=>typeof window.__gmtFinishBbpEvidence),'undefined');
  const broken=fixture({failSetup:true}), partial=await startBbpEvidence(broken.page,'fixture');
  const missing=await partial.finish(true);
  assert.ok(!missing.complete && !missing.renderer.ready && missing.renderer.errors>0 && !broken.listeners.size);
  const bad=fixture(), recording=await startBbpEvidence(bad.page,'fixture');
  bad.invalid(true);bad.pointer();bad.invalid(false);
  const incomplete=await recording.finish(true);
  assert.ok(!incomplete.complete && incomplete.renderer.errors===1 && !bad.listeners.size);
  const unavailable=await startBbpEvidence({evaluate:async()=>{throw primary;}},'fixture');
  assert.equal((await unavailable.finish(true)).unavailable,true);
  console.log('PASS BBP renderer and host reporting, shifted mapping, null and fallback, replacement, size caps, failure file, release, partial setup, serialization and cleanup');
}

async function layoutMenuRegressions() {
  function fixture() {
    const listeners = new Map();
    let receive, disconnected = false, clock = 0;
    const state = {menu:false, option:false, visible:true, disabled:false, blocked:false, panes:8};
    class Element {
      isConnected = true;
      contains(n) { return this === n; }
      matches(selector) { return this === item ? state.disabled : this === menu && selector === '.layout-menu'; }
      querySelector() { return null; }
    }
    const opener = new Element(), item = new Element(), menu = new Element(), outside = new Element();
    opener.getAttribute = () => String(state.menu);
    Object.defineProperty(opener,'textContent',{get:()=>String(state.panes)});
    item.getBoundingClientRect = () => ({x:10,y:20,width:201,height:30});
    item.checkVisibility = () => state.visible;
    const root = {contains:node=>node===opener || node===item || node===menu,querySelector:s=>s.includes('Chart layout') ? opener :
      s.includes('Layout 1') ? (state.option ? item : null) : (state.menu ? menu : null)};
    const grid = {isConnected:true,querySelectorAll:()=>({length:state.panes})};
    function listen(type,listener,{signal}) {
      listeners.set(type,listener);
      signal.addEventListener('abort',()=>listeners.delete(type),{once:true});
    }
    const document = {querySelector:s=>s==='.layout-control'?root:s==='.chart-grid'?grid:null,
      elementFromPoint:()=>state.blocked ? outside : item,addEventListener:listen};
    class Observer {
      constructor(fn) { receive = fn; }
      observe() {}
      takeRecords() { return []; }
      disconnect() { disconnected = true; }
    }
    const ctx = createContext({document,window:{addEventListener:listen},Node:Element,AbortController,TextEncoder,
      performance:{now:()=>++clock},MutationObserver:Observer,setTimeout:()=>1,clearTimeout(){}});
    const observer = runInContext('('+observeLayoutReturn.toString()+')()',ctx);
    function event(type,target=opener,key) {
      listeners.get(type)?.({type,target,key,isTrusted:true,clientX:10,clientY:20});
    }
    function toggle(open,withOption=true) {
      state.menu = open; state.option = open && withOption;
      receive([{type:'childList',addedNodes:open?[menu]:[],removedNodes:open?[]:[menu]}]);
    }
    function finish(detail=true) {
      const result = observer.finish(detail);
      assert.equal(listeners.size,0); assert.ok(disconnected);
      assert.ok(Buffer.byteLength(JSON.stringify(result))<=16384);
      return result;
    }
    return {state,event,toggle,finish,opener,item,outside};
  }

  const normal = fixture();
  normal.event('click'); normal.toggle(true); normal.event('click',normal.item);
  normal.state.panes = 1; normal.toggle(false);
  const trace = normal.finish();
  assert.deepEqual(Array.from(trace.records,r=>r.kind),['start','click','menu-mounted','click','menu-removed','end']);
  assert.ok(trace.complete); assert.equal(trace.records[1].trusted,true);
  assert.equal(trace.records[3].target,'layout-1'); assert.equal(trace.records.at(-1).panes,1);

  const closed = fixture(); closed.event('click'); closed.event('keydown',closed.opener,'private-input');
  const closedTrace = closed.finish();
  assert.ok(closedTrace.records.every(r=>!r.menu));
  assert.equal(closedTrace.recordCount,3); assert.ok(!JSON.stringify(closedTrace).includes('private-input'));
  for (const kind of ['click','escape','blur']) {
    const f = fixture(); f.toggle(true);
    f.event(kind==='escape'?'keydown':kind,f.outside,kind==='escape'?'Escape':undefined); f.toggle(false);
    const removal = f.finish().records.find(r=>r.kind==='menu-removed');
    assert.equal(removal.menu,false); assert.equal(removal.precedingEvent.kind,kind);
    assert.equal(removal.precedingEvent.target,'outside');
  }
  const absent = fixture(); absent.toggle(true,false);
  const missing = absent.finish().records.at(-1); assert.ok(missing.menu); assert.equal(missing.option,null);
  for (const key of ['visible','disabled','blocked']) {
    const f=fixture(); f.toggle(true); f.state[key]=key!=='visible';
    const o=f.finish().records.at(-1).option;
    assert.equal(o.visible,key!=='visible'); assert.equal(o.enabled,key!=='disabled');
    assert.equal(o.center,key==='blocked'?'outside':'layout-1'); assert.deepEqual([...o.rect],[10,20,201,30]);
  }
  const detached=fixture(); detached.opener.isConnected=false;
  assert.equal(detached.finish().complete,false);
  for (const withOption of [false,true]) {
    const f=fixture(); if(withOption) f.toggle(true);
    for(let i=0;i<100;i++) f.event('pointerdown');
    const result=f.finish();
    assert.ok(!result.complete && result.dropped>0);
    if(withOption) assert.ok(result.recordCount<64); else assert.equal(result.recordCount,64);
  }
  assert.equal(fixture().finish(false).records,undefined);
  const oversized=JSON.parse(encodeLayoutFailure({renderer:{s:'x'.repeat(17000)}},Error('large')));
  assert.ok(oversized.rendererOversize && oversized.unavailable && !oversized.renderer);
  const huge=encodeLayoutFailure({renderer:null},Error('🚩'.repeat(20000)));
  assert.ok(Buffer.byteLength(huge)<=32768 && JSON.parse(huge).errorTruncated);

  const original=Error('original Layout 1 failure');
  const path=new URL('./drawing-stage1-ui.mjs',import.meta.url);
  const source=await readFile(path,'utf8');
  const actions=source.slice(source.indexOf(' layoutReport = await startLayoutReport'),source.indexOf(' layoutSummary = await layoutReport.finish'));
  for (const problem of ['setup','serialization']) {
    let clicks=0, disposals=0;
    const page={evaluateHandle:async()=>{
      if(problem==='setup') throw Error(problem);
      return {evaluate:async()=>{throw Error(problem);},dispose:async()=>{disposals++;}};
    },getByLabel:()=>({click:async()=>{if(++clicks===2) throw original;}})};
    const ctx=createContext({startLayoutReport,page,layoutReport:null,layoutFailed:null});
    await assert.rejects(runInContext('(async()=>{'+actions+'})()',ctx),e=>e===original);
    assert.equal(clicks,2); assert.ok(ctx.layoutFailed.unavailable);
    assert.equal(disposals,problem==='setup'?0:1);
    let saves=0, saved;
    await saveLayoutFailure(ctx.layoutFailed,original,async(_path,data)=>{
      saves++; saved=JSON.parse(data); throw Error('sink failure');
    });
    assert.equal(saves,1); assert.equal(saved.error,original.message);
  }
  console.log('PASS Stage 1 layout reporting: menu chronology, actionability, dismissal, observer limits, disposal and original error identity');
}

async function inputRegressions() {
  const app=new EventEmitter(), w=new EventEmitter(), web=w.webContents=new EventEmitter();
  Object.assign(w,{isFocused:()=>true,isVisible:()=>true,getContentBounds:()=>({x:10,y:20,width:800,height:600})});
  const env={IMT_AUTOMATED_TEST:'1',IMT_OFFLINE:'1',IMT_UI_FIXTURE:'1',IMT_B4_UI:'1'};
  const observe=runInContext('('+observeB4Input.toString()+')',createContext({performance,process:{pid:4,env}}));
  const api={app,BrowserWindow:{getAllWindows:()=>[w]},screen:{getCursorScreenPoint:()=>({x:15,y:40})}};
  assert.equal(observe(api,5),null);
  app.isPackaged=true;assert.equal(observe(api,4),null);app.isPackaged=false;
  const probe=b4Lifecycle();probe.begin();
  probe.attach({process:()=>({pid:4}),evaluateHandle:async fn=>{
    assert.equal(fn,observeB4Input);
    const main=observe(api,4);
    return {evaluate:async f=>f(main),dispose:async()=>{}};
  }});
  for(let i=0;i<90;i++) {
    w.emit('focus');
    web.emit('before-mouse-event',{}, {type:'mouseMove',x:i,y:2,private:'PRIVATE'});
  }
  const result=await probe.failure();
  assert.equal(result.main.input.length,48);assert.equal(result.main.lifecycle.length,24);
  assert.ok(result.main.dropped>0 && result.main.input.at(-1).inside);
  assert.ok(!JSON.stringify(result).includes('PRIVATE') && Buffer.byteLength(JSON.stringify(result,null,4))<=24576);
  const disposed=()=>assert.deepEqual([w,web,app].flatMap(e=>e.eventNames()),[]);
  disposed();observe(api,4);w.emit('closed');disposed();
  probe.begin();probe.attach({process(){throw Error('PRIVATE');}});
  assert.equal((await probe.failure()).main,null);
  console.log('PASS B4 bounded native input, privacy, missing registration and listener cleanup');
}

export async function uiDiagnosticRegressions() {
  await inputRegressions();
  await replayEvidenceRegressions();
  await layoutMenuRegressions();
  await bbpReportingRegressions();
  await exitRegressions();
  await recoveryRegressions();
  const root=await realpath(await mkdtemp(join(tmpdir(),'gmt-ui-preflight-')));
  try {
    const prepare=()=>prepareDiagnosticOutput(root,'global');
    assert.equal(await prepare(),join(root,'test-results/global'));
    assert.ok((await stat(join(root,'test-results/macos-launches.jsonl'))).isFile());
    await prepare();
    let launched=0;
    const testLaunch=async check=>{await check(); launched++;};
    await chmod(join(root,'test-results/global'),0o500);
    try { await assert.rejects(testLaunch(prepare),{code:'EACCES'}); }
    finally { await chmod(join(root,'test-results/global'),0o700); }
    await assert.rejects(testLaunch(()=>verifyDiagnosticSource('invalid','invalid')));
    await rm(join(root,'test-results/global'),{recursive:true});
    await symlink(root,join(root,'test-results/global'));
    await assert.rejects(testLaunch(prepare));
    assert.equal(launched,0);
  } finally { await rm(root,{recursive:true}); }

  const mount={kind:'mount',target:'dialog',category:'indicators',id:2,backdrop:1};
  const visible={...mount,visible:true};
  const summarize=(hit,owner,dialogs,history)=>modalSummary({snapshot:{hit,category:owner,dialogs},history},true);
  const obstructed=summarize('backdrop','indicators',[visible],[mount]);
  assert.equal(obstructed.owner,'indicators');
  assert.equal(obstructed.dialogs[0].visible,true);
  const removed={...mount,kind:'unmount'};
  const lingering=summarize('backdrop',null,[{target:'backdrop',id:1,visible:true}],[mount,removed]);
  assert.equal(lingering.owner,'unknown');
  assert.equal(lingering.history.at(-1).kind,'unmount');
  assert.equal(lingering.dialogs[0].id,1);
  const reopened=summarize('dialog','search',[{...visible,category:'search',id:4,backdrop:3}],[mount,removed,{...mount,category:'search',id:4,backdrop:3}]);
  assert.equal(reopened.owner,'search');
  assert.notEqual(reopened.history[0].id,reopened.dialogs[0].id);
  assert.equal(summarize('header',null,[],[mount,removed]).hit,'header');
  assert.equal(modalSummary(null,true).observed,false);
  const secret='private fixture text';
  const unsafe={kind:secret,target:secret,id:secret,category:secret,visible:secret,pane:secret,ms:1e20,raw:secret};
  const sanitized=summarize(secret,secret,Array(200).fill(unsafe),Array(200).fill(unsafe));
  assert.equal(sanitized.dialogs.length,8); assert.equal(sanitized.history.length,32);
  assert.ok(!JSON.stringify(sanitized).includes(secret) && JSON.stringify(sanitized).length<6500);

  const primary=Error('original assertion'), closeError=Error('controlled close failure');
  const broken={close:async()=>{throw closeError;}};
  await assert.rejects(async()=>{try {throw primary;} finally {await closeAfterDiagnostic(broken,primary);}},e=>e===primary);
  await assert.rejects(closeAfterDiagnostic(broken,null),e=>e===closeError);

  const owner={pid:110,window:2}, renderer={clicked:true,sawPending:true,pending:false};
  const cancelled={...owner,enterCalls:1,exitCalls:0,entries:0,leaves:0,elapsed:10004,full:false,native:{beginnings:1,failures:1,failureMs:159}};
  const outcome=raw=>fullscreenSummary(raw,renderer,owner,'enter').outcome;
  assert.equal(outcome(cancelled),'appkit-entry-cancelled');
  assert.equal(fullscreenSummary(cancelled,{...renderer,clicked:false},owner,'enter').outcome,'unknown');
  assert.equal(fullscreenSummary(cancelled,{...renderer,sawPending:false},owner,'enter').outcome,'unknown');
  for (const change of [{pid:111},{window:1},{enterCalls:2},{exitCalls:1},{entries:1},{native:null},
    {native:{...cancelled.native,beginnings:2}},{native:{...cancelled.native,failures:2}},
    {native:{...cancelled.native,failureMs:20000}},{native:{beginnings:1,failures:0}}])
    assert.equal(outcome({...cancelled,...change}),'unknown');
  assert.equal(outcome(null),'unknown');
  assert.equal(fullscreenSummary(cancelled,renderer,owner,'setup').outcome,'unknown');
  assert.equal(fullscreenSummary(null,renderer,owner,'enter').pending,false);
  assert.equal(outcome({...cancelled,full:true,entries:1,native:null}),'entered');
  assert.equal(fullscreenSummary({...cancelled,pid:9},null,owner,'enter').callsEnter,null);
  assert.ok(!JSON.stringify(fullscreenSummary({...cancelled,env:secret},{clicked:secret},owner,secret)).includes(secret));

  const w=new EventEmitter(), calls=[];
  Object.assign(w,{id:3,isFullScreen:()=>false,isVisible:()=>true,isFocused:()=>true,setFullScreen(target){calls.push(target);return 42;}});
  const original=w.setFullScreen;
  observeFullscreen({BrowserWindow:{getAllWindows:()=>[w]}},null);
  assert.deepEqual(calls,[]);
  assert.equal(w.setFullScreen(true),42);
  w.emit('enter-full-screen');w.setFullScreen(false);w.emit('leave-full-screen');
  const sample=globalThis.__gmtReadFullscreenFailure();
  assert.deepEqual([sample.enterCalls,sample.exitCalls,sample.entries,sample.leaves],[1,1,1,1]);
  w.emit('closed');
  assert.equal(w.setFullScreen,original);assert.equal(w.listenerCount('enter-full-screen'),0);
  assert.deepEqual(calls,[true,false]);assert.equal(globalThis.__gmtReadFullscreenFailure,undefined);
  console.log('PASS Global modal history/snapshot, Trend ownership/transition, bounded privacy, call-through and launcher preflight regressions');
}
