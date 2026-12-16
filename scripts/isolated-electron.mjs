// Project test launches fail before spawning an app when identity/profile is unsafe.
import{_electron as real}from'playwright/test';import assert from'node:assert/strict';import{realpath,mkdir,writeFile,unlink,appendFile}from'node:fs/promises';import{tmpdir}from'node:os';import{resolve,join,dirname,isAbsolute}from'node:path';import{randomUUID}from'node:crypto';import{execFileSync}from'node:child_process';
import{extractFile}from'@electron/asar';
import { constants } from 'node:os';
import fs from 'node:fs';
import { boundedNativeOperation,inside,nativeCheckpoint,releaseNativeMarker } from './native-cleanup.mjs';
export const sourceElectron=resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
export*from'playwright/test';
export const marker='stable-v1.0.0',bundle='local.globalmarket.terminal';
export async function validateLaunch(options){
 const env=options.env;assert.ok(env&&isAbsolute(env.IMT_TEST_DATA_DIR??''),'Tests must declare an explicit absolute temporary profile');
 const profile=await realpath(env.IMT_TEST_DATA_DIR),temp=await realpath(tmpdir());assert.ok(inside(profile,temp),'Normal profiles and symlink escapes are prohibited');
 const sessionRoot=process.env.GMT_NATIVE_SESSION_ROOT;
 if(sessionRoot)assert.ok(inside(profile,sessionRoot),'Profile must belong to the current native test session');
 const executable=await realpath(options.executablePath),source=await realpath(sourceElectron);
 if(executable===source){assert.ok(JSON.stringify(options.args)==='["."]'||options.args?.length===2&&options.args[1]==='.'&&/^--force-device-scale-factor=(1|1\.25|1\.5|2)$/.test(options.args[0]),'Source tests require this workspace and only an optional bounded DPI switch');assert.ok(!env.IMT_EXPECT_PREVIEW,'Source Electron must not impersonate a packaged preview');return{profile,env:{...env,IMT_AUTOMATED_TEST:'1'}};}
 assert.ok(env.GMT_MAC_TEST_EXE&&executable===await realpath(env.GMT_MAC_TEST_EXE),'Tests may not launch the protected stable Mac app; select a separate candidate explicitly');
 assert.ok(executable.endsWith('/GLOBAL MARKET TERMINAL.app/Contents/MacOS/GLOBAL MARKET TERMINAL'),'Unexpected executable');
 const root=dirname(dirname(dirname(executable))),id=execFileSync('plutil',['-extract','CFBundleIdentifier','raw',join(root,'Contents/Info.plist')],{encoding:'utf8'}).trim();
 const meta=JSON.parse(extractFile(join(root,'Contents/Resources/app.asar'),'package.json'));assert.ok(['1.0.0','1.1.0-rc.1','1.1.0-rc.2','1.1.0-rc.3','1.1.0-rc.4','1.1.0-rc.5','1.1.0-rc.6','1.1.0-rc.7','1.1.0-rc.8','1.1.0-rc.12'].includes(meta.version),'Version must match release baseline or candidate');assert.equal(meta.releaseChannel,'stable');
 assert.ok(!root.includes('release-v0.7.0')&&!root.includes('work/stage7/'),'Protected older apps may never launch from the public-release tests');
 assert.deepEqual(options.args,[],'Native test arguments may not redirect application/profile selection');
 assert.equal(id,bundle,'Archived previews cannot be launched by project tests');assert.equal(env.IMT_EXPECT_PREVIEW,marker,'Mismatched preview identity');
 const dir=join(dirname(root),'.gmt-stage7-test-sessions');await mkdir(dir,{recursive:true,mode:0o700});const token=randomUUID(),lease=join(dir,token+'.json');await writeFile(lease,JSON.stringify({version:1,marker,profile,token,owner:process.pid}),{flag:'wx',mode:0o600});
 return{profile,lease,leaseToken:token,env:{...env,IMT_AUTOMATED_TEST:'1',IMT_TEST_LEASE:token}};
}
// A terminal snapshot on a separate channel keeps late work outside the lifecycle journal.
const phasePrefix = 'GMT cleanup phases ';
const phaseNames = ['playwright', 'lease', 'marker', 'closedLog'];

