import {verifyB4Cases,verifyB4NumericalReference} from './b4-reference-cases.mjs';
import{pythonExecutable}from'./platform-paths.mjs';
import {build} from 'esbuild';import assert from 'node:assert/strict';import {readFile,mkdir,writeFile} from 'node:fs/promises';import {spawnSync} from 'node:child_process';
const compile=async path=>{const r=await build({entryPoints:[path],bundle:true,platform:'node',format:'esm',write:false});return import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));};const {calculateIndicators,defaultIndicator,indicatorCatalog,validateIndicator,studyLineNames}=await compile('desktop/src/charts/indicators.ts'),{LiveIndicators}=await compile('desktop/src/streams/indicators.ts'),{momentumNames,annualFactor}=await compile('desktop/src/charts/momentum.ts');
const kinds=Object.keys(momentumNames),configs=kinds.map(k=>defaultIndicator(k,k));assert.equal(kinds.length,22);assert.equal(indicatorCatalog.length,74);assert.equal(new Set(indicatorCatalog.map(s=>s.kind)).size,74);let checks=0;
// Independent signed pressure values, including a flat candle between valid bars.
const bopRows=[[10,14,6,12],[12,14,6,10],[8,9,6,8],[7,7,7,7],[-4,-2,-4,-2],[5,5,1,1]].map(([open,high,low,close],time)=>({time,open,high,low,close,volume:null}));
const bop=defaultIndicator('BOP','bop');
const bopValues=rows=>calculateIndicators(rows,[bop]).series[0].points.map(p=>p.value);
const golden=[.25,-.25,0,null,1,-1];
for(let end=1;end<=bopRows.length;end++)assert.deepEqual(bopValues(bopRows.slice(0,end)),golden.slice(0,end));
assert.equal(bop.color,'#ff5252');
const boundaryCases = JSON.parse(await readFile('backend/tests/bop_boundaries.json','utf8'));
const maximum = Number.MAX_VALUE, tiny = Number.MIN_VALUE;
const symbols = {M:maximum, '-M':-maximum, H:maximum/2, '-H':-maximum/2,
  'one+ulp':1+Number.EPSILON, 'one+2ulp':1+2*Number.EPSILON, min:tiny, '2min':2*tiny,
  '-0':-0, nan:NaN, '+inf':Infinity, '-inf':-Infinity};
