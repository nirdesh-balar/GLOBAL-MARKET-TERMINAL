import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { nativeFailureReporter } from './native-failure-report.mjs';
import { CLEANUP_BUDGET_MS, NATIVE_EVENT, inside } from './native-cleanup.mjs';

const alive = row => row && !row.state.startsWith('Z');
const protectedApp = row => /\/Applications\/[^/]+\.app\//.test(canonical(row.executable));
const commandOutput = args => execFileSync('/bin/ps', args, {
  encoding: 'utf8', timeout: 3000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' },
});
const canonical = path => { try { return realpathSync(path); } catch { return path; } };

function processTable() {
  return new Map(commandOutput(['-axww', '-o', 'pid=,ppid=,pgid=,lstart=,state=,comm=']).split('\n').flatMap(line => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+\d+:\d+:\d+\s+\d+)\s+(\S+)\s+(.+)$/);
    if (!match) return [];
    const [, pid, parent, group, start, state, executable] = match;
    return [[Number(pid), { pid: Number(pid), parent: Number(parent), group: Number(group), start, state, executable }]];
  }));
}

function sessionProcesses(token) {
  // ps exposes environment arguments on macOS. Keep them in memory and return only matching PIDs.
  const expected = new RegExp('(?:^|\\s)GMT_NATIVE_SESSION=' + token + '(?:\\s|$)');
  return new Set(commandOutput(['axeww', '-o', 'pid=,command=']).split('\n').flatMap(line => {
    const row = line.match(/^\s*(\d+)\s+(.*)$/);
    return row && expected.test(row[2]) ? [Number(row[1])] : [];
  }));
}

export function matchesOwnedProcess(record, current, members) {
  return Boolean(record && alive(current) && !protectedApp(current) && members.has(current.pid)
    && record.pid === current.pid && record.start === current.start && record.group === current.group
    && record.executable === current.executable);
}

export function nativeScriptBudget(script) {
  // Worst successful references: Stage 3 366 s, Stage 4 92 s, diagnostics 109 s.
  if (script === 'drawing-stage3-ui.mjs') return 10 * 60 * 1000;
  if (script === 'drawing-stage4-ui.mjs' || script === 'performance-diagnostics-ui.mjs') return 4 * 60 * 1000;
  return script.includes('-ui') || script.endsWith('-navigation.mjs') ||
    script.endsWith('-settings.mjs') || script.endsWith('-viewport.mjs') || script.endsWith('-files.mjs')
    || script.endsWith('-gesture.mjs') || script === 'smoke.mjs' ? 4 * 60 * 1000 : 90 * 1000;
}

export async function persistNativeResult(path, result, publish = rename) {
  const pending = path + '.' + randomUUID() + '.tmp';
  try {
    const file = await open(pending, 'wx', 0o600);
    try {
      await file.writeFile(JSON.stringify(result, null, 2) + '\n');
      await file.sync();
    } finally {
      await file.close();
    }
    await publish(pending, path);
  } finally {
    await rm(pending, { force: true });
  }
}

