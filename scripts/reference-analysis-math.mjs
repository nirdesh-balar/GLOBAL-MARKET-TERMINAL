import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({stdin:{contents:`
  export * from './desktop/src/charts/chartStyles';

  export * from './desktop/src/charts/HlcArea';
  export * from './desktop/src/charts/indicators';
  export * from './desktop/src/charts/dividends';
  export * from './desktop/src/studies/recipes';
`,resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const {HlcArea,chartPoints,chartPoint,calculateIndicators,defaultIndicator,chartStyleGroups,styleRows,lineBreakPoints,chartDividends,recipeValues,validRecipe,defaultRecipe}=await import(
  'data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
const bar=(time,close,open=close)=>({time,open,high:Math.max(open,close)+2,low:Math.min(open,close)-2,close,volume:7});
const early=[bar(1,14,10),bar(2,22,18)];
assert.deepEqual(styleRows(early,'heikin-ashi').map(({time,open,high,low,close})=>[time,open,high,low,close]),[[1,12,16,8,12],[2,12,24,12,20]]);
assert.equal(early[1].open,18);
assert.equal(styleRows(early,'candles'),early);
const breaks=lineBreakPoints([10,11,12,13,12,10,9,12,14].map((v,i)=>bar(i+1,v)));
assert.deepEqual(breaks.map(x=>x.close??null),[null,11,12,13,null,null,9,null,14]);
assert.equal(new Set(breaks.map(x=>x.time)).size,breaks.length);
const keys=chartStyleGroups.flatMap(group=>group[1].map(entry=>entry[0]));
assert.deepEqual(keys, [
  'bars',
  'candles',
  'hollow',
  'volume-candles',
  'hlc-bars',
  'line',
  'markers',
  'steps',
  'area',
  'hlc-area',
  'baseline',
  'columns',
  'high-low',
  'heikin-ashi',
  'line-break',
  'renko',
  'kagi',
  'point-and-figure',
  'range-bars',
]);

const day=Date.UTC(2026,0,12)/1000;
const action={date:'2026-01-12',dividend:1.33,split:0,time:day+50};
const history={source:'YAHOO FINANCE',interval:'1d',actions:[action,{...action,date:'2026-01-13'}]};
assert.deepEqual(chartDividends([bar(day,22)],history,false),[{time:day,date:action.date,amount:1.33}]);
assert.deepEqual(chartDividends([bar(day,22)],history,true),[]);
assert.deepEqual(chartDividends([bar(day,22)],{...history,interval:'1w'},false),[]);

const values=recipeValues([1,2,3,2,4].map((v,i)=>bar(i,v)),{...defaultRecipe,rsi:2,ema:2,wma:2});
assert.deepEqual(values.rsi.slice(0,4),[null,null,100,50]);
assert.equal(values.ema[3],75);
assert.ok(Math.abs(values.wma[3]-200/3)<1e-10);
assert.ok(validRecipe(defaultRecipe));
assert.equal(validRecipe({...defaultRecipe,ema:201}),false);
console.log('PASS 19 chart styles, Heikin Ashi/three-line break, verified dividend dates and typed RSI/EMA/WMA arithmetic');

// Exercise the same drawing commands as Canvas without relying on raster rounding or a display.
const view=new HlcArea();
const recorded=[];
const context=Object.fromEntries(['save','restore','beginPath','moveTo','lineTo','closePath','fill','stroke','fillRect']
  .map(method=>[method,(...args)=>recorded.push([method,...args])]));
const target={useMediaCoordinateSpace:callback=>callback({context})};
const price=value=>100-value;
const render=(bars,convert=price,visibleRange={from:0,to:bars.length})=>{
  recorded.length=0;
  view.update({bars,visibleRange,barSpacing:8},view.defaultOptions());
  view.draw(target,convert);
  return recorded.filter(([method])=>['moveTo','lineTo','fillRect'].includes(method));
};
const candle=(time,high,low,close)=>({time,high,low,close,open:low,volume:100});
const a=candle(1000,18,9,12), b=candle(1080,30,20,25);
const item=(row,i)=>({originalData:row,time:i,x:10+i*8});
const bars=[a,b].map(item);
assert.deepEqual(view.priceValueBuilder(a),[18,9,12]);
assert.equal(view.isWhitespace(a),false);
assert.equal(view.isWhitespace({time:1000}),true);
assert.equal(view.isWhitespace({...a,high:NaN}),true);
assert.deepEqual(render([]),[]);
assert.deepEqual(render([bars[0]]),[['fillRect',9,82,2,9],['moveTo',10,88],['fillRect',9,87,2,2]]);
assert.deepEqual(render([item(candle(1000,0,0,0),0)])[0],['fillRect',9,100,2,1]);
for(const convert of [price, v=>-Math.log(v), v=>100-100*v/a.close]){
  assert.deepEqual(render(bars,convert),[
    ['moveTo',10,convert(a.high)],['lineTo',18,convert(b.high)],
    ['lineTo',18,convert(b.low)],['lineTo',10,convert(a.low)],
    ['moveTo',10,convert(a.close)],['lineTo',18,convert(b.close)]]);
}
assert.equal(render([bars[0],item(b,2)]).some(([op])=>op==='lineTo'),false);
assert.deepEqual(render(bars,v=>v===b.low?null:price(v)),render([bars[0]]));
// The chart computes x only for the visible bars. A neighbour can retain stale coordinates after a pan.
assert.deepEqual(render([{...bars[0],x:NaN},bars[1]],price,{from:1,to:2}),render(bars));
for(const scale of [1e-10,1e12]){
  const point=candle(1000,3*scale,scale,2*scale);
  assert.deepEqual(view.priceValueBuilder(point),[3*scale,scale,2*scale]);
  assert.equal(render([item(point,0)],v=>-v/scale)[0][2],-3);
}
view.destroy();
recorded.length=0;
view.draw(target,price);
assert.deepEqual(recorded,[]);

const hlc='hlc-area';
const colors={upColor:'#089981',downColor:'#f23645'};
const samples=Array.from({length:96},(_,i)=>{
  const close=20+Math.sin(i)*3+i/6;
  return candle(86400*(1+i),close+3,close-2,close);
});
const original=structuredClone(samples);
const configs=['EMA','VWMA','VWAP','RSI','MACD'].map(kind=>defaultIndicator(kind,kind));
const projected=chartPoints(samples,hlc,colors);
assert.deepEqual(projected,samples.map(row=>({...row,value:row.close})));
assert.deepEqual(calculateIndicators(projected,configs),calculateIndicators(samples,configs));
const prefix=samples.slice(0,64);
assert.deepEqual(chartPoints(prefix,hlc,colors),projected.slice(0,64));
const incremental=prefix.map(row=>chartPoint(row,hlc,colors));
incremental.push(chartPoint(samples[64],hlc,colors));
const revised={...samples[64],high:samples[64].high+4,close:samples[64].close+1,volume:125};
incremental[incremental.length-1]=chartPoint(revised,hlc,colors);
assert.deepEqual(incremental,chartPoints([...prefix,revised],hlc,colors));
assert.deepEqual(samples,original);
console.log('PASS HLC band and close geometry, scale conversion, whitespace, viewport edges, price extremes, append/revision, replay, study parity and disposal');
