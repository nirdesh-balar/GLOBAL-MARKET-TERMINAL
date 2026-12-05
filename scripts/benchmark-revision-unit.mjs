import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';

const bundle = await build({stdin:{resolveDir:process.cwd(),contents:`
  export * from './desktop/src/charts/referenceMerge';
  export * from './desktop/src/charts/custom';
  export * from './desktop/src/streams/client';
  export * from './desktop/src/services/api';
  export * from './desktop/src/charts/chartSnapshot';
  export {nextHistoryOrder} from './desktop/src/streams/snapshotRevisions';
  export {replayPrefix} from './desktop/src/charts/ReplayControls';
`},bundle:true,platform:'node',format:'cjs',write:false});
const mod={exports:{}};
new Function('module','exports',bundle.outputFiles[0].text)(mod,mod.exports);
const api=mod.exports;
const origin=1800000000;
const instrument={canonical_id:'hyperliquid:perpetual:BTC:BTC:USDC',provider:'hyperliquid',currency:'USDC'};
const bar=(minute,close,complete)=>({time:origin+minute*60,end_time:origin+(minute+1)*60,
  open:100,high:Math.max(105,close),low:Math.min(100,close),close,volume:10,complete});
const seed=bar(0,100,true),forming=bar(1,105,false),final=bar(1,101,true),next=bar(2,102,false);
const history=(at,candles)=>({instrument,canonical_id:instrument.canonical_id,interval:'1m',fetched_at:origin+at,candles});
const initial=history(90,[seed,forming]);
const frame=(version,rows,extra={})=>({identity:instrument.canonical_id,interval:'1m',feed:'candle',
  received_at:origin+120+version,generation:1,version,candle_revisions:rows,...extra});
function reading(entry){
  return api.customCalculate([bar(1,100,true)],{kind:'RELATIVE_STRENGTH',relative_mode:'ratio',benchmark:'btc'},
    '1m',{primary:instrument,benchmarks:{btc:entry}}).values['Relative strength'][0];
}

test('a delayed benchmark response preserves every publication after a confirmed revision',()=>{
  const delayed=structuredClone(initial);
  const live=api.applyBenchmarkFrame(initial,frame(1,[final,next]));
  for(const state of [live,api.mergeBenchmarkSnapshot(live,delayed)]){
    const previous=state.candles.find(row=>row.time===final.time);
    const actual={close:previous.close,complete:previous.complete,strength:reading(state),tail:state.candles.at(-1).close};
    assert.deepEqual(actual,{close:101,complete:true,strength:100/101,tail:102});
  }
});

test('same-request delayed chart load and incremental refresh both preserve the accepted revision',()=>{
  const base={...initial,actions:[],first_available:'2027-01-15',last_available:'2027-01-15'};
  const live=api.mergeLive(base,frame(1,[final,next]));
  for(const incremental_only of [false,true]){
    const published=api.applyChartSnapshot(live,{...base,incremental_only});
    assert.deepEqual(published.candles,[seed,final,next]);
  }
});

test('older snapshots expand history, preserve multiple revised timestamps and keep unique sorted rows',()=>{
  let state=api.applyBenchmarkFrame(initial,frame(1,[final,next]));
  const second=bar(2,104,true), third=bar(3,110,false);
  state=api.applyBenchmarkFrame(state,frame(2,[second,third]));
  const expanded=history(91,[forming,seed,bar(-1,99,true),seed]);
  for(const snapshot of [expanded,expanded,history(80,[bar(-2,98,true),forming,next])]){
    state=api.mergeBenchmarkSnapshot(state,snapshot);
    assert.deepEqual(state.candles.slice(-4),[seed,final,second,third]);
    const times=state.candles.map(c=>c.time);
    assert.deepEqual(times,[...new Set(times)].sort((a,b)=>a-b));
    assert.equal(reading(state),100/101);
  }
  assert.equal(state.candles[0].time,bar(-2,98,true).time);
});

