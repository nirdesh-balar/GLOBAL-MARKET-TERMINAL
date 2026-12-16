import { terminalParityDiagnostics } from './terminal-parity-diagnostic-regression.mjs';
import {uiDiagnosticRegressions} from './ui-diagnostic-regressions.mjs';
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {createNativeCleanup, startNativeShutdownObservation} from './isolated-electron.mjs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { bopHistorySummary, reportBopFailure, startHistoryProbe } from './bop-history-evidence.mjs';
import { channel } from 'node:diagnostics_channel';
import { captureFailure } from './native-ui-failure-evidence.mjs';
import { officialEvidence, suiteSelection } from './verify-macos.mjs';
import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { setTimeout as sleep } from 'node:timers/promises';
import { boundedNativeOperation, releaseNativeMarker } from './native-cleanup.mjs';
import { nativeFailureReporter } from './native-failure-report.mjs';
import { matchesOwnedProcess, persistNativeResult, runNativeScript } from './native-script-runner.mjs';

import yaml from 'js-yaml';
import {expectedLaunches, inventories} from './acceptance-inventory.mjs';
import {requirePartitionEnvironment, verifiedReceipt, verifyAggregate} from './ci-acceptance.mjs';

async function cleanupPhaseRegressions(root) {
  const prefix = 'GMT cleanup phases ';
  const previousSession = process.env.GMT_NATIVE_SESSION;
  process.env.GMT_NATIVE_SESSION = 'phase-fixture';
  const lines = [];
  const collect = line => {
    if (typeof line === 'string' && (line.startsWith(prefix) || line.startsWith('GMT native lifecycle '))) lines.push(line);
  };
  const sink = mock.method(console, 'error', collect);
  const turn = () => new Promise(resolve => setImmediate(resolve));
  const noop = () => {};
  function trial(overrides = {}, id = randomUUID()) {
    lines.length = 0;
    const calls = [];
    const operations = {};
    for (const [name, operation] of Object.entries({playwright:noop, lease:null, marker:noop, closedLog:noop, ...overrides})) {
      operations[name] = operation && (() => { calls.push(name); return operation(); });
    }
    return {id, calls, close:createNativeCleanup({id}, () => operations)};
  }
  function snapshot(id, outcome, states) {
    const diagnostics = lines.filter(line => line.startsWith(prefix));
    assert.equal(diagnostics.length, 1);
    assert.ok(Buffer.byteLength(diagnostics[0]) + 1 <= 1024);
    const value = JSON.parse(diagnostics[0].slice(prefix.length));
    assert.deepEqual(Object.keys(value).sort(), ['elapsedMs','id','outcome','phases']);
    assert.equal(value.id, id);
    assert.equal(value.outcome, outcome);
    assert.deepEqual(Object.keys(value.phases), ['playwright','lease','marker','closedLog']);
    const phases = Object.values(value.phases);
    assert.deepEqual(phases.map(p => p.state), states);
    let last = 0;
    for (const phase of phases) {
      const started = ['completed','failed','started'].includes(phase.state);
      assert.equal(Object.hasOwn(phase,'startMs'), started);
      assert.equal(Object.hasOwn(phase,'endMs'), started && phase.state !== 'started');
      for (const time of [phase.startMs, phase.endMs].filter(t => t !== undefined)) {
        assert.ok(time >= last && time <= value.elapsedMs);
        last = time;
      }
    }
    return diagnostics[0];
  }
  const marker = join(root, 'phase-owner.json');
  const release = () => releaseNativeMarker(marker, 'original', process.pid);
  try {
    for (const hasLease of [false,true]) {
      const t = trial({lease:hasLease && noop});
      const closing = t.close();
      assert.equal(t.close(), closing);
      await closing;
      snapshot(t.id,'success',['completed',hasLease?'completed':'not-applicable','completed','completed']);
      assert.deepEqual(t.calls,hasLease?['playwright','lease','marker','closedLog']:['playwright','marker','closedLog']);
    }

    // Advance only the original deadline timer. Real phase timestamps retain their own monotonic clock.
    mock.timers.enable({apis:['setTimeout']});
    for (const blocked of ['playwright','marker','closedLog']) {
      const gate = Promise.withResolvers();
      const t = trial({
        playwright: blocked === 'playwright' ? () => gate.promise : () => mock.timers.tick(12000),
        [blocked]: () => gate.promise,
      });
      const closing = t.close();
      await turn();
      assert.equal(t.calls.at(-1), blocked);
      const remaining = blocked === 'playwright' ? 20000 : 8000;
      mock.timers.tick(remaining - 1);
      await turn();
      assert.deepEqual(lines, ['GMT native lifecycle ' + JSON.stringify({event:'cleanup-start',id:t.id})]);
      mock.timers.tick(1);
      const error = await closing.catch(e => e);
      assert.equal(error.message, 'Electron and profile cleanup exceeded 20000 ms');
      const states = ['playwright','lease','marker','closedLog'].map(name =>
        name === blocked ? 'started' : name === 'lease' ? 'not-applicable' : t.calls.includes(name) ? 'completed' : 'not-started');
      snapshot(t.id,'failure',states);
      const atFailure = [...lines];
      gate.resolve();
      await turn();
      assert.equal(t.close(), closing);
      assert.equal(await t.close().catch(e => e), error);
      assert.deepEqual(t.calls, ['playwright','marker','closedLog']);
      assert.deepEqual(lines, atFailure);
    }
    mock.timers.reset();

    const original = Error('private fixture error');
    const reject = () => { throw original; };
    const closeFailure = trial({playwright:reject, lease:noop});
    await assert.rejects(closeFailure.close(), e => e instanceof AggregateError && e.errors[0] === original);
    snapshot(closeFailure.id,'failure',['failed','not-started','not-started','not-started']);
    assert.deepEqual(closeFailure.calls,['playwright']);

    const replaced = JSON.stringify({token:'replacement',pid:process.pid});
    await writeFile(marker,replaced);
    const invalid = trial({marker:release});
    await assert.rejects(invalid.close(), e => e.errors[0].message.includes('marker was replaced'));
    snapshot(invalid.id,'failure',['completed','not-applicable','failed','not-started']);
    assert.equal(await readFile(marker,'utf8'),replaced);

    await writeFile(marker,JSON.stringify({token:'original',pid:process.pid}));
    const leaseFailure = trial({lease:reject,marker:release});
    await assert.rejects(leaseFailure.close(), e => e.errors[0] === original);
    snapshot(leaseFailure.id,'failure',['completed','failed','completed','not-started']);
    await assert.rejects(lstat(marker),{code:'ENOENT'});

    const oversized = trial({}, 'x'.repeat(1024));
    await oversized.close();
    assert.equal(lines.filter(line => line.startsWith(prefix)).length,0);
    const stringify = JSON.stringify;
    const serialization = mock.method(JSON, 'stringify', (value, ...args) => {
      if (value?.phases) throw Error('diagnostic serialization unavailable');
      return stringify(value, ...args);
    });
    try {
      await trial().close();
      await assert.rejects(trial({closedLog:reject}).close(), e => e === original);
    } finally {
      serialization.mock.restore();
    }
    sink.mock.mockImplementation(line => {
      if (line.startsWith(prefix)) throw Error('diagnostic sink unavailable');
      collect(line);
    });
    await trial().close();
    await assert.rejects(trial({closedLog:reject}).close(), e => e === original);
    assert.ok(lines.some(line => line.includes('cleanup-error')));
  } finally {
    mock.timers.reset();
    sink.mock.restore();
    if (previousSession === undefined) delete process.env.GMT_NATIVE_SESSION;
    else process.env.GMT_NATIVE_SESSION = previousSession;
  }
  console.log('PASS bounded cleanup phase reporting, shared deadline, late completion, marker ownership and sink failure');
}

