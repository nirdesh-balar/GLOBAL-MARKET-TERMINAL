import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {constants} from 'node:fs';
import {access, lstat, mkdir, open, readFile, realpath, unlink} from 'node:fs/promises';
import {resolve, dirname, join} from 'node:path';
import {randomUUID} from 'node:crypto';
import sourceRevision from '../build/source-revision.cjs';
import {inside} from './native-cleanup.mjs';

// Reject redirects, non-directories and non-writable ledgers before Electron owns a window.
export async function prepareDiagnosticOutput(root, category) {
  assert.ok(['global','trend','momentum'].includes(category));
  const results = join(root,'test-results');
  const destination = join(results,category);
  for (const directory of [results,destination]) {
    await mkdir(directory,{recursive:true,mode:0o700});
    assert.equal(await realpath(directory), directory);
    const probe = join(directory,'.write-check-'+randomUUID());
    const handle = await open(probe,'wx',0o600);
    try { await handle.close(); } finally { await unlink(probe); }
  }
  const ledger = join(results,'macos-launches.jsonl');
  const file = await open(ledger,constants.O_CREAT | constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,0o600);
  try { assert.ok((await file.stat()).isFile()); } finally { await file.close(); }
  return destination;
}

export async function verifyDiagnosticSource(head,tree) {
  assert.match(head,/^[a-f0-9]{40}$/);
  assert.match(tree,/^[a-f0-9]{40}$/);
  assert.equal(sourceRevision(),head,'Expected a clean checkout of the specified official source');
  assert.equal(execFileSync('git',['rev-parse','HEAD^{tree}'],{encoding:'utf8'}).trim(),tree);
  const main = await readFile('desktop/dist-electron/main.cjs','utf8');
  assert.equal(main.match(/^var performanceRevision = (?:import_electron\d*\.)?app\.isPackaged \? metadata\.sourceRevision : "([0-9a-f]{40})";$/m)?.[1],head,'Stale Electron build');
}

export async function prepareDiagnosticLaunch(options, category) {
  const env = options.env;
  const profile = await realpath(env.IMT_TEST_DATA_DIR);
  assert.ok(inside(profile,await realpath(tmpdir())),'Disposable profile required');
  assert.deepEqual(options.args,['.']);
  assert.equal(await realpath(options.executablePath),await realpath(resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')));
  if (env.GMT_NATIVE_SESSION_ROOT || env.GMT_DIAGNOSTIC_HEAD || env.GMT_DIAGNOSTIC_TREE) {
    assert.match(env.GMT_NATIVE_SESSION ?? '',/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    assert.equal(dirname(profile),await realpath(env.GMT_NATIVE_SESSION_ROOT));
  }
  if (env.GMT_DIAGNOSTIC_HEAD || env.GMT_DIAGNOSTIC_TREE) {
    await verifyDiagnosticSource(env.GMT_DIAGNOSTIC_HEAD,env.GMT_DIAGNOSTIC_TREE);
  }
  // isolated-electron also verifies executable, profile containment and the exclusive owner marker.
  return prepareDiagnosticOutput(await realpath('.'), category);
}

export async function buildFullscreenObserver(profile) {
  const headers = [resolve(dirname(process.execPath),'../include/node'),'/usr/local/include/node','/opt/homebrew/include/node'];
  for (const dir of headers) {
    try { await access(join(dir,'node_api.h')); } catch { continue; }
    const output = join(profile,'fullscreen-observer.node');
    assert.ok(inside(output,profile) && !(await lstat(output).catch(e=>{if(e.code!=='ENOENT')throw e;})));
    execFileSync('/usr/bin/clang++',['-std=c++17','-fobjc-arc','-bundle','-undefined','dynamic_lookup','-I'+dir,'-framework','AppKit','scripts/fullscreen-failure-observer.mm','-o',output],{timeout:10000,stdio:'pipe'});
    return output;
  }
  throw Error('Node N-API headers unavailable');
}