// Observe only the shutdown window. Null timestamps mean no event by the terminal snapshot.
function observeShutdown(electron, elapsed) {
  const listeners = [];
  const events = { pageCloseMs: [], contextCloseMs: null, appCloseMs: null, exit: null, close: null };
  let incomplete = false;
  function listen(source, event, record) {
    const listener = (...args) => {
      try { record(elapsed(), ...args); } catch { incomplete = true; }
    };
    listeners.push([source, event, listener]);
    source.once(event, listener);
  }
  try {
    const child = electron.process();
    for (const event of ['exit', 'close']) {
      listen(child, event, (ms, code, signal) => {
        events[event] = {
          ms,
          code: Number.isSafeInteger(code) ? code : null,
          signal: typeof signal === 'string' && Object.hasOwn(constants.signals, signal) ? signal : null,
        };
      });
    }
    listen(electron, 'close', ms => { events.appCloseMs = ms; });
    listen(electron.context(), 'close', ms => { events.contextCloseMs = ms; });
    const pages = electron.windows();
    if (pages.length > 8) incomplete = true;
    for (const [index, page] of pages.slice(0, 8).entries()) {
      events.pageCloseMs.push(null);
      listen(page, 'close', ms => { events.pageCloseMs[index] = ms; });
    }
  } catch {
    incomplete = true;
  }
  return (id, playwright) => {
    for (const [source, event, listener] of listeners) {
      try { source.off(event, listener); } catch { incomplete = true; }
    }
    if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) return;
    const line = 'GMT shutdown lifecycle ' + JSON.stringify({
      id, incomplete, invokedMs: playwright.startMs, settledMs: playwright.endMs ?? null,
      state: playwright.state, ...events,
    });
    if (Buffer.byteLength(line) + 1 <= 1024) console.error(line);
  };
}

// This file journal survives inspector detachment. Only the worker emits the terminal log line.
const nativeShutdownPrefix = 'GMT native shutdown ';
const nativeShutdownBytes = 2048;
const nativeShutdownEvents = 16;
const nativeShutdownWindows = 4;
const launchId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

// Playwright serializes this function into Electron's main process. It must be self-contained.
function installMainShutdownObserver({app, BrowserWindow}, options) {
  const {pid, profile, session, path, dev, ino, executable, fixture, maxBytes, maxEvents, maxWindows} = options;
  const listeners = [];
  let fd, watching = false, stopped = false;
  const owns = stat => stat.isFile() && stat.nlink === 1n &&
    String(stat.dev) === dev && String(stat.ino) === ino;
  const onChange = stat => { if (!owns(stat)) stop(); };
  function stop() {
    if (stopped) return;
    stopped = true;
    for (const [source, event, listener] of listeners) {
      try { source.off(event, listener); } catch { /* Best effort on an already closed source. */ }
    }
    if (watching) {
      try { fs.unwatchFile(path, onChange); } catch { /* Already closed. */ }
    }
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* The descriptor may already be closed. */ }
    }
  }

  const fs = process.getBuiltinModule('node:fs');
  try {
    if (app.isPackaged || process.pid !== pid || process.env.GMT_NATIVE_SESSION !== session ||
        process.env.IMT_AUTOMATED_TEST !== '1' || process.env.IMT_E3B_UI !== '1' ||
        process.env.IMT_UI_FIXTURE !== '1' || process.env.IMT_OFFLINE !== '1' ||
        fs.realpathSync(app.getPath('userData')) !== profile) return false;
    fd = fs.openSync(path, fs.constants.O_WRONLY | fs.constants.O_APPEND |
      fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    if (!owns(fs.fstatSync(fd, {bigint:true}))) {
      stop();
      return false;
    }
    // macOS file notifications can miss an immediate unlink. A nonpersistent
    // stat watcher detaches listeners on loss of ownership without holding quit open.
    fs.watchFile(path, {persistent:false, interval:250, bigint:true}, onChange);
    watching = true;

    const {ChildProcess} = process.getBuiltinModule('node:child_process');
    const children = process._getActiveHandles?.().filter(child =>
      child instanceof ChildProcess && Number.isSafeInteger(child.pid) && child.pid > 0 &&
      child.spawnfile === executable && child.spawnargs?.length === 2 &&
      child.spawnargs[0] === executable && child.spawnargs[1] === fixture) ?? [];
    const windows = BrowserWindow.getAllWindows();
    const signals = process.getBuiltinModule('node:os').constants.signals;
    const origin = process.hrtime.bigint();
    let bytes = 0, count = 0;
    function append(row) {
      if (fs.fstatSync(fd).nlink !== 1) throw Error('Shutdown journal is unavailable');
      const line = Buffer.from(JSON.stringify(row) + '\n');
      if (bytes + line.length > maxBytes || fs.writeSync(fd, line) !== line.length) {
        throw Error('Shutdown journal write failed');
      }
      bytes += line.length;
    }
    function listen(source, event, label, fields) {
      const listener = (...args) => {
        if (stopped || count > maxEvents) return;
        try {
          if (count++ === maxEvents) {
            append(['truncated']);
            return;
          }
          const elapsed = Number((process.hrtime.bigint() - origin) / 1000000n);
          append([label, elapsed, ...(fields?.(...args) ?? [])]);
        } catch {
          // Keep the validated prefix if the sink still permits a failure marker.
          try { append(['write-failed']); } catch { /* No further writes. */ }
          stop();
        }
      };
      listeners.push([source,event,listener]);
      source.on(event, listener);
    }
    const prevented = event => typeof event?.defaultPrevented === 'boolean' ? event.defaultPrevented : null;
    const code = value => Number.isSafeInteger(value) ? value : null;
    const status = (value, signal) => [code(value),
      typeof signal === 'string' && Object.hasOwn(signals, signal) ? signal : null];
    // App listeners already installed by the test app run before these passive listeners.
    listen(app, 'before-quit', 'before-quit', event => [prevented(event)]);
    listen(app, 'will-quit', 'will-quit', event => [prevented(event)]);
    listen(app, 'quit', 'quit', (_event, value) => [code(value)]);
    for (const [index, window] of windows.slice(0, maxWindows).entries()) {
      listen(window, 'close', 'window-close', event => [index, prevented(event)]);
      listen(window, 'closed', 'window-closed', () => [index]);
    }
    if (children.length === 1) {
      for (const event of ['exit','close']) listen(children[0], event, 'backend-' + event, status);
    }
    append(['registered', Math.min(windows.length, maxWindows), windows.length > maxWindows,
      children.length === 1 ? 'attached' : children.length > 1 ? 'ambiguous' : 'unavailable']);
    return true;
  } catch {
    stop();
    return false;
  }
}

