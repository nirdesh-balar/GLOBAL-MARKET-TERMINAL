import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {chmod,mkdtemp,realpath,rm,stat,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {closeAfterDiagnostic} from './native-ui-failure-evidence.mjs';
import {modalSummary,fullscreenSummary} from './ui-diagnostic-summary.mjs';
import {prepareDiagnosticOutput,verifyDiagnosticSource} from './native-diagnostic-setup.mjs';
import {observeFullscreen} from './fullscreen-failure-evidence.mjs';

import {exerciseEntry,entryClassification} from './native-entry-recovery.mjs';

async function recoveryRegressions() {
  const original=Object.assign(Error('native entry assertion'),{matcherResult:{
    name:'toBe',pass:false,message:'Expected: true\nReceived: false\nTimeout 15000ms exceeded while waiting on the predicate',
  }});
  const settled={matchedCancellation:true,cancelObserved:true,oneWindow:true,clicks:1,pending:false,
    controllerFull:false,nativeFull:false,windowValid:true,actionable:true,healthy:true,used:false,remaining:40000};
  async function trial({firstFails=true,secondFails=false,state=settled,persist=true}={}) {
    const clicks=[],attempts=[],events=[];
    let saved,thrown;
    try {
      await exerciseEntry({
        click:async second=>clicks.push(second),
        assertEntered:async(second=false)=>{
          attempts.push(second);
          if (second && secondFails) throw Error('second');
          if (!second && firstFails) throw original;
        },
        saveOriginal:async error=>{if (!persist) throw Error('disk full');saved=error;},
        inspect:async()=>state,claim:()=>true,emit:event=>events.push('GMT native entry '+event),
      });
    } catch (error) { thrown=error; }
    assert.deepEqual(attempts,clicks);
    const output=events.join('\n');
    return {clicks,saved,thrown,classify:(passed,finished=true)=>entryClassification(output+(finished?'\nGMT native entry transitions-verified':''),passed)};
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

export async function uiDiagnosticRegressions() {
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
