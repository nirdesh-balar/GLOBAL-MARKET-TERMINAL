import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync, mkdtempSync, rmSync, writeFileSync, symlinkSync, unlinkSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkName, checkResources, privateOptions} from './package-private-mac.mjs';

const require = createRequire(import.meta.url);
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'gmt-private-config-'));
  t.after(() => rmSync(dir, {recursive:true}));
  return dir;
}

test('private packaging requires a new external output and cannot request publication or signing', t => {
  const dir = scratch(t);
  const env = {GMT_MAC_OUTPUT:join(dir, 'candidate')};
  assert.equal(privateOptions(env, []), env.GMT_MAC_OUTPUT);
  for (const output of [undefined, 'relative', dir, join(process.cwd(), 'out')]) {
    assert.throws(() => privateOptions({GMT_MAC_OUTPUT:output}, []));
  }
  assert.throws(() => privateOptions({...env, GMT_SIGNED_RELEASE:'1'}, []));
  assert.throws(() => privateOptions(env, ['--publish', 'always']));
});

test('only the three instrument resources are eligible, without symlinks or extra files', t => {
  const dir = scratch(t);
  for (const file of ['index-verification.json','EQUITY_L.csv','SME_EQUITY_L.csv']) {
    writeFileSync(join(dir,file), 'test-only resource name check');
  }
  checkResources(dir);
  const extra = join(dir,'other');
  writeFileSync(extra,'unexpected');
  assert.throws(() => checkResources(dir));
  unlinkSync(extra);
  const csv = join(dir, 'EQUITY_L.csv');
  unlinkSync(csv);
  assert.throws(() => checkResources(dir));
  symlinkSync(join(dir, 'SME_EQUITY_L.csv'),csv);
  assert.throws(() => checkResources(dir));
});

test('private files and update configuration are forbidden throughout the package', () => {
  for (const name of ['terminal.sqlite3','terminal.sqlite3-wal','private-membership/info','local.key',
    'update.v1','NIFTY-membership.v1.json','backup/x','profiles/x','User Data/Preferences',
    'cert.p12','secret.pem','app-update.yml','audit.private.json']) {
    assert.throws(() => checkName('sub/' + name), name);
  }
  checkName('backend/_internal/certifi/cacert.pem');
  checkName('backend/_internal/resources/EQUITY_L.csv');
});

test('private config keeps stable identity, isolates the frozen backend and disables publishing', t => {
  const dir = scratch(t);
  process.env.GMT_PRIVATE_STAGE = dir;
  process.env.GMT_MAC_OUTPUT = join(dir,'out');
  process.env.GMT_SIGNED_RELEASE = '0';
  const pub = require('../build/public-mac.config.cjs');
  const priv = require('../build/private-mac.config.cjs');
  assert.equal(priv.appId, pub.appId);
  assert.equal(priv.extraMetadata.releaseChannel, 'stable');
  assert.equal(priv.extraMetadata.updateReadiness, 'blocked-unsigned');
  assert.equal(priv.extraMetadata.privateCandidate, true);
  assert.equal(priv.mac.identity, '-');
  assert.equal(priv.publish, null);
  assert.deepEqual(priv.extraResources, [{from:dir + '/dist/imt-backend',to:'backend'}]);
  assert.equal(pub.publish[0].provider, 'github');
  assert.equal(pub.extraMetadata.privateCandidate, undefined);
  assert.equal(pub.extraResources[0].from, 'backend/dist-public/imt-backend');
  const script = readFileSync(new URL('package-public-mac.mjs',import.meta.url), 'utf8');
  assert.equal(script.match(/backend\.app\.nifty_delivery/g)?.length, 2);
  assert(script.indexOf('backend.app.nifty_delivery') < script.indexOf('PyInstaller'));
});

test('public verifier refuses an unlicensed offline publication', {skip: process.platform !== 'darwin'}, async t => {
  const {spawnSync} = await import('node:child_process');
  const python = existsSync('backend/.venv/bin/python') ? 'backend/.venv/bin/python' : 'python3';
  const result = spawnSync(python, ['-B', '-m', 'backend.app.nifty_delivery', scratch(t)],
    {encoding:'utf8'});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /422: No licensed offline dataset\./);
});
