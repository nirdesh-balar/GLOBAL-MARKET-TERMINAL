import{pythonExecutable}from'./platform-paths.mjs';
import {build} from 'esbuild';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {mkdir,writeFile} from 'node:fs/promises';
const compile=async path=>{const r=await build({entryPoints:[path],bundle:true,platform:'node',format:'esm',write:false});return import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));};
const {calculateIndicators,defaultIndicator,indicatorCatalog,validateIndicator}=await compile('desktop/src/charts/indicators.ts'),{LiveIndicators}=await compile('desktop/src/streams/indicators.ts'),{StudyPrimitive}=await compile('desktop/src/charts/StudyPrimitive.ts');
const kinds=['HMA','ICHIMOKU','SAR','ADX','ZIGZAG','AROON','LINREG','CMO','DPO','KAMA','LSMA','MCGINLEY','SMMA','TEMA','DEMA','VORTEX'],configs=kinds.map(k=>({...defaultIndicator(k,k),length:12,period:8}));let checks=0;const perIndicator=Object.fromEntries(kinds.map(k=>[k,0]));
assert.equal(validateIndicator({...defaultIndicator('ICHIMOKU'),line_options:{Tenkan:{visible:false,color:null,width:null,style:null,opacity:null}}}), '');checks++;
assert.equal(indicatorCatalog.length,71);assert.equal(new Set(indicatorCatalog.map(c=>c.kind)).size,71);assert.equal(indicatorCatalog.slice(0,27).length,27);assert.equal(indicatorCatalog.find(c=>c.kind==='CMO').category,'Momentum');
const make=(n=250)=>Array.from({length:n},(_,i)=>{const v=100+i*.01+Math.sin(i*.6)*5;return {time:1700000000+i*60+(i>50?86400:0),open:v-.2,high:v+2,low:v-2,close:v,volume:i%19===0?null:1000+i};});
function parity(a,b){assert.equal(a.series.length,b.series.length);for(let j=0;j<a.series.length;j++){const x=a.series[j],y=b.series[j];assert.equal(x.name,y.name);assert.equal(x.offset??0,y.offset??0);assert.equal(x.points.length,y.points.length);for(let i=0;i<x.points.length;i++){const p=x.points[i],q=y.points[i];assert.equal(p.time,q.time);if(q.value===null)assert.equal(p.value,null,`${x.id} ${i}`);else assert.ok(p.value!==null&&Math.abs(p.value-q.value)<=1e-8*Math.max(1,Math.abs(q.value)),`${x.id} ${i}: ${p.value} vs ${q.value}`);checks++;}if(x.known_at)assert.deepEqual(x.known_at,y.known_at);perIndicator[x.id]++;}}
for(const mode of ['normal','negative','zero','gap','short','forming','centered','hide']){let rows=make(mode==='short'?5:250);if(mode==='negative')rows=rows.map(r=>({...r,open:-r.open,high:-r.low,low:-r.high,close:-r.close}));if(mode==='zero')rows=rows.map(r=>({...r,open:0,high:0,low:0,close:0}));if(mode==='forming')rows.at(-1).end_time=4102444800;if(mode==='gap')rows[80]={...rows[80],close:null};const cfg=configs.map(c=>({...c,...mode==='centered'?{centered:true}:{},...mode==='hide'?{line_options:{Tenkan:{visible:false},'+DI':{visible:false}}}:{}}));
 const py=spawnSync(pythonExecutable,['-c',"import sys,json;sys.path.insert(0,'backend');from app.indicators import IndicatorCalculator;v=json.load(sys.stdin);print(json.dumps(IndicatorCalculator.calculate(v['rows'],v['configs'],'1m','UTC')))"],{input:JSON.stringify({rows,configs:cfg}),encoding:'utf8'});assert.equal(py.status,0,py.stderr);parity(calculateIndicators(rows,cfg,'1m','UTC'),JSON.parse(py.stdout));}
