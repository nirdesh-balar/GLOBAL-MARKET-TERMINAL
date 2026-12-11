// Project test launches fail before spawning an app when identity/profile is unsafe.
import{_electron as real}from'playwright/test';import assert from'node:assert/strict';import{realpath,mkdir,writeFile,unlink,appendFile}from'node:fs/promises';import{tmpdir}from'node:os';import{resolve,join,dirname,isAbsolute}from'node:path';import{randomUUID}from'node:crypto';import{execFileSync}from'node:child_process';
import{extractFile}from'@electron/asar';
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
 const meta=JSON.parse(extractFile(join(root,'Contents/Resources/app.asar'),'package.json'));assert.ok(['1.0.0','1.1.0-rc.1','1.1.0-rc.2','1.1.0-rc.3','1.1.0-rc.4','1.1.0-rc.5','1.1.0-rc.6','1.1.0-rc.7','1.1.0-rc.8'].includes(meta.version),'Version must match release baseline or candidate');assert.equal(meta.releaseChannel,'stable');
 assert.ok(!root.includes('release-v0.7.0')&&!root.includes('work/stage7/'),'Protected older apps may never launch from the public-release tests');
 assert.deepEqual(options.args,[],'Native test arguments may not redirect application/profile selection');
 assert.equal(id,bundle,'Archived previews cannot be launched by project tests');assert.equal(env.IMT_EXPECT_PREVIEW,marker,'Mismatched preview identity');
 const dir=join(dirname(root),'.gmt-stage7-test-sessions');await mkdir(dir,{recursive:true,mode:0o700});const token=randomUUID(),lease=join(dir,token+'.json');await writeFile(lease,JSON.stringify({version:1,marker,profile,token,owner:process.pid}),{flag:'wx',mode:0o600});
 return{profile,lease,leaseToken:token,env:{...env,IMT_AUTOMATED_TEST:'1',IMT_TEST_LEASE:token}};
}
// A terminal snapshot on a separate channel keeps late work outside the lifecycle journal.
const phasePrefix = 'GMT cleanup phases ';
const phaseNames = ['playwright', 'lease', 'marker', 'closedLog'];

export function createNativeCleanup(record, operationsForLaunch) {
  let closing;
  return () => {
    if (closing) return closing;
    const start = performance.now();
    const elapsed = () => Math.round((performance.now() - start) * 1000) / 1000;
    nativeCheckpoint('cleanup-start', record);
    const operations = operationsForLaunch();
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
      if (!process.env.GMT_NATIVE_SESSION) return;
      try {
        const line = phasePrefix + JSON.stringify({ id: record.id, elapsedMs: elapsed(), outcome, phases });
        if (Buffer.byteLength(line) + 1 <= 1024) console.error(line);
      } catch {
        // An unavailable diagnostic sink must preserve the original cleanup outcome.
      }
    }
    closing = boundedNativeOperation('Electron and profile cleanup', async () => {
      const errors = [];
      if (operations.playwright) {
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
      },
      error => {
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
    app = { close: electron.close.bind(electron) };
    const pid = electron.process().pid;
    nativeCheckpoint('launch-process', { ...record, pid });
    const actual = await boundedNativeOperation('Validate Electron test profile', async () =>
      realpath(await electron.evaluate(({ app }) => app.getPath('userData'))));
    assert.equal(actual, checked.profile, 'Actual userData must match before any test interaction');
    if (executable === await realpath(sourceElectron) && process.platform === 'darwin') {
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
    electron.close = cleanup;
    return electron;
  } catch (error) {
    try { await cleanup(); } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Electron launch and cleanup failed');
    }
    throw error;
  }
} };
