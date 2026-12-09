import {verifyB4Cases,verifyB4NumericalReference,verifyB4Warnings,verifyB4Transitions} from './b4-reference-cases.mjs';
import{pythonExecutable}from'./platform-paths.mjs';
import {build} from 'esbuild';import assert from 'node:assert/strict';import {mkdir,writeFile} from 'node:fs/promises';import {spawnSync} from 'node:child_process';
const compile=async p=>{const r=await build({entryPoints:[p],bundle:true,platform:'node',format:'esm',write:false});return import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));};const {calculateIndicators,defaultIndicator,indicatorCatalog,validateIndicator}=await compile('desktop/src/charts/indicators.ts'),{LiveIndicators}=await compile('desktop/src/streams/indicators.ts'),{volumeNames,volumeContext}=await compile('desktop/src/charts/volume.ts');const kinds=Object.keys(volumeNames),configs=kinds.map(k=>defaultIndicator(k,k));let checks=0;assert.equal(indicatorCatalog.length,74);assert.equal(new Set(indicatorCatalog.map(r=>r.kind)).size,74);
function equal(a,b,label){assert.equal(a.series.length,b.series.length,label);for(let j=0;j<a.series.length;j++){const x=a.series[j],y=b.series[j];assert.equal(x.name,y.name);assert.equal(x.pane,y.pane);assert.equal(x.units,y.units);assert.equal(x.points.length,y.points.length);for(let i=0;i<x.points.length;i++){const u=x.points[i],v=y.points[i];assert.equal(u.time,v.time);assert.ok(v.value===null?u.value===null:u.value!==null&&Number.isFinite(u.value)&&Math.abs(u.value-v.value)<1e-8*Math.max(1,Math.abs(v.value)),`${label} ${x.name}[${i}]: ${u.value}/${v.value}`);checks++;}}}
const make=(n=180)=>Array.from({length:n},(_,i)=>{const p=100+i*.1+Math.sin(i*.7)*3;return {time:1700000000+i*60+(i>60?120:0),open:p,high:p+2,low:p-2,close:p+.3,volume:100+i%7*17,session:String(i%20)};});const scenarios={regular:make(),falling:make().map((r,i)=>({...r,open:200-i*.2,high:202-i*.2,low:198-i*.2,close:201-i*.2})),negative:make().map(r=>({...r,open:r.open-200,high:r.high-200,low:r.low-200,close:r.close-200})),flat:make().map(r=>({...r,open:10,high:10,low:10,close:10})),zero:make().map(r=>({...r,open:0,high:0,low:0,close:0})),gap:make().map((r,i)=>i===50?{...r,volume:null}:i===90?{...r,close:null}:r),zero_volume:make().map(r=>({...r,volume:0})),short:make(3),empty:[]};
for(const [name,rows]of Object.entries(scenarios))for(const ctx of [{},volumeContext({provider:'hyperliquid',base_asset:'BTC',kind:'crypto'}),volumeContext({provider:'yahoo',kind:'forex'})]){const cmd=spawnSync(pythonExecutable,['-c',"import sys,json;sys.path.insert(0,'backend');from app.indicators import IndicatorCalculator;p=json.load(sys.stdin);print(json.dumps(IndicatorCalculator.calculate(p['rows'],p['configs'],'1m','UTC',p['context'])))"],{input:JSON.stringify({rows,configs,context:ctx}),encoding:'utf8'});assert.equal(cmd.status,0,cmd.stderr);equal(calculateIndicators(rows,configs,'1m','UTC',ctx),JSON.parse(cmd.stdout),name);}
const cache=new LiveIndicators();let rows=make(),ctx=volumeContext({provider:'hyperliquid',base_asset:'BTC',kind:'crypto'});cache.evaluate(rows,configs,'1m','UTC',false,ctx);for(let i=0;i<15;i++){rows=[...rows.slice(0,-1),{...rows.at(-1),close:rows.at(-1).close+.001,volume:rows.at(-1).volume+7}];equal(cache.evaluate(rows,configs,'1m','UTC',true,ctx),calculateIndicators(rows,configs,'1m','UTC',ctx),'revision');const last=rows.at(-1);rows=[...rows,{...last,time:last.time+60,close:last.close+.05,volume:last.volume-2}];equal(cache.evaluate(rows,configs,'1m','UTC',true,ctx),calculateIndicators(rows,configs,'1m','UTC',ctx),'append');}
for(const change of [{volume:null},{volume:1234},{high:220}]){rows=rows.map((r,i)=>i===30?{...r,...change}:r);equal(cache.evaluate(rows,configs,'1m','UTC',true,ctx),calculateIndicators(rows,configs,'1m','UTC',ctx),'older correction / corporate action');}rows=rows.slice(40);equal(cache.evaluate(rows,configs,'5m','UTC',true,ctx),calculateIndicators(rows,configs,'5m','UTC',ctx),'trim/timeframe');assert.ok(cache.evaluate(rows,configs,'5m','UTC',true,ctx).warnings.some(w=>w.includes('Cumulative volume rebased')));for(const interval of ['1m','5m','15m','30m','1h','4h','1d','1w','1M'])equal(cache.evaluate(rows,configs,interval,'UTC',true,ctx),calculateIndicators(rows,configs,interval,'UTC',ctx),'timeframe');
for(const k of kinds){const a=make(),b=a.map((r,i)=>i<90?r:{...r,volume:99999,close:r.close+.5}),c=defaultIndicator(k,k);equal(calculateIndicators(a.slice(0,90),[c]),calculateIndicators(b.slice(0,90),[c]),'replay');assert.equal(calculateIndicators(a,[{...c,id:'main'}]).series[0].pane,'e3a:main');}
for(const c of [{...defaultIndicator('VO'),fast:20,slow:10},{...defaultIndicator('EOM'),eom_divisor:0},{...defaultIndicator('NVI'),volume_seed:NaN}])assert.ok(validateIndicator(c));
let perfRows=make(5000),live=new LiveIndicators(),t=performance.now();live.evaluate(perfRows,configs,'1m','UTC',false);const initial=performance.now()-t,revision=[],full=[];for(let i=0;i<30;i++){perfRows=[...perfRows.slice(0,-1),{...perfRows.at(-1),volume:perfRows.at(-1).volume+.01}];t=performance.now();const a=live.evaluate(perfRows,configs,'1m','UTC',true);revision.push(performance.now()-t);t=performance.now();const b=calculateIndicators(perfRows,configs,'1m','UTC');full.push(performance.now()-t);equal(a,b,'5000 parity');}
await mkdir('test-results',{recursive:true});await writeFile('test-results/stage67e3a-math.json',JSON.stringify({checks,kinds,total:indicatorCatalog.length,scenarios:Object.keys(scenarios),forming_revisions:true,append:true,corrections:true,reconciliation:true,replay:true,timeframes:9,perf:{bars:5000,studies:kinds.length,initial_ms:initial,revision_avg_ms:revision.reduce((a,b)=>a+b)/revision.length,revision_max_ms:Math.max(...revision),full_avg_ms:full.reduce((a,b)=>a+b)/full.length}},null,2));console.log('PASS E3A math:',checks,'point comparisons;',kinds.length,'volume studies;',indicatorCatalog.length,'total;initial',initial,'ms,revision avg',revision.reduce((a,b)=>a+b)/revision.length);

