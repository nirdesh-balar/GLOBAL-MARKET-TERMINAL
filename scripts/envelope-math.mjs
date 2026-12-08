import assert from 'node:assert/strict';
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {build} from 'esbuild';
import {pythonExecutable} from './platform-paths.mjs';

const compiled = await build({stdin:{contents:"export * from './desktop/src/charts/indicators';export * from './desktop/src/streams/indicators';export * from './desktop/src/components/indicatorLibrary'",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const {calculateIndicators, defaultIndicator, validateIndicator, LiveIndicators, searchLibrary} =
  await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
const defaults=defaultIndicator('ENVELOPE','chart-one');
const names=['Envelope Upper','Envelope Basis','Envelope Lower'];
const fixture=JSON.parse(readFileSync(new URL('./fixtures/envelope.json',import.meta.url)));
const candle=(close,i)=>({time:1700000000+i*60,open:close,high:close,low:close,close,volume:null});
const points=result=>result.series.map(s=>s.points.map(p=>p.value));
const config=(length,basis,percentage)=>({...defaults,length,envelope:{...defaults.envelope,basis,percentage}});
assert.deepEqual([defaults.length,defaults.source,defaults.envelope.basis,defaults.envelope.percentage],[20,'close','sma',10]);
for(const alias of ['Envelope','Moving Average Envelope','MA Envelope']){
  assert.deepEqual(searchLibrary(alias,'Volatility').map(x=>x.kind),['ENVELOPE']);
}
const samples=[];
function compare(rows,cfg,expected){
  const result=calculateIndicators(rows,[cfg]);
  assert.deepEqual(result.series.map(s=>s.name),names);
  for(const [index,s] of result.series.entries()){
    assert.equal(s.pane,'main');
    assert.deepEqual(s.points.map(p=>p.time),rows.map(r=>r.time));
    s.points.forEach(({value},i)=>{
      const golden=expected[index][i];
      if(golden===null) assert.equal(value,null);
      else assert.ok(Number.isFinite(value)&&Math.abs(value-golden)<1e-10);
    });
  }
  samples.push({rows,cfg,expected:points(result)});
}
for(const f of fixture){
  for(const mode of f.mode?[f.mode]:['sma','ema']){
    const rows=f.close.map(candle), cfg=config(f.length,mode,f.percent);
    for(let n=0;n<=rows.length;n++) compare(rows.slice(0,n),cfg,[f.upper,f.basis,f.lower].map(a=>a.slice(0,n)));
  }
}
const ohlc={...candle(12,0),open:4,high:18,low:3};
for(const [source,x] of Object.entries({open:4,high:18,low:3,close:12,HL2:10.5,HLC3:11,OHLC4:9.25})){
  compare([ohlc],{...config(1,'sma',0),source},[[x],[x],[x]]);
}
for(const x of [-1,101,NaN,Infinity,'2',true]) assert.ok(validateIndicator(config(20,'sma',x)));
for(const n of [0,501,1.5,'2',true]) assert.ok(validateIndicator(config(n,'ema',10)));
assert.ok(validateIndicator(config(10,'wma',10)));
assert.ok(validateIndicator({...defaults,source:'volume'}));
assert.deepEqual(calculateIndicators([candle(1,1),candle(1,0)],[defaults]).series,[]);
const enough=Array.from({length:500},(_,i)=>candle(100,i));
compare(enough,config(500,'sma',0),Array.from({length:3},()=>[...Array(499).fill(null),100]));
const live=new LiveIndicators();
const rows=[1,2,3,4,5].map(candle);
for(const cfg of [config(3,'sma',5),config(2,'ema',25),{...config(1,'sma',100),source:'open'}]){
  for(const snapshot of [rows.slice(0,2),rows,rows.slice(0,3),[...rows.slice(0,-1),candle(7,4)],[...rows,candle(8,5)],rows.map((r,i)=>i===1?candle(20,1):r)]){
    const projected=live.evaluate(snapshot,[cfg],'1m','UTC',true);
    const full=points(calculateIndicators(snapshot,[cfg]));
    assert.deepEqual(points(projected),full);
    samples.push({rows:snapshot,cfg,expected:full});
  }
}
const python=spawnSync(pythonExecutable,['-c',[
  'import sys,json,math',
  "sys.path.insert(0,'backend')",
  'from app.indicators import IndicatorCalculator',
  'for case in json.load(sys.stdin):',
  " lines=IndicatorCalculator.calculate(case['rows'],[case['cfg']])['series']",
  " assert len(lines)==len(case['expected'])",
  " for line,want in zip(lines,case['expected']):",
  "  got=[p['value'] for p in line['points']]",
  '  assert len(got)==len(want)',
  '  assert all(a is b if b is None else math.isclose(a,b,rel_tol=1e-12,abs_tol=1e-10) for a,b in zip(got,want))',
].join('\n')],{input:JSON.stringify(samples),encoding:'utf8'});
assert.equal(python.status,0,python.stderr);
const bars=Array.from({length:5000},(_,i)=>candle(100+i*.02+Math.sin(i/13),i));
const perf=[];
for(const basis of ['sma','ema']) for(const length of [20,500]){
  const cfg=config(length,basis,5), engine=new LiveIndicators(), start=performance.now();
  engine.evaluate(bars,[cfg],'15m','UTC',false);
  const initial_ms=performance.now()-start, ticks=[];
  for(let i=0;i<20;i++){
    const update=[...bars.slice(0,-1),candle(200+i,4999)], before=performance.now();
    engine.evaluate(update,[cfg],'15m','UTC',true);
    ticks.push(performance.now()-before);
  }
  perf.push({basis,length,initial_ms,mean_revision_ms:ticks.reduce((a,b)=>a+b,0)/ticks.length});
}
const pair=[defaults,{...config(50,'ema',3),id:'chart-two'}];
const start=performance.now();
for(let i=0;i<8;i++)assert.equal(calculateIndicators(bars,pair).series.length,6);
const results={candles:bars.length,parity_cases:samples.length,perf,eight_panes_two_instances_calculation_ms:performance.now()-start};
mkdirSync('test-results',{recursive:true});writeFileSync('test-results/envelope-math.json',JSON.stringify(results,null,2));
console.log('PASS Envelope independent fixtures, replay, revisions, Python parity',JSON.stringify(results));
