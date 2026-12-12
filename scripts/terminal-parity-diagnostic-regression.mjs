// Invoked by the existing mandatory native runner regression script.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mock } from 'node:test';
import { tmpdir } from 'node:os';
import { nativeFailureReporter, warmRestoreRecord } from './native-failure-report.mjs';
import { runNativeScript } from './native-script-runner.mjs';
import { closeAfterDiagnostic } from './native-ui-failure-evidence.mjs';
import { reportTerminalFailure } from './terminal-ui-evidence.mjs';
import { pythonExecutable } from './platform-paths.mjs';

export async function terminalParityDiagnostics() {
  const secret = 'private-fixture-value'.repeat(500);
  const creations = [1,1,1,1,1,1,1];
  for (const totalMs of [1999,1999.999,2000,2000.001]) {
    const report = nativeFailureReporter('terminal-ui.mjs', () => {});
    const mark = record => report.stderr('GMT terminal ' + record);
    mark('responsive-layout');
    const expected = warmRestoreRecord(totalMs,1900,0,creations);
    mark(expected);
    mark(warmRestoreRecord(42,40,9,creations)); // Do not replace a captured sample.
    const sample = report.emit('final',{}).terminal.warmRestore;
    assert.deepEqual(sample,{totalUs:Math.floor(totalMs*1000),readyUs:1900000,
      frameWaitUs:Math.floor(totalMs*1000)-1900000,providerDelta:0,restoredCreations:creations});
    assert.equal(sample.totalUs < 2000000,totalMs < 2000);
  }
  for (const invalid of ['warm-us 1 2 0 1,1,1,1,1,1,1','warm-us -1 0 0 1,1,1,1,1,1,1',
    'warm-us 1000000000 0 0 1,1,1,1,1,1,1','warm-us 2000 0 0 1,1','warm-us 2000 0 Infinity 1,1,1,1,1,1,1',
    'warm-us 2000 0 0 1,1,1,1,1,1,1 '+secret,'warm-us 2000 0 0 1,1,1,1,1,1,1 private-fixture']) {
    const report = nativeFailureReporter('terminal-ui.mjs', () => {});
    report.stderr('GMT terminal responsive-layout');
    report.stderr('GMT terminal '+invalid);
    assert.equal(report.emit('final',{}).terminal.warmRestore,undefined);
  }
  const partial = nativeFailureReporter('terminal-ui.mjs', () => {});
  partial.stderr('GMT terminal responsive-layout');
  partial.stderr('GMT terminal '+warmRestoreRecord(2010,1980,undefined,[2,undefined,1,1,1,1,1]));
  assert.deepEqual(partial.emit('final',{}).terminal.warmRestore,{totalUs:2010000,readyUs:1980000,
    frameWaitUs:30000,providerDelta:null,restoredCreations:[2,null,1,1,1,1,1]});
  const original = Object.assign(new Error(secret), {code:'ERR_ASSERTION', operator:'strictEqual',
    stack:'AssertionError\n    at file:///tmp/fixture/scripts/terminal-ui.mjs:42:19'});
  for (const unavailable of [[], ['screenshot'], ['chartCount'], null]) {
    const lines = [];
    const report = nativeFailureReporter('terminal-ui.mjs', line => lines.push(line));
    const mark = value => report.stderr('GMT terminal ' + value);
    mark('window-available');
    mark(secret);
    const capture = async () => {
      if (!unavailable) throw Error(secret);
      return {unavailable};
    };
    await assert.rejects(reportTerminalFailure(original, {}, capture, mark), error => error === original);
    mark('replay'); // A later marker cannot replace the last phase before failure.
    await closeAfterDiagnostic({close:async () => { throw Error(secret); }}, original);
    const result = report.emit('final', {failure:{kind:'child-nonzero'}});
    assert.equal(result.terminal.phase, 'window-available');
    assert.deepEqual(result.terminal.primary, {category:'AssertionError',detail:'strictEqual'});
    assert.deepEqual(result.assertion_location, {line:42,column:19});
    assert.deepEqual(result.terminal.collection, {
      screenshot:unavailable ? unavailable.includes('screenshot') ? 'failed' : 'ok' : 'unavailable',
      inspection:unavailable ? unavailable.includes('chartCount') ? 'failed' : 'ok' : 'unavailable',
    });
    assert.equal(lines.length, 1);
    assert.ok(Buffer.byteLength(lines[0]) < 8192 && !lines[0].includes('private-fixture'));
  }

  const root = await mkdtemp(join(tmpdir(), 'gmt-parity-diagnostic-'));
  const module = new URL('./drawing-parity-evidence.mjs', import.meta.url).href;
  try {
    await mkdir(join(root,'scripts'));
    for (const [name, program, status, signal, spawnError] of [
      ['success','print(7)',0,null,null], ['nonzero','raise SystemExit(7)',7,null,null],
      ['missing','',null,null,'ENOENT'],
      ['signal','import os,signal;os.kill(os.getpid(),signal.SIGTERM)',null,'SIGTERM',null],
      ['outer-timeout','import time;time.sleep(60)',null,null,null],
    ]) {
      const script = 'drawing-stage4-math.mjs';
      const exe = name === 'missing' ? join(root, 'missing-python') : pythonExecutable;
      await writeFile(join(root,'scripts',script), `
import assert from 'node:assert/strict';
import {pythonMilestone,runParityPython} from ${JSON.stringify(module)};
process.on('SIGTERM',()=>{}); // Let the synchronous call return its real status after the fixture child is signalled.
const result=runParityPython(${JSON.stringify(exe)},pythonMilestone+"milestone(b'import-complete')\\n"+${JSON.stringify(program)},'');
assert.equal(result.status,0);
`);
      const row = await runNativeScript(script, {cwd:root,mark:()=>{},forward:false,budgetMs:name === 'outer-timeout' ? 1800 : 6000});
      const lines = row.output.split('\n').filter(l=>l.startsWith('GMT drawing parity '));
      assert.ok(lines.length <= 3 && lines.every(l=>Buffer.byteLength(l) <= 160));
      assert.equal(lines[0], 'GMT drawing parity invocation-started');
      if (name === 'success') {
        assert.equal(row.exit_code, 0);
        assert.match(lines.at(-1), /^GMT drawing parity returned 0 - - \d+$/);
      } else {
        const r = row.failure_report;
        assert.ok(Buffer.byteLength(JSON.stringify(r)) < 4096);
        assert.equal(r.failure.kind, name === 'outer-timeout' ? 'script-execution-timeout' : 'child-nonzero');
        assert.equal(r.parity.phase, name === 'missing' ? 'invocation-started' : 'import-complete');
        if (name === 'outer-timeout') {
          assert.ok(row.forcedCleanup);
          assert.match(row.output,/null !== 0/);
        } else {
          assert.deepEqual([r.parity.subprocess.status,r.parity.subprocess.signal,r.parity.subprocess.spawnError], [status,signal,spawnError]);
          assert.ok(r.parity.subprocess.elapsedMs >= 0);
        }
      }
      assert.equal(row.remaining_owned.length, 0);
      assert.equal(row.ambiguous_processes.length, 0);
      await rm(row.sessionRoot, {recursive:true,force:true});
    }
    // Exercise official-mode routing with and without a warm sample.
    for (const warmFailure of [false,true]) {
      await writeFile(join(root,'scripts','terminal-ui.mjs'), warmFailure ? `
console.log('private-fixture-stdout'); console.error('private-fixture-stderr');
import assert from 'node:assert/strict';
import { warmRestoreRecord } from ${JSON.stringify(new URL('./native-failure-report.mjs',import.meta.url).href)};
import { terminalMark, reportTerminalFailure } from ${JSON.stringify(new URL('./terminal-ui-evidence.mjs',import.meta.url).href)};
terminalMark('responsive-layout'); terminalMark('x'.repeat(10000));
const warmMs=2000;
terminalMark(warmRestoreRecord(warmMs,1980,0,[1,1,1,1,1,1,1]));
try { assert.ok(warmMs<2000); } catch (error) {
  await reportTerminalFailure(error,{},async()=>{throw Error('private-fixture-capture');});
}
` : `
console.log('private-fixture-stdout'); console.error('private-fixture-stderr');
console.error('GMT terminal initial-ready'); console.error('GMT terminal ' + 'x'.repeat(10000));
console.error('GMT terminal failure AssertionError strictEqual 42 19');
process.exitCode=1;
`);
      const forwarded = [];
      const sink = chunk => { forwarded.push(String(chunk)); return true; };
      const stdout = mock.method(process.stdout,'write',sink);
      const stderr = mock.method(process.stderr,'write',sink);
      let row;
      try {
        row = await runNativeScript('terminal-ui.mjs', {cwd:root,mark:()=>{},forward:false,budgetMs:6000});
      } finally {
        stderr.mock.restore();
        stdout.mock.restore();
      }
      assert.ok(forwarded.some(line => line.includes('GMT native failure ')));
      if (warmFailure) {
        const reports = forwarded.filter(line=>line.startsWith('GMT native failure ')).map(line=>JSON.parse(line.slice('GMT native failure '.length)));
        assert.deepEqual(reports.map(report=>report.phase),['before-cleanup','final']);
        for (const report of reports) {
          assert.deepEqual(report.terminal.warmRestore,{totalUs:2000000,readyUs:1980000,frameWaitUs:20000,
            providerDelta:0,restoredCreations:creations});
          assert.equal(report.failure.kind,'child-nonzero');
          assert.equal(report.terminal.primary.category,'AssertionError');
          assert.ok(report.assertion_location.line>0);
          assert.deepEqual(report.terminal.collection,{screenshot:'unavailable',inspection:'unavailable'});
        }
      } else {
        assert.equal(row.failure_report.terminal.warmRestore,undefined);
      }
      assert.equal(row.exit_code,1);
      assert.equal(row.forcedCleanup,false);
      assert.equal(row.failure_report.cleanup_outcome,'no-owned-processes-remain');
      assert.ok(forwarded.every(line => !line.includes('private-fixture') && Buffer.byteLength(line) < 8192));
      assert.equal(row.remaining_owned.length,0);
      assert.equal(row.ambiguous_processes.length,0);
      await rm(row.sessionRoot,{recursive:true,force:true});
      assert.match(row.output,/private-fixture-stdout/);
      assert.equal(row.failure_report.terminal.phase,warmFailure ? 'responsive-layout' : 'initial-ready');
      assert.ok(!JSON.stringify(row.failure_report).includes('private-fixture'));
    }
    console.log('PASS terminal failure privacy, primary error, phase, location, collection and cleanup; Python success, exit, spawn, signal and outer timeout');
  } finally {
    await rm(root,{recursive:true,force:true});
  }
}
