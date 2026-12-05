import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';

const bundle = await build({stdin:{resolveDir:process.cwd(),contents:`
  export * from './desktop/src/charts/kagiProjection';
  export * from './desktop/src/charts/Kagi';
  export * from './desktop/src/streams/client';
  export * from './desktop/src/charts/chartSnapshot';
  export * from './desktop/src/charts/indicators';
`},bundle:true,platform:'node',format:'cjs',write:false});
const mod = {exports:{}};
new Function('module','exports',bundle.outputFiles[0].text)(mod,mod.exports);
const {projectKagi, defaultKagiReversal, Kagi, mergeLive, applyChartSnapshot, calculateIndicators, defaultIndicator} = mod.exports;
const rows = prices => prices.map((close,i)=>Object.freeze({
  time:1800000000+i*60, end_time:1800000060+i*60, open:close, high:close+2, low:close-2,
  close, volume:10+i, complete:true,
}));
const strokes = (prices,amount=1) => projectKagi(rows(prices),amount).points.map(p=>p.strokes.map(s=>[s.from,s.to,s.yang]));

test('seed, continuation, inclusive reversal, strict shoulder/waist crossings and split strokes',()=>{
  assert.equal(defaultKagiReversal,1);
  assert.deepEqual(strokes([]),[]);
  assert.deepEqual(strokes([100]),[[]]);
  assert.deepEqual(strokes([100,100,99.8,99,99.99,100]),[[],[],[[100,99.8,false]],[[99.8,99,false]],[],[[99,100,false]]]);
  assert.deepEqual(strokes([100,104,103,101,104,105,109,107,101,100,98],2),[
    [],[[100,104,false]],[],[[104,101,false]],[[101,104,false]],[[104,105,true]],
    [[105,109,true]],[[109,107,true]],[[107,101,true]],[[101,100,false]],[[100,98,false]],
  ]);
  const points=projectKagi(rows([100,104,101,108,97]),2).points;
  assert.deepEqual(points.slice(1).map(p=>p.link),[
    {level:100,yang:false},{level:104,yang:false},{level:101,yang:false},{level:108,yang:true},
  ]);
  assert.deepEqual(strokes([100,104,101,108,97],2).slice(-2),[
    [[101,104,false],[104,108,true]],[[108,101,true],[101,97,false]],
  ]);
});

test('decimal boundaries, settings validation and bounded work',()=>{
  assert.deepEqual(strokes([0.1,0.3,0.20000000000000004,0.2],0.1).slice(2),[[],[[0.3,0.2,false]]]);
  for(const [base,top,back,amount] of [[1e-12,4e-12,3e-12,1e-12],[1e13,1e13+2,1e13+1,1],[-3,-2,-2.5,0.5]]) {
    assert.deepEqual(strokes([base,top,back],amount).at(-1),[[top,back,false]]);
  }
  for(const value of [0,-1,Infinity,NaN]) assert.match(projectKagi([],value).error,/greater than zero/);
  assert.match(projectKagi(rows([1,NaN]),1).error,/finite provider/);
  assert.match(projectKagi(Array(100001),1).error,/100,000/);
  assert.equal(strokes([0,1e200,-1e200],1e-100).flat().length,2);
  assert.match(projectKagi([...rows([1]),...rows([2])],1).error,/timestamps/);
});

test('completion barriers, immutable OHLCV, replay prefixes and original study values',()=>{
  const source=rows(Array.from({length:100},(_,i)=>100+i%9));
  const full=projectKagi(source,2).points;
  for(let i=0;i<=source.length;i++) assert.deepEqual(projectKagi(source.slice(0,i),2).points,full.slice(0,i));
  assert.deepEqual(full.map(({strokes,link,...row})=>row),source);
  const configs=['EMA','VWMA','VWAP','RSI','MACD'].map(name=>defaultIndicator(name,name));
  assert.deepEqual(calculateIndicators(full,configs),calculateIndicators(source,configs));
  const [seed,top,back]=rows([100,108,101]);
  for(const gap of [{...top,partial:true},{...top,complete:false},{...top,complete:undefined,end_time:back.time+10}]){
    const held=projectKagi([seed,gap,back],1);
    assert.equal(held.awaitingClose,true);
    assert.ok(held.points.every(p=>!p.link&&!p.strokes.length));
  }
  const archive={...top,complete:undefined};
  assert.deepEqual(projectKagi([seed,archive],1,undefined,archive.end_time-1).points[1].strokes,[]);
  assert.deepEqual(projectKagi([seed,archive],1,undefined,archive.end_time).points[1].strokes,[{from:100,to:108,yang:false}]);
  assert.equal(projectKagi([seed,archive,back],1).awaitingClose,false);
});

test('preceding revisions, batch partitions and delayed snapshots cannot publish stale transitions',()=>{
  const fixed=rows([100,104,101,103,99]);
  const forming={...fixed[3],high:110,close:110,complete:false};
  const tail={...fixed[4],complete:false};
  const identity='hyperliquid:perpetual:BTC:BTC:USDC';
  const initial={canonical_id:identity,interval:'1m',candles:[...fixed.slice(0,3),forming],fetched_at:forming.time,returned:4};
  const frame=(version,candle_revisions)=>({identity,interval:'1m',feed:'candle',version,generation:1,candle_revisions,received_at:tail.time+version});
  const expected=projectKagi([...fixed.slice(0,4),tail],2);
  for(const parts of [[[fixed[3],tail]],[[fixed[3]],[tail]]]){
    let state=initial;
    for(const [i,part] of parts.entries()){
      state=mergeLive(state,frame(i+1,part));
      assert.ok(projectKagi(state.candles,2).points.flatMap(p=>p.strokes).every(s=>!s.yang&&s.to<=104));
    }
    assert.deepEqual(projectKagi(state.candles,2),expected);
    assert.deepEqual(projectKagi(applyChartSnapshot(state,initial).candles,2),expected);
  }
});

test('renderer uses actual time coordinates, price transform, independent connector widths and split geometry',()=>{
  const data=projectKagi(rows([100,104,101,108,97]),2).points;
  const view=new Kagi(), calls=[];
  const ctx={beginPath(){},moveTo(x,y){this.start=[x,y];},lineTo(x,y){this.end=[x,y];},
    stroke(){calls.push([this.lineWidth,this.strokeStyle,...this.start,...this.end]);}};
  const target={useMediaCoordinateSpace:fn=>fn({context:ctx})};
  view.update({visibleRange:{from:3,to:5},bars:data.map((originalData,i)=>({x:i*9,originalData}))},{palette:{upColor:'up',downColor:'down'}});
  view.draw(target,p=>300-2*p);
  assert.deepEqual(calls,[[1,'down',18,98,27,98],[1,'down',27,98,27,92],[3,'up',27,92,27,84],
    [3,'up',27,84,36,84],[3,'up',36,84,36,98],[1,'down',36,98,36,106]]);
  assert.deepEqual(view.priceValueBuilder(data[4]),[108,95,97]);
  view.destroy();view.draw(target,p=>p);assert.equal(calls.length,6);
});
