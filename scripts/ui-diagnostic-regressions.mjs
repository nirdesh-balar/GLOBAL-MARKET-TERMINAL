import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {chmod,mkdtemp,realpath,rm,stat,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {closeAfterDiagnostic} from './native-ui-failure-evidence.mjs';
import {modalSummary,fullscreenSummary} from './ui-diagnostic-summary.mjs';
import {prepareDiagnosticOutput,verifyDiagnosticSource} from './native-diagnostic-setup.mjs';
import {observeFullscreen} from './fullscreen-failure-evidence.mjs';

import {exerciseEntry,entryClassification,nativeEntry,synchronizeNativeExit} from './native-entry-recovery.mjs';

async function recoveryRegressions() {
  const original=Object.assign(Error('native entry assertion'),{matcherResult:{
    name:'toBe',pass:false,message:'Expected: true\nReceived: false\nTimeout 15000ms exceeded while waiting on the predicate',
  }});
  const settled={matchedCancellation:true,cancelObserved:true,oneWindow:true,clicks:1,pending:false,
    controllerFull:false,nativeFull:false,windowValid:true,actionable:true,healthy:true,used:false,remaining:40000,scriptRemainingMs:40000,partitionRemainingMs:70000,
    orderedFailure:true,sameOwner:true,window:1,enterCalls:1,exitCalls:0,entries:0,leaves:0,beginnings:1,failures:1,
    failureMs:200,elapsedMs:15100,clicked:true,sawPending:true,visible:true,electronFull:false,rendererPending:false,controllerPending:false};
  Object.freeze(settled);
  async function trial({firstFails=true,secondFails=false,state=settled,persist=true,grant=true,reportFails=false}={}) {
    const clicks=[],attempts=[],events=[];
    const records=[];let saved,thrown,claims=0,inspections=0;
    try {
      await exerciseEntry({
        click:async second=>clicks.push(second),
        assertEntered:async(second=false)=>{
          attempts.push(second);
          if (second && secondFails) throw Error('second');
          if (!second && firstFails) throw original;
        },
        saveOriginal:async error=>{if (!persist) throw Error('disk full');saved=error;},
        script:'momentum-stage67e2-ui.mjs',
        inspect:async()=>{inspections++;return state;},claim:()=>{claims++;return grant;},
        emit:event=>events.push('GMT native entry '+event),
        report:value=>{
          if (reportFails) throw Error('private sink error');
          records.push(JSON.parse(JSON.stringify(value)));
        },
      });
    } catch (error) { thrown=error; }
    assert.deepEqual(attempts,clicks);
    const output=events.join('\n');
    assert.equal(records.length,reportFails?0:1);
    assert.equal(inspections,firstFails&&persist?1:0);
    return {clicks,saved,thrown,claims,record:records[0],output,classify:(passed,finished=true)=>entryClassification(output+(finished?'\nGMT native entry transitions-verified':''),passed)};
  }
  const first=await trial({firstFails:false});
  assert.deepEqual(first.clicks,[false]);assert.equal(first.saved,undefined);
  assert.equal(first.classify(true),'PASS_FIRST_ATTEMPT');
  const recovered=await trial();
  assert.deepEqual(recovered.clicks,[false,true]);assert.equal(recovered.saved,original);
  assert.equal(recovered.thrown,undefined);
  assert.equal(recovered.classify(true),'PASS_WITH_CONFIRMED_NATIVE_ENTRY_RECOVERY');
  assert.equal(recovered.classify(true,false),'FAIL_SUBSEQUENT_ASSERTION');
  for (const stage of ['escape','exit','restart','cleanup']) {
    const check=async()=>{throw Error(stage);};
    await assert.rejects(check(),new RegExp(stage));
    assert.equal(recovered.classify(false),'FAIL_SUBSEQUENT_ASSERTION');
  }
  assert.deepEqual([first.record.reason,first.record.eligible,first.record.claimed,first.claims],['not-required',null,null,0]);
  assert.equal(first.record.settledWindowed,null);
  assert.deepEqual(recovered.record.inputs,settled);
  assert.deepEqual([recovered.record.version,recovered.record.transition,recovered.record.script,recovered.record.initial],
    [1,1,'momentum-stage67e2-ui.mjs','entry-timeout']);
  assert.deepEqual([recovered.record.eligible,recovered.record.claimed,recovered.record.reason,recovered.claims],
    [true,true,'granted',1]);
  assert.equal(recovered.record.settledWindowed,true);
  assert.equal(recovered.record.requiredMs,36500);
  const denied=await trial({grant:false});
  assert.equal(denied.thrown,original);
  assert.deepEqual([denied.record.eligible,denied.record.claimed,denied.record.reason,denied.claims],[true,false,'claim-rejected',1]);
  const changes=[
    {orderedFailure:undefined,matchedCancellation:false},{clicks:3},{actionable:false},{actionable:undefined},
    {healthy:false},{remaining:36499.75,scriptRemainingMs:36499.75},
    {remaining:-1,partitionRemainingMs:-1},{oneWindow:false,sameOwner:false},
    {beginnings:2,matchedCancellation:false},{used:true},
  ];
  for (const change of changes) {
    const state=Object.freeze({...settled,...change});
    const rejected=await trial({state});
    assert.equal(rejected.thrown,original);
    assert.deepEqual([rejected.record.eligible,rejected.record.claimed,rejected.claims],[false,null,0]);
    for (const [key,value] of Object.entries(state)) assert.equal(rejected.record.inputs[key],value??null);
  }
  const unsafe=await trial({state:{...settled,privatePath:'/secret/fixture',env:'unrelated',
    window:'private title',elapsedMs:Infinity,failures:1e50,unused:'x'.repeat(8192)}});
  const encoded=JSON.stringify(unsafe.record);
  assert.ok(Buffer.byteLength(encoded)<2048 && !/secret|private title|privatePath|unrelated|xxxxx/.test(encoded));
  for (const key of ['window','elapsedMs','failures']) assert.equal(unsafe.record.inputs[key],null);
  for (const firstFails of [true,false]) {
    const missing=await trial({firstFails,reportFails:true});
    assert.equal(missing.thrown,undefined);assert.match(missing.output,/decision-report-unavailable/);
    assert.equal(missing.classify(true),'FAIL_SUBSEQUENT_ASSERTION');
    assert.deepEqual(missing.clicks,firstFails?[false,true]:[false]);
  }
  console.log('PASS decision reporting: exact inputs, claim outcomes, separate budgets, immutable fixtures, privacy and sink failure');
  const failed=await trial({secondFails:true});
  assert.equal(failed.thrown.cause,original);assert.equal(failed.thrown.errors.length,2);
  assert.deepEqual(failed.clicks,[false,true]);assert.equal(failed.classify(false),'FAIL_RECOVERY_ATTEMPT');
  for (const change of [{matchedCancellation:false},{oneWindow:false},{clicks:2},{pending:true},
    {nativeFull:true},{controllerFull:true},{windowValid:false},{actionable:false},{healthy:false},
    {used:true},{remaining:36499},{remaining:NaN}]) {
    const rejected=await trial({state:{...settled,...change}});
    assert.deepEqual(rejected.clicks,[false]);assert.equal(rejected.thrown,original);
    assert.equal(rejected.classify(false),'FAIL_RECOVERY_INELIGIBLE');
  }
  for (const options of [{state:null},{persist:false},{state:{...settled,matchedCancellation:false,cancelObserved:false}}]) {
    const rejected=await trial(options);
    assert.deepEqual(rejected.clicks,[false]);assert.equal(rejected.thrown,original);
    assert.equal(rejected.classify(false),'FAIL_UNATTRIBUTED_ENTRY_TIMEOUT');
  }
  assert.equal(entryClassification('private text',true),'FAIL_SUBSEQUENT_ASSERTION');
  console.log('PASS bounded entry policy, initial error identity, attempt counts, eligibility and final lifecycle classifications');
}

async function exitRegressions() {
  const owner={pid:21,window:7};
  const complete={...owner,oneWindow:true,enterCalls:1,entries:1,exitCalls:1,leaves:1,
    exitRequestedAt:110,leftAt:220,full:false};
  const settled={fullscreen:false,transitioning:false};
  async function trial(samples, pressMs=10) {
    let time=100, presses=0, reads=0;
    try {
      return await synchronizeNativeExit({owner,expectedEnterCalls:1,now:()=>time,
        pressEscape:async()=>{presses++;time+=pressMs;},
        read:async()=>{
          assert.ok(reads<samples.length, 'Unexpected extra exit sample');
          const [at,raw,status]=samples[reads++];
          time=at;
          return {raw:{...complete,...raw},status:{...settled,...status}};
        }});
    } finally { assert.equal(presses,1); }
  }
  const waiting={fullscreen:true,transitioning:true};
  const early={leaves:0,leftAt:null};
  const result=await trial([[180,early,waiting],[221,{},waiting],[250,{},{}]]);
  assert.deepEqual(result,{window:7,requestMs:10,windowedMs:80,leaveMs:120,settledMs:150});
  for (const [raw,message] of [
    [{window:8},/lost its window/],[{pid:22},/lost its window/],[{oneWindow:false},/lost its window/],
    [{leaves:2},/Duplicate/],[{exitCalls:2},/Duplicate/],[{exitRequestedAt:99},/Stale/],
    [{leftAt:109},/Unmatched/],[{exitCalls:0},/Unmatched/],
  ]) await assert.rejects(trial([[250,raw,{}]]),message);
  for (const [raw,status] of [[early,waiting],[{},waiting],[{full:true},{}]]) {
    await assert.rejects(trial([[15099,raw,status],[15101,{},{}]]),/original Escape deadline/);
  }
  await assert.rejects(trial([[15101,{leftAt:15101},{}]],14990),/original Escape deadline/);
  await assert.rejects(trial([],15001),/original Escape deadline/);
  const entry=nativeEntry({app:{},page:{getByLabel:()=>({})},owner,errors:[],script:'momentum-stage67e2-ui.mjs'});
  await assert.rejects(entry.finish(),/Cannot finalize/);
  console.log('PASS shared native exit, event order and ownership, controller settlement, one Escape deadline and finalization guard');
}

export async function uiDiagnosticRegressions() {
  await exitRegressions();
  await recoveryRegressions();
  const root=await realpath(await mkdtemp(join(tmpdir(),'gmt-ui-preflight-')));
  try {
    const prepare=()=>prepareDiagnosticOutput(root,'global');
    assert.equal(await prepare(),join(root,'test-results/global'));
    assert.ok((await stat(join(root,'test-results/macos-launches.jsonl'))).isFile());
    await prepare();
    let launched=0;
    const testLaunch=async check=>{await check(); launched++;};
    await chmod(join(root,'test-results/global'),0o500);
    try { await assert.rejects(testLaunch(prepare),{code:'EACCES'}); }
    finally { await chmod(join(root,'test-results/global'),0o700); }
    await assert.rejects(testLaunch(()=>verifyDiagnosticSource('invalid','invalid')));
    await rm(join(root,'test-results/global'),{recursive:true});
    await symlink(root,join(root,'test-results/global'));
    await assert.rejects(testLaunch(prepare));
    assert.equal(launched,0);
  } finally { await rm(root,{recursive:true}); }

  const mount={kind:'mount',target:'dialog',category:'indicators',id:2,backdrop:1};
  const visible={...mount,visible:true};
  const summarize=(hit,owner,dialogs,history)=>modalSummary({snapshot:{hit,category:owner,dialogs},history},true);
  const obstructed=summarize('backdrop','indicators',[visible],[mount]);
  assert.equal(obstructed.owner,'indicators');
  assert.equal(obstructed.dialogs[0].visible,true);
  const removed={...mount,kind:'unmount'};
  const lingering=summarize('backdrop',null,[{target:'backdrop',id:1,visible:true}],[mount,removed]);
  assert.equal(lingering.owner,'unknown');
  assert.equal(lingering.history.at(-1).kind,'unmount');
  assert.equal(lingering.dialogs[0].id,1);
  const reopened=summarize('dialog','search',[{...visible,category:'search',id:4,backdrop:3}],[mount,removed,{...mount,category:'search',id:4,backdrop:3}]);
  assert.equal(reopened.owner,'search');
  assert.notEqual(reopened.history[0].id,reopened.dialogs[0].id);
  assert.equal(summarize('header',null,[],[mount,removed]).hit,'header');
  assert.equal(modalSummary(null,true).observed,false);
  const secret='private fixture text';
  const unsafe={kind:secret,target:secret,id:secret,category:secret,visible:secret,pane:secret,ms:1e20,raw:secret};
  const sanitized=summarize(secret,secret,Array(200).fill(unsafe),Array(200).fill(unsafe));
  assert.equal(sanitized.dialogs.length,8); assert.equal(sanitized.history.length,32);
  assert.ok(!JSON.stringify(sanitized).includes(secret) && JSON.stringify(sanitized).length<6500);

  const primary=Error('original assertion'), closeError=Error('controlled close failure');
  const broken={close:async()=>{throw closeError;}};
  await assert.rejects(async()=>{try {throw primary;} finally {await closeAfterDiagnostic(broken,primary);}},e=>e===primary);
  await assert.rejects(closeAfterDiagnostic(broken,null),e=>e===closeError);

  const owner={pid:110,window:2}, renderer={clicked:true,sawPending:true,pending:false};
  const cancelled={...owner,enterCalls:1,exitCalls:0,entries:0,leaves:0,elapsed:10004,full:false,native:{beginnings:1,failures:1,failureMs:159}};
  const outcome=raw=>fullscreenSummary(raw,renderer,owner,'enter').outcome;
  assert.equal(outcome(cancelled),'appkit-entry-cancelled');
  assert.equal(fullscreenSummary(cancelled,{...renderer,clicked:false},owner,'enter').outcome,'unknown');
  assert.equal(fullscreenSummary(cancelled,{...renderer,sawPending:false},owner,'enter').outcome,'unknown');
  for (const change of [{pid:111},{window:1},{enterCalls:2},{exitCalls:1},{entries:1},{native:null},
    {native:{...cancelled.native,beginnings:2}},{native:{...cancelled.native,failures:2}},
    {native:{...cancelled.native,failureMs:20000}},{native:{beginnings:1,failures:0}}])
    assert.equal(outcome({...cancelled,...change}),'unknown');
  assert.equal(outcome(null),'unknown');
  assert.equal(fullscreenSummary(cancelled,renderer,owner,'setup').outcome,'unknown');
  assert.equal(fullscreenSummary(null,renderer,owner,'enter').pending,false);
  assert.equal(outcome({...cancelled,full:true,entries:1,native:null}),'entered');
  assert.equal(fullscreenSummary({...cancelled,pid:9},null,owner,'enter').callsEnter,null);
  assert.ok(!JSON.stringify(fullscreenSummary({...cancelled,env:secret},{clicked:secret},owner,secret)).includes(secret));

  const w=new EventEmitter(), calls=[];
  Object.assign(w,{id:3,isFullScreen:()=>false,isVisible:()=>true,isFocused:()=>true,setFullScreen(target){calls.push(target);return 42;}});
  const original=w.setFullScreen;
  observeFullscreen({BrowserWindow:{getAllWindows:()=>[w]}},null);
  assert.deepEqual(calls,[]);
  assert.equal(w.setFullScreen(true),42);
  w.emit('enter-full-screen');w.setFullScreen(false);w.emit('leave-full-screen');
  const sample=globalThis.__gmtReadFullscreenFailure();
  assert.deepEqual([sample.enterCalls,sample.exitCalls,sample.entries,sample.leaves],[1,1,1,1]);
  w.emit('closed');
  assert.equal(w.setFullScreen,original);assert.equal(w.listenerCount('enter-full-screen'),0);
  assert.deepEqual(calls,[true,false]);assert.equal(globalThis.__gmtReadFullscreenFailure,undefined);
  console.log('PASS Global modal history/snapshot, Trend ownership/transition, bounded privacy, call-through and launcher preflight regressions');
}