test('request order protects a racing update; a fresh subsequent authoritative observation wins',()=>{
  const started=api.nextHistoryOrder();
  let state=api.applyBenchmarkFrame(initial,frame(1,[final,next]));
  const response=history(130,[seed,forming,next]);
  state=api.mergeBenchmarkSnapshot(state,response,started);
  assert.equal(reading(state),100/101);
  state=api.mergeBenchmarkSnapshot(state,response,api.nextHistoryOrder());
  assert.equal(reading(state),100/101,'a cached duplicate is still stale');
  const corrected=bar(1,103,true);
  state=api.mergeBenchmarkSnapshot(state,history(140,[seed,corrected,next]),api.nextHistoryOrder());
  assert.equal(reading(state),100/103);
  const rejected=api.mergeBenchmarkSnapshot(state,history(150,[seed,forming,next]),started);
  assert.equal(reading(rejected),100/103);
});

test('cached snapshots sharing a fetch timestamp retain backend stream freshness',()=>{
  const cached=api.mergeBenchmarkSnapshot(undefined,{...initial,candles:[seed,final,next],stream_received_at:origin+125});
  const older=api.mergeBenchmarkSnapshot(cached,{...initial,stream_received_at:origin+119});
  assert.deepEqual(older.candles,[seed,final,next]);
});

test('instrument, interval, generation and replay boundaries',()=>{
  const saved=api.replayPrefix(structuredClone(initial.candles),2);
  let state=api.applyBenchmarkFrame(initial,frame(4,[final,next]));
  for (const other of [{identity:'hyperliquid:other'},{interval:'15m'},{generation:0},{version:3}])
    assert.equal(api.applyBenchmarkFrame(state,frame(5,[forming],other)),state);
  const oldRequest=api.nextHistoryOrder();
  const reset=history(135,[seed,bar(1,103,true),next]);
  state=api.applyBenchmarkFrame(state,frame(8,[],{generation:2,history:reset}));
  assert.deepEqual(state.candles,reset.candles);
  // A cached stream snapshot replayed by another subscriber at the same
  // version cannot undo a newer authoritative correction in this generation.
  state=api.mergeBenchmarkSnapshot(state,history(155,[seed,bar(1,104,true),next]),api.nextHistoryOrder());
  assert.equal(api.applyBenchmarkFrame(state,frame(8,[],{generation:2,history:reset})),state);
  assert.equal(api.mergeBenchmarkSnapshot(state,history(140,[forming]),oldRequest),state);
  assert.equal(api.applyBenchmarkFrame(state,frame(20,[forming])),state);
  const other={...initial,instrument:{...instrument,canonical_id:'hyperliquid:other'}};
  assert.deepEqual(api.mergeBenchmarkSnapshot(state,other).candles,initial.candles);
  assert.deepEqual(api.mergeBenchmarkSnapshot(state,{...initial,interval:'15m'}).candles,initial.candles);
  assert.deepEqual(saved,[seed,forming]);
});

test('shared history requests keep the original dispatch order across subscribers',async()=>{
  let finish,requests=0;
  globalThis.window={terminal:{request:()=>{requests++;return new Promise(resolve=>{finish=resolve;});}}};
  const path='/api/history?symbol=BTC&interval=1m';
  const first=api.acquireHistory(path);
  let state=api.mergeLive(initial,frame(1,[final,next]));
  const second=api.acquireHistory(path+'&priority=0');
  assert.equal(first.order,second.order);
  const unsubscribe=api.subscribeHistory(path,(value,order)=>{state=api.applyChartSnapshot(state,value,order);});
  finish(history(140,[seed,forming]));
  await second.promise;
  assert.deepEqual(state.candles,[seed,final,next]);
  assert.equal(requests,1);
  unsubscribe();first.release();second.release();
});

test('history expansion and appended revisions stay bounded to 5,000 actual candle times',()=>{
  const large=history(100,Array.from({length:5000},(_,i)=>bar(i,100,true)));
  const corrected=bar(4999,101,true),appended=bar(5000,102,false);
  const live=api.applyBenchmarkFrame(large,frame(1,[corrected,appended]));
  const expanded=api.mergeBenchmarkSnapshot(live,{...large,candles:[bar(-1,98,true),...large.candles]});
  assert.equal(expanded.candles.length,5000);
  assert.equal(expanded.candles[0].time,bar(1,100,true).time);
  assert.deepEqual(expanded.candles.slice(-2),[corrected,appended]);
});