export async function runNativeScript(script, {
  mark, deadline, interrupted, cwd = process.cwd(), env = process.env, forward = true,
  budgetMs = nativeScriptBudget(script), closeMs = CLEANUP_BUDGET_MS,
  stdioMs = 5000, descendantMs = 3000, graceMs = 1300,
} = {}) {
  assert.equal(script, basename(script));
  const started = performance.now();
  const report = nativeFailureReporter(script);
  const checkpoint = (event, detail = {}) => {
    const row = { script, event, at: Date.now(), ...detail };
    mark(row);
    report.checkpoint(row);
  };
  const session = randomUUID();
  const sessionRoot = canonical(mkdtempSync(join(tmpdir(), 'gmt-native-')));
  const owned = new Map();
  const uncertain = new Map();
  const launches = new Map();
  const pendingCleanup = new Map();
  const pipes = { stdout: {}, stderr: {} };
  let output = '';
  let childExit, childClose, spawnError, markerFailure;
  const observedExits = new Set();
  checkpoint('script-start', { budgetMs, closeMs, sessionRoot });
  const child = spawn(process.execPath, ['scripts/' + script], {
    cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...env, TMPDIR: sessionRoot, GMT_NATIVE_SESSION: session, GMT_NATIVE_SESSION_ROOT: sessionRoot },
  });
  child.once('spawn', () => checkpoint('child-spawn', { pid: child.pid }));
  child.once('error', error => { spawnError = error.message; });
  child.once('exit', (code, signal) => {
    childExit = { code, signal, at: performance.now() };
    checkpoint('child-exit', { code, signal });
  });
  child.once('close', (code, signal) => {
    childClose = { code, signal, at: performance.now() };
    checkpoint('child-close', { code, signal });
  });

  function handleLine(line) {
    if (line.startsWith('PASS ')) checkpoint('functional-pass', { line });
    if (!line.startsWith(NATIVE_EVENT)) return;
    const message = JSON.parse(line.slice(NATIVE_EVENT.length));
    const { event, id, profile, executable, pid, lock, lease } = message;
    checkpoint('native-child-checkpoint', { ...message });
    if (event === 'cleanup-start') pendingCleanup.set(id, performance.now());
    if (event === 'cleanup-complete') pendingCleanup.delete(id);
    if (event === 'cleanup-error') markerFailure = message.detail;
    if (event === 'launch-reserved') {
      if (!inside(profile, sessionRoot) || lock !== join(profile, '.imt-test-owner.json')) {
        markerFailure = 'Launch profile does not belong to this test session';
        return;
      }
      launches.set(id, { profile, lock, lease, executable });
    }
    if (event === 'launch-process' || event === 'launch-verified') {
      const launch = launches.get(id);
      if (!launch || launch.profile !== profile || launch.executable !== executable) {
        markerFailure = 'Electron launch record does not match its reserved identity';
        return;
      }
      launch.pid = pid;
      if (event === 'launch-verified') launch.verified = true;
    }
    if (event === 'cleanup-start') pendingCleanup.set(id, performance.now());
    if (event === 'cleanup-complete' || event === 'cleanup-error') pendingCleanup.delete(id);
    if (event === 'cleanup-error') markerFailure = message.error ?? 'Native cleanup failed';
  }

  for (const [id, readable, writable] of [
    ['stdout', child.stdout, process.stdout], ['stderr', child.stderr, process.stderr],
  ]) {
    let partial = '';
    readable.setEncoding('utf8');
    const recordLine = line => {
      if (id === 'stderr') report.stderr(line);
      try { handleLine(line); } catch (error) { markerFailure = error.message; }
    };
    readable.on('data', chunk => {
      output += chunk;
      if (forward) writable.write(chunk);
      const lines = (partial + chunk).split('\n');
      partial = lines.pop();
      for (const line of lines) recordLine(line);
    });
    for (const event of ['end', 'close']) readable.once(event, () => {
      pipes[id][event] = true;
      if (event === 'end' && partial) recordLine(partial);
      checkpoint('child-stdio-' + event, { stream: id });
    });
  }

  function discover(includeReparented = false) {
    const live = processTable();
    const direct = live.get(child.pid);
    const members = includeReparented ? sessionProcesses(session) : null;
    let added;
    do {
      added = false;
      for (const row of live.values()) {
        if (!alive(row) || row.pid === process.pid || protectedApp(row) || owned.has(row.pid)) continue;
        const parent = owned.get(row.parent);
        const parentNow = live.get(row.parent);
        const childRoot = row.pid === child.pid && row.parent === process.pid && row.group === child.pid;
        const inGroup = !childExit && direct?.parent === process.pid && row.group === child.pid;
        const related = parent && parentNow?.start === parent.start && parentNow?.executable === parent.executable && parentNow.group === parent.group;
        const launch = [...launches.values()].find(item => item.pid === row.pid);
        if (launch && canonical(row.executable) !== canonical(launch.executable)) {
          uncertain.set(row.pid, row);
          continue;
        }
        if (!childRoot && !inGroup && !related && !members?.has(row.pid)) continue;
        owned.set(row.pid, row);
        checkpoint('owned-process-observed', { process: row });
        added = true;
      }
    } while (added);
    for (const row of owned.values()) {
      const current = live.get(row.pid);
      if (current && (current.start !== row.start || current.executable !== row.executable || current.group !== row.group)
          && members?.has(row.pid)) uncertain.set(row.pid, current);
    }
    for (const row of owned.values()) {
      const current = live.get(row.pid);
      if (!observedExits.has(row.pid) && (!alive(current) || current.start !== row.start)) {
        observedExits.add(row.pid);
        checkpoint('owned-process-exit-observed', { process: row });
      }
    }
    const effectiveMembers = members ?? new Set(owned.keys());
    const survivors = [...owned.values()].flatMap(row => {
      const current = live.get(row.pid);
      if (matchesOwnedProcess(row, current, effectiveMembers)) return [current];
      if (includeReparented && alive(current) && current.start === row.start && current.executable === row.executable) {
        uncertain.set(row.pid, current);
      }
      return [];
    });
    return survivors;
  }

  function signalOwned(rows, signal) {
    for (const row of [...rows].reverse()) {
      // Re-read the launch-scoped nonce and process identity immediately before each exact PID signal.
      const members = sessionProcesses(session);
      const current = processTable().get(row.pid);
      if (!matchesOwnedProcess(row, current, members)) {
        if (alive(current) && current.start === row.start) uncertain.set(row.pid, current);
        continue;
      }
      try {
        process.kill(row.pid, signal);
        checkpoint('owned-signal', { process: current, signal });
      } catch (error) {
        if (error.code !== 'ESRCH') uncertain.set(row.pid, { ...current, error: error.message });
      }
    }
  }

  let failure;
  let survivors = [];
  try {
    while (!failure) {
      const now = performance.now();
      survivors = discover(Boolean(childExit));
      const expired = [...pendingCleanup.values()].some(start => now - start >= closeMs + 1000);
      if (interrupted?.aborted) failure = { kind: 'runner-interrupted', signal: interrupted.reason };
      else if (spawnError) failure = { kind: 'spawn', detail: spawnError };
      else if (markerFailure) failure = { kind: 'profile-or-electron-cleanup', detail: markerFailure };
      else if (uncertain.size) failure = { kind: 'ambiguous-process-ownership' };
      else if (expired) failure = { kind: 'electron-cleanup-timeout' };
      else if (childExit && !childClose && now - childExit.at >= stdioMs) failure = { kind: 'stdio-still-open' };
      else if (childClose && survivors.length && now - childClose.at >= descendantMs) failure = { kind: 'owned-process-still-running' };
      else if (Date.now() >= deadline) failure = { kind: 'suite-budget-exhausted' };
      else if (now - started >= budgetMs) failure = { kind: 'script-execution-timeout' };
      else if (childClose && !survivors.length) {
        const remainingMarkers = [...launches.values()].flatMap(({ lock, lease }) => [lock, lease]).filter(p => p && existsSync(p));
        if (pendingCleanup.size || remainingMarkers.length) failure = { kind: 'profile-or-electron-cleanup', remainingMarkers };
        else if (childExit?.code !== 0 || childExit?.signal || childClose.code !== 0 || childClose.signal) {
          failure = { kind: 'child-nonzero', code: childExit?.code, signal: childExit?.signal };
        } else if (!pipes.stdout.end || !pipes.stdout.close || !pipes.stderr.end || !pipes.stderr.close) {
          failure = { kind: 'stdio-closure-unverified' };
        }
        break;
      }
      if (!failure) await sleep(180);
    }
  } catch (error) {
    failure = { kind: 'process-inspection-unavailable', detail: error.message };
  }

  let forcedCleanup = false;
  if (failure) {
    // Append to the run journal before initiating any cleanup, including on partial runs.
    checkpoint('failure-before-cleanup', { failure, childExit, childClose, pipes, survivors, uncertain: [...uncertain.values()] });
    report.emit('before-cleanup', { failure, elapsed_ms: Math.round(performance.now() - started),
      childExit, pipes, forcedCleanup, remaining_owned: survivors, ambiguous_processes: [...uncertain.values()] });
    try {
      survivors = discover(true);
      if (survivors.length) {
        forcedCleanup = true;
        signalOwned(survivors, 'SIGTERM');
        const grace = performance.now() + graceMs;
        while ((survivors = discover(true)).length && performance.now() < grace) await sleep(100);
        signalOwned(survivors, 'SIGKILL');
      }
      const stop = performance.now() + 5000;
      while (((survivors = discover(true)).length || !childClose) && performance.now() < stop) await sleep(100);
    } catch (error) {
      checkpoint('cleanup-inspection-error', { message: error.message });
    }
    // Unverified pipe holders must not keep this runner open.
    if (!childClose) {
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
    }
  }
  const code = failure?.kind === 'child-nonzero' ? childExit?.code || 1 : failure ? 1 : 0;
  const result = { script, exit_code: code, output, elapsed_ms: Math.round(performance.now()-started),
    childExit, childClose, pipes, failure, forcedCleanup, sessionRoot,
    remaining_owned: survivors, ambiguous_processes: [...uncertain.values()], owned_processes: [...owned.values()] };
  checkpoint('script-complete', { exit_code: result.exit_code, failure, forcedCleanup });
  if (failure) result.failure_report = report.emit('final', result);
  return result;
}
