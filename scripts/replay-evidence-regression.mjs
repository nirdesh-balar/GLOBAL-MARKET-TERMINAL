import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {captureFailure,closeAfterDiagnostic} from './native-ui-failure-evidence.mjs';
import {installReplayRenderer,installReplayMain,startReplayEvidence} from './replay-failure-evidence.mjs';

// Isolated objects only. No input or failure is delivered to a real window.
function fixture() {
  const cutoff=1796634000, stamp=1796636700;
  const make=time=>({time,open:100,high:103,low:99,close:102,volume:1000});
  const position={position:96,playing:false,speed:1,onPosition(){throw Error('read only');},
    rows:Array.from({length:100},(_,i)=>make(cutoff+(i-96)*900))};
  const node={memoizedProps:position};node.stateNode={current:node};
  const slider={valueAsNumber:96,__reactFiber$test:node};
  let candle=make(cutoff),end=cutoff,observer,feed,disposals=0;
  const series=['#b342aa','#0b8897','#ba5326'].map((color,i)=>({
    options:()=>({color}),data:()=>[{time:i===2?end:cutoff,value:1}]
  }));
  const host={dataset:{renderRevision:'9',lastRenderedTime:String(cutoff),renderedBars:'97',historySymbol:'PRIVATE',historyInterval:'1m'},
    __mainSeries:{data:()=>[candle]},__chart:{panes:()=>[{}, {getSeries:()=>series}]}};
  const pane={querySelectorAll:()=>[100,103,99,candle.close].map(v=>({textContent:String(v)})),querySelector:s=>s==='input.replay-position'?slider:host};
  const doc=Object.assign(new EventTarget(),{querySelector:()=>pane,activeElement:slider,hasFocus:()=>true,hidden:false});
  const win=Object.assign(new EventTarget(),{terminal:{onMarketStream(f){feed=f;return ()=>{feed=null;disposals++;};}}});
  const main=new EventEmitter();main.webContents=new EventEmitter();main.isFocused=()=>true;
  const channels=new Map();
  const channel=name=>{
    if (!channels.has(name)) channels.set(name,new Set());
    const set=channels.get(name);
    return {subscribe:f=>set.add(f),unsubscribe:f=>set.delete(f),send:data=>{for (const f of set) f(data);}};
  };
  const env={IMT_AUTOMATED_TEST:'1',IMT_OFFLINE:'1',IMT_UI_FIXTURE:'1',IMT_STREAM_UI:'1'};
  const sandbox={performance,URL,document:doc,window:win,process:{pid:500,env,getBuiltinModule:()=>({channel})},
    MutationObserver:class {constructor(cb){observer=cb;} observe(){} disconnect(){observer=null;disposals++;}}};
  const load=fn=>runInNewContext('('+fn.toString()+')',sandbox);
  const handle=value=>({evaluate:async(fn,arg)=>fn(value,arg),dispose:async()=>{disposals++;}});
  const page={evaluateHandle:async fn=>handle(load(fn)()),screenshot:async()=>{throw Error('screenshot unavailable');}};
  const electron={app:{isPackaged:false},BrowserWindow:{getAllWindows:()=>[main]}};
  const app={process:()=>({pid:500}),evaluateHandle:async(fn,arg)=>handle(load(fn)(electron,arg))};
  return {app,page,load,main,electron,env,cutoff,stamp,position,slider,doc,host,
    mismatch(){end=stamp;observer();},
    pausedMutation(){candle={...candle,close:109};observer();},
    last(){position.position=99;slider.valueAsNumber=99;observer();},
    packet(identity){feed({cursor:88,feeds:[{identity,feed:'candle',interval:'1m',generation:3,version:6,candle:make(stamp),candle_revisions:[1]}]});},
    network(){
      const start=channel('undici:request:create'), reply=channel('undici:request:headers');
      const requests=[1,2].map(i=>({method:'GET',origin:'http://127.0.0.1:4321',path:'/api/history?symbol=PRIVATE&interval=1m&refresh='+i}));
      for(const request of requests) start.send({request});
      for(const request of requests.reverse()) reply.send({request,response:{statusCode:200}});
    },
    disposed(){
      assert.equal(disposals,4);assert.equal(observer,null);assert.equal(feed,null);
      assert.equal(main.eventNames().length+main.webContents.eventNames().length,0);
      assert.ok([...channels.values()].every(s=>s.size===0));
    }};
}

