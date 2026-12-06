import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
  export * from './desktop/src/charts/pointAndFigureProjection';
  export * from './desktop/src/charts/PointAndFigure';
  export * from './desktop/src/streams/client';
  export * from './desktop/src/charts/chartSnapshot';
  export * from './desktop/src/charts/indicators';
`},bundle:true,platform:'node',format:'cjs',write:false});
const mod={exports:{}};
new Function('module','exports',bundle.outputFiles[0].text)(mod,mod.exports);
const {projectPointAndFigure:project,PointAndFigure,defaultBoxSize,defaultReversalBoxes,
  mergeLive,applyChartSnapshot,calculateIndicators,defaultIndicator}=mod.exports;
const rows=prices=>prices.map((close,i)=>Object.freeze({time:1800000000+i*60,end_time:1800000060+i*60,
  close,open:close,high:close+2,low:close-2,volume:10+i,complete:true}));
const observations=(prices,size=1,reversal=3)=>project(rows(prices),size,reversal).points;
const boxes=(...args)=>observations(...args).map(p=>p.boxes);

test('independent X/O example, grid seed, logical columns and source timestamps',()=>{
  assert.deepEqual([defaultBoxSize,defaultReversalBoxes],[1,3]);
  assert.deepEqual(boxes([]),[]);
  assert.deepEqual(boxes([100]),[[]]);
  const source=[100,104,102,101,100,103];
  const points=observations(source);
  assert.deepEqual(points.map(p=>p.boxes),[[],[101,102,103,104],[],[103,102,101],[100],[101,102,103]]);
  assert.deepEqual(points.map(p=>[p.mark,p.column]),[[null,null],['X',1],['X',1],['O',2],['O',2],['X',3]]);
  assert.deepEqual(points.map(p=>p.time),rows(source).map(c=>c.time));
  assert.deepEqual(boxes([10,9.8,9,8,9,10,13],1,2),[[],[],[9],[8],[],[9,10],[11,12,13]]);
  assert.deepEqual(boxes([10,11,10],1,1),[[],[11],[10]]);
});

test('decimal grid, exact and near boundaries in both directions',()=>{
  assert.deepEqual(boxes([0.1,0.29999999999999993,0.3,0.10000000000000002,0.1],0.1,2),
    [[],[0.2],[0.3],[],[0.2,0.1]]);
  assert.deepEqual(boxes([-0.03,0.01,-0.02],0.01,3),[[],[-0.02,-0.01,0,0.01],[0,-0.01,-0.02]]);
  assert.deepEqual(boxes([1e-13,4e-13,1e-13],1e-13),[[],[2e-13,3e-13,4e-13],[3e-13,2e-13,1e-13]]);
});

test('bounds reject the whole projection and the supported upper boundary is inclusive',()=>{
  for(const size of [0,-1,Infinity,NaN,1e12+1])assert.match(project([],size,3).error,/Box size/);
  for(const count of [0,-1,0.5,Infinity,NaN,50001])assert.match(project([],1,count).error,/Reversal/);
  assert.equal(project([],1e12,50000).error,undefined);
  assert.equal(boxes([0,50000])[1].length,50000);
  for(const prices of [[0,50001],[0,30000,0],[0,1e300]]){
    const invalid=project(rows(prices),1,3);
    assert.match(invalid.error,/50,000/);assert.deepEqual(invalid.points,[]);
  }
  assert.match(project(Array(100001),1,3).error,/100,000/);
  assert.match(project(rows([1e17,1e17+32]),1,3).error,/distinguished/);
  assert.match(project(rows([0,NaN]),1,3).error,/finite/);
  const bars=rows([1,2]);
  for(const bad of [[bars[0],bars[0]],bars.toReversed()])assert.match(project(bad,1,3).error,/timestamps/);
});

test('completion evidence, immutable OHLCV, independent replay prefixes and study parity',()=>{
  const source=rows(Array.from({length:96},(_,i)=>100+i%11));
  const full=project(source,1,3).points;
  for(let i=0;i<=source.length;i++)assert.deepEqual(project(source.slice(0,i),1,3).points,full.slice(0,i));
  assert.deepEqual(full.map(({boxes,column,mark,previousLevel,...row})=>row),source);
  const configs=['EMA','VWMA','VWAP','RSI','MACD'].map(k=>defaultIndicator(k,k));
  assert.deepEqual(calculateIndicators(full,configs),calculateIndicators(source,configs));
  const [a,b,c]=rows([100,104,101]);
  for(const gap of [{...b,complete:false},{...b,partial:true},{...b,complete:undefined,end_time:c.time+1}]){
    const held=project([a,gap,c],1,3);
    assert.equal(held.awaitingClose,true);assert.ok(held.points.every(p=>!p.boxes.length));
  }
  const archive={...b,complete:undefined,end_time:undefined}, clock={bar_time:b.time,close_time:b.end_time};
  assert.deepEqual(project([a,archive],1,3,clock,b.end_time-1).points[1].boxes,[]);
  assert.deepEqual(project([a,archive],1,3,clock,b.end_time).points[1].boxes,[101,102,103,104]);
  assert.deepEqual(project([a,archive,c],1,3).points.map(p=>p.boxes),[[],[101,102,103,104],[103,102,101]]);
});

test('one or multiple batches and delayed snapshots preserve only confirmed additions',()=>{
  const [a,b,c,d]=rows([100,104,101,110]);
  const provisional={...c,close:115,high:115,complete:false};
  const tail={...d,complete:false};
  const identity='hyperliquid:perpetual:BTC:BTC:USDC';
  const initial={canonical_id:identity,interval:'1m',candles:[a,b,provisional],fetched_at:c.time,returned:3};
  const expected=[[],[101,102,103,104],[103,102,101],[]];
  const output=state=>project(state.candles,1,3).points.map(p=>p.boxes);
  assert.deepEqual(output(initial),expected.slice(0,2).concat([[]]));
  for(const parts of [[[c,tail]],[[c],[tail]]]){
    let state=initial;
    for(const [i,updates] of parts.entries()){
      state=mergeLive(state,{identity,interval:'1m',feed:'candle',version:i+1,generation:1,
        received_at:d.time+i,candle_revisions:updates});
      assert.deepEqual(output(state),expected.slice(0,state.candles.length));
    }
    assert.deepEqual(output(applyChartSnapshot(state,initial)),expected);
  }
});

test('visible X diagonals and O circles use provider x coordinates and transformed box spacing',()=>{
  const points=observations([100,104,101]);
  const view=new PointAndFigure();
  const paths=[];
  const ctx={beginPath(){this.path=[];},moveTo(...p){this.path.push(p);},lineTo(...p){this.path.push(p);},
    arc(...p){this.path.push(p);},stroke(){paths.push([this.strokeStyle,...this.path]);}};
  const bars=points.map((originalData,i)=>({originalData,x:10*i}));
  const target={useMediaCoordinateSpace:fn=>fn({context:ctx})};
  view.update({visibleRange:{from:1,to:3},bars,barSpacing:10},{palette:{upColor:'up',downColor:'down'}});
  view.draw(target,p=>1000-5*p);
  assert.equal(paths.length,7);
  assert.deepEqual(paths[0],['up',[8,493],[12,497],[12,493],[8,497]]);
  assert.deepEqual(paths[4],['down',[20,485,2,0,2*Math.PI]]);
  assert.deepEqual(view.priceValueBuilder({...points[1],high:104,low:103}),[104,101,104]);
  view.destroy();view.draw(target,p=>p);assert.equal(paths.length,7);
});