async function shutdownRegressions(root) {
  const previous = process.env.GMT_NATIVE_SESSION;
  process.env.GMT_NATIVE_SESSION = 'shutdown-fixture';
  const prefix = 'GMT shutdown lifecycle ';
  const lines = [];
  const sink = mock.method(console, 'error', line => lines.push(line));
  const original = Error('private-fixture-value');
  const turn = () => new Promise(resolve => setImmediate(resolve));
  const marker = join(root, 'shutdown-owner.json');

  function trial(playwright, release = () => {}) {
    lines.length = 0;
    const child = new EventEmitter();
    const context = new EventEmitter();
    const page = new EventEmitter();
    const electron = Object.assign(new EventEmitter(), {
      process: () => child, context: () => context, windows: () => [page],
    });
    const id = randomUUID();
    const close = createNativeCleanup({id, profile:marker}, () => ({
      electron, playwright, marker:release, closedLog:() => {},
    }));
    function detached() {
      for (const target of [child, context, page, electron]) assert.deepEqual(target.eventNames(), []);
    }
    function snapshot() {
      detached();
      const records = lines.filter(line => line.startsWith(prefix));
      assert.equal(records.length, 1);
      assert.ok(Buffer.byteLength(records[0]) + 1 <= 1024);
      assert.ok(!records[0].includes(marker) && !records[0].includes(original.message));
      const value = JSON.parse(records[0].slice(prefix.length));
      const phases = JSON.parse(lines.find(line => line.startsWith('GMT cleanup phases ')).slice('GMT cleanup phases '.length));
      assert.equal(value.id, id);
      assert.equal(phases.id, id);
      assert.equal(value.invokedMs, phases.phases.playwright.startMs);
      assert.equal(value.settledMs, phases.phases.playwright.endMs ?? null);
      assert.equal(value.state, phases.phases.playwright.state);
      return value;
    }
    return {close, child, context, page, electron, snapshot, detached};
  }
  try {
    const gate = Promise.withResolvers();
    let calls = 0;
    const normal = trial(() => {
      calls++;
      normal.page.emit('close', original);
      normal.context.emit('close');
      return gate.promise;
    });
    const closing = normal.close();
    assert.equal(normal.close(), closing);
    await turn();
    assert.equal(calls, 1);
    assert.ok(!lines.some(line => line.startsWith(prefix)));
    normal.child.emit('exit', 0, null);
    normal.child.emit('close', 0, null);
    normal.electron.emit('close');
    gate.resolve();
    await closing;
    assert.equal(normal.close(), closing);
    const ok = normal.snapshot();
    assert.equal(ok.incomplete, false);
    assert.equal(ok.state, 'completed');
    assert.deepEqual([ok.exit.code, ok.exit.signal, ok.close.code, ok.close.signal], [0,null,0,null]);
    const times = [ok.invokedMs, ...ok.pageCloseMs, ok.contextCloseMs, ok.exit.ms, ok.close.ms, ok.appCloseMs, ok.settledMs];
    assert.ok(times.every((ms, i) => Number.isFinite(ms) && ms >= (times[i-1] ?? 0)));

    mock.timers.enable({apis:['setTimeout']});
    for (const closed of [false, true]) {
      const pending = Promise.withResolvers();
      const t = trial(() => pending.promise);
      const result = t.close();
      await turn();
      t.child.emit('exit', null, 'SIGTERM');
      if (closed) t.child.emit('close', 1, null);
      mock.timers.tick(19999);
      await turn();
      assert.ok(!lines.some(line => line.startsWith(prefix)));
      mock.timers.tick(1);
      await assert.rejects(result, /Electron and profile cleanup exceeded 20000 ms/);
      const timeout = t.snapshot();
      assert.equal(timeout.state, 'started');
      assert.equal(timeout.settledMs, null);
      assert.equal(timeout.exit.signal, 'SIGTERM');
      assert.equal(timeout.exit.code, null);
      if (closed) assert.ok(timeout.close.code === 1 && timeout.close.ms >= timeout.exit.ms);
      else assert.equal(timeout.close, null);
      t.child.emit('close', 0, null);
      pending.resolve();
      await turn();
      assert.equal(t.close(), result);
      assert.deepEqual(t.snapshot(), timeout);
    }
    mock.timers.reset();

    const partial = trial(() => {});
    partial.electron.windows = () => { throw original; };
    await partial.close();
    assert.equal(partial.snapshot().incomplete, true);

    const privateData = trial(() => {
      privateData.child.emit('exit', original.message, original.message);
      throw original;
    });
    privateData.electron.windows = () => Array.from({length:20}, () => new EventEmitter());
    await assert.rejects(privateData.close(), error => error.errors[0] === original);
    const failed = privateData.snapshot();
    assert.equal(failed.state, 'failed');
    assert.equal(failed.incomplete, true);
    assert.equal(failed.pageCloseMs.length, 8);
    assert.deepEqual([failed.exit.code, failed.exit.signal], [null,null]);

    sink.mock.mockImplementation(line => {
      if (line.startsWith(prefix)) throw original;
      lines.push(line);
    });
    const reporting = trial(() => {});
    await reporting.close();
    reporting.detached();
    const rejected = trial(() => Promise.reject(original));
    await assert.rejects(rejected.close(), error => error.errors[0] === original);
    rejected.detached();
    const replacement = JSON.stringify({token:'replacement', pid:process.pid});
    await writeFile(marker, replacement);
    const ownership = trial(() => {}, () => releaseNativeMarker(marker, 'original', process.pid));
    await assert.rejects(ownership.close(), error => error.errors[0].message.includes('marker was replaced'));
    assert.equal(await readFile(marker, 'utf8'), replacement);
    ownership.detached();
  } finally {
    mock.timers.reset();
    sink.mock.restore();
    if (previous === undefined) delete process.env.GMT_NATIVE_SESSION;
    else process.env.GMT_NATIVE_SESSION = previous;
  }
  console.log('PASS shutdown events, delayed exit, close and settlement gaps, late completion, listener disposal, privacy, errors and ownership');
}

