import assert from 'node:assert/strict';
import {build} from 'esbuild';

const bundle=await build({stdin:{contents:`
  export * from './desktop/src/studies/pine.ts';
  export * from './desktop/src/studies/pineScripts.ts';
  export * from './desktop/src/studies/pineCompletion.ts';
  export * from './desktop/src/studies/pineSource.ts';
`,resolveDir:process.cwd()},platform:'node',format:'esm',bundle:true,write:false});
const {compilePine,runPine,PineDiagnostic,pineSeries,pineCompletion,validateSourceText}=
  await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const candles=Array.from({length:620},(_,i)=>{
  const close=90+Math.cos(i/2)*8+Math.sin(i/19)*10+i/30;
  return {time:1700000000+i*60,open:close-.3,high:close+.75,low:close-1,close,volume:i%7===0?null:i+5};
});
const header='indicator("Trial")\n';
const evaluate=(body,rows=candles)=>runPine(compilePine(header+body),rows);
const plot=exp=>evaluate('plot('+exp+')').plots[0].points.map(p=>p.value);
const close=candles.map(row=>row.close);
let maxError=0,comparisons=0;
function compare(exp,expected){
  const actual=plot(exp);
  for(const [i,value] of expected.entries()){
    if(value===null)assert.equal(actual[i],null,exp+' at '+i);
    else{
      assert.equal(typeof actual[i],'number',exp+' at '+i);
      const error=Math.abs(value-actual[i]);
      assert.ok(error<1e-8,exp+' at '+i+' error '+error);
      maxError=Math.max(error,maxError);
    }
    comparisons++;
  }
}
const sum=xs=>xs.reduce((s,x)=>s+x,0);
function wilder(xs,n){
  const out=[];
  for(let i=0;i<xs.length;i++)
    out.push(i<n-1?null:i===n-1?sum(xs.slice(0,n))/n:((n-1)*out[i-1]+xs[i])/n);
  return out;
}
const ranges=candles.map(({high,low},i)=>i?Math.max(high,close[i-1])-Math.min(low,close[i-1]):high-low);
compare('ta.tr(true)',ranges);
compare('ta.tr',[null,...ranges.slice(1)]);
compare('ta.atr(14)',wilder(ranges,14));
compare('ta.rma(close, 9)',wilder(close,9));
for(const n of [1,2,14,500]){
  const windows=close.map((_,i)=>i<n-1?null:close.slice(i+1-n,i+1));
  compare('ta.highest(close,'+n+')',windows.map(xs=>xs&&Math.max(...xs)));
  compare('ta.lowest('+n+')',windows.map(xs=>xs&&Math.min(...xs)-1));
  compare('math.sum(close,'+n+')',windows.map(xs=>xs&&sum(xs)));
  const variances=windows.map(xs=>{
    if(!xs)return null;
    const mean=sum(xs)/n;
    return sum(xs.map(x=>(x-mean)**2))/n;
  });
  compare('ta.variance(close,'+n+')',variances);
  compare('ta.stdev(close,'+n+',false)',variances.map(v=>v===null||n===1?null:Math.sqrt(v*n/(n-1))));
}
const up=close.map((x,i)=>x>100&&close[i-1]<=100),down=close.map((x,i)=>x<100&&close[i-1]>=100);
compare('ta.cross(close,100)?1:0',up.map((b,i)=>Number(b||down[i])));
compare('ta.crossover(close,100)?1:0',up.map(Number));
compare('ta.crossunder(close,100)?1:0',down.map(Number));
compare('ta.barssince(ta.crossover(close,100))',up.map((_,i)=>{
  const last=up.slice(0,i+1).lastIndexOf(true);return last<0?null:i-last;
}));
compare('ta.change(close)',close.map((x,i)=>i?x-close[i-1]:null));
compare('ta.mom(close, 3)',close.map((x,i)=>i<3?null:x-close[i-3]));
compare('ta.roc(close, 3)',close.map((x,i)=>i<3?null:100*(x/close[i-3]-1)));
compare('ta.cum(close)',close.map((_,i)=>sum(close.slice(0,i+1))));
compare('math.sqrt(math.pow(close[1]-100,2))',close.map((_,i)=>i?Math.abs(close[i-1]-100):null));
compare('math.max(math.log(math.exp(close-100)), math.min(3, close))',close.map(x=>Math.max(x-100,3)));
compare('math.sin(math.pi/2)+math.abs(-1)+math.round(.9)+math.floor(2.9)+math.ceil(1.2)',close.map(()=>7));
compare('ta.highest(volume,3)',candles.map(({volume},i)=>{
  const recent=candles.slice(0,i+1).map(row=>row.volume).filter(v=>v!==null).slice(-3);
  return volume===null||recent.length<3?null:Math.max(...recent);
}));
compare('time',candles.map(c=>c.time*1000));
compare('bar_index',close.map((_,i)=>i));
compare('ta.sma(close,3)[2]',close.map((_,i)=>i<4?null:sum(close.slice(i-4,i-1))/3));
compare('(-close)[0]',close.map(v=>-v));
compare('nz(close[5000], 1)',close.map(()=>1));
compare('math.sqrt(-1)',close.map(()=>null));
for(const v of [4,5,6]){
  const legacy=v===4;
  const body=[
    '//@version='+v,(legacy?'study':'indicator')+'("Swing")',
    'n = '+(legacy?'input(3, type=input.integer)':'input.int(3)'),
    'show = '+(legacy?'input(true, type=input.bool)':'input.bool(true)'),
    'lag(float x, int k) => x[k]',
    'swing(x) => '+(legacy?'abs':'math.abs')+'(x - lag(k=n, x=x))',
    'plot(show ? swing(close) : na, style=plot.style_histogram)'
  ].join('\n');
  const result=runPine(compilePine(body),candles);
  assert.deepEqual(result.plots[0].points.map(p=>p.value),close.map((x,i)=>i<3?null:Math.abs(x-close[i-3])));
}
// These names were available as ordinary variables before built-ins were added.
const oldNames=evaluate('hlcc4=close+5\ntime=close-1\nbar_index=4\nplot(hlcc4-time+bar_index)');
assert.deepEqual(oldNames.plots[0].points.map(p=>p.value),close.map(x=>(x+5)-(x-1)+4));
const positional=runPine(compilePine('//@version=4\nstudy("legacy")\n'+
  'plot(close,"old",color.red,2,45)\nplot(close,"bars",color.aqua,1,plot.style_columns)\nhline(3,"three",color.gray,hline.style_dotted,2)'),candles);