const boundaryRows = boundaryCases.map(([,values],i) => ({
  time:i+1, volume:null, ...Object.fromEntries(['open','high','low','close']
    .map((key,j)=>[key,values[j]]).filter(([,v])=>v!=='missing')
    .map(([key,v])=>[key,typeof v==='string'?symbols[v]:v])),
}));
const python = spawnSync(pythonExecutable,['-c',[
  "import sys,json;sys.path[:0]=['backend','backend/tests']",
  "from test_momentum_e2 import bop_boundary_rows,arrays,config",
  "print(json.dumps(arrays(bop_boundary_rows(),config('BOP'))['Balance of Power'], allow_nan=False))",
].join('\n')],{encoding:'utf8'});
assert.equal(python.status,0,python.stderr);
const pyValues = JSON.parse(python.stdout), boundaryValues = bopValues(boundaryRows);
assert.equal(pyValues.length,boundaryCases.length);
assert.equal(boundaryValues.length,boundaryCases.length);
let finiteCases=0, invalidInputCases=0, originalBopPoints=0;
for(const [i,[label,values,expected]] of boundaryCases.entries()){
  assert.equal(boundaryValues[i],expected,label);
  assert.equal(boundaryValues[i],pyValues[i],label);
  if(values.some(v=>['missing','nan','+inf','-inf'].includes(v))) invalidInputCases++;
  else finiteCases++;
}
assert.deepEqual(bopValues(boundaryRows.map(r=>({...r,volume:100}))),boundaryValues);
for(const [overrides,expected] of [[{},[0]],[{reference_levels:[0]},[0]],[{reference_levels:[]},[]],[{reference_levels:[-.25,.75]},[-.25,.75]]]){
  const series=calculateIndicators(bopRows,[{...bop,...overrides}]).series;
  assert.equal(series.length,1);
  assert.deepEqual(series[0].levels,expected);
}
function equal(a,b,label){assert.equal(a.series.length,b.series.length,label);for(let j=0;j<a.series.length;j++){const x=a.series[j],y=b.series[j];assert.equal(x.name,y.name,label);assert.equal(x.pane,y.pane,label);assert.equal(x.points.length,y.points.length,label);for(let i=0;i<x.points.length;i++){const u=x.points[i],v=y.points[i];assert.equal(u.time,v.time,label);assert.ok(v.value===null?u.value===null:u.value!==null&&Number.isFinite(u.value)&&Math.abs(u.value-v.value)<1e-7*Math.max(1,Math.abs(v.value)),`${label} ${x.name}[${i}]: ${u.value} / ${v.value}`);checks++;if(x.name==='Balance of Power'&&Object.hasOwn(scenarios,label))originalBopPoints++;}}}
const make=(count=180)=>Array.from({length:count},(_,i)=>{const v=100+i*.13+Math.sin(i*.31)*3;return {time:1700000000+i*60+(i>70?120:0),open:v,high:v+2,low:v-2,close:v+.3,volume:i%7?100:null};});
const scenarios={regular:make(),negative:make().map(r=>({...r,open:r.open-160,high:r.high-160,low:r.low-160,close:r.close-160})),flat:make().map(r=>({...r,open:10,high:10,low:10,close:10})),zero:make().map(r=>({...r,open:0,high:0,low:0,close:0})),gap:make().map((r,i)=>i===80?{...r,close:null}:r),short:make(3),empty:[]};
for(const [name,rows] of Object.entries(scenarios)){const cmd=spawnSync(pythonExecutable,['-c',"import sys,json;sys.path.insert(0,'backend');from app.indicators import IndicatorCalculator;p=json.load(sys.stdin);print(json.dumps(IndicatorCalculator.calculate(p['rows'],p['configs'],p['interval'],'UTC')))"],{input:JSON.stringify({rows,configs,interval:'1m'}),encoding:'utf8'});assert.equal(cmd.status,0,cmd.stderr);equal(calculateIndicators(rows,configs,'1m','UTC'),JSON.parse(cmd.stdout),name);}
const cache=new LiveIndicators();let rows=make(180);cache.evaluate(rows,configs,'1m','UTC',false);
for(let n=0;n<12;n++){rows=[...rows.slice(0,-1),{...rows.at(-1),close:rows.at(-1).close+.003}];equal(cache.evaluate(rows,configs,'1m','UTC',true),calculateIndicators(rows,configs,'1m','UTC'),'forming '+n);const last=rows.at(-1);rows=[...rows,{...last,time:last.time+60,open:last.close,close:last.close+.1}];equal(cache.evaluate(rows,configs,'1m','UTC',true),calculateIndicators(rows,configs,'1m','UTC'),'append '+n);}
rows=rows.map((r,i)=>i===15?{...r,high:r.high+20}:r);equal(cache.evaluate(rows,configs,'1m','UTC',true),calculateIndicators(rows,configs,'1m','UTC'),'older correction');rows=rows.slice(10);equal(cache.evaluate(rows,configs,'1m','UTC',true),calculateIndicators(rows,configs,'1m','UTC'),'trim/reset');
for(const k of kinds){const c=defaultIndicator(k,k),a=make(180),b=a.map((r,i)=>i<100?r:{...r,open:1000,high:2000,low:500,close:1500});equal(calculateIndicators(a.slice(0,100),[c],'1d','UTC'),calculateIndicators(b.slice(0,100),[c],'1d','UTC'),'replay '+k);assert.ok(studyLineNames(c).length);}
for(const change of [{length:1},{annual_bars:0},{annual_days:0},{session_minutes:0},{roc_lengths:[1,2]},{ultimate_periods:[7,7,28]},{kst_smoothing:[1,2,3,501]}])assert.ok(validateIndicator({...defaultIndicator('ultimate_periods' in change?'ULTOSC':'HV'),...change}));
assert.equal(annualFactor({...defaultIndicator('HV'),annualization:'crypto'},'1d'),365);assert.equal(annualFactor({...defaultIndicator('HV'),annualization:'sessions',annual_days:252,session_minutes:375},'1m'),94500);assert.equal(annualFactor(defaultIndicator('HV'),'1d'),1);
assert.equal(originalBopPoints,903);
const bopEvidence={originalBopPoints,finiteBoundaryCases:finiteCases,invalidBoundaryCases:invalidInputCases,
  crossLanguagePoints:originalBopPoints+boundaryCases.length,boundaryAssertions:2*boundaryCases.length};
console.log('BOP',JSON.stringify(bopEvidence));
let perfRows=make(5000),perfCache=new LiveIndicators();const t=performance.now();perfCache.evaluate(perfRows,configs,'1m','UTC',false);const initial=performance.now()-t,times=[];for(let i=0;i<30;i++){perfRows=[...perfRows.slice(0,-1),{...perfRows.at(-1),close:perfRows.at(-1).close+.0001}];const t=performance.now();perfCache.evaluate(perfRows,configs,'1m','UTC',true);times.push(performance.now()-t);}await mkdir('test-results',{recursive:true});await writeFile('test-results/stage67e2-math.json',JSON.stringify({checks,bopEvidence,kinds,registry:indicatorCatalog,scenarios:Object.keys(scenarios),stream_revisions:true,older_corrections:true,replay:true,perf:{initial_all_studies_5000_ms:initial,revision_avg_ms:times.reduce((a,b)=>a+b,0)/times.length,revision_max_ms:Math.max(...times)}},null,2));console.log('PASS E2 math:',checks,'point comparisons;',kinds.length,'studies;',indicatorCatalog.length,'unique registry entries;',initial,'ms initial; mean',times.reduce((a,b)=>a+b,0)/times.length,'ms revision.');

verifyB4Cases(['BBP'],calculateIndicators,defaultIndicator,pythonExecutable);
verifyB4NumericalReference(['BBP'],calculateIndicators,defaultIndicator,pythonExecutable);