function validMainEvent(row, windows) {
  if (!Array.isArray(row) || !Number.isSafeInteger(row[1]) || row[1] < 0) return false;
  const [event,, value, extra] = row;
  const quitState = state => state === null || typeof state === 'boolean';
  const exitCode = code => code === null || Number.isSafeInteger(code);
  const windowIndex = Number.isInteger(value) && value >= 0 && value < windows;
  switch (event) {
    case 'before-quit':
    case 'will-quit': return row.length === 3 && quitState(value);
    case 'quit': return row.length === 3 && exitCode(value);
    case 'window-close': return row.length === 4 && windowIndex && quitState(extra);
    case 'window-closed': return row.length === 3 && windowIndex;
    case 'backend-exit':
    case 'backend-close': return row.length === 4 && exitCode(value) &&
      (extra === null || typeof extra === 'string' && Object.hasOwn(constants.signals, extra));
    default: return false;
  }
}

function readMainShutdownJournal(fd, path, owns, summary) {
  // Read only our original descriptor. A replacement at the same path is never opened.
  if (!owns(fs.lstatSync(path, {bigint:true}))) return 'unreadable';
  const stat = fs.fstatSync(fd, {bigint:true});
  if (!owns(stat)) return 'unreadable';
  if (stat.size > nativeShutdownBytes) return 'oversized';
  const bytes = Buffer.alloc(nativeShutdownBytes + 1);
  const size = fs.readSync(fd, bytes);
  if (!size) return 'missing';
  if (size > nativeShutdownBytes) return 'oversized';
  const lines = bytes.toString('utf8', 0, size).split('\n');
  try {
    const header = JSON.parse(lines[0]);
    if (!Array.isArray(header) || header.length !== 4 || header[0] !== 'registered' || lines.length === 1 ||
        !Number.isInteger(header[1]) || header[1] < 0 || header[1] > nativeShutdownWindows ||
        typeof header[2] !== 'boolean' || !['attached','unavailable','ambiguous'].includes(header[3])) {
      return 'malformed';
    }
    summary.registration = 'registered';
    summary.targets = {windows:header[1], windowsTruncated:header[2], backend:header[3]};
    for (let i = 1; i < lines.length - 1; i++) {
      const row = JSON.parse(lines[i]);
      if (Array.isArray(row) && row.length === 1 && row[0] === 'write-failed') return 'write-failed';
      if (Array.isArray(row) && row.length === 1 && row[0] === 'truncated' &&
          summary.events.length === nativeShutdownEvents && i === lines.length - 2) {
        summary.truncated = true;
      } else {
        if (summary.events.length === nativeShutdownEvents || !validMainEvent(row, header[1]) ||
            (row[0].startsWith('backend-') && header[3] !== 'attached')) return 'malformed';
        summary.events.push(row);
      }
    }
    return lines.at(-1) === '' ? 'available' : 'malformed';
  } catch {
    return 'malformed';
  }
}