async function mainShutdownRegressions(root) {
  const sessionRoot = await realpath(root);
  const profile = join(sessionRoot, 'native-shutdown-fixture');
  await mkdir(profile);
  const env = {
    GMT_NATIVE_SESSION:'main-shutdown-fixture', GMT_NATIVE_SESSION_ROOT:sessionRoot,
    IMT_AUTOMATED_TEST:'1', IMT_E3B_UI:'1', IMT_UI_FIXTURE:'1', IMT_OFFLINE:'1',
  };
  const sessionKeys = ['GMT_NATIVE_SESSION','GMT_NATIVE_SESSION_ROOT'];
  const previous = sessionKeys.map(key => process.env[key]);
  for (const key of sessionKeys) process.env[key] = env[key];
  const prefix = 'GMT native shutdown ';
  const lines = [];
  const collect = line => lines.push(line);
  const sink = mock.method(console, 'error', collect);
  const secret = 'private-native-fixture-value';
  const original = Error(secret);
  const turn = () => new Promise(resolve => setImmediate(resolve));

  function trial(config = {}) {
    lines.length = 0;
    const id = randomUUID();
    const journal = join(sessionRoot, '.gmt-native-shutdown-' + id);
    const native = Object.assign(new EventEmitter(), {
      isPackaged:false, getPath:() => config.actualProfile ?? profile, quit:() => { throw original; },
    });
    const window = new EventEmitter();
    const extraWindows = config.extraWindows ?? [];
    const backend = Object.assign(new ChildProcess(), {
      pid:11, spawnfile:resolve('backend/.venv/bin/python'),
      spawnargs:[resolve('backend/.venv/bin/python'),resolve('backend/tests/fixture_launcher.py')],
    });
    const unrelated = Object.assign(new ChildProcess(), {
      pid:12, spawnfile:backend.spawnfile, spawnargs:[backend.spawnfile, secret],
    });
    const lookalike = {...backend, on:() => { throw original; }};
    const handles = [unrelated, lookalike];
    if (config.backend !== false) handles.push(backend);
    if (config.ambiguous) handles.push(Object.assign(new ChildProcess(), backend, {pid:13}));
    const watchClosed = Promise.withResolvers();
    let watching = false, evaluations = 0, runInstall;
    const mainFs = {
      ...fs,
      writeSync(fd, data) {
        if (config.failWrite?.(data.toString())) throw original;
        return fs.writeSync(fd, data);
      },
      watchFile(...args) {
        const watcher = fs.watchFile(...args);
        watching = true;
        watcher.once('stop', watchClosed.resolve);
        return watcher;
      },
    };
    const runtime = {
      pid:19, env, hrtime:process.hrtime, _getActiveHandles:() => handles,
      getBuiltinModule:name => name === 'node:fs' ? mainFs : process.getBuiltinModule(name),
    };
    const processHandle = Object.assign(new EventEmitter(), {pid:19});
    const context = new EventEmitter();
    const electron = Object.assign(new EventEmitter(), {
      process:() => processHandle, context:() => context, windows:() => [],
      evaluate(fn, options) {
        evaluations++;
        runInstall = () => runInNewContext('(' + fn.toString() + ')(electron, options)', {
          process:runtime, Buffer, options,
          electron:{app:native, BrowserWindow:{getAllWindows:() => [window,...extraWindows]}},
        });
        if (config.install) return config.install(runInstall);
        return Promise.resolve(runInstall());
      },
    });
    const calls = [];
    let finish;
    function start() {
      finish = startNativeShutdownObservation(electron, {id, profile}, config.env ?? env);
    }
    const cleanup = createNativeCleanup({id}, () => ({
      electron, nativeShutdown:finish,
      playwright:() => config.playwright?.(),
      marker:() => { calls.push('marker'); return config.release?.(); },
      closedLog:() => { calls.push('closedLog'); },
    }));
    function summary(outcome) {
      const records = lines.filter(line => line.startsWith(prefix));
      assert.equal(records.length, 1);
      assert.ok(Buffer.byteLength(records[0]) + 1 <= 2048);
      assert.ok(![sessionRoot, secret, backend.spawnfile, env.GMT_NATIVE_SESSION].some(value => records[0].includes(value)));
      const json = line => JSON.parse(line.slice(line.indexOf('{')));
      const value = json(records[0]);
      const phases = json(lines.find(line => line.startsWith('GMT cleanup phases ')));
      const lifecycle = json(lines.find(line => line.startsWith('GMT shutdown lifecycle ')));
      assert.equal(lifecycle.id, id);
      assert.equal(value.id, id);
      assert.equal(value.id, phases.id);
      assert.equal(value.outcome, phases.outcome);
      assert.equal(value.outcome, outcome);
      assert.equal(value.clock, 'electron-main/registration-ms');
      for (const oldPrefix of ['GMT shutdown lifecycle ', 'GMT cleanup phases ']) {
        const old = lines.filter(line => line.startsWith(oldPrefix));
        assert.equal(old.length, 1);
        assert.ok(Buffer.byteLength(old[0]) + 1 <= 1024);
      }
      assert.ok(value.events.every(([,ms]) => Number.isSafeInteger(ms) && ms >= 0));
      return value;
    }
    async function detached({retained = false} = {}) {
      if (watching) await boundedNativeOperation('Fixture observer listener cleanup', () => watchClosed.promise, 4000);
      for (const target of [native, window, electron, processHandle, context, ...extraWindows,
        ...handles.filter(h => h instanceof ChildProcess)]) {
        assert.deepEqual(target.eventNames(), []);
      }
      if (!retained) await assert.rejects(lstat(journal), {code:'ENOENT'});
    }
    return {id, journal, native, window, backend, unrelated, calls, start, cleanup, summary, detached,
      electron, evaluations:() => evaluations, lateInstall:() => runInstall()};
  }

  function emit(t, name) {
    switch (name) {
      case 'prevented': t.native.emit('before-quit', {defaultPrevented:true}); break;
      case 'allowed': t.native.emit('before-quit', {defaultPrevented:false}); break;
      case 'window-close': t.window.emit('close', {defaultPrevented:false}); break;
      case 'window-closed': t.window.emit('closed'); break;
      case 'backend-exit': t.backend.emit('exit', 0, null); break;
      case 'backend-close': t.backend.emit('close', 0, null); break;
      case 'will-quit': t.native.emit('will-quit', {defaultPrevented:secret}); break;
      case 'quit': t.native.emit('quit', {}, 0); break;
    }
  }
  const shape = value => value.events.map(([event,, ...fields]) => [event, ...fields]);
  const all = ['prevented','backend-exit','allowed','window-close','backend-close','window-closed','will-quit','quit'];
  const cases = [
    ['success', all, [
      ['before-quit',true],['backend-exit',0,null],['before-quit',false],['window-close',0,false],
      ['backend-close',0,null],['window-closed',0],['will-quit',null],['quit',0],
    ]],
    ['missing-first-before-quit', all.slice(1), null],
    ['missing-backend-exit', all.filter(event => event !== 'backend-exit'), null],
    ['backend-exit-without-final-quit', all.slice(0, 2), null],
    ['different-order', ['window-close','allowed','prevented','quit','backend-close','backend-exit'], null],
  ];
  try {
    let successEvidence;
    for (const [label, events, expected] of cases) {
      const t = trial({playwright:() => {
        for (const event of events) emit(t, event);
      }});
      const quit = t.native.quit;
      t.start();
      // Event delivery and reporting must work after the inspector disconnects.
      t.electron.evaluate = () => { throw original; };
      t.unrelated.emit('exit', 19, null);
      await t.cleanup();
      assert.equal(t.evaluations(), 1);
      assert.equal(t.native.quit, quit);
      const value = t.summary('success');
      assert.equal(value.capture, 'available');
      assert.equal(value.registration, 'registered');
      assert.deepEqual(value.targets, {windows:1, windowsTruncated:false, backend:'attached'});
      assert.equal(value.truncated, false);
      assert.deepEqual(t.calls, ['marker','closedLog']);
      if (expected) {
        assert.deepEqual(shape(value), expected);
        successEvidence = lines.find(line => line.startsWith(prefix));
      }
      assert.deepEqual(value.events.map(([event]) => event),
        events.map(event => ['prevented','allowed'].includes(event) ? 'before-quit' : event), label);
      await t.detached();
    }

    mock.timers.enable({apis:['setTimeout']});
    let partialEvidence, quitEvidence;
    for (const events of [all.slice(0,2), all]) {
      const pending = Promise.withResolvers();
      const t = trial({playwright:() => pending.promise});
      t.start();
      const closing = t.cleanup();
      await turn();
      for (const event of events) emit(t, event);
      mock.timers.tick(19999);
      await turn();
      assert.ok(!lines.some(line => line.startsWith(prefix)));
      mock.timers.tick(1);
      const error = await closing.catch(value => value);
      assert.equal(error.message, 'Electron and profile cleanup exceeded 20000 ms');
      const value = t.summary('failure');
      const lifecyclePrefix = 'GMT shutdown lifecycle ';
      const lifecycle = JSON.parse(lines.find(line => line.startsWith(lifecyclePrefix)).slice(lifecyclePrefix.length));
      assert.equal(lifecycle.state, 'started');
      assert.equal(lifecycle.settledMs, null);
      assert.deepEqual(t.calls, []);
      assert.deepEqual(value.events.map(([name]) => name), events === all ?
        ['before-quit','backend-exit','before-quit','window-close','backend-close','window-closed','will-quit','quit'] :
        ['before-quit','backend-exit']);
      const evidence = lines.find(line => line.startsWith(prefix));
      const cleanupError = lines.findIndex(line => line.startsWith('GMT native lifecycle ') && line.includes('cleanup-error'));
      assert.ok(cleanupError > lines.indexOf(evidence));
      if (events === all) quitEvidence = evidence;
      else partialEvidence = evidence;
      const atTimeout = [...lines];
      for (const event of all) emit(t, event);
      pending.resolve();
      await turn();
      assert.deepEqual(lines, atTimeout);
      assert.equal(await t.cleanup().catch(value => value), error);
      await assert.rejects(lstat(t.journal), {code:'ENOENT'});
      mock.timers.reset();
      await t.detached();
      mock.timers.enable({apis:['setTimeout']});
    }
    mock.timers.reset();

    for (const config of [
      {install:() => Promise.reject(original)}, {install:() => { throw original; }},
      {actualProfile:join(sessionRoot,'different-profile')},
      {failWrite:line => line.includes('"registered"')},
    ]) {
      const t = trial(config);
      t.start();
      await t.cleanup();
      const value = t.summary('success');
      assert.equal(value.registration, 'failed');
      assert.equal(value.capture, 'missing');
      await t.detached();
    }

    for (const patch of [{IMT_OFFLINE:'0'}, {IMT_UI_FIXTURE:'0'}, {IMT_E3B_UI:'0'},
      {GMT_NATIVE_SESSION:secret}, {GMT_NATIVE_SESSION_ROOT:profile}]) {
      const notEligible = trial({env:{...env,...patch}});
      notEligible.start();
      await notEligible.cleanup();
      assert.equal(notEligible.evaluations(), 0);
      assert.ok(!lines.some(line => line.startsWith(prefix)));
      await notEligible.detached();
    }

    const delayed = Promise.withResolvers();
    const lateRegistration = trial({install:() => delayed.promise});
    lateRegistration.start();
    await lateRegistration.cleanup();
    assert.equal(lateRegistration.summary('success').registration, 'pending');
    assert.equal(lateRegistration.lateInstall(), false);
    delayed.resolve(false);
    await lateRegistration.detached();

    for (const [config, backend] of [[{backend:false},'unavailable'],[{ambiguous:true},'ambiguous']]) {
      const t = trial({...config, playwright:() => emit(t, 'backend-exit')});
      t.start();
      await t.cleanup();
      assert.equal(t.summary('success').targets.backend, backend);
      assert.deepEqual(t.summary('success').events, []);
      await t.detached();
    }

    const signalled = trial({playwright:() => {
      signalled.backend.emit('exit', null, 'SIGTERM');
      signalled.backend.emit('close', secret, secret);
    }});
    signalled.start();
    await signalled.cleanup();
    assert.deepEqual(shape(signalled.summary('success')), [['backend-exit',null,'SIGTERM'],['backend-close',null,null]]);
    await signalled.detached();

    const bounded = trial({extraWindows:Array.from({length:5}, () => new EventEmitter()), playwright:() => {
      for (let i = 0; i < 100; i++) bounded.native.emit('before-quit', {defaultPrevented:true});
    }});
    bounded.start();
    await bounded.cleanup();
    const capped = bounded.summary('success');
    assert.deepEqual(capped.targets, {windows:4, windowsTruncated:true, backend:'attached'});
    assert.equal(capped.events.length, 16);
    assert.equal(capped.truncated, true);
    await bounded.detached();

    const writeFailure = trial({failWrite:line => line.includes('"backend-exit"'), playwright:() => {
      emit(writeFailure, 'prevented');
      emit(writeFailure, 'backend-exit');
      throw original;
    }});
    writeFailure.start();
    await assert.rejects(writeFailure.cleanup(), error => error.errors[0] === original);
    assert.equal(writeFailure.summary('failure').capture, 'write-failed');
    assert.deepEqual(shape(writeFailure.summary('failure')), [['before-quit',true]]);
    assert.deepEqual(writeFailure.calls, []);
    await writeFailure.detached();

    for (const [content,capture] of [
      [null,'missing'], [secret,'malformed'], ['é'.repeat(1025),'oversized'],
      ['["registered",1,false,"attached"]\n["before-quit",1,true]\n'+JSON.stringify(['quit',2,secret]),'malformed'],
      ['["registered",1,false,"attached"]\n'+JSON.stringify(['backend-exit',1,0,secret])+'\n','malformed'],
    ]) {
      const t = trial({install:() => true});
      t.start();
      if (content === null) await unlink(t.journal);
      else await writeFile(t.journal, content);
      await t.cleanup();
      assert.equal(t.summary('success').capture, capture);
      if (content?.includes('"before-quit"')) assert.deepEqual(shape(t.summary('success')), [['before-quit',true]]);
      await t.detached();
    }

    const readFailure = trial({playwright:() => { throw original; }});
    readFailure.start();
    const read = mock.method(fs, 'readSync', () => { throw original; });
    try {
      await assert.rejects(readFailure.cleanup(), error => error.errors[0] === original);
      assert.equal(readFailure.summary('failure').capture, 'unreadable');
    } finally {
      read.mock.restore();
    }
    await readFailure.detached();

    const collision = trial();
    await writeFile(collision.journal, secret);
    collision.start();
    await collision.cleanup();
    assert.equal(collision.summary('success').capture, 'create-failed');
    assert.equal(collision.evaluations(), 0);
    assert.equal(await readFile(collision.journal, 'utf8'), secret);
    await collision.detached({retained:true});
    await unlink(collision.journal);

    const protectedFile = join(sessionRoot, 'shutdown-protected-fixture');
    await writeFile(protectedFile, secret);
    const replacement = trial();
    replacement.start();
    await unlink(replacement.journal);
    await symlink(protectedFile, replacement.journal);
    await replacement.cleanup();
    assert.equal(replacement.summary('success').capture, 'unreadable');
    assert.equal(await readFile(protectedFile, 'utf8'), secret);
    assert.ok((await lstat(replacement.journal)).isSymbolicLink());
    await replacement.detached({retained:true});
    await unlink(replacement.journal);

    const originalStringify = JSON.stringify;
    const serialization = mock.method(JSON, 'stringify', (value, ...args) => {
      if (value?.clock === 'electron-main/registration-ms') throw original;
      return originalStringify(value, ...args);
    });
    try {
      const t = trial();
      t.start();
      await t.cleanup();
      assert.ok(!lines.some(line => line.startsWith(prefix)));
      await t.detached();
    } finally {
      serialization.mock.restore();
    }
    sink.mock.mockImplementation(line => {
      if (line.startsWith(prefix)) throw original;
      collect(line);
    });
    const reporting = trial({release:() => { throw original; }});
    reporting.start();
    await assert.rejects(reporting.cleanup(), error => error.errors[0] === original);
    assert.deepEqual(reporting.calls, ['marker']);
    await reporting.detached();
    const reportSuccess = trial();
    reportSuccess.start();
    await reportSuccess.cleanup();
    await reportSuccess.detached();
    console.log('PASS Electron main shutdown observer, registration and I/O failures, bounds, privacy and ownership');
    console.log('Controlled success ' + successEvidence);
    console.log('Controlled timeout with partial evidence ' + partialEvidence);
    console.log('Controlled timeout with native quit and unsettled Playwright ' + quitEvidence);
  } finally {
    mock.timers.reset();
    sink.mock.restore();
    for (const [index,key] of sessionKeys.entries()) {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    }
  }
}