verifyB4Cases(['EFI','NETVOL'],calculateIndicators,defaultIndicator,pythonExecutable);
verifyB4NumericalReference(['EFI','NETVOL'],calculateIndicators,defaultIndicator,pythonExecutable);

verifyB4Warnings(calculateIndicators,defaultIndicator,LiveIndicators,pythonExecutable);

verifyB4Transitions(calculateIndicators,defaultIndicator,LiveIndicators);

const b4Timings=[];
function elapsed(action){
 const start=performance.now();action();return performance.now()-start;
}
for(const bars of [500,2500,5000]){
 for(const [group,kinds,panes] of [['BBP',['BBP'],1],['EFI',['EFI'],1],['NETVOL',['NETVOL'],1],
   ['combined',['BBP','EFI','NETVOL'],1],['eight-pane duplicates',['BBP','EFI','NETVOL','BBP','EFI','NETVOL'],8]]){
  const configs=kinds.map((kind,i)=>defaultIndicator(kind,kind+i)), engines=Array.from({length:panes},()=>new LiveIndicators());
  let rows=make(bars);
  const evaluate=()=>engines.forEach(engine=>engine.evaluate(rows,configs,'1m','UTC',true));
  const heapStart=process.memoryUsage().heapUsed,initial=elapsed(evaluate),samples=[];
  for(let i=0;i<25;i++){const last=rows.at(-1);rows=[...rows.slice(0,-1),{...last,close:last.close+.001,volume:last.volume+1}];samples.push(elapsed(evaluate));}
  const tail=rows.at(-1);rows=[...rows,{...tail,time:tail.time+60}];const append=elapsed(evaluate);
  rows=rows.map((r,i)=>i===12?{...r,volume:null}:r);const correction=elapsed(evaluate);
  rows=rows.slice(0,-15);const replay=elapsed(evaluate);samples.sort((a,b)=>a-b);
  b4Timings.push({bars,group,panes,initial,median:samples[12],p95:samples[23],maximum:samples[24],
   append,correction,replay,heapDeltaBytes:process.memoryUsage().heapUsed-heapStart});
 }
}
await writeFile('test-results/b4-benchmarks.json',JSON.stringify(b4Timings,null,2));
