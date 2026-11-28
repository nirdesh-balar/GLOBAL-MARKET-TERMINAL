import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'gmt-source-revision-'));
const helper = resolve('build/source-revision.cjs');
const repository = 'nirdesh-balar/GLOBAL-MARKET-TERMINAL';
const https = 'https://github.com/' + repository;
const validOrigins = [https + '.git', https, 'git@github.com:' + repository + '.git'];
const env = { ...process.env, GMT_SIGNED_RELEASE: '0' };
const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const probe = (signed = false) => spawnSync(process.execPath,
  ['-e', 'console.log(JSON.stringify(require(process.argv[1])()))', helper],
  { cwd: root, encoding: 'utf8', env: { ...env, GMT_SIGNED_RELEASE: signed ? '1' : '0',
    GITHUB_SHA: 'f'.repeat(40) } });
const revision = () => {
  const result = probe();
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
};
const rejectsSigned = () => {
  const result = probe(true);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Signed releases require the exact clean official-origin source revision/);
};
const origin = url => git('remote', 'set-url', 'origin', url);
const commit = () => git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
  '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Source revision fixture');

try {
  assert.equal(revision(), null, 'Non-Git checkout');
  rejectsSigned();
  git('init', '-q');
  git('remote', 'add', 'origin', https);
  assert.equal(revision(), null, 'Unborn HEAD');
  writeFileSync(join(root, 'fixture.txt'), 'synthetic source\n');
  git('add', 'fixture.txt');
  commit();
  const head = git('rev-parse', 'HEAD');
  for (const url of validOrigins) {
    origin(url);
    assert.equal(revision(), head, url);
    const signed = probe(true);
    assert.equal(signed.status, 0, signed.stderr);
    assert.equal(JSON.parse(signed.stdout), head);
  }
  for (const url of [
    'https://github.com/another-owner/GLOBAL-MARKET-TERMINAL',
    'https://github.com.example.invalid/' + repository,
    https + '/extra',
    'https://github.com/another-repository/' + repository,
    'https://github.com@lookalike.example.invalid/' + repository,
    'https://fixture@github.com/' + repository,
    https + '?redirect=1',
    'http://github.com/' + repository,
    'ssh://git@github.com/' + repository + '.git',
  ]) {
    origin(url);
    assert.equal(revision(), null, url);
  }
  rejectsSigned();
  const alias = 'https://example.invalid/' + repository;
  origin(alias);
  git('config', '--local', 'url.' + https + '.insteadOf', alias);
  assert.equal(git('remote', 'get-url', 'origin'), https);
  assert.equal(revision(), null, 'Reject an unapproved configured URL rewritten to the official origin');
  git('config', '--local', '--unset', 'url.' + https + '.insteadOf');
  origin(https);
  git('remote', 'set-url', '--add', 'origin', alias);
  assert.equal(revision(), null, 'Reject additional origin URLs');
  git('remote', 'set-url', '--delete', 'origin', '^https://example\\.invalid/');
  git('config', '--local', 'url.' + alias + '.insteadOf', https);
  assert.equal(git('remote', 'get-url', 'origin'), alias);
  assert.equal(revision(), null, 'Reject rewriting the official URL to an unapproved destination');
  git('config', '--local', '--unset', 'url.' + alias + '.insteadOf');

  writeFileSync(join(root, 'fixture.txt'), 'dirty source\n');
  assert.equal(revision(), null, 'Dirty tracked file');
  rejectsSigned();
  git('restore', 'fixture.txt');
  git('config', '--local', 'status.showUntrackedFiles', 'no');
  writeFileSync(join(root, 'extra.txt'), 'untracked source\n');
  assert.equal(revision(), null, 'Config cannot hide untracked source');
  rmSync(join(root, 'extra.txt'));
  const headFile = join(root, '.git', 'HEAD');
  const originalHead = readFileSync(headFile);
  writeFileSync(headFile, 'f'.repeat(40) + '\n');
  assert.equal(revision(), null, 'HEAD must resolve to an actual commit');
  rejectsSigned();
  writeFileSync(headFile, originalHead);

  // Build the actual Electron entry points from a clean disposable source checkout.
  mkdirSync(join(root, 'desktop'));
  for (const path of ['desktop/electron', 'desktop/src', 'scripts/build-electron.mjs', 'build/source-revision.cjs']) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    cpSync(resolve(path), join(root, path), { recursive: true });
  }
  writeFileSync(join(root, '.gitignore'), 'node_modules/\ndesktop/dist-electron/\n');
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'dir');
  git('add', '.');
  commit();
  const buildHead = git('rev-parse', 'HEAD');
  for (const url of validOrigins.slice(0, 2)) {
    origin(url);
    assert.equal(git('status', '--porcelain'), '');
    execFileSync(process.execPath, ['scripts/build-electron.mjs'], { cwd: root, env, stdio: 'pipe' });
    const main = readFileSync(join(root, 'desktop/dist-electron/main.cjs'), 'utf8');
    assert.ok(main.includes(JSON.stringify(buildHead)), 'Electron build embeds the verified source SHA for ' + url);
  }
  console.log('PASS source origin allowlist, signed-release rejection, clean HEAD verification and two actual Electron builds.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
