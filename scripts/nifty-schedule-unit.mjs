import assert from 'node:assert/strict';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['desktop/src/watchlists/membershipSchedule.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {scheduleMembership}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const listeners=new Map();
let now=Date.parse('2026-02-01T23:00:00+05:30'), timer, reads=0, warning='';
const clock={
  addEventListener:(name,cb)=>listeners.set(name,cb),
  removeEventListener:(name,cb)=>{assert.equal(listeners.get(name),cb);listeners.delete(name);},
  setTimeout:(call,delay)=>{assert.equal(timer,undefined);timer={call,delay};return 1;},
  clearTimeout:()=>{timer=undefined;}
};
const tick=async()=>{const {call,delay}=timer;timer=undefined;now+=delay;await call();};
let fail=false;
const dispose=scheduleMembership(async()=>{
  reads++;
  if(fail)throw Error('missing directory');
  return {indices:[{auto:true,pending:{effective:'2026-02-02'}}]};
},value=>{warning=value;},clock,()=>now);
await Promise.resolve();
assert.equal(reads,1);
assert.equal(timer.delay,3600000);
listeners.get('online')();
assert.equal(reads,1);
await tick();
assert.equal(reads,2);
assert.equal(timer.delay,86400000);
now+=86401000;
listeners.get('online')();
listeners.get('online')();
await Promise.resolve();
assert.equal(reads,3);
fail=true;
await tick();
assert.match(warning,/retained/);
for(const delay of [1,2,4,8,16,32,60,60]){
  assert.equal(timer.delay,delay*60000);
  await tick();
}
fail=false;
await tick();
assert.equal(warning,'');
assert.equal(timer.delay,86400000);
dispose();
assert.equal(listeners.size,0);
assert.equal(timer,undefined);
const custom=scheduleMembership(async()=>({indices:[],delivery:{hours:12}}),()=>{},clock,()=>now);
await Promise.resolve();
assert.equal(timer.delay,12*3600000);
custom();
assert.equal(timer,undefined);
const stop=scheduleMembership(async()=>({indices:[]}),()=>assert.fail('late update'),clock,()=>now);
stop();
await Promise.resolve();
assert.equal(timer,undefined);
assert.equal(listeners.size,0);
console.log('PASS local startup, effective date IST, daily, stale reconnect, single in-flight, bounded backoff, disposal');
