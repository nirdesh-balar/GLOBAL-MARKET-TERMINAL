import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {outputFiles} = await build({
  entryPoints: ['desktop/src/charts/VolumeCandles.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
});
const {VolumeCandles} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const view = new VolumeCandles();
const point = (volume, overrides = {}) => Object.freeze({open: 12, high: 18, low: 10, close: 15, volume, ...overrides});
const options = view.defaultOptions();
const render = (rows, {from = 0, to = rows.length, spacing = 10, dpi = 1, convert = p => 100 - p, palette = options.palette} = {}) => {
  const bars = rows.map((originalData, i) => ({time: i, x: i < from || i >= to ? NaN : (i - from + 1) * spacing, originalData}));
  view.update({bars, barSpacing: spacing, visibleRange: {from,to}}, {...options,palette});
  const rects = [];
  const context = {fillRect(x, y, width, height) {
    assert.ok([x,y,width,height].every(Number.isFinite) && width > 0 && height > 0);
    rects.push({color: this.fillStyle, x, y, width, height});
  }};
  view.draw({useBitmapCoordinateSpace: fn => fn({context,horizontalPixelRatio:dpi,verticalPixelRatio:dpi})}, convert);
  return rects;
};
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-9, a+' differs from '+b);
const bullish = point(100);
const bearish = point(50,{open:15,close:12});
const first = render([bullish,bearish]);
near(first[1].width,8.5);
near(first[3].width,5.15);
assert.deepEqual(first[0],{color:options.palette.wickUpColor,x:9.5,y:82,width:1,height:9});
assert.equal(first[1].color,options.palette.upColor);
assert.equal(first[2].color,options.palette.wickDownColor);
assert.deepEqual(first[3],{color:options.palette.downColor,x:20-first[3].width/2,y:85,width:first[3].width,height:4});
assert.deepEqual(view.priceValueBuilder(bearish),[18,10,12]);
assert.equal(view.isWhitespace({time:1}),true);
assert.equal(view.isWhitespace(bullish),false);
assert.equal(render([point(0,{close:12})])[1].height,1);
near(render([point(0)])[1].width,1.8);
for(const volume of [null,undefined,-1,Infinity,NaN]){
  const [stem,open,close,...extra]=render([point(volume)]);
  assert.equal(extra.length,0);
  assert.equal(open.x+open.width,close.x);
  assert.equal(open.y,88);
  assert.equal(close.y,85);
  assert.equal(stem.height,9);
}
const spike=point(Number.MAX_VALUE);
const lows=Array.from({length:20},()=>point(1));
const history=[spike,...lows];
near(render(history,{from:19,to:20})[1].width,1.8);
near(render(history,{from:20,to:21})[1].width,8.5);
assert.deepEqual(render([bullish,bearish,spike],{to:2}),first,'Replay prefix excludes the future spike');
assert.deepEqual(render([bullish,point(25)]).slice(0,2),first.slice(0,2),'A tail revision does not modify prior bars');
near(render([bullish,point(25)])[3].width,3.475);
assert.deepEqual(render([bullish,bearish,point(100)]).slice(0,4),first,'Appending preserves the prefix');
for(const convert of [x=>90-Math.log(x)*10,x=>(x/12-1)*100,x=>x]){
  const [,body]=render([bullish],{dpi:2,convert});
  assert.equal(body.y,Math.min(Math.round(convert(12)*2),Math.round(convert(15)*2)));
  assert.equal(body.height,Math.abs(Math.round(convert(12)*2)-Math.round(convert(15)*2))+1);
}
for(const spacing of [0.3,1,7,30])for(const dpi of [1,1.5,2]){
  const body=render([bullish,bullish],{spacing,dpi});
  assert.ok(body[1].x+body[1].width<body[3].x);
  near(body[1].width,0.85*spacing*dpi);
}
const borders={...options.palette,borders:true,borderDownColor:'#102030',downColor:'#ffff00',wickDownColor:'#000000'};
const custom=render([bearish],{palette:borders,dpi:2});
assert.deepEqual(custom.map(r=>r.color),['#000000','#102030','#ffff00']);
assert.deepEqual(render([bullish],{convert:()=>null}),[]);
assert.deepEqual(render([bullish],{from:1,to:1}),[]);
view.destroy();
view.draw({useBitmapCoordinateSpace:()=>assert.fail('Released data painted')},x=>x);
console.log('PASS Volume Candles OHLC coordinates, causal 20-bar volume window, missing/zero/extreme volume, DPI, doji, colors, zoom, live revision, replay and cleanup.');
