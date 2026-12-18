import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, statfsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, isAbsolute, join, relative, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import sourceRevision from '../build/source-revision.cjs';

const require = createRequire(import.meta.url);
const reference = ['EQUITY_L.csv', 'SME_EQUITY_L.csv', 'index-verification.json'];
const outside = path => relative(process.cwd(), path).startsWith('../');

export function checkResources(folder) {
  assert(lstatSync(folder).isDirectory(), 'Expected an instrument directory');
  assert.deepEqual(readdirSync(folder).sort(), reference, 'Unexpected backend resources');
  for (const name of reference) {
    const file = lstatSync(join(folder, name));
    assert(file.isFile() && file.nlink === 1 && file.size > 0, 'Expected independent regular files');
  }
}

export function checkName(name) {
  if (/\.pem$/i.test(name)) assert.equal(name, 'backend/_internal/certifi/cacert.pem');
  assert(!/(^|[/\\])(private-membership|user data|local storage|cookies|login data|profiles?|backups?|app-update\.yml|update\.v1|nifty-membership[^/]*|.*\.private\.json|.*\.(?:db|sqlite3?|key|pfx|p12|jks|bak|mobileprovision|keychain-db)(?:-(?:shm|wal|journal))?)($|[/\\])/i.test(name),
    'Forbidden private or updater resource');
}

export async function verifyPrivateApp(folder, stage, revision) {
  const {listPackage, extractFile} = require('@electron/asar');
  const resources = join(folder, 'GLOBAL MARKET TERMINAL.app/Contents/Resources');
  const archive = join(resources, 'app.asar');
  const meta = JSON.parse(extractFile(archive, 'package.json'));
  assert(meta.privateCandidate === true && meta.updateReadiness === 'blocked-unsigned' &&
    meta.releaseChannel === 'stable' && meta.sourceRevision === revision, 'Private identity mismatch');
  for (const name of listPackage(archive)) checkName(name);
  assert(!existsSync(join(resources, 'app-update.yml')));
  const bytes = readFileSync(archive);
  assert(!bytes.includes(Buffer.from('SQLite format 3\0')), 'SQLite in ASAR');
  assert(!/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(bytes.toString('latin1')), 'Private key in ASAR');
  for (const name of readdirSync(resources, {recursive:true})) {
    checkName(name);
    const file = join(resources, name);
    if (lstatSync(file).isSymbolicLink()) {
      assert(realpathSync(file).startsWith(realpathSync(resources) + '/'), 'External resource link');
    }
  }
  const bundled = join(resources, 'backend/_internal/resources');
  checkResources(bundled);
  for (const name of reference) {
    assert(readFileSync(join(bundled, name)).equals(readFileSync(join(stage, 'resources', name))),
      'Instrument resource mismatch');
  }
}

export function privateOptions(env, args) {
  assert(args.length === 0 && (!env.GMT_SIGNED_RELEASE || env.GMT_SIGNED_RELEASE === '0'),
    'Private builds accept no signing, publication or command overrides');
  const output = env.GMT_MAC_OUTPUT;
  assert(output && isAbsolute(output) && outside(output) && !existsSync(output) &&
    outside(realpathSync(dirname(output))), 'Choose a fresh absolute output outside the checkout');
  return output;
}

function main() {
  assert(process.platform === 'darwin' && process.arch === 'arm64', 'Native Apple Silicon required');
  const output = privateOptions(process.env, process.argv.slice(2));
  process.umask(0o077);
  const revision = sourceRevision();
  assert(revision, 'Clean official-origin revision required');
  for (const folder of [process.cwd(), dirname(output), tmpdir()]) {
    const disk = statfsSync(folder);
    assert(disk.bavail * disk.bsize >= 2 * 1024 ** 3, 'At least 2 GiB free required');
  }
  const stage = mkdtempSync(join(realpathSync(tmpdir()), 'gmt-private-mac-'));
  console.log('Private build staging', stage);
  const resources = join(stage, 'resources');
  const python = resolve('backend/.venv/bin/python');
  const env = {
    HOME: process.env.HOME, PATH: dirname(python) + ':' + process.env.PATH, TMPDIR: tmpdir(),
    LANG: 'en_US.UTF-8', GMT_MAC_OUTPUT: output, GMT_PRIVATE_STAGE: stage,
    GMT_SIGNED_RELEASE: '0', CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    PYTHONNOUSERSITE: '1', PYINSTALLER_CONFIG_DIR: join(stage, 'pyinstaller'),
    RUNNER_TEMP: stage, GMT_OFFICIAL_TEST_DIRECTORY: resources
  };
  const run = (command, args) => execFileSync(command, args, {env, stdio:'inherit'});
  run('npm', ['run', 'build']);
  run(process.execPath, ['scripts/verify-official-test-directory.mjs']);
  copyFileSync('backend/resources/index-verification.json', join(resources, reference[2]));
  checkResources(resources);
  run(python, ['-m', 'PyInstaller', '--clean', '--noupx', '--onedir', '--name', 'imt-backend',
    '--distpath', join(stage,'dist'), '--workpath', join(stage,'work'), '--specpath', stage,
    '--paths', 'backend', '--add-data', resources + ':resources', '--collect-submodules', 'uvicorn',
    ...['yfinance','curl_cffi','certifi','exchange_calendars','tzdata','websockets'].flatMap(p => ['--collect-all', p]),
    'backend/launcher.py']);
  checkResources(join(stage, 'dist/imt-backend/_internal/resources'));
  assert.equal(sourceRevision(), revision);
  mkdirSync(output, {mode:0o700});
  run(process.execPath, [require.resolve('electron-builder/cli.js'), '--mac', '--arm64',
    '--config', 'build/private-mac.config.cjs', '--config.electronDist=node_modules/electron/dist',
    '--publish', 'never']);
  assert.equal(sourceRevision(), revision);
  console.log('Private ARM64 candidate', revision, output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
