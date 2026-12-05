import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';

const {outputFiles} = await build({
  stdin: {resolveDir:process.cwd(), contents:`
    export * from './desktop/src/streams/client';
    export * from './desktop/src/charts/renkoProjection';
    export * from './desktop/src/charts/referenceMerge';
    export * from './desktop/src/charts/indicators';
    export * from './desktop/src/streams/indicators';
  `}, bundle:true, platform:'node', format:'esm', write:false,
  plugins:[{name:'test-hook-lifecycle',setup(build){
    build.onResolve({filter:/^react$/},()=>({path:'react',namespace:'hooks'}));
    build.onLoad({filter:/.*/,namespace:'hooks'},()=>({contents:
      'export function useEffect(effect){globalThis.disposeHook=effect()} export function useState(v){return [v,()=>{}]}' }));
  }}],
});
const code='data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64');
const origin=1800000000;
const instrument={canonical_id:'hyperliquid:perpetual:BTC:BTC:USDC',provider:'hyperliquid'};
const candle=(minute,close,complete,volume=1)=>({time:origin+minute*60,end_time:origin+(minute+1)*60,
  open:100,high:Math.max(105,close),low:Math.min(100,close),close,complete,volume});
const seed=candle(0,100,true), forming=candle(1,105,false), final=candle(1,101,true,2), next=candle(2,102,false);
const initial={candles:[seed,forming],precision:2,returned:2,fetched_at:origin+75};
let session=0;
async function setup(t){
  const api=await import(code+'#'+(++session));
  let receive;
  const status={enabled:true,state:'connected',generation:1,version:0};
  const requests=[];
  globalThis.window={addEventListener(){},terminal:{onMarketStream(fn){receive=fn;},request:async(path)=>{requests.push(path);return status;}}};
  t.mock.timers.enable({apis:['setTimeout']});
  const subscribe=(feed,callback)=>{
    api.useStreamFeed('test:'+feed,instrument,feed,feed==='candle'?'1m':'',true,callback);
    return globalThis.disposeHook;
  };
  const publish=(version,fields={},generation=1,feed='candle')=>{
    const interval=feed==='candle'?'1m':'';
    const row={identity:instrument.canonical_id,key:instrument.canonical_id+'|'+feed+'|'+interval,
      generation,version,interval,feed,state:'live',received_at:origin+120,...fields};
    receive({cursor:version,status:{...status,generation,version},feeds:[row]});
  };
  return {api,subscribe,publish,requests,flush:()=>t.mock.timers.tick(250)};
}

test('final close and next opening update in one 250 ms delivery',async t=>{
  const {api,subscribe,publish,flush}=await setup(t);
  let history=initial;
  const publications=[];
  const dispose=subscribe('candle',frame=>{
    history=api.mergeLive(history,frame);
    publications.push(api.projectRenko(history.candles,1).points.flatMap(row=>row.bricks));
  });
  publish(1,{candle:final});publish(2,{candle:next});
  t.mock.timers.tick(249);assert.deepEqual(publications,[]);
  t.mock.timers.tick(1);
  assert.deepEqual(publications,[[{open:100,close:101}]]);
  assert.deepEqual(history.candles,[seed,final,next]);
  dispose();flush();
});

test('partition invariance, duplicates, version order and historical correction',async t=>{
  const {api,publish,subscribe,flush}=await setup(t);
  const historyBars=Array.from({length:45},(_,i)=>candle(i,i<44?100:105,i<44));
  const base={...initial,candles:historyBars};
  const corrected=candle(44,101,true,2), later=candle(45,102,false), last=candle(46,109,false);
  const events=[
    [1,candle(44,103,false)], [2,corrected], [2,corrected], [1,candle(44,104,false)],
    [3,later], [4,last], [5,candle(45,104,true,3)],
  ];
  const expected=[...historyBars.slice(0,-1),corrected,candle(45,104,true,3),last];
  const configs=['EMA','RSI','VWMA','MACD','VWAP'].map(k=>api.defaultIndicator(k,k));
  const frozen=structuredClone(base.candles);
  for(const separate of [true,false]){
    let current=base, benchmark={candles:historyBars,fetched_at:0};
    const studies=new api.LiveIndicators();
    const dispose=subscribe('candle',frame=>{
      current=api.mergeLive(current,frame);
      benchmark=api.applyBenchmarkFrame(benchmark,frame);
      const renko=api.projectRenko(current.candles,1);
      assert.ok(renko.points.flatMap(p=>p.bricks).every(b=>b.close<=104));
      const values=studies.evaluate(current.candles,configs,'1m','UTC',current.stream_update_only);
      assert.deepEqual(values.series,api.calculateIndicators(current.candles,configs,'1m','UTC').series);
    });
    for(const [version,c] of events){publish(version,{candle:c});if(separate)flush();}
    flush();
    assert.equal(current.stream_update_only,false);
    assert.deepEqual(current.candles,expected);
    assert.deepEqual(benchmark.candles,expected);
    const renko=api.projectRenko(current.candles,1);
    assert.deepEqual(renko.points.flatMap(p=>p.bricks.map(b=>b.close)),[101,102,103,104]);
    assert.deepEqual(api.calculateIndicators(renko.points,configs),api.calculateIndicators(expected,configs));
    dispose();
  }
  assert.deepEqual(base.candles,frozen);
});