// Exercise the same acceptance producer and aggregate that run in Actions.
async function partitionRegressions() {
  const modes = ['math','ui-partition-1','ui-partition-2','official-ui'];
  const expectedDigests = [
    'e393726705a39e7ccd79a082e4ecbf2a114fa1c576e7bfd2442122c4a9af29d8',
    '81a339599789501044e449b57dc993081117106690b578c8144dc1bc1ac0bb73',
    'c22964e21d636326b11229ca6cd73985718590c5bc619982535315dfef934d6d',
    '654806bbf656cb465ef50aabf990c44831d294e8d434ea03381a34f7bad1719b',
  ];
  const jobs = ['deterministic','native-1','native-2','official-nse'];
  const identity = {sha:'1'.repeat(40),tree:'2'.repeat(40),run:'112',attempt:'1'};
  const needs = {};
  const documents = new Map();
  const native = suiteSelection(['--ui'],false).selected;
  const first = suiteSelection(['--ui-partition=1'],true).selected;
  const second = suiteSelection(['--ui-partition=2'],true).selected;
  assert.deepEqual([native.length,new Set(native).size,first.length,second.length],[63,63,31,32]);
  assert.deepEqual([...first,...second].sort(),[...native].sort());
  for (const split of [first,second]) assert.deepEqual(split,native.filter(s => split.includes(s)));
  const commands = ['--math','--ui-partition=1','--ui-partition=2','--official-ui'];
  for (const [i,mode] of modes.entries()) {
    const selected = suiteSelection([commands[i]],true).selected;
    const id = randomUUID();
    const results = selected.map(script => {
      const exit = {code:0,signal:null}, pipe = {end:true,close:true};
      const row = {script,exit_code:0,childExit:exit,childClose:exit,pipes:{stdout:pipe,stderr:pipe},
        remaining_owned:[],ambiguous_processes:[],forcedCleanup:false};
      const count = expectedLaunches[script];
      if (mode !== 'math') row[mode === 'official-ui' ? 'official_evidence' : 'partition_evidence'] = {
        script,run_id:id,acceptance:'PASS',cleanup:'verified',pending_cleanups:0,verified_launches:count,
        matched_cleanups:count,forced_cleanup:false,remaining_owned:0,ambiguous:0,
        launches:Array.from({length:count},() => ({id:randomUUID(),matched:true,marker_removed:true,
          verified:true,cleanup_started:true,cleanup_completed:true,cleanup_ms:300})),
      };
      return row;
    });
    const doc = {run_id:id,identity,mode,results,complete:true,expected_scripts:selected.length,
      host_platform:'darwin',host_architecture:'arm64'};
    const journal = results.flatMap(({script}) => [{runId:id,event:'dispatch',script},{runId:id,event:'result-persisted',script,exit_code:0}]);
    const receipt = verifiedReceipt(mode,doc,journal,identity);
    assert.equal(receipt.digest,expectedDigests[i]);
    assert.ok(Buffer.byteLength(JSON.stringify(receipt)) < 512);
    needs[jobs[i]] = {result:'success',outputs:{receipt:JSON.stringify(receipt)}};
    documents.set(mode,{doc,journal});
  }
  verifyAggregate(needs,identity);
  let negative = 0;
  const reject = fn => { assert.throws(fn); negative++; };
  for (const args of [['--ui-partition=3'],['--ui-partition=1,2'],['--ui-partition=smoke.mjs'],
    ...['--resume','--rerun=smoke.mjs','--cleanup-focused','--official-ui','--ui','--fail-fast','smoke.mjs','--ui-partition=2'].map(arg=>[commands[1],arg])]) {
    for (const hosted of [false,true]) reject(()=>suiteSelection(args,hosted));
  }
  const env = {IMT_OFFLINE:'1',GMT_SYNTHETIC_DIRECTORY:'1'};
  requirePartitionEnvironment(env);
  for (const patch of [{IMT_OFFLINE:''},{GMT_SYNTHETIC_DIRECTORY:''},{GMT_OFFICIAL_TEST_DIRECTORY:'dir'},{GMT_MAC_TEST_EXE:'app'}])
    reject(()=>requirePartitionEnvironment({...env,...patch}));
  for (const mutate of [
    d=>d.doc.results.pop(), d=>d.doc.results.push(d.doc.results[0]), d=>d.doc.results.reverse(),
    d=>{d.doc.results[0].script=second[0];}, d=>{d.doc.results[0].script='unknown.mjs';},
    d=>{d.doc.results[0].script=inventories.math[0];}, d=>{d.doc.results[0].script=d.doc.results[1].script;},
    d=>{d.doc.results[0].reused=true;}, d=>{d.doc.complete=false;}, d=>d.journal.pop(),
    d=>{d.journal[0].runId=randomUUID();}, d=>{d.journal[0].script=second[0];},
    d=>{d.doc.results[0].forcedCleanup=true;}, d=>{delete d.doc.results[0].partition_evidence;},
    d=>{d.doc.results[0].partition_evidence.launches[0].marker_removed=false;},
    d=>{d.doc.results[0].partition_evidence.pending_cleanups=1;},
    d=>{d.doc.results[0].partition_evidence.launches[0].cleanup_ms=20001;},
    d=>{d.doc.results[0].partition_evidence.launches.pop();},
  ]) {
    const data=structuredClone(documents.get(modes[1]));mutate(data);
    reject(()=>verifiedReceipt(modes[1],data.doc,data.journal,identity));
  }
  for(const job of jobs) {
    for(const result of ['failure','skipped','cancelled']) reject(()=>verifyAggregate({...needs,[job]:{...needs[job],result}},identity));
    const missing={...needs};delete missing[job];reject(()=>verifyAggregate(missing,identity));
  }
  for(const field of ['sha','tree','run','attempt','mode','completed','passed','digest','launches','lifecycle','extra']) {
    const value=JSON.parse(needs['native-1'].outputs.receipt);value[field]='unexpected';
    reject(()=>verifyAggregate({...needs,'native-1':{result:'success',outputs:{receipt:JSON.stringify(value)}}},identity));
  }
  for(const receipt of ['',null,'{}','x'.repeat(513)]) reject(()=>verifyAggregate({...needs,'native-2':{result:'success',outputs:{receipt}}},identity));
  const wf=yaml.load(await readFile(new URL('../.github/workflows/public-source-ci.yml',import.meta.url),'utf8'));
  assert.equal(wf.name,'Source safety and regressions');
  assert.deepEqual(wf.on,{pull_request:{branches:['main']},push:{branches:['main']},workflow_dispatch:null});
  assert.deepEqual(wf.permissions,{contents:'read'});
  assert.deepEqual(Object.keys(wf.jobs),[...jobs,'source']);
  for(const [i,key] of jobs.entries()) {
    const job=wf.jobs[key],steps=job.steps;
    assert.equal(job['runs-on'],'macos-15');assert.equal(job['timeout-minutes'],60);
    assert.equal(job.env.IMT_OFFLINE,'1');
    assert.equal(job.env.GMT_SYNTHETIC_DIRECTORY,i===3?undefined:'1');
    assert.ok(steps.some(s=>s.run === (i===0?'':'caffeinate -di ')+'npm run test:macos -- '+commands[i]));
    assert.ok(steps.every(s=>!s.if && !s['continue-on-error']));
    assert.equal(job['continue-on-error'],undefined);
    assert.equal(steps.at(-1).run,'node scripts/ci-acceptance.mjs '+modes[i]);
    assert.equal(job.outputs.receipt,'${{ steps.accepted.outputs.receipt }}');
    assert.equal(steps.at(-1).id,'accepted');
    assert.ok(steps.some(s=>s.run==='npm run build'));
    assert.ok(steps.some(s=>s.run?.includes('git rev-parse HEAD')));
    for(const action of steps.filter(s=>s.uses)) assert.match(action.uses,/@[a-f0-9]{40}$/);
  }
  const aggregate=wf.jobs.source;
  assert.deepEqual(aggregate.needs,jobs);assert.equal(aggregate.if,'${{ always() }}');
  assert.equal(aggregate['timeout-minutes'],5);assert.equal(aggregate.steps.at(-1).run,'node scripts/ci-acceptance.mjs aggregate');
  assert.equal(aggregate.steps.at(-1).env.CI_NEEDS,'${{ toJSON(needs) }}');
  console.log('PASS partition acceptance: 4 worker receipts, 1 aggregate, '+negative+' independent rejections and workflow wiring');
}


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

  await cleanupPhaseRegressions(root);
  await shutdownRegressions(root);
  await mainShutdownRegressions(root);
  await partitionRegressions();
  const official = ['terminal-ui.mjs','screener-stage5-ui.mjs'];
  assert.deepEqual(suiteSelection(['--official-ui'], true).selected, official);
  const math = suiteSelection(['--math'], true).selected;
  const ui = suiteSelection(['--ui'], true).selected;
  assert.deepEqual([math.length, ui.length], [40, 63]);
  assert.deepEqual(suiteSelection([], true).selected, [...math, ...ui]);
  for (const script of official) assert.equal(ui.filter(item => item === script).length, 1);
  for (const option of ['--math','--ui','--resume','--rerun=terminal-ui.mjs','--cleanup-focused','terminal-ui.mjs']) {
    assert.throws(() => suiteSelection(['--official-ui',option], false));
  }
  for (const option of ['--resume','--rerun=','--cleanup-focused','terminal-ui.mjs']) {
    assert.throws(() => suiteSelection([option], true));
  }
  const cli = fileURLToPath(new URL('./verify-macos.mjs', import.meta.url));
  for (const config of [{GMT_OFFICIAL_TEST_DIRECTORY:''}, {GMT_OFFICIAL_TEST_DIRECTORY:root,GMT_SYNTHETIC_DIRECTORY:'1'}]) {
    const rejected = spawnSync(process.execPath, [cli,'--official-ui'], {cwd:root, encoding:'utf8',
      env:{...process.env,IMT_OFFLINE:'1',GMT_SYNTHETIC_DIRECTORY:'',...config}});
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /requires isolated offline official inputs/);
  }

  const script = official[0], run = randomUUID(), profile = join(root, 'evidence');
  await mkdir(profile);
  const lock = join(profile, '.imt-test-owner.json');
  const pipe = {end:true,close:true}, exited = {code:0,signal:null};
  const row = {script, elapsed_ms:100, sessionRoot:root, exit_code:0, forcedCleanup:false,
    pipes:{stdout:pipe,stderr:pipe}, childExit:exited,childClose:exited,remaining_owned:[],ambiguous_processes:[]};
  const events = [randomUUID(), randomUUID()].flatMap(id =>
    ['launch-reserved','launch-process','launch-verified','cleanup-start','cleanup-complete'].map((event, i) =>
      ({event,id,script,profile,lock,executable:'fixture',pid:123,at:i})));
  const assess = (checkpoints, overrides = {}) => officialEvidence({...row,...overrides}, checkpoints, run, new Set());
  assert.equal((await assess(events)).acceptance, 'PASS');
  for (const checkpoints of [[], events.slice(0,5), events.slice(1), events.slice(0,-1),
    events.filter(e => e.event !== 'launch-verified'), [...events,events[0]],
    [...events.slice(0,-1),{...events.at(-1),id:randomUUID()}],
    [...events.slice(0,-1),{...events.at(-1),at:30000}]]) {
    assert.equal((await assess(checkpoints)).acceptance, 'FAIL');
  }
  for (const overrides of [{childExit:{code:7}}, {childClose:null}, {pipes:{}}, {forcedCleanup:true},
    {remaining_owned:[{}]}, {ambiguous_processes:[{}]}, {remaining_owned:undefined}]) {
    assert.equal((await assess(events, overrides)).acceptance, 'FAIL');
  }
  const unknown = await assess(events, {failure:{kind:'process-inspection-unavailable'}});
  assert.deepEqual([unknown.acceptance, unknown.remaining_owned, unknown.ambiguous], ['FAIL',null,null]);
  await writeFile(lock, 'fixture');
  assert.equal((await assess(events)).acceptance, 'FAIL');
  console.log('PASS official native selection, input restrictions and fail-closed lifecycle evidence');

  const fast = suiteSelection(['--ui','--fail-fast'],false);
  assert.deepEqual(fast.selected,ui);
  assert.equal(fast.resume,false);
  for (const args of [['--fail-fast'],['--math','--fail-fast'],['--official-ui','--fail-fast'],
    ['--ui','--fail-fast','--resume'],['--ui','--fail-fast','--rerun=smoke.mjs'],['--cleanup-focused','--fail-fast']]) {
    assert.throws(()=>suiteSelection(args,false));
  }
  assert.throws(()=>suiteSelection(['--ui','--fail-fast'],true));

  // Drive the same dispatch/persistence loop with disposable Node children.
  // The CLI inventory is tested above. Fixture names are supplied only by this test.
  const suiteDriver = join(root,'suite-fixture.mjs');
  const suiteModule = new URL('./verify-macos.mjs',import.meta.url).href;
  await writeFile(suiteDriver,`
import {runSuite,suiteSelection} from ${JSON.stringify(suiteModule)};
const config=suiteSelection(process.argv.slice(2),false);
await runSuite({...config,selected:['before.mjs','middle.mjs','after.mjs']});
`);
  for(const name of ['before','after']) await writeFile(join(scripts,name+'.mjs'),"console.log('PASS fixture')");
  await writeFile(join(scripts,'middle.mjs'),"process.exitCode=Number(process.env.GMT_FIXTURE_EXIT)");
  for(const [flag,code,count] of [[true,0,3],[true,7,2],[false,7,3]]) {
    const child=spawnSync(process.execPath,[suiteDriver,'--ui',...(flag?['--fail-fast']:[])],
      {cwd:root,encoding:'utf8',timeout:15000,env:{...process.env,GMT_FIXTURE_EXIT:String(code)}});
    assert.equal(child.status,code?1:0,child.stderr);
    const doc=JSON.parse(await readFile(join(root,'test-results/macos-ui.json'),'utf8'));
    const journal=(await readFile(join(root,'test-results/macos-ui-checkpoints.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    const names=['before.mjs','middle.mjs','after.mjs'].slice(0,count);
    assert.equal(doc.complete,count===3);
    assert.deepEqual(doc.results.map(r=>r.script),names);
    assert.deepEqual(journal.filter(e=>e.event==='dispatch').map(e=>e.script),names);
    assert.deepEqual(journal.filter(e=>e.event==='result-persisted').map(e=>[e.script,e.exit_code]),
      names.map(name=>[name,name==='middle.mjs'?code:0]));
    assert.equal(doc.results[1].exit_code,code);
    if(code)assert.equal(doc.results[1].failure.kind,'child-nonzero');
    if(flag)assert.deepEqual(doc.undispatched,count===2?['after.mjs']:[]);
    for(const row of doc.results){
      assert.deepEqual(row.remaining_owned,[]);assert.deepEqual(row.ambiguous_processes,[]);assert.equal(row.forcedCleanup,false);
      await rm(row.sessionRoot,{recursive:true,force:true});
    }
    console.log('PASS local dispatch fixture '+JSON.stringify({failFast:flag,middleExit:code,count,complete:doc.complete}));
  }

  const abort=new AbortController(), seen=[];
  const reservationScript='reservation-fixture.mjs';
  await writeFile(join(scripts,reservationScript),`
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {nativeCheckpoint} from ${JSON.stringify(cleanupLibrary)};
const profile=join(process.env.GMT_NATIVE_SESSION_ROOT,'reserved');
mkdirSync(profile);
const lock=join(profile,'.imt-test-owner.json');
writeFileSync(lock,JSON.stringify({pid:process.pid,token:'reservation-fixture'}),{flag:'wx'});
nativeCheckpoint('launch-reserved',{id:'reserved-fixture',profile,lock,executable:process.execPath});
process.stdin.resume();setInterval(()=>{},60000);
`);
  const reservation=await runNativeScript(reservationScript,{cwd:root,deadline:Date.now()+10000,
    interrupted:abort.signal,forward:false,mark:e=>{
      seen.push(e);
      if(e.event==='launch-reserved')abort.abort('fixture-reserved');
    }});
  const marker=seen.find(e=>e.event==='launch-reserved');
  const reservationFile=join(root,'reservation-result.json');
  await persistNativeResult(reservationFile,{id:marker.id,result:reservation,events:seen,markerRetained:!!await lstat(marker.lock)});
  const stored=JSON.parse(await readFile(reservationFile,'utf8'));
  assert.equal(stored.id,'reserved-fixture');
  assert.deepEqual(stored.events.filter(e=>e.id===stored.id).map(e=>e.event),['launch-reserved']);
  assert.equal(stored.result.exit_code,1);
  assert.equal(stored.result.failure.kind,'runner-interrupted');
  assert.equal(stored.result.failure_report.acceptance,'FAIL');
  assert.equal(stored.result.forcedCleanup,true);
  assert.equal(stored.result.failure_report.forced_cleanup,true);
  const signals=seen.filter(e=>e.event==='owned-signal');
  const pid=JSON.parse(await readFile(marker.lock,'utf8')).pid;
  assert.equal(pid,seen.find(e=>e.event==='child-spawn').pid);
  assert.ok(signals.length && signals.every(e=>e.process.pid===pid && pid!==sentinel.pid));
  assert.ok(seen.some(e=>e.event==='owned-process-exit-observed' && e.process.pid===pid));
  assert.ok(reservation.childClose);
  assert.deepEqual(reservation.remaining_owned,[]);
  assert.deepEqual(reservation.ambiguous_processes,[]);
  process.kill(sentinel.pid,0);
  await releaseNativeMarker(marker.lock,'reservation-fixture',pid);
  await rm(reservation.sessionRoot,{recursive:true,force:true});
  console.log('PASS interrupted reservation fixture '+JSON.stringify({id:stored.id,verified:0,
    normalCleanups:0,exit:reservation.exit_code,forced:reservation.forcedCleanup,
    retainedMarkerAtExit:stored.markerRetained,owned:0,ambiguous:0,sentinelAlive:true,elapsedMs:reservation.elapsed_ms}));

  const originalFailure=Object.assign(new Error('controlled locator timeout'),{log:['waiting for fixture choice']});
  for(const captureMode of ['available','unavailable','stalled','unwritable']){
    const directory=join(root,'capture-'+captureMode);
    if(captureMode==='unwritable')await writeFile(directory,'not a directory');
    const started=performance.now();let closed=false;
    const page={screenshot:({path})=>writeFile(path,'fixture screenshot placeholder')};
    try{
      try{throw originalFailure;}catch(error){
        await captureFailure({script:'watchlist-refresh-race-ui.mjs',directory,error,page,context:{target:'us'},errors:[],
          observations:{state:()=>{
            if(captureMode==='stalled')return new Promise(()=>{});
            if(captureMode==='unavailable')throw Error('disconnected');
            return {expanded:false};
          }}});
        throw error;
      }finally{closed=true;}
    }catch(error){assert.equal(error,originalFailure);}
    assert.equal(closed,true);
    if(captureMode!=='unwritable'){
      const record=JSON.parse(await readFile(join(directory,'failure.json'),'utf8'));
      assert.deepEqual(record.callLog,originalFailure.log);
      assert.equal(record.phase,'post-failure');assert.equal(record.context.target,'us');
      assert.equal(record.screenshot,'failure.png');
      assert.deepEqual(record.unavailable,captureMode==='available'?[]:['state']);
      if(captureMode==='available')assert.equal(record.state.expanded,false);
    }
    console.log('PASS failure evidence fixture '+JSON.stringify({captureMode,elapsedMs:Math.round(performance.now()-started)}));
  }


  // Exercise the real passive probe with synthetic events, without a network request.
  startHistoryProbe();
  const createChannel = channel('undici:request:create'), responseChannel = channel('undici:request:headers');
  const request = {origin:'http://127.0.0.1:12345',path:'/api/history?symbol=yahoo%3AICICIBANK.NS%3ANSE%3Aequity&interval=1d'};
  createChannel.publish({request:{...request,origin:'https://example.invalid'}});
  responseChannel.publish({request});
  createChannel.publish({request});
  assert.deepEqual(globalThis.__gmtBopProbe(), {requests:1,headersObserved:false});
  startHistoryProbe();
  createChannel.publish({request});
  responseChannel.publish({request});
  assert.deepEqual(globalThis.__gmtBopProbe(), {requests:1,headersObserved:true});
  assert.equal(globalThis.__gmtBopProbe, undefined);

  const secret = 'private-fixture-token';
  const state = {selected:'1d',accepted:'1d',absent:false,creations:2,raw:secret};
  for (const [label, observation, budget, expected] of [
    ['available', () => ({after:state,network:{requests:1,headersObserved:true}}), 100, ['observed','1d',false,true]],
    ['missing interval', () => ({after:{...state,accepted:null,absent:true},network:{requests:1,headersObserved:false}}), 100, ['observed',null,true,false]],
    ['different interval', () => ({after:{...state,accepted:'15m'},network:null}), 100, ['partial','15m',false,null]],
    ['missing observation', () => null, 100, ['unavailable',null,null,null]],
    ['capture throws', () => {throw Error(secret);}, 100, ['unavailable',null,null,null]],
    ['late observation', () => sleep(60).then(()=>({after:state})), 10, ['unavailable',null,null,null]],
    ['budget', () => {assert.fail('capture ran without budget');}, 0, ['budget',null,null,null]],
  ]) {
    const lines=[];let cleaned=false, invoked=false;
    await assert.rejects(async () => {
      try {
        await reportBopFailure(originalFailure,{phase:'history-assertion',before:{accepted:'15m'},elapsedMs:5010,rendererErrors:0},
          () => {invoked=true;return observation();}, line=>lines.push(line),budget);
      } finally { cleaned=true; }
    }, error=>error===originalFailure);
    assert.ok(cleaned);assert.equal(invoked,budget>0);assert.equal(lines.length,1);
    const prefix='GMT BOP history failure ';
    assert.ok(lines[0].startsWith(prefix));assert.ok(Buffer.byteLength(lines[0])<=640);assert.ok(!lines[0].includes(secret));
    const value=JSON.parse(lines[0].slice(prefix.length));
    assert.deepEqual(Object.keys(value).sort(),[
      'test','phase','capture','requested','previous','selected','accepted','attributeAbsent','dailyIdentity',
      'requestObserved','matchingRequests','responseHeadersObserved','requestOrder','responseInterval','responseCandles',
      'loading','waiting','error','creations','rendererErrors','elapsedMs',
    ].sort());
    assert.deepEqual([value.capture,value.accepted,value.attributeAbsent,value.responseHeadersObserved],expected,label);
    assert.equal(value.previous,'15m');assert.equal(value.elapsedMs,5010);
    if(label==='missing interval')assert.equal(value.requestObserved,true);
    if(label==='different interval')assert.equal(value.selected,'1d');
  }
  const hostile=bopHistorySummary({phase:secret,capture:secret,elapsedMs:Infinity,before:{accepted:secret},
    after:{selected:secret,accepted:secret,absent:secret,creations:-1},network:{requests:secret,headersObserved:secret},rendererErrors:secret});
  assert.ok(!JSON.stringify(hostile).includes(secret));assert.equal(hostile.phase,null);assert.equal(hostile.creations,null);
  await assert.rejects(reportBopFailure(originalFailure,{},()=>null,()=>{throw Error(secret);}),error=>error===originalFailure);
  console.log('PASS bounded BOP history reporting, missing and delayed observations, privacy, original error and cleanup');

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

await uiDiagnosticRegressions();

await terminalParityDiagnostics();