export function startNativeShutdownObservation(electron, {id, profile}, env) {
  const {GMT_NATIVE_SESSION:session, GMT_NATIVE_SESSION_ROOT:root} = process.env;
  if (!session || !root || !inside(profile, root) || typeof id !== 'string' || !launchId.test(id) ||
      env.GMT_NATIVE_SESSION !== session || env.GMT_NATIVE_SESSION_ROOT !== root ||
      env.IMT_E3B_UI !== '1' || env.IMT_UI_FIXTURE !== '1' || env.IMT_OFFLINE !== '1') return;

  if (fs.realpathSync(root) !== root || fs.realpathSync(profile) !== profile) return;
  const path = join(root, '.gmt-native-shutdown-' + id);
  const summary = {id, clock:'electron-main/registration-ms', registration:'failed',
    capture:'create-failed', targets:null, events:[], truncated:false};
  let fd, identity;
  const owns = stat => stat.isFile() && stat.nlink === 1n &&
    stat.dev === identity?.dev && stat.ino === identity?.ino;
  try {
    fd = fs.openSync(path, 'wx+', 0o600);
    identity = fs.fstatSync(fd, {bigint:true});
    summary.capture = 'missing';
    summary.registration = 'pending';
    // No wait for inspector acknowledgment at launch or during the cleanup deadline.
    void Promise.resolve(electron.evaluate(installMainShutdownObserver, {
      pid:electron.process().pid, profile, session, path, dev:String(identity.dev), ino:String(identity.ino),
      executable:resolve('backend/.venv/bin/python'), fixture:resolve('backend/tests/fixture_launcher.py'),
      maxBytes:nativeShutdownBytes, maxEvents:nativeShutdownEvents, maxWindows:nativeShutdownWindows,
    })).then(ok => { summary.registration = ok === true ? 'registered' : 'failed'; },
      () => { summary.registration = 'failed'; });
  } catch {
    summary.registration = 'failed';
  }

  return outcome => {
    if (fd !== undefined) {
      try {
        if (identity) summary.capture = readMainShutdownJournal(fd, path, owns, summary);
      } catch (error) {
        summary.capture = error?.code === 'ENOENT' ? 'missing' : 'unreadable';
      } finally {
        try {
          if (owns(fs.lstatSync(path, {bigint:true}))) fs.unlinkSync(path);
        } catch (error) {
          if (error?.code !== 'ENOENT') summary.unlinkFailed = true;
        }
        try { fs.closeSync(fd); } catch { /* Never change the original cleanup result. */ }
        fd = undefined;
      }
    }
    const line = nativeShutdownPrefix + JSON.stringify({...summary, outcome});
    if (Buffer.byteLength(line) + 1 <= nativeShutdownBytes) console.error(line);
  };
}

