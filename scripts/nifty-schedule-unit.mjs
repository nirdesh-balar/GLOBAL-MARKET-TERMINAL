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
assert.equal(timer.delay,86400000,'exhausted retries return to scheduled cadence');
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
let outcome='offline',checks=0;
const reconnect=scheduleMembership(async()=>{
  checks++;
  return {indices:[],delivery:{hours:24,outcome,next_check_ms:3600000,failed:outcome==='failed'}};
},message=>{warning=message;},clock,()=>now);
await Promise.resolve();
assert.equal(timer.delay,3600000,'use remaining check interval after restart');
outcome='failed';
listeners.get('online')();
listeners.get('online')();
await Promise.resolve();
assert.equal(checks,2);
assert.match(warning,/retained/);
assert.equal(timer.delay,60000);
outcome='current';
await tick();
assert.equal(warning,'');
assert.equal(timer.delay,3600000);
listeners.get('offline')();
listeners.get('online')();
await Promise.resolve();
assert.equal(checks,4,'reconcile saved membership on a real reconnect');
reconnect();
const stop=scheduleMembership(async()=>({indices:[]}),()=>assert.fail('late update'),clock,()=>now);
stop();
await Promise.resolve();
assert.equal(timer,undefined);
assert.equal(listeners.size,0);
console.log('PASS local startup, effective date IST, daily, stale reconnect, single in-flight, bounded backoff, disposal');

// Test normal quit without a real clock or an Electron process.
const {EventEmitter}=await import('node:events');
const shutdown=await build({entryPoints:['desktop/electron/quitSaves.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {drainQuitSaves}=await import('data:text/javascript;base64,'+Buffer.from(shutdown.outputFiles[0].text).toString('base64'));
const ipc=new EventEmitter();
const contents={mainFrame:{},isCrashed:()=>false,isDestroyed:()=>false,
  send(channel,id){assert.equal(channel,'drain-workspace');this.id=id;}};
const reply=(ok,id=contents.id,frame=contents.mainFrame)=>ipc.emit('workspace-drained',{sender:contents,senderFrame:frame},id,ok);
const nativeTimeout=globalThis.setTimeout,nativeClear=globalThis.clearTimeout;
try{
  let expire;
  globalThis.setTimeout=(cb,ms)=>{assert.equal(ms,3000);assert.equal(expire,undefined);expire=cb;return cb;};
  globalThis.clearTimeout=cb=>{assert.equal(cb,expire);expire=undefined;};
  const pending=new Set();
  const drain=()=>drainQuitSaves(ipc,contents,pending);
  const first=drain();
  const stale=contents.id;
  reply(false,'wrong');reply(false,stale,{});
  const last=Promise.withResolvers();
  pending.add(last.promise);
  reply(true);
  assert.equal(await Promise.race([first,Promise.resolve('pending')]),'pending');
  last.resolve();
  assert.equal(await first,'confirmed');
  pending.clear();
  const rejected=drain();
  reply(true,stale);reply(false);
  assert.equal(await rejected,'unconfirmed');
  pending.add(Promise.reject(Error('fixture failure')));
  const failed=drain();reply(true);
  assert.equal(await failed,'unconfirmed');
  pending.clear();
  const timeout=drain();expire();
  assert.equal(await timeout,'timeout');
  reply(true);
  assert.equal(ipc.listenerCount('workspace-drained'),0);
  assert.equal(expire,undefined);
}finally{
  globalThis.setTimeout=nativeTimeout;
  globalThis.clearTimeout=nativeClear;
}
console.log('PASS shutdown save correlation, late writes, failure, timeout and listener disposal');