assert.equal(positional.plots[0].points[0].color,'#f236458c');
assert.equal(positional.plots[1].style,'plot.style_columns');
assert.equal(positional.plots[2].width,2);
assert.equal(positional.plots[2].style,'hline.style_dotted');
assert.throws(()=>compilePine('//@version=4\nstudy("x")\nf(x)=>abs(x)\nabs(x)=>f(x)\nplot(f(close))'),/shadow/);
const source=header+`n=input.int(3, "Length", minval=1, maxval=12)
src=input.source(close)
draw=input.bool(true)
tone=input.color(color.teal)
mode=input.string("Average")
offset=input.float(0.5)
line(x,k)=>ta.sma(x,k)[1]
plot(draw ? (mode=="Average" ? line(src,n) : src)+offset : na, color=tone, style=plot.style_columns)
plot(ta.change(src), style=plot.style_stepline)
plot(ta.crossover(src,100) ? src : na, style=plot.style_circles)
hline(100, linestyle=hline.style_dotted)`;
const instances=[{id:'a',script_id:'script',visible:true},{id:'b',script_id:'script',visible:true,
  inputs:{0:9,1:'high',2:true,3:'#123456',4:'Spot',5:-.25}}];
const scripts=[{id:'script',revisions:[{source}]}];
const series=pineSeries(candles,instances,scripts);
assert.equal(series.length,8);
assert.equal(series[0].histogram,true);
assert.equal(series[1].step,true);
assert.equal(series[2].dots,true);
assert.equal(series[3].style,1);
assert.equal(series[0].points[2].value,null);
assert.equal(series[4].points[2].value,candles[2].high-.25);
assert.equal(series[4].points[2].color,'#123456');
for(const cutoff of [619,70,3,0,201,70,619]){
  const snapshots=pineSeries(candles.slice(0,cutoff+1),instances,scripts);
  for(const [i,s] of snapshots.entries())assert.deepEqual(s.points,series[i].points.slice(0,cutoff+1));
}
const revised=candles.map(c=>({...c}));revised.at(-1).high+=55;
assert.equal(pineSeries(revised,instances,scripts)[4].points.at(-1).value,revised.at(-1).high-.25);
assert.deepEqual(pineSeries(candles,instances,scripts),series);
assert.deepEqual(pineSeries(candles,[{...instances[1],inputs:{0:501}}],scripts),[]);
assert.equal(pineCompletion('ta.crosso',9).entries[0].name,'ta.crossover');
assert.equal(pineCompletion('lag(x)=>x[1]\nplot(la',20).entries[0].name,'lag');
assert.equal(pineCompletion('// ta.ema',9),null);
assert.equal(pineCompletion('plot("ta.',9),null);
assert.equal(validateSourceText('abc\r\ndef'),'abc\ndef');
for(const value of ['',{},null,'a\x00b','abc\u202e','x'.repeat(8193)])assert.throws(()=>validateSourceText(value));
const reject=error=>error instanceof PineDiagnostic&&error.line>=1&&error.column>=1;
const invalid=[
  'plot(ta.highest(source=2))','plot(close[-1])','plot(close[1.1])','plot(close[5001])','plot(close[close])','plot(close[1][1])','plot(close[1)',
  'plot(request.security("X","D",close))','plot(fetch("x"))','x=eval("process.exit()")','plot(globalThis.close)',
  'plot(require("fs"))','plot(Object.constructor("x"))','plot(__proto__.x)','plot(import("data"))',
  'strategy.entry("X")','alert(close)','for x=1 to 3','plot(ta.atr(501))','plot(ta.stdev(close,0))',
  'plot(ta.rma(close,1.1))','plot(ta.change(close,0))','plot(ta.cross(close,1))','plot(ta.sum(close,2))',
  'plot(input.bool(1)?1:0)','plot(input.string("x",minval=1))','plot(input.color("#123456"))',
  'plot(close,style=plot.style_area)','plot(close,style=hline.style_dashed)','plot(math.pow(2))',
  'f(x)=>f(x)','f(x)=>g(x)\ng(y)=>f(y)','f(x)=>input.int(5)','f(x)=>plot(x)','f(x)=>request.security(x)',
  'f(x)=>x\nplot(f(true))','f(x,x)=>x','f(x)=>x\nplot(f())','f(x)=>x\nplot(f(close,1))',
  'f(x)=>x\nplot(x)','f(x)=>close[x]\nplot(f(close))','f(x)=>x\nx:=1',
  'plot('+('-'.repeat(1100))+'1)','plot('+('('.repeat(25))+'1'+')'.repeat(25)+')',
  'plot('+('1+'.repeat(120))+'1)', 'plot('+('1+'.repeat(650))+'1)',
  Array.from({length:11},(_,i)=>'f'+i+'(x)=>'+(i?'f'+(i-1)+'(x)':'x')).join('\n')+'\nplot(f10(close))',
  Array.from({length:9},(_,i)=>'f'+i+'(x)=>'+(i?'f'+(i-1)+'(f'+(i-1)+'(x))':'x')).join('\n')+'\nplot(f8(close))',
];
for(const body of invalid)assert.throws(()=>compilePine(header+body+'\nplot(close)'),reject,body);
for(const patch of [{0:0},{0:NaN},{0:1.3},{1:'time'},{1:'constructor'},{2:1},{3:'red'},{4:'a'.repeat(129)},{5:Infinity},{6:1}])
  assert.throws(()=>compilePine(source,patch),reject);
const long=Array.from({length:9100},(_,i)=>({...candles[i%candles.length],time:i}));
const huge=evaluate('plot(bar_index)\nplot(close[5000])',long);
assert.equal(huge.plots[0].points[0].value,1100);
assert.equal(huge.plots[1].points[4999].value,null);
assert.equal(huge.plots[1].points[5000].value,long[1100].close);
console.log('PASS Advanced Pine',JSON.stringify({comparisons,maxError,rejected:invalid.length,versions:[4,5,6],replayCutoffs:7}));