export function createNativeCleanup(record, operationsForLaunch) {
  let closing;
  return () => {
    if (closing) return closing;
    const start = performance.now();
    const elapsed = () => Math.round((performance.now() - start) * 1000) / 1000;
    nativeCheckpoint('cleanup-start', record);
    const operations = operationsForLaunch();
    let finishShutdown;
    const phases = Object.fromEntries(phaseNames.map(name => [
      name, { state: operations[name] ? 'not-started' : 'not-applicable' },
    ]));
    async function run(name) {
      const phase = phases[name];
      phase.startMs = elapsed();
      phase.state = 'started';
      try {
        await operations[name]();
        phase.state = 'completed';
      } catch (error) {
        phase.state = 'failed';
        throw error;
      } finally {
        phase.endMs = elapsed();
      }
    }
    function report(outcome) {
      try {
        if (!process.env.GMT_NATIVE_SESSION) return;
        const line = phasePrefix + JSON.stringify({ id: record.id, elapsedMs: elapsed(), outcome, phases });
        if (Buffer.byteLength(line) + 1 <= 1024) console.error(line);
      } catch {
        // An unavailable diagnostic sink must preserve the original cleanup outcome.
      } finally {
        try { finishShutdown?.(record.id, phases.playwright); } catch { /* Preserve the cleanup outcome. */ }
      }
    }
    function reportNative(outcome) {
      try { operations.nativeShutdown?.(outcome); } catch { /* Preserve the cleanup outcome. */ }
    }
    closing = boundedNativeOperation('Electron and profile cleanup', async () => {
      const errors = [];
      if (operations.playwright) {
        if (process.env.GMT_NATIVE_SESSION && operations.electron) {
          finishShutdown = observeShutdown(operations.electron, elapsed);
        }
        try { await run('playwright'); } catch (error) { errors.push(error); }
      }
      // A close failure retains both markers. A lease error still permits lock validation.
      if (!errors.length) {
        for (const name of ['lease', 'marker']) {
          if (operations[name]) {
            try { await run(name); } catch (error) { errors.push(error); }
          }
        }
      }
      if (errors.length) throw new AggregateError(errors, 'Native cleanup failed');
      await run('closedLog');
    }).then(
      () => {
        nativeCheckpoint('cleanup-complete', record);
        report('success');
        reportNative('success');
      },
      error => {
        // Queue evidence before cleanup-error can trigger the parent runner's cleanup.
        reportNative('failure');
        nativeCheckpoint('cleanup-error', { ...record, detail: error.message });
        report('failure');
        throw error;
      },
    );
    return closing;
  };
}

export const _electron = { ...real, async launch(options) {
  const checked = await validateLaunch(options);
  const id = randomUUID();
  const owner = process.pid;
  const lock = join(checked.profile, '.imt-test-owner.json');
  const token = randomUUID();
  const executable = await realpath(options.executablePath);
  const record = { id, profile: checked.profile, lock, lease: checked.lease, executable };
  const log = row => appendFile('test-results/macos-launches.jsonl',
    JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n');
  let app, locked = false;
  nativeCheckpoint('launch-reserved', record);
  const cleanup = createNativeCleanup(record, () => ({
    electron: app?.electron,
    nativeShutdown: app?.nativeShutdown,
    playwright: app?.close,
    lease: checked.lease && (() => releaseNativeMarker(checked.lease, checked.leaseToken, owner, 'owner')),
    marker: locked && (async () => {
      await releaseNativeMarker(lock, token, owner);
      locked = false;
    }),
    closedLog: () => log({ event: 'closed', profile: checked.profile }),
  }));

  try {
    await writeFile(lock, JSON.stringify({ token, pid: owner }), { flag: 'wx', mode: 0o600 });
    locked = true;
    const childEnv = { ...checked.env };
    delete childEnv.ELECTRON_RUN_AS_NODE;
    const electron = await real.launch({ ...options, env: childEnv });
    app = { electron, close: electron.close.bind(electron) };
    const pid = electron.process().pid;
    nativeCheckpoint('launch-process', { ...record, pid });
    const actual = await boundedNativeOperation('Validate Electron test profile', async () =>
      realpath(await electron.evaluate(({ app }) => app.getPath('userData'))));
    assert.equal(actual, checked.profile, 'Actual userData must match before any test interaction');
    const sourceMac = executable === await realpath(sourceElectron) && process.platform === 'darwin';
    if (sourceMac) {
      // Restore a usable size when macOS shrinks the initial window to the host display.
      await electron.firstWindow({ timeout: options.timeout });
      await boundedNativeOperation('Size Electron test window', () => electron.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0];
        const [width, height] = window.getSize();
        if (width < 1440 || height < 920) window.setSize(Math.max(width, 1440), Math.max(height, 920));
      }));
    }
    await log({ event: 'verified_launch', profile: actual, executable: options.executablePath, pid });
    nativeCheckpoint('launch-verified', { ...record, pid });
    // Other scripts reuse the E3B fixture flags. Limit registration to this script.
    if (sourceMac && process.argv[1] === resolve('scripts/custom-stage67e3b-ui.mjs')) {
      try { app.nativeShutdown = startNativeShutdownObservation(electron, record, checked.env); }
      catch { /* Diagnostics must preserve the verified launch. */ }
    }
    electron.close = cleanup;
    return electron;
  } catch (error) {
    try { await cleanup(); } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Electron launch and cleanup failed');
    }
    throw error;
  }
} };
