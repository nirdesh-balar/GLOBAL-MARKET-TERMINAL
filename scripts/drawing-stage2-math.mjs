import {build} from 'esbuild';import assert from 'node:assert/strict';import {writeFile} from 'node:fs/promises';
const result=await build({stdin:{contents:"export * from './desktop/src/drawings/presets';export * from './desktop/src/drawings/registry';export * from './desktop/src/drawings/finance';export * from './desktop/src/drawings/geometry';export * from './desktop/src/drawings/interactions';export * from './desktop/src/drawings/codec';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});const m=await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};const near=(a,b)=>{assert.ok(Math.abs(a-b)<1e-9,`${a} ≈ ${b}`);checks++;};const reject=f=>{assert.throws(f);checks++;};
const rows=[0,1,4,5,6,7].map((n,i)=>({time:1704067200+n*86400,open:100+i,high:120,low:90,close:105,volume:100}));
const anchors=[{time:rows[0].time,price:100},{time:rows[2].time,price:200},{time:rows[4].time,price:150}];
m.fibonacci(anchors,false,m.retracementLevels).forEach((l,i)=>near(l.price,[100,123.6,138.2,150,161.8,178.6,200][i]));
eq(m.fibonacci(anchors,false,[{ratio:0},{ratio:1}],true).map(l=>l.price),[200,100]);
near(m.fibonacci(anchors,true,[{ratio:1.618}])[0].price,311.8);near(m.fibonacci(anchors,true,[{ratio:1.618}],true)[0].price,-11.8);
for(const [a,b] of [[-40,20],[0,10],[10,0],[-20,-40],[200,100]]){const aa={time:rows[0].time,price:a},bb={time:rows[3].time,price:b},v=m.measurements(aa,bb,rows);eq(v.change,b-a);eq(v.absolute,Math.abs(b-a));eq(v.percent,a===0?null:(b-a)/Math.abs(a)*100);eq(v.bars,4);eq(v.seconds,5*86400);near(m.fibonacci([aa,bb],false,[{ratio:.5}])[0].price,(a+b)/2);}
eq(m.marketDate(1704151800,'Asia/Kolkata','1h').includes('02 Jan'),true);eq(m.marketDate(1704151800,'America/New_York','1h').includes('01 Jan'),true);eq(m.marketDate(1704151800,'Asia/Kolkata','1d').includes('01 Jan'),true);
const base={id:'fib',kind:'fib_retracement',anchors:anchors.slice(0,2),version:2,color:'#86aaf9',width:2,params:{levels:[{ratio:.618,color:'#ff0000',width:4,dash:'dot',visible:true}],extend_left:true,extend_right:true}};
for(const [mode,y] of [['linear',p=>400-p],['log',p=>400-60*Math.log(p)],['percentage',p=>400-2*(p-100)]]){
 const context={rows,width:600,height:400,point:a=>({x:20+m.logicalForTime(rows,a.time)*80,y:y(a.price)}),logicalToX:n=>20+n*80,priceToY:y,currency:'USD',precision:2};const g=m.drawingGeometry(base,context);near(g.paths[0][0].y,y(161.8));eq(g.paths[0][0].x,0);eq(g.paths[0][1].x,600);eq(g.styles[0].color,'#ff0000');eq(g.labels[0].text,'0.618 · 161.80 USD');
 const edited=m.resizeDrawing(base,1,{...base.anchors[1],price:300});near(m.fibonacci(edited.anchors,false,[{ratio:.618}])[0].price,223.6);
 const moved=m.translateDrawing(base,rows,1,5,context.point,mode==='log'?yy=>Math.exp((400-yy)/60):mode==='percentage'?yy=>100+(400-yy)/2:yy=>400-yy);eq(moved.anchors[0].time,rows[1].time);near(context.point(moved.anchors[0]).y,context.point(base.anchors[0]).y+5);
 eq(m.drawingGeometry(base,{...context,rows:rows.slice(0,2)}).handles.length,0);
 for(const kind of ['circle','ellipse','triangle','polyline','rectangle','arrow','price_range','date_range','date_price_range','ruler']){const d={...base,kind,params:{},anchors:kind==='triangle'?anchors:anchors.slice(0,2)},g=m.drawingGeometry(d,context);assert.ok(g.paths.flat().every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)));checks++;eq(m.geometryHit(g,g.paths[0][0],false,(t,size)=>t.length*size*.6)!==undefined,true);eq(m.deserializeDrawings(m.serializeDrawings([d])),[d]);}
}
const rect={...base,kind:'rectangle',params:{}};eq(m.resizeDrawing(rect,2,{time:rows[3].time,price:125}).anchors,[{time:rows[0].time,price:125},{time:rows[3].time,price:200}]);
eq(m.deserializeDrawings(m.serializeDrawings([base])),[base]);eq(m.deserializeDrawings(JSON.stringify({version:1,drawings:[{...rect,version:1}]}))[0].version,1);
for(const levels of [[],[{ratio:NaN}],[{ratio:1},{ratio:1}],[{ratio:1001}],[{ratio:1,color:'javascript:'}],[{ratio:1,width:99}],Array.from({length:33},(_,ratio)=>({ratio}))])reject(()=>m.validateDrawing({...base,params:{levels}}));
reject(()=>m.deserializeDrawings(JSON.stringify({version:3,drawings:[]})));reject(()=>m.deserializeDrawings('{bad'));reject(()=>m.deserializeDrawings(JSON.stringify({version:2,drawings:[base,base]})));reject(()=>m.validateDrawing({...base,anchors:[{...anchors[0],time:Infinity},anchors[1]]}));
// B0 financial fixture: calculate prices before either axis transform.
eq(m.implementedTools.length,86);eq(new Set(m.implementedTools.map(t=>t.category)).size,7);
const fibA={...base,anchors:[{time:rows[0].time,price:100},{time:rows[2].time,price:120}]};
const levels=m.twoPointExtensionLevels();
for(const reverse of [false,true]){
 const expected=reverse?[120,100,87.64]:[100,120,132.36];
 const values=m.fibonacci(fibA.anchors,false,levels,reverse);
 values.forEach((row,i)=>near(row.price,expected[i]));
 for(const scale of [p=>400-p,p=>400-60*Math.log(p)]) {
  const geometry=m.drawingGeometry({...fibA,params:{levels,reverse}},{rows,width:600,height:400,
   point:a=>({x:m.logicalForTime(rows,a.time)*80,y:scale(a.price)}),logicalToX:n=>n*80,priceToY:scale});
  geometry.paths.forEach((path,i)=>near(path[0].y,scale(expected[i])));
 }
}
for(const kind of m.presetKinds){
 const source={...base,kind,params:m.parametersFor(kind)}, saved={version:1,id:'p',name:'Session',kind,appearance:m.appearanceOf(source)};
 const target={...source,id:'another',color:'#ffffff',visible:false,locked:true,anchors:structuredClone(anchors)};
 const patch=m.presetPatch(target,saved);
 for(const key of ['id','kind','anchors','visible','locked','version'])eq(Object.hasOwn(patch,key),false);
 eq(patch.color,source.color);eq(target.color,'#ffffff');
 reject(()=>m.presetPatch({...target,kind:kind==='trend'?'rectangle':'trend'},saved));
 reject(()=>m.presetPatch(target,{...saved,appearance:{...saved.appearance,anchors:[]}}));
 reject(()=>m.presetPatch(target,{...saved,appearance:{...saved.appearance,opacity:2}}));
 if(m.isLevelTool(kind)){
  patch.params.levels[0].ratio=81;eq(saved.appearance.fib.levels[0].ratio,0);
  reject(()=>m.presetPatch(target,{...saved,appearance:{...saved.appearance,fib:{...saved.appearance.fib,levels:[{ratio:1},{ratio:1}]}}}));
 }
 eq(m.presetName(' First ',kind,[]),'First');
 reject(()=>m.presetName(' session ',kind,[saved]));reject(()=>m.presetName(' ',kind,[]));
}
// The workspace response omits inherited level styles and retains false and zero.
const restoredLevels=[{ratio:0},{ratio:1,color:'#abcdef',width:4,dash:'dot',visible:false},{ratio:1.618,width:2}];
const target={...base,id:'target',locked:true,params:{...base.params,price_precision:0}};
const restoredPreset={version:1,id:'fib',kind:target.kind,name:'Daily projection',
 appearance:{...m.appearanceOf(base),opacity:0,fill_opacity:0,fib:{levels:restoredLevels,labels:true,reverse:false,extend_left:false,extend_right:true}}};
const applied={...target,...m.presetPatch(target,JSON.parse(JSON.stringify(restoredPreset)))};
eq(applied.params,{...target.params,...restoredPreset.appearance.fib});
eq([applied.id,applied.kind,applied.anchors,applied.locked],[target.id,target.kind,target.anchors,true]);
eq([applied.opacity,applied.fill_opacity],[0,0]);
for(const invalid of [{width:0},{color:'red'},{dash:'invalid'},{visible:0},{visible:null}]){
 const fib={...restoredPreset.appearance.fib,levels:[{ratio:0,...invalid}]};
 reject(()=>m.presetPatch(target,{...restoredPreset,appearance:{...restoredPreset.appearance,fib}}));
}
const start=performance.now(),context={rows,width:600,height:400,point:a=>({x:20+m.logicalForTime(rows,a.time)*80,y:400-a.price}),logicalToX:n=>20+n*80,priceToY:p=>400-p,currency:'USD',precision:2};for(let n=0;n<1000;n++)m.drawingGeometry({...base,params:{levels:m.retracementLevels}},context);const ms=performance.now()-start;
await writeFile('test-results/stage2-mathematical-verification.json',JSON.stringify({checks,fibonacci_formula:'Retracement P0+r(P1-P0); extension P2+r(P1-P0)',percentage:'delta / abs(start) × 100; null at zero',trading_bars:'inclusive supplied bars',negative_prices:true,scale_modes:['linear','LOG','percentage'],replay:true,round_trip:true,fib_1000_evaluations_ms:ms},null,2));console.log(`PASS: ${checks} Stage 2 mathematical checks; 1000 Fibonacci evaluations ${ms.toFixed(1)} ms.`);
