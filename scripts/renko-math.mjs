import assert from 'node:assert/strict';
import {build} from 'esbuild';

const bundle = await build({stdin:{resolveDir:process.cwd(), contents:`
  export * from './desktop/src/charts/renkoProjection';
  export * from './desktop/src/charts/Renko';
  export * from './desktop/src/charts/indicators';
`}, bundle:true, platform:'node', format:'esm', write:false});
const {projectRenko, defaultRenkoSize, Renko, calculateIndicators, defaultIndicator} =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const rows = prices => prices.map((close,i)=>Object.freeze({
  time:1700000000+i*60, open:close, high:close+2, low:close-2, close, volume:3+i, complete:true,
}));
const pairs = point => point.bricks.map(brick=>[brick.open,brick.close]);
const bricks = (prices,size) => projectRenko(rows(prices),size).points.map(pairs);
assert.equal(defaultRenkoSize,1);
assert.deepEqual(bricks([],2),[]);
assert.deepEqual(bricks([104.5],2),[[]]);
assert.deepEqual(bricks([100.5,101.5,104.5,106.6,104.5,102.5,96.5,100.5],2),[
  [],[],[[100.5,102.5],[102.5,104.5]],[[104.5,106.5]],[],[[104.5,102.5]],
  [[102.5,100.5],[100.5,98.5],[98.5,96.5]],[[98.5,100.5]],
]);
assert.deepEqual(bricks([-4,-8,-6,-4],2),[[],[[-4,-6],[-6,-8]],[],[[-6,-4]]]);
assert.deepEqual(bricks([0,0.29999999999999993,0.3],0.1),[[],[[0,0.1],[0.1,0.2]],[[0.2,0.3]]]);
assert.deepEqual(bricks([1e-12,1.2e-12],1e-13),[[],[[1e-12,1.1e-12],[1.1e-12,1.2e-12]]]);
assert.deepEqual(bricks([1e13,1e13+1],1),[[],[[1e13,1e13+1]]]);
for (const size of [0,-2,Infinity,NaN]) assert.match(projectRenko([],size).error,/greater than zero/);
assert.match(projectRenko(rows([1e16,1e16+2]),1).error,/distinguish/);
const gap = projectRenko(rows([0,5,1e120]),1);
assert.deepEqual(gap.points,[]);
assert.match(gap.error,/50,000/);
assert.match(projectRenko(Array(100001),1).error,/100,000/);
assert.equal(projectRenko(rows([0,50000]),1).count,50000);

const source=Object.freeze(rows(Array.from({length:110},(_,i)=>100+i%6+i/4)));
const full=projectRenko(source,1).points;
for(let n=0;n<=source.length;n++) assert.deepEqual(projectRenko(source.slice(0,n),1).points,full.slice(0,n));
assert.deepEqual(full.map(({bricks,...row})=>row),source);
const configs=['EMA','VWMA','VWAP','RSI','MACD'].map(name=>defaultIndicator(name,name));
assert.deepEqual(calculateIndicators(full,configs),calculateIndicators(source,configs));
const [seed,bar,next]=rows([100,105,110]);
const forming={...bar,complete:false};
assert.equal(projectRenko([seed,forming],1).count,0);
assert.equal(projectRenko([seed,{...forming,close:102}],1).count,0);
assert.deepEqual(projectRenko([seed,{...forming,complete:true}],1),projectRenko([seed,bar],1));
const unconfirmed=projectRenko([seed,forming,next],1);
assert.equal(unconfirmed.awaitingClose,true);
assert.equal(unconfirmed.count,0);
assert.equal(projectRenko([seed,{...forming,partial:true},next],1).points[1].bricks.length,0);
const revised={...bar,close:103};
assert.deepEqual(projectRenko([seed,revised],1).points[1].bricks.map(b=>b.close),[101,102,103]);
const archive={...bar,complete:undefined,end_time:bar.time+60};
assert.equal(projectRenko([seed,archive],1,undefined,archive.end_time-1).count,0);
assert.equal(projectRenko([seed,archive],1,undefined,archive.end_time).count,5);

const view=new Renko();
const data=projectRenko(rows([5,7,5]),1).points;
assert.deepEqual(view.priceValueBuilder(data[2]),[7,3,5]);
assert.equal(view.isWhitespace(data[0]),false);
assert.equal(view.isWhitespace({time:0}),true);
const rects=[];
const ctx={fillRect(x,y,w,h){rects.push([this.fillStyle,x,y,w,h]);}};
const target={useBitmapCoordinateSpace:fn=>fn({context:ctx,horizontalPixelRatio:1,verticalPixelRatio:1})};
const bars=data.map((originalData,i)=>({x:i*10,originalData}));
view.update({bars,barSpacing:10,visibleRange:{from:1,to:3}},{palette:{upColor:'up',downColor:'down'}});
view.draw(target,p=>50-p*3);
assert.deepEqual(rects,[['up',6,32,8,2],['up',6,29,8,2],['down',16,32,8,2]]);
view.destroy();
view.draw(target,p=>p);
assert.equal(rects.length,3);
console.log('PASS Renko seed, thresholds, gaps, reversals, precision, bounds, source mapping, replay, revisions, studies, volume and renderer disposal.');