export async function replayEvidenceRegressions() {
  const dir=await mkdtemp(join(tmpdir(),'gmt-replay-evidence-'));
  try {
    const f=fixture(), obs=await startReplayEvidence(f.app,f.page,'b4-custom');
    obs.mark('request',96,f.cutoff);obs.mark('PRIVATE',1);
    f.doc.dispatchEvent(new Event('change'));f.mismatch();f.network();
    f.main.emit('blur');f.main.webContents.emit('before-input-event',{}, {key:'PRIVATE'});
    f.main.webContents.emit('before-input-event',{}, {key:'End',type:'keyDown'});
    f.packet('UNRELATED');f.packet('PRIVATE');f.pausedMutation();f.last();
    const primary=Error('controlled replay cutoff');
    const record=await captureFailure({script:'b4-indicators-ui.mjs',directory:dir,error:primary,page:f.page,
      observations:{replay:()=>obs.finish(true)}});
    const saved=JSON.parse(await readFile(join(dir,'failure.json'),'utf8'));
    assert.deepEqual(saved.unavailable,['screenshot']);assert.match(saved.error,/controlled replay cutoff/);
    const {main,renderer,marks}=saved.replay;
    assert.equal(marks.length,1);assert.equal(marks[0].index,96);
    assert.equal(main.errors+renderer.errors,0);
    assert.deepEqual(main.rows.filter(x=>x.kind==='headers').map(x=>[x.id,x.owner]),[[2,1],[1,1]]);
    assert.equal(main.rows.filter(x=>x.kind==='navigation').length,1);
    assert.equal(renderer.rows.filter(x=>x.kind==='same-market').length,1);
    assert.ok(renderer.rows.some(x=>x.react?.index===96&&x.bbpEfiNetvol[2][1]===f.stamp&&x.bbpEfiNetvol[2][3]===1&&x.main[0]===f.cutoff));
    assert.ok(renderer.rows.some(x=>!x.react?.playing&&x.react?.candle[4]===102&&x.main[4]===109&&x.legend[3]===109));
    assert.equal(renderer.rows.at(-1).react.index,99);
    assert.ok(!/PRIVATE|UNRELATED|127\.0\.0\.1/.test(JSON.stringify(record.replay)));
    assert.equal(await obs.finish(true),null);f.disposed();
    for (const domain of [main,renderer,{rows:marks}]) {
      assert.ok(domain.rows.every((r,i,a)=>r.us>=0&&(!i||r.us>=a[i-1].us)));
    }
    const g=fixture(), flood=await startReplayEvidence(g.app,g.page,'stream');
    for(let i=0;i<150;i++){g.mismatch();g.main.emit('focus');flood.mark('request',i);}
    const full=await flood.finish(true);
    assert.equal(full.marks.length,32);assert.ok(full.renderer.rows.length>0&&full.renderer.rows.length<=80);assert.equal(full.renderer.dropped+full.renderer.records,152);
    assert.equal(full.main.rows.length,48);assert.ok(full.dropped&&full.renderer.dropped&&full.main.dropped);
    assert.ok(Buffer.byteLength(JSON.stringify(full,null,4))<=131072);
    assert.equal(full.renderer.rows.at(-1).kind,'failure');g.disposed();
    const h=fixture(), success=await startReplayEvidence(h.app,h.page,'b4-default');
    const summary=await success.finish(false);
    assert.ok(summary.renderer.records&&!summary.renderer.rows&&!summary.main.rows&&!summary.marks);h.disposed();
    const unavailable=fixture();
    unavailable.page.evaluateHandle=async()=>{throw Error('closed');};
    unavailable.app.evaluateHandle=async()=>({evaluate:async()=>{throw Error('read');},dispose:async()=>{throw Error('dispose');}});
    const failed=await (await startReplayEvidence(unavailable.app,unavailable.page,'stream')).finish(true);
    assert.equal(failed.renderer,null);assert.equal(failed.main,null);
    const invalid=fixture();invalid.env.IMT_OFFLINE='0';
    assert.equal(invalid.load(installReplayMain)(invalid.electron,500),null);
    assert.equal(invalid.load(installReplayMain)(invalid.electron,501),null);
    const blank=fixture();delete blank.slider.__reactFiber$test;
    assert.equal(blank.load(installReplayRenderer)().finish(true).rows[0].react,null);
    const secondary=Error('controlled cleanup');
    const app={close:async()=>{throw secondary;}};
    await assert.rejects(closeAfterDiagnostic(app),e=>e===secondary);
    const log=console.error,warnings=[];
    try {
      console.error=(...args)=>warnings.push(args);
      await assert.rejects(async()=>{try {throw primary;}finally{await closeAfterDiagnostic(app,primary);}},e=>e===primary);
    } finally {console.error=log;}
    assert.deepEqual(warnings,[['GMT native diagnostic cleanup also failed']]);
    console.log('PASS replay diagnostics: cutoff, position, paused OHLC, revisions, history ownership, input, bounded failure, privacy, disposal and primary exception');
  } finally { await rm(dir,{recursive:true,force:true}); }
}
