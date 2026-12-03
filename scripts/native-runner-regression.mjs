import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { boundedNativeOperation, releaseNativeMarker } from './native-cleanup.mjs';
import { nativeFailureReporter } from './native-failure-report.mjs';
import { matchesOwnedProcess, persistNativeResult, runNativeScript } from './native-script-runner.mjs';

const root = await mkdtemp(join(tmpdir(), 'gmt-runner-regression-'));
const scripts = join(root, 'scripts');
await mkdir(scripts);
const fixture = join(scripts, 'runner-fixture.mjs');
const library = new URL('./native-script-runner.mjs', import.meta.url).href;
const cleanupLibrary = new URL('./native-cleanup.mjs', import.meta.url).href;
await writeFile(fixture, `
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nativeCheckpoint, releaseNativeMarker } from ${JSON.stringify(cleanupLibrary)};
const mode=process.env.GMT_RUNNER_CASE;
const root=process.env.GMT_NATIVE_SESSION_ROOT;
if (mode==='nonzero') {
  console.log('PASS partial assertions');
  process.exitCode=7;
} else if (mode==='electron') {
  console.log('PASS before cleanup');
  nativeCheckpoint('cleanup-start',{id:'fixture'});
  setInterval(()=>{},1000);
} else if (mode==='ambiguous') {
  const profile=join(root,'profile');
  const record={id:'fixture',profile,lock:join(profile,'.imt-test-owner.json'),executable:join(root,'mismatched')};
  nativeCheckpoint('launch-reserved',record);
  nativeCheckpoint('launch-process',{...record,pid:Number(process.env.GMT_RUNNER_SENTINEL)});
} else if (mode==='profile') {
  console.error('AssertionError [ERR_ASSERTION]: private reporting fixture ' + 'x'.repeat(8000));
  console.error('    at file:///private/fixture/scripts/runner-fixture.mjs:22:8');
  const profile=join(root,'profile');
  mkdirSync(profile);
  const lock=join(profile,'.imt-test-owner.json'), lease=join(root,'disposable-lease.json');
  writeFileSync(lock,JSON.stringify({token:'replacement',pid:process.pid}));
  writeFileSync(lease,JSON.stringify({token:'lease',owner:process.pid}));
  nativeCheckpoint('launch-reserved',{id:'fixture',profile,lock,lease,executable:process.execPath});
  try { await releaseNativeMarker(lock,'ours',process.pid); } catch(error) {
    nativeCheckpoint('cleanup-error',{id:'fixture',detail:error.message});
  }
  console.log('PASS before profile verification');
} else if (mode!=='healthy') {
  const child=spawn(mode==='backend'?process.env.GMT_RUNNER_PYTHON:process.execPath,
     mode==='backend'?['-c','import signal,time; signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(120)']
       :['-e','process.on("SIGTERM",()=>{});setInterval(()=>{},1000)'],
     {detached:mode==='reparented',stdio:mode==='stdio'?['ignore','inherit','inherit']:'ignore'});
  child.unref();
  await new Promise(resolve=>setTimeout(resolve,550));
  console.log('PASS despite a retained child');
} else {
  console.log('PASS healthy assertions');
  console.error('Healthy stderr closed normally');
}
`);
const sentinel = spawn(process.execPath, ['-e','setInterval(()=>{},1000)'], { detached:true, stdio:'ignore' });
const sentinelExit = once(sentinel, 'exit');
const results = [];
const checks = [
  ['healthy', undefined], ['nonzero','child-nonzero'], ['electron','electron-cleanup-timeout'],
  ['backend','owned-process-still-running'], ['stdio','stdio-still-open'],
  ['helper','owned-process-still-running'], ['profile','profile-or-electron-cleanup'],
  ['reparented','owned-process-still-running'],
];
try {
  for (const [mode,expected] of [...checks, ['ambiguous','ambiguous-process-ownership']]) {
    const events=[];
    const reports=[];
    const originalError=console.error;
    console.error=line=>{
      assert.ok(line.startsWith('GMT native failure ') && line.length<1024);
      assert.doesNotMatch(line,/private|GMT_RUNNER_|\n/);
      reports.push(JSON.parse(line.slice('GMT native failure '.length)));
    };
    let result;
    try {
      result=await runNativeScript('runner-fixture.mjs', {
        cwd:root, mark:row=>events.push(row), deadline:Date.now()+14000, forward:false,
        env:{...process.env,GMT_RUNNER_CASE:mode,GMT_RUNNER_SENTINEL:String(sentinel.pid),GMT_RUNNER_PYTHON:join(process.cwd(),'backend/.venv/bin/python')},
        closeMs:250, stdioMs:550, descendantMs:550, graceMs:250, budgetMs:10000,
      });
    } finally {
      console.error=originalError;
    }
    const saved=join(root,'fixture-result.json');
    await persistNativeResult(saved,result);
    const persisted=JSON.parse(await readFile(saved,'utf8'));
    if (expected) {
      const [before,final]=reports;
      assert.deepEqual(reports.map(r=>r.phase),['before-cleanup','final']);
      assert.deepEqual(final,persisted.failure_report);
      const checkpoint=events.find(row=>row.event==='failure-before-cleanup');
      assert.equal(before.failure.kind,checkpoint.failure.kind);
      assert.equal(before.remaining_owned,checkpoint.survivors.length);
      assert.equal(before.cleanup_outcome,'pending');
      assert.equal(before.forced_cleanup,false);
      assert.equal(final.failure.kind,expected);
      assert.equal(final.acceptance,'FAIL');
      assert.equal(final.forced_cleanup,persisted.forcedCleanup);
      assert.equal(final.remaining_owned,persisted.remaining_owned.length);
      assert.equal(final.elapsed_ms,persisted.elapsed_ms);
      assert.equal(final.child_exit_code,persisted.childExit?.code??null);
      assert.equal(final.signal,persisted.childExit?.signal??null);
      assert.deepEqual(final.stdout,persisted.pipes.stdout);
      assert.deepEqual(final.stderr,persisted.pipes.stderr);
      assert.equal(final.cleanup_outcome,mode==='ambiguous'?'unverified':'no-owned-processes-remain');
      if(mode==='ambiguous') assert.ok(final.ambiguous_processes>0);
      if(mode==='stdio') assert.equal(before.stdout.close,false);
      if(mode==='helper') assert.ok(before.remaining_owned>0);
      if(mode==='profile') {
        assert.equal(final.assertion,'assertion');
        assert.deepEqual(final.assertion_location,{line:22,column:8});
        assert.equal(final.cleanup_error,'session-marker-replaced');
      }
      if(['backend','stdio'].includes(mode)) console.log('Expected fixture report '+JSON.stringify(final));
    } else {
      assert.deepEqual(reports,[]);
      assert.equal(persisted.failure_report,undefined);
    }
    assert.equal(result.failure?.kind,expected,JSON.stringify(events));
    assert.equal(result.exit_code,mode==='nonzero'?7:expected?1:0);
    assert.deepEqual(result.remaining_owned,[]);
    if(mode!=='ambiguous') assert.deepEqual(result.ambiguous_processes,[]);
    assert.ok(sentinel.exitCode===null && sentinel.signalCode===null);
    process.kill(sentinel.pid,0);
    const diagnostic=events.findIndex(row=>row.event==='failure-before-cleanup');
    const signals=events.filter(row=>row.event==='owned-signal');
    assert.ok(!signals.some(row=>row.process.pid===sentinel.pid));
    if (['electron','backend','stdio','helper','reparented'].includes(mode)) {
      assert.ok(result.forcedCleanup && signals.length);
      assert.ok(diagnostic>=0 && events.indexOf(signals[0])>diagnostic);
    } else {
      assert.equal(result.forcedCleanup,false);
      assert.equal(signals.length,0);
    }
    if (mode==='backend' || mode==='helper' || mode==='reparented') {
      assert.equal(result.childExit.code,0);
      assert.equal(result.childClose.code,0);
      assert.ok(signals.some(row=>row.process.parent===1));
    }
    if (mode==='stdio') {
      assert.ok(events.findIndex(row=>row.event==='child-exit')<diagnostic);
      assert.ok(events.findIndex(row=>row.event==='child-close')>diagnostic);
    }
    if (mode==='healthy') {
      assert.deepEqual(result.pipes,{stdout:{end:true,close:true},stderr:{end:true,close:true}});
    }
    if (mode==='nonzero') assert.equal(result.childExit.code,7);
    if (mode==='profile') {
      const path=join(result.sessionRoot,'profile','.imt-test-owner.json');
      assert.equal(JSON.parse(await readFile(path,'utf8')).token,'replacement');
      await lstat(join(result.sessionRoot,'disposable-lease.json'));
    }
    if(mode!=='ambiguous') results.push({case:mode,class:result.failure?.kind??'normal',exit:result.childExit,close:result.childClose,
      signals,force:result.forcedCleanup,remaining:result.remaining_owned.length});
    await rm(result.sessionRoot,{recursive:true,force:true});
  }

  const original={pid:101,start:'old',group:10,executable:'/tmp/test',state:'S'};
  const members=new Set([101]);
  assert.ok(matchesOwnedProcess(original,{...original,parent:1},members));
  assert.ok(!matchesOwnedProcess(original,{...original,start:'new'},members));
  assert.ok(!matchesOwnedProcess(original,{...original,group:11},members));
  assert.ok(!matchesOwnedProcess(original,{...original,executable:'/tmp/other'},members));
  assert.ok(!matchesOwnedProcess(original,original,new Set()));
  const installed={...original,executable:'/Applications/GLOBAL MARKET TERMINAL.app/Contents/MacOS/GLOBAL MARKET TERMINAL'};
  assert.ok(!matchesOwnedProcess(installed,installed,members));
  results.push({case:'pid-reuse-or-ambiguity',signals:[]});

  const published=join(root,'results.json');
  const old={complete:false,results:[{script:'a',exit_code:0}]};
  const next={complete:true,results:[...old.results,{script:'b',exit_code:0}]};
  await persistNativeResult(published,old);
  const childScript=join(root,'interrupt-writer.mjs');
  await writeFile(childScript,`
import {persistNativeResult} from ${JSON.stringify(library)};
await persistNativeResult(process.argv[2],JSON.parse(process.argv[3]),async()=>{
 console.log('pending result flushed');
 setInterval(()=>{},1000);
 await new Promise(()=>{});
});
`);
  const writer=spawn(process.execPath,[childScript,published,JSON.stringify(next)],{stdio:['ignore','pipe','pipe']});
  const writerExit=once(writer,'exit');
  try {
    const [data]=await boundedNativeOperation('Interrupted writer synchronization',()=>once(writer.stdout,'data'),4000);
    assert.match(data.toString(),/pending result flushed/);
    assert.ok(writer.kill('SIGKILL'));
    assert.deepEqual(await boundedNativeOperation('Interrupted writer exit',()=>writerExit,4000),[null,'SIGKILL']);
    assert.deepEqual(JSON.parse(await readFile(published,'utf8')),old);
  } finally {
    if(writer.exitCode===null&&writer.signalCode===null) {
      writer.kill('SIGKILL');
      await boundedNativeOperation('Owned writer cleanup',()=>writerExit,4000);
    }
  }
  await persistNativeResult(published,next);
  assert.deepEqual(JSON.parse(await readFile(published,'utf8')),next);
  results.push({case:'atomic-interruption',oldResultPreserved:true,newResultPublished:true});
} finally {
  if(sentinel.exitCode===null && sentinel.signalCode===null)sentinel.kill('SIGTERM');
  await boundedNativeOperation('Sentinel cleanup by its test owner',()=>sentinelExit,4000);
  await rm(root,{recursive:true,force:true});
}
const sparse=nativeFailureReporter('runner-fixture.mjs',()=>{throw Error('closed sink');}).emit('final',{});
assert.deepEqual(sparse.failure,{kind:null});
for(const key of ['operation','last_completed_checkpoint','elapsed_ms','signal','child_exit_code','stdout','stderr','forced_cleanup','remaining_owned']) {
  assert.equal(sparse[key],null);
}
assert.equal(sparse.cleanup_outcome,'unverified');
console.log('PASS native failure reporting: journal agreement, ambiguity, incomplete fields, bounded output and closed sink');
assert.equal(results.length,10);
console.log('PASS native runner regression cases 10/10 '+JSON.stringify({results,unrelatedSentinelProtected:true}));