for(const length of [1,8,12,26,52,100,250]){let rows=make(length),cache=new LiveIndicators();cache.evaluate(rows,configs,'1m','UTC',false);for(let i=0;i<14;i++){const last=rows.at(-1);rows=i%4===0?[...rows,{...last,time:last.time+60}]:[...rows.slice(0,-1),{...last,close:last.close+.03}];parity(cache.evaluate(rows,configs,'1m','UTC',true),calculateIndicators(rows,configs,'1m','UTC'));}}
for(const interval of ['1m','5m','15m','30m','1h','4h','1d','1w','1M']){const rows=make(),cache=new LiveIndicators();parity(cache.evaluate(rows,configs,interval,'Asia/Kolkata',false),calculateIndicators(rows,configs,interval,'Asia/Kolkata'));}
// A corrected earlier candle, leading RAM trim, source/config edit and gap must invalidate checkpoints.
{let rows=make(),cache=new LiveIndicators();cache.evaluate(rows,configs,'1m','UTC',false);for(const mode of ['correction','middle','trim','source','gap']){if(mode==='correction')rows=rows.map((r,i)=>i===248?{...r,high:r.high+2}:r);if(mode==='middle')rows=rows.map((r,i)=>i===50?{...r,high:r.high+2}:r);if(mode==='trim')rows=rows.slice(1);if(mode==='gap')rows=[...rows.slice(0,-1),{...rows.at(-1),close:NaN}];const cfg=configs.map(c=>({...c,source:mode==='source'?'HL2':'close'}));parity(cache.evaluate(rows,cfg,'1m','UTC',true),calculateIndicators(rows,cfg,'1m','UTC'));}}
const rows=make(),prefix=rows.slice(0,75),before=calculateIndicators(prefix,configs);for(const r of rows.slice(75))r.close=1e8;assert.deepEqual(calculateIndicators(rows.slice(0,75),configs),before);checks++;
for(const change of [{opacity:NaN},{kama_fast:30},{acceleration:.9},{length:1},{reversal:0},{reference_levels:[Infinity]}]){const kind='kama_fast'in change?'KAMA':'acceleration'in change?'SAR':'HMA';assert.ok(validateIndicator({...defaultIndicator(kind),...change}));checks++;}
// Exercise the actual LWC primitive against linear/log/percentage price transforms.
let primitiveChecks=0;for(const mode of ['linear','log','percent']){const points=[{time:1,value:100},{time:2,value:200}],study={id:'cloud',name:'Senkou A',pane:'main',histogram:false,color:'#00ff00',width:1,style:0,points,offset:26,levels:[],cloud:{peer:[{time:1,value:200},{time:2,value:100}],up:'#00ff00',down:'#ff0000',opacity:.2}},paths=[],fills=[];let path=[],color='';const ctx={save(){},restore(){},beginPath(){path=[];},rect(){},clip(){},moveTo(x,y){path.push([x,y]);},lineTo(x,y){path.push([x,y]);},closePath(){},fill(){fills.push({color,path:[...path]});},stroke(){paths.push([...path]);},setLineDash(){},set fillStyle(x){color=x;}};const price=v=>mode==='log'?500-100*Math.log(v):mode==='percent'?500-(v/100-1)*100:500-v;const primitive=new StudyPrimitive(study);primitive.attached({chart:{timeScale:()=>({timeToCoordinate:t=>t*10,options:()=>({barSpacing:10}),coordinateToLogical:x=>x/10})},series:{priceToCoordinate:price},requestUpdate(){}});primitive.paneViews()[0].renderer().draw({useMediaCoordinateSpace:cb=>cb({context:ctx,mediaSize:{width:1000,height:800}})});assert.equal(fills.length,2);assert.deepEqual(paths.at(-1),[[270,price(100)],[280,price(200)]]);assert.deepEqual(primitive.autoscaleInfo(26,28),{priceRange:{minValue:100,maxValue:200}});primitiveChecks+=3;primitive.detached();}
let perfRows=make(5000),cache=new LiveIndicators();const fullStart=performance.now();cache.evaluate(perfRows,configs,'1m','UTC',false);const fullMs=performance.now()-fullStart,times=[];for(let i=0;i<40;i++){perfRows=[...perfRows.slice(0,-1),{...perfRows.at(-1),close:perfRows.at(-1).close+.0001}];const t=performance.now();cache.evaluate(perfRows,configs,'1m','UTC',true);times.push(performance.now()-t);}const perf={initial_16_5000_ms:fullMs,forming_revision_16_avg_ms:times.reduce((s,v)=>s+v,0)/times.length,forming_revision_16_max_ms:Math.max(...times)};
await mkdir('test-results',{recursive:true});await writeFile('test-results/stage67e1-math.json',JSON.stringify({checks,primitiveChecks,perIndicator,registry:indicatorCatalog,perf},null,2));console.log('PASS E1 mathematics:',checks,'point comparisons;',primitiveChecks,'native primitive scale/cloud checks.',perf);

// Exercise the actual primitive, including the two opposite ORB breakouts.
const markerRows=Array.from({length:24},(_,i)=>{
 const close=i===17?110:i===18?90:100+Math.sin(i);
 return {time:1700000000+60*i,high:close+1,low:close-1,open:close,close,volume:2};
});
const sessions=[[markerRows[0].time,markerRows.at(-1).time+60,'fixture']];
for(const [kind,name] of [['SAR','SAR'],['ORB','Break above'],['ORB','Break below']]){
 const base=defaultIndicator(kind,'points');
 const calculate=options=>calculateIndicators(markerRows,[{...base,line_options:{[name]:options}}],'1m','UTC',{}, {sessions}).series.find(s=>s.name===name);
 function paint(options){
  const study=calculate(options);
  if(!study)return [];
  assert.equal(study.dots,true);
  const fills=[],radii=[];
  const context={save(){},restore(){},rect(){},clip(){},beginPath(){},moveTo(){},setLineDash(){},
   arc(x,y,radius){radii.push(radius)},fill(){for(const radius of radii)fills.push({radius,color:this.fillStyle,alpha:this.globalAlpha})}};
  const primitive=new StudyPrimitive(study);
  primitive.attached({chart:{timeScale:()=>({timeToCoordinate:t=>(t-markerRows[0].time)/60,options:()=>({barSpacing:1})})},
   series:{priceToCoordinate:v=>v},requestUpdate(){}});
  primitive.paneViews()[0].renderer().draw({useMediaCoordinateSpace:draw=>draw({context,mediaSize:{width:300,height:200}})});
  primitive.detached();
  return fills;
 }
 const style={width:1,color:'#112233',opacity:1,style:0};
 const initial=paint(style);
 assert.ok(initial.length>0,name);
 assert.deepEqual(initial,initial.map(()=>({radius:2,color:'#112233',alpha:1})));
 assert.deepEqual(paint({...style,width:4}),initial.map(p=>({...p,radius:5})));
 assert.deepEqual(paint({...style,color:'#336699'}),initial.map(p=>({...p,color:'#336699'})));
 assert.deepEqual(paint({...style,opacity:.4}),initial.map(p=>({...p,alpha:.4})));
 assert.deepEqual(paint({...style,visible:false}),[]);
 assert.deepEqual(paint({...style,style:2}),initial,'Legacy dash fields preserve point geometry');
}
console.log('PASS marker radius, fill color, alpha, visibility and legacy dash behavior for SAR and both ORB breakouts');