test('a missing final revision holds the Renko prefix until correction',async t=>{
  const {api,subscribe,publish,flush}=await setup(t);
  let h=initial;
  subscribe('candle',frame=>{h=api.mergeLive(h,frame);});
  publish(1,{candle:next});flush();
  publish(2,{candle:candle(2,108,true)});flush();
  const waiting=api.projectRenko(h.candles,1);
  assert.equal(waiting.awaitingClose,true);
  assert.equal(waiting.count,0);
  publish(3,{candle:final});flush();
  assert.deepEqual(h.candles.map(c=>c.close),[100,101,108]);
  assert.equal(h.stream_update_only,false);
  assert.equal(api.projectRenko(h.candles,1).points[1].bricks.length,1);
  publish(4,{candle:forming});flush();
  assert.equal(h.candles[1].close,101);
});

test('snapshot supersedes pending deltas; reconnect, unsubscribe and memory bounds',async t=>{
  const {api,subscribe,publish,flush,requests}=await setup(t);
  const frames=[];
  let h=initial;
  const consumer=frame=>{frames.push(frame);h=api.mergeLive(h,frame);};
  let dispose=subscribe('candle',consumer);
  publish(1,{candle:next});
  publish(2,{history:{...initial,candles:[seed,final]},candle:final});
  publish(3,{candle:next});flush();
  assert.deepEqual(h.candles,[seed,final,next]);
  publish(4,{candle:candle(2,199,true)});
  publish(5,{candle:candle(3,200,false)},2);
  publish(6,{candle:candle(2,999,true)},1);
  flush();
  assert.equal(frames.at(-1).candle_gap,true);
  assert.deepEqual(h.candles,[seed,final,next]);
  const reset={...initial,candles:[seed,final,candle(2,103,true)]};
  publish(7,{history:reset},2);
  publish(8,{candle:candle(3,104,false)},2);flush();
  assert.deepEqual(h.candles,[...reset.candles,candle(3,104,false)]);
  for(let i=0;i<130;i++)publish(10+i,{candle:candle(4+i,101,false)},2);
  flush();
  assert.equal(frames.at(-1).candle_gap,true);
  assert.equal(frames.at(-1).candle_revisions.length,0);
  publish(141,{candle:next},2);flush();
  assert.equal(frames.at(-1).state,'stale');
  const large={...initial,candles:Array.from({length:5000},(_,i)=>candle(i,100,true))};
  publish(141,{history:large},2);
  publish(143,{candle:candle(5000,102,false)},2);flush();
  assert.equal(h.candles.length,5000);
  assert.equal(h.candles[0].time,origin+60);
  assert.equal(h.candles.at(-1).time,origin+5000*60);
  publish(144,{candle:candle(5002,103,false)},2);flush();
  assert.equal(frames.at(-1).candle_gap,true);
  assert.equal(h.candles.at(-1).time,origin+5000*60);
  publish(145,{candle:candle(5001,103,false)},2);
  const count=frames.length;
  dispose();
  dispose=subscribe('candle',consumer);flush();
  assert.equal(frames.length,count,'unsubscribed replay consumer never receives a pending old frame');
  assert.ok(requests.every(path=>path==='/api/streams/status'||path==='/api/streams/consumers'));
  dispose();
});

test('Book keeps the newest snapshot; Tape retains deduplicated trades',async t=>{
  const {subscribe,publish,flush}=await setup(t);
  const books=[],tapes=[];
  subscribe('l2Book',f=>books.push(f.book));
  subscribe('trades',f=>tapes.push(f.tape));
  const tape=ids=>({session:1,retained:20,cutoff_ms:0,trades:ids.map(id=>({id,time_ms:100+id}))});
  publish(1,{book:{time_ms:10}},1,'l2Book');
  publish(2,{book:{time_ms:20}},1,'l2Book');
  publish(1,{book:{time_ms:10}},1,'l2Book');
  publish(1,{tape:tape([1,2])},1,'trades');
  publish(2,{tape:tape([2,3])},1,'trades');
  flush();
  assert.deepEqual(books,[{time_ms:20}]);
  assert.deepEqual(tapes.map(f=>f.trades.map(r=>r.id)),[[3,2,1]]);
});
