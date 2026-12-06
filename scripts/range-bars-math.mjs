import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
  export * from './desktop/src/charts/rangeBarsProjection';
  export * from './desktop/src/charts/RangeBars';
  export * from './desktop/src/charts/indicators';
  export * from './desktop/src/streams/client';
  export * from './desktop/src/charts/chartSnapshot';
`},bundle:true,platform:'node',format:'cjs',write:false});
const mod={exports:{}};
new Function('module','exports',bundle.outputFiles[0].text)(mod,mod.exports);
const {projectRangeBars:project,RangeBars,defaultRangeSize,defaultIndicator,calculateIndicators,mergeLive,applyChartSnapshot}=mod.exports;
const rows=prices=>prices.map((close,i)=>Object.freeze({time:1800000000+60*i,end_time:1800000060+60*i,
  open:close-1,high:close+9,low:close-7,close,volume:11+i,complete:true}));
const bar=(open,high,low,close)=>({open,high,low,close});
const output=(prices,size=4)=>project(rows(prices),size).points;

test('seed, reversal inside unfinished range, multiple completions and carried displacement',()=>{
  assert.equal(defaultRangeSize,1);
  assert.deepEqual(output([]),[]);
  const source=rows([100,103,99,109]);
  const points=project(source,4).points;
  assert.deepEqual(points.map(p=>p.workingBar),[bar(100,100,100,100),bar(100,103,100,103),bar(99,99,99,99),bar(107,109,107,109)]);
  assert.deepEqual(points.map(p=>p.completedBars),[[],[],[bar(100,103,99,99)],[bar(99,103,99,103),bar(103,107,103,107)]]);
  assert.deepEqual(points.map(p=>p.time),source.map(p=>p.time));
  const inverse=output([100,97,101,91]);
  assert.deepEqual(inverse[2].completedBars,[bar(100,101,97,101)]);
  assert.deepEqual(inverse[3].completedBars,[bar(101,101,97,97),bar(97,97,93,93)]);
  assert.deepEqual(inverse[3].workingBar,bar(93,93,91,91));
  assert.deepEqual(output([10,14]).at(-1).completedBars,[bar(10,14,10,14)]);
});

test('canonical decimal thresholds and gaps across sessions',()=>{
  const p=output([0.1,0.29999999999999993,0.3,0.10000000000000002,0.1],0.2);
  assert.deepEqual(p.map(x=>x.completedBars),[[],[],[bar(0.1,0.3,0.1,0.3)],[],[bar(0.3,0.3,0.1,0.1)]]);
  for(const [a,b,c,size] of [[-0.03,0,0.01,0.04],[1e-13,3e-13,4e-13,3e-13],[1e13,1e13+0.25,1e13+0.5,0.5]]){
    assert.deepEqual(output([a,b,c],size).at(-1).completedBars,[bar(a,c,a,c)]);
  }
  const fine=output([0.12345678901234566,3.123456789012346],1);
  assert.deepEqual(fine[1].completedBars.map(b=>b.close),[1.1234567890123457,2.1234567890123457,3.1234567890123457]);
  const [a,b]=rows([0,100]);
  const gap={...b,time:b.time+86400,end_time:b.end_time+86400,session:'next'};
  const point=project([a,gap],4).points[1];
  assert.equal(point.time,gap.time);assert.equal(point.completedBars.length,25);
  assert.ok(point.completedBars.every(x=>x.high-x.low===4));
});

test('invalid input, timestamp order, numerical representation and bounded work',()=>{
  for(const size of [0,-1,Infinity,NaN,1e12+1])assert.match(project([],size).error,/Range must/);
  assert.equal(project([],1e12).error,undefined);
  assert.match(project(Array(100001),1).error,/100,000/);
  assert.equal(output([0,50000],1)[1].completedBars.length,50000);
  for(const prices of [[0,50001],[0,30000,0],[0,1e300]]){
    const r=project(rows(prices),1);
    assert.match(r.error,/50,000/);assert.deepEqual(r.points,[]);
  }
  assert.match(project(rows([1e17,1e17+32]),1).error,/represented/);
  assert.match(project(rows([1,NaN]),1).error,/finite/);
  const [a,b]=rows([1,2]);
  for(const r of [[a,a],[b,a],[{...a,time:NaN}]])assert.match(project(r,1).error,/timestamps/);
});

test('completion barrier, raw OHLCV, indicator parity and isolated replay prefixes',()=>{
  const source=rows(Array.from({length:120},(_,i)=>100+(i*3)%11));
  const points=project(source,2).points;
  assert.deepEqual(points.map(({completedBars,workingBar,...raw})=>raw),source);
  const indicators=['EMA','VWMA','VWAP','RSI','MACD'].map(k=>defaultIndicator(k,k));
  assert.deepEqual(calculateIndicators(points,indicators),calculateIndicators(source,indicators));
  for(let n=0;n<=source.length;n++)assert.deepEqual(project(source.slice(0,n),2).points,points.slice(0,n));
  const [a,b,c]=rows([100,103,99]);
  for(const missing of [{...b,partial:true},{...b,complete:false},{...b,complete:undefined,end_time:c.time+1}]){
    const r=project([a,missing,c],4);
    assert.equal(r.awaitingClose,true);assert.ok(r.points.every(p=>!p.completedBars.length));
    assert.ok(r.points.slice(1).every(p=>p.workingBar===undefined));
  }
  const unflagged={...c,end_time:undefined,complete:undefined},clock={bar_time:c.time,close_time:c.end_time};
  assert.equal(project([a,b,unflagged],4,clock,c.end_time-1).awaitingClose,true);
  assert.deepEqual(project([a,b,unflagged],4,clock,c.end_time).points[2].completedBars,[bar(100,103,99,99)]);
});

test('forming spikes, previous-close corrections, partition equivalence and delayed snapshots',()=>{
  const [a,b,c,d]=rows([100,103,99,109]);
  const identity='hyperliquid:perpetual:BTC:BTC:USDC',forming={...c,high:128,close:128,complete:false};
  const initial={canonical_id:identity,interval:'1m',candles:[a,b,forming],fetched_at:c.time,returned:3};
  const confirmed=[[],[],[bar(100,103,99,99)],[bar(99,103,99,103),bar(103,107,103,107)]];
  const inspect=s=>project(s.candles,4).points.map(p=>p.completedBars);
  assert.deepEqual(inspect(initial),[[],[],[]]);
  const frame=(version,updates)=>({identity,interval:'1m',feed:'candle',version,generation:1,received_at:d.time+version,candle_revisions:updates});
  for(const parts of [[[c,d]],[[c],[d]]]){
    let state=initial;
    for(const [i,part] of parts.entries()){
      state=mergeLive(state,frame(i+1,part));
      assert.deepEqual(inspect(state),confirmed.slice(0,state.candles.length));
    }
    assert.deepEqual(inspect(applyChartSnapshot(state,initial)),confirmed);
    const corrected=mergeLive(state,frame(3,[{...c,close:101}]));
    assert.deepEqual(inspect(corrected),[[],[],[],[bar(100,104,100,104),bar(104,108,104,108)]]);
    assert.deepEqual(inspect(applyChartSnapshot(corrected,initial)),inspect(corrected));
  }
});

test('source slot alignment, directional wicks and bodies, working outline, autoscale and disposal',()=>{
  const data=output([100,103,99,109]);
  const bars=data.map((originalData,i)=>({originalData,x:i*20}));
  const calls=[],lines=[];
  const ctx={save(){},restore(){},setLineDash(v){this.dash=v;},beginPath(){},moveTo(x,y){this.start=[x,y];},lineTo(x,y){this.end=[x,y];},
    stroke(){lines.push([this.start,this.end]);},fillRect(x,y,w,h){calls.push(['filled',this.fillStyle,x+w/2,y,h]);},
    strokeRect(x,y,w,h){calls.push(['working',this.dash,x+w/2,y,h]);}};
  const view=new RangeBars();
  view.update({bars,barSpacing:20,visibleRange:{from:2,to:4}},{palette:{upColor:'up',downColor:'down'}});
  const draw=()=>view.draw({useMediaCoordinateSpace:fn=>fn({context:ctx})},p=>300-2*p);
  draw();
  assert.deepEqual(calls[0],['filled','down',40,100,2]);
  assert.deepEqual(lines[0],[[40,94],[40,102]]);
  assert.deepEqual(calls.slice(1).map(c=>c.slice(0,2)),[['filled','up'],['filled','up'],['working',[2,2]]]);
  const xs=calls.slice(1).map(c=>c[2]);assert.ok(xs[0]>50&&xs[0]<xs[1]&&xs[1]<xs[2]&&xs[2]<70);
  assert.deepEqual(view.priceValueBuilder({...data[2],high:100,low:99}),[103,99,99]);
  view.destroy();draw();assert.equal(calls.length,4);
});
