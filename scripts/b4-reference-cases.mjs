// Hand-derived vectors and binary64 boundary cases shared by the two mandatory runners.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

export function verifyB4Cases(kinds, calculate, defaults, python){
  const m=Number.MAX_VALUE,t=Number.MIN_VALUE,flat=(x)=>[x,x,x,x];
  const cases=[];
  function add(kind,closes,volumes,settings,expected,ctx={}){
    if(kinds.includes(kind))cases.push({kind,settings,ctx,expected,rows:closes.map((c,i)=>{
      const [open,high,low,close]=Array.isArray(c)?c:flat(c);
      return {time:i+1,open,high,low,close,volume:volumes[i]??null};
    })});
  }
  for(const [p,n,d,last] of [[[10,14],2,1,1],[[14,10],2,1,0],[[10,14],2,2,.75],[[10,14,12],3,2,.5],
    [[1,1,4],3,1,.5+Math.SQRT1_2],[[4,4,1],3,1,.5-Math.SQRT1_2],[[1,1+Number.EPSILON],2,.5,1.5],
    [[t,2*t],2,1,1],[[-m,m],2,1,1],[[1,1],2,2,null],[[1],1,2,null],[Array(499).fill(0).concat(1),500,2,.5+Math.sqrt(499)/4]]){
    add('BBP',p,[],{length:n,deviation:d},Array(p.length-1).fill(null).concat(last));
  }
  for(const source of ['open','high','low','close','HL2','HLC3','OHLC4']){
    add('BBP',[[5,10,1,3],[6,12,2,4]],[],{length:2,source},[null,.75]);
    add('BBP',[m/2,m],[],{length:2,source},[null,.75]);
  }
  for(const invalid of [NaN,Infinity,-Infinity,null,[20,3,0,1]]){
    add('BBP',[1,2,invalid,3,4],[],{length:2},[null,.75,null,null,.75]);
  }
  for(const vol of [null,NaN,Infinity,-Infinity,-1]){
    add('EFI',[1,2,3,4,5],[3,4,vol,2,4],{length:2},[null,null,null,null,3]);
    add('NETVOL',[1,2,3,2],[1,vol,30,t],{},[0,null,30,-t]);
  }
  for(const [vol,last] of [[0,0],[.5,m],[1,null],[t,(m/2)*t*4]]){
    add('EFI',[-m,m],[null,vol],{length:1},[null,last]);
  }
  add('EFI',[10,12,11,14,14],[100,5,10,4,8],{length:1},[null,10,-10,12,0]);
  add('EFI',[10,12,11,14,14],[100,5,10,4,8],{length:2},[null,null,0,8,8/3]);
  // Opposite maximum forces cancel. The small remaining seed contribution is real.
  add('EFI',[0,1,0,1],[null,m,m,1e-100],{length:3},[null,null,null,1e-100/3]);
  for(const [residual,want] of [[1e-100,2e-101],[5*t,t],[2*t,0],[3*t,t]]){
    add('EFI',[0,1,2,1,0,1],[null,m,m,m,m,residual],{length:5},[null,null,null,null,null,want]);
  }
  add('EFI',[0,1,2,3],[1,m,m,m],{length:2},[null,null,m,m]);
  add('EFI',Array.from({length:501},(_,i)=>i),Array(501).fill(1),{length:500},Array(500).fill(null).concat(1));
  add('NETVOL',[10,12,11,11,13,12],[100,20,30,40,50,60],{},[0,20,-30,0,50,-60]);
  add('NETVOL',[1,1,1],[1,0,0],{},[0,null,null],{zero_volume_is_missing:true});
  add('NETVOL',[-m,m,-m],[null,t,t],{},[null,t,-t]);
  add('NETVOL',[0,NaN,2,3],[1,2,3,4],{},[0,null,null,4]);
  for(const kind of kinds)add(kind,[],[],{},[]);
  const payload=JSON.stringify(cases,(key,v)=>typeof v==='number'&&!Number.isFinite(v)?String(v):v);
  const program=`import sys,json
sys.path.insert(0,'backend')
from app.indicators import IndicatorCalculator
out=[]
for case in json.load(sys.stdin):
 rows=[{k:float(v) if isinstance(v,str) else v for k,v in r.items()} for r in case['rows']]
 s,=IndicatorCalculator.calculate(rows,[dict(id='sample',kind=case['kind'],**case['settings'])],volume_context=case['ctx'])['series']
 out.append([p['value'] for p in s['points']])
print(json.dumps(out,allow_nan=False))`;
  const result=spawnSync(python,['-c',program],{input:payload,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);const py=JSON.parse(result.stdout),counts={};
  function compare(value,want,label){
    if(want===null||want===0||Math.abs(want)<1e-300)assert.equal(value,want,label);
    else assert.ok(Number.isFinite(value)&&Math.abs(value-want)<=Math.abs(want)*1e-12,label+' '+value+' vs '+want);
  }
  for(const [i,c] of cases.entries()){
    const study=calculate(c.rows,[{...defaults(c.kind,'sample'),...c.settings}],'1d','UTC',c.ctx).series[0];
    const count=counts[c.kind]??=( {independent:0,finiteParity:0,unavailable:0} );
    assert.equal(study.points.length,c.expected.length);assert.equal(py[i].length,c.expected.length);
    for(const [j,want] of c.expected.entries()){
      const value=study.points[j].value,label=c.kind+' case '+i+' index '+j;
      compare(value,want,label);compare(py[i][j],want,label);compare(value,py[i][j],label);
      count.independent+=2;if(want===null)count.unavailable++;else count.finiteParity++;
    }
  }
  console.log('B4 independent fixtures',JSON.stringify(counts));
}

export function verifyB4NumericalReference(kinds, calculate, defaults, python) {
  const oracle=spawnSync(python,['backend/tests/b4_numerical_reference.py'],{encoding:'utf8'});
  assert.equal(oracle.status,0,oracle.stderr);
  const cases=JSON.parse(oracle.stdout).filter(c=>kinds.includes(c.kind));
  const program=`import sys,json
sys.path.insert(0,'backend')
from app.indicators import IndicatorCalculator
out=[]
for c in json.load(sys.stdin):
 rows=[{k:(float(v) if v is not None and k!='time' else v) for k,v in row.items()} for row in c['rows']]
 s,=IndicatorCalculator.calculate(rows,[dict(id='study',kind=c['kind'],**c['settings'])])['series']
 out.append([p['value'] for p in s['points']])
print(json.dumps(out,allow_nan=False))`;
  const peer=spawnSync(python,['-c',program],{input:JSON.stringify(cases),encoding:'utf8'});
  assert.equal(peer.status,0,peer.stderr);
  const py=JSON.parse(peer.stdout), failures=[], counts={};
  function matches(got,want) {
    if(want===null||want===0||Math.abs(want)<1e-300)return got===want;
    return Number.isFinite(got)&&Math.abs(got-want)<=Math.abs(want)*1e-13;
  }
  for(const [i,c] of cases.entries()){
    const s=calculate(c.rows,[{...defaults(c.kind,'study'),...c.settings}]).series[0];
    assert.equal(s.points.length,c.expected.length);
    for(const [j,want] of c.expected.entries()){
      const ts=s.points[j].value, backend=py[i][j];
      if(!matches(ts,want)||!matches(backend,want)||!matches(ts,backend))
        failures.push({case:c.name,index:j,want,ts,backend});
      counts[c.kind]=(counts[c.kind]??0)+1;
    }
  }
  console.log('B4 added independent-oracle points per language and parity',counts);
  assert.deepEqual(failures,[]);
}

export function verifyB4Warnings(calculate,defaults,LiveIndicators,python) {
  const oracle=spawnSync(python,['backend/tests/b4_numerical_reference.py','warnings'],{encoding:'utf8'});
  assert.equal(oracle.status,0,oracle.stderr);
  const cases=JSON.parse(oracle.stdout);
  for(const c of cases){
    const config={...defaults(c.kind,'7ea22b91-2c19-4358-84ab-c4c20d0b2484'),...c.settings};
    const actual=calculate(c.rows,[config],'1d','UTC',c.context);
    const live=new LiveIndicators().evaluate(c.rows,[config],'1d','UTC',true,c.context);
    assert.deepEqual(actual.warnings,c.warnings,c.kind+' '+c.name);
    assert.deepEqual(live.warnings,c.warnings,c.kind+' incremental '+c.name);
  }
  console.log('B4 warning cases',cases.length,'cold and streaming assertions',2*cases.length);
}

export function verifyB4Transitions(calculateIndicators,defaultIndicator,LiveIndicators){
  const cache=new LiveIndicators();

  let cfg=['BBP','EFI','NETVOL'].map(k=>defaultIndicator(k,k));
  let interval='15m',ctx={volume_unit:'shares',zero_volume_is_missing:false};
  const original=Array.from({length:65},(_,i)=>{const close=100+i%7;return {time:1740000000+900*i,open:close,high:close+3,low:close-3,close,volume:i%9===0?0:2+i};});
  let rows=structuredClone(original);const cases=[];let points=0;
  function check(name){
   const got=cache.evaluate(rows,cfg,interval,'UTC',true,ctx),expected=calculateIndicators(rows,cfg,interval,'UTC',ctx);
   assert.equal(got.series.length,3);
   for(const [i,s] of got.series.entries()){assert.deepEqual(s.points,expected.series[i].points,name+' '+s.name);assert.equal(s.units,expected.series[i].units);}
   points+=got.series.reduce((n,s)=>n+s.points.length,0); cases.push(name);
  }
  check('initial');
  for(const close of [103,100,104]){rows=rows.map((r,i)=>i===64?{...r,high:110,low:90,close}:r);check('forming price '+close);}
  for(const volume of [0,null,17]){rows=rows.map((r,i)=>i===64?{...r,volume}:r);check('forming volume '+volume);}
  rows=[...rows,{...rows.at(-1),time:rows.at(-1).time+900}];check('append');
  for(const close of [null,100]){rows=rows.map((r,i)=>i===22?{...r,close}:r);check('prior close '+close);}
  for(const volume of [null,0,12]){rows=rows.map((r,i)=>i===31?{...r,volume}:r);check('prior volume '+volume);}
  cfg=cfg.map(c=>c.kind==='BBP'?{...c,length:7,source:'HL2',deviation:1}:c.kind==='EFI'?{...c,length:4}:c);check('changed study parameters');
  ctx={volume_unit:'index volume (provider units unconfirmed)',zero_volume_is_missing:true};check('changed volume context');
  interval='1h';check('changed timeframe');rows=rows.slice(12);check('trim from beginning');
  const retained=structuredClone(rows);rows=rows.slice(0,9);check('enter replay');rows=retained.slice(0,10);check('advance replay');rows=retained;check('restore full history');
  rows=original.map(r=>({...r,close:r.close+2,time:r.time+31536000}));check('replacement history');
  console.log('B4 incremental/full transitions',cases.length,'aligned point comparisons',points);
}
