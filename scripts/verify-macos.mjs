if(process.platform!=='darwin'||process.arch!=='arm64')throw Error('Native Apple Silicon macOS is required');
import { lstat,mkdir,readFile,realpath,writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLEANUP_BUDGET_MS, inside } from './native-cleanup.mjs';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { runNativeScript,persistNativeResult,nativeScriptBudget } from './native-script-runner.mjs';
import {entryScripts,entryClassification} from './native-entry-recovery.mjs';
import { calculations, interactions, partitions, officialScripts, expectedLaunches } from './acceptance-inventory.mjs';
import { checkoutIdentity, requirePartitionEnvironment, verifiedReceipt } from './ci-acceptance.mjs';
export function suiteSelection(args, hosted) {
  if (args.some(arg => arg.startsWith('--ui-partition'))) {
    const mode = args.length === 1 && {'--ui-partition=1':'ui-partition-1', '--ui-partition=2':'ui-partition-2'}[args[0]];
    if (!mode) throw Error('Partition acceptance requires one fixed partition mode');
    return {mode, selected:partitions[mode], official:false, resume:false, rerun:new Set(), failFast:false};
  }
  const failFast = args.includes('--fail-fast');
  if (failFast && (hosted || args.length !== 2 || !args.includes('--ui'))) {
    throw Error('--fail-fast requires a fresh complete local --ui run');
  }
  const official = args.includes('--official-ui');
  if ((official && args.length !== 1) ||
      (hosted && (args.length > 1 || args.some(arg => !['--official-ui','--math','--ui'].includes(arg))))) {
    throw Error('Acceptance requires a single complete mode');
  }

  const resume = args.includes('--resume');
  const rerun = new Set((args.find(arg => arg.startsWith('--rerun='))?.slice(8) || '').split(',').filter(Boolean));
  const focused = args.includes('--cleanup-focused');
  const mode = official ? 'official-ui' : focused ? 'cleanup-focused' : args.includes('--math') ? 'math' : args.includes('--ui') ? 'ui' : 'all';
  const selected = official ? officialScripts : focused ? [
    'custom-stage67e3b-ui.mjs', 'volume-legend-ui.mjs', 'analysis-stage67d-ui.mjs',
    'volume-stage67e3a-ui.mjs', 'custom-stage67e3b-ui.mjs', 'layout-stage67f-ui.mjs',
  ] : mode === 'math' ? calculations : mode === 'ui' ? interactions : [...calculations, ...interactions];
  return { mode, selected, official, resume, rerun, failFast };
}

async function requireOfficialInputs() {
  const directory = process.env.GMT_OFFICIAL_TEST_DIRECTORY;
  if (!directory || !isAbsolute(directory) || process.env.IMT_OFFLINE !== '1' || process.env.GMT_SYNTHETIC_DIRECTORY) {
    throw Error('Official native acceptance requires isolated offline official inputs');
  }
  const root = await realpath(directory).catch(() => null);
  if (!root || root === await realpath('.') || !inside(root, await realpath(process.env.RUNNER_TEMP || tmpdir())) || inside(root, await realpath('.'))) {
    throw Error('Official inputs must be staged outside the checkout in a temporary directory');
  }
  for (const [board, file] of [['MAINBOARD','EQUITY_L.csv'], ['SME','SME_EQUITY_L.csv']]) {
    // Reuse the download step's independent schema, synthetic-input and coverage checks.
    try {
      const csv = await readFile(join(root, file));
      execFileSync('python3', ['-B','backend/tests/directory_reference.py',board], {
        input:csv, stdio:['pipe','ignore','ignore'],
      });
    } catch {
      throw Error('Official directory validation failed for ' + board);
    }
  }
}

const launchSteps = ['launch-reserved','launch-process','launch-verified','cleanup-start','cleanup-complete'];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
async function markerRemoved(path) {
  try { await lstat(path); return false; }
  catch (error) { return error.code === 'ENOENT'; }
}

export function officialEvidence(row, events, runId, seenLaunches) {
  return lifecycleEvidence(row, events, runId, seenLaunches, 2);
}

async function lifecycleEvidence(row, events, runId, seenLaunches, requiredLaunches) {
  const grouped = new Map();
  for (const event of events) {
    if (!launchSteps.includes(event.event) && event.event !== 'cleanup-error') continue;
    if (!grouped.has(event.id)) grouped.set(event.id, []);
    grouped.get(event.id).push(event);
  }
  const launches = [];
  for (const [id, records] of grouped) {
    const [reserved, processEvent, verified, start, end] = records;
    const ordered = records.length === launchSteps.length && records.every((event, i) =>
      event.event === launchSteps[i] && event.script === row.script && event.profile === reserved.profile &&
      event.lock === reserved.lock && event.executable === reserved.executable && event.lease === reserved.lease);
    const sameProcess = Number.isSafeInteger(processEvent?.pid) && processEvent.pid > 0 && processEvent.pid === verified?.pid;
    const duration = start?.event === 'cleanup-start' && end?.event === 'cleanup-complete' ? end.at - start.at : null;
    const safeId = typeof id === 'string' && uuid.test(id);
    const unique = safeId && !seenLaunches.has(id);
    seenLaunches.add(id);
    const validLock = typeof reserved.profile === 'string' && inside(reserved.profile, row.sessionRoot) &&
      reserved.lock === join(reserved.profile, '.imt-test-owner.json') && reserved.lease === undefined;
    const markers = validLock && await markerRemoved(reserved.lock);
    const matched = ordered && sameProcess && unique && Number.isSafeInteger(duration) && duration >= 0 && duration <= CLEANUP_BUDGET_MS;
    launches.push({ id:safeId ? id : null, verified:unique && sameProcess && verified?.event === 'launch-verified',
      cleanup_started:records.some(e => e.event === 'cleanup-start'), cleanup_completed:records.some(e => e.event === 'cleanup-complete'),
      matched, cleanup_ms:duration, marker_removed:markers });
  }
  const inspected = row.failure?.kind !== 'process-inspection-unavailable' && !events.some(e => e.event === 'cleanup-inspection-error');
  const owned = inspected && Array.isArray(row.remaining_owned) ? row.remaining_owned.length : null;
  const ambiguous = inspected && Array.isArray(row.ambiguous_processes) ? row.ambiguous_processes.length : null;
  const closed = pipe => pipe?.end === true && pipe?.close === true;
  const stdout = closed(row.pipes?.stdout), stderr = closed(row.pipes?.stderr);
  const cleanupVerified = (!row.failure || row.failure.kind === 'child-nonzero') && launches.length === requiredLaunches && launches.every(l => l.matched && l.marker_removed) &&
    owned === 0 && ambiguous === 0 && row.forcedCleanup === false;
  const passed = cleanupVerified && !row.failure && row.exit_code === 0 && stdout && stderr &&
    row.childExit?.code === 0 && row.childExit.signal === null && row.childClose?.code === 0 && row.childClose.signal === null;
  return { run_id:runId, script:row.script, launches, verified_launches:launches.filter(l => l.verified).length,
    matched_cleanups:launches.filter(l => l.matched).length, pending_cleanups:launches.filter(l => l.cleanup_started && !l.cleanup_completed).length,
    child_exit:row.childExit?.code ?? null, child_close:row.childClose?.code ?? null, stdout_closed:stdout, stderr_closed:stderr,
    elapsed_ms:row.elapsed_ms, remaining_owned:owned, ambiguous, forced_cleanup:row.forcedCleanup,
    cleanup:cleanupVerified ? 'verified' : 'unverified', acceptance:passed ? 'PASS' : 'FAIL' };
}

export async function runSuite({ mode, selected, official, resume, rerun, failFast }) {
  const partition = Object.hasOwn(partitions, mode);
  if (partition) requirePartitionEnvironment(process.env);
  if (official) await requireOfficialInputs();
  const acceptance = partition || official || mode === 'math';
  const identity = acceptance ? checkoutIdentity() : undefined;
  const seenLaunches = new Set();
  const file = 'test-results/macos-' + mode + '.json';
  const checkpointPath = file.replace(/\.json$/, '-checkpoints.jsonl');
  const runId = randomUUID();
  const deadline = Date.now() + (mode === 'math' ? 6 : 48) * 60 * 1000;
  const interrupted = new AbortController();
  for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal, () => interrupted.abort(signal));
  await mkdir('test-results', { recursive: true });
  let previous = [];
  if (resume) {
    try { previous = JSON.parse(await readFile(file, 'utf8')).results; }
    catch { /* A missing local result starts a new suite. */ }
  }
  await writeFile(checkpointPath, '');
  const mark = event => appendFileSync(checkpointPath, JSON.stringify({ ...event, runId }) + '\n');
  const results = [];
  const saveResults = complete => persistNativeResult(file, {
    identity, mode, run_id:runId, complete, expected_scripts:selected.length,
    host_platform:process.platform, host_architecture:process.arch,
    ...(failFast ? { fail_fast:true, undispatched:selected.slice(results.length) } : {}),
    results, fixtures_not_live_market_acceptance:true,
  });
  await saveResults(false);
  for (const script of selected) {
    const old = previous.find(row => row.script === script && row.exit_code === 0);
    if (old && !rerun.has(script)) {
      results.push({ ...old, reused:true });
      await saveResults(false);
      continue;
    }
    mark({ event:'dispatch', at:Date.now(), script });
    console.log('RUN ' + process.platform + ' ' + script);
    const events = [];
    const checkpoint = official || partition ? event => { mark(event); events.push(event); } : mark;
    const entryCheck = entryScripts.includes(script);
    const evidenceEnv = entryCheck ? {...process.env,GMT_UI_EVIDENCE_DEADLINE:String(deadline),GMT_FULLSCREEN_SCRIPT_DEADLINE:String(Date.now()+nativeScriptBudget(script))} : ['terminal-ui.mjs','watchlist-refresh-race-ui.mjs','b4-indicators-ui.mjs','balance-of-power-ui.mjs','global-ui.mjs','trend-stage67e1-ui.mjs'].includes(script)
      ? { ...process.env, GMT_UI_EVIDENCE_DEADLINE:String(deadline) } : process.env;
    const row = await runNativeScript(script, { mark:checkpoint, deadline, interrupted:interrupted.signal, forward:!official, env:evidenceEnv });
    if (official || partition) {
      const evidence = await lifecycleEvidence(row, events, runId, seenLaunches, official ? 2 : expectedLaunches[script]);
      if (official) row.official_evidence = evidence;
      else row.partition_evidence = evidence;
      console.log((official ? 'GMT official native ' : 'GMT partition native ') + JSON.stringify(evidence));
      if (evidence.acceptance !== 'PASS' && row.exit_code === 0) {
        row.failure = { kind:official ? 'official-evidence-unverified' : 'partition-evidence-unverified' };
        row.exit_code = 1;
      }
      const warm = row.output.match(/^Warm eight-chart restore: (\d+)ms$/m);
      if (official && script === 'terminal-ui.mjs' && warm) console.log('Warm eight-chart restore: ' + warm[1] + 'ms');
    }
    if (entryCheck) {
      row.native_entry = entryClassification(row.output,row.exit_code===0);
      console.log('GMT fullscreen result '+script+' '+row.native_entry);
      if (row.exit_code===0 && !row.native_entry.startsWith('PASS_')) {
        row.exit_code=1;
        row.failure={kind:'fullscreen-evidence-unverified'};
      }
    }
    results.push(row);
    await saveResults(false);
    mark({ event:'result-persisted', at:Date.now(), script, exit_code:row.exit_code });
    if (failFast && row.exit_code !== 0) break;
    if (row.failure && row.failure.kind !== 'child-nonzero') break;
  }
  const complete = results.length === selected.length;
  await saveResults(complete);
  const failed = results.filter(row => row.exit_code !== 0);
  if (failed.length || !complete) {
    console.error(`FAIL ${failed.length}/${selected.length} scripts on ${process.platform}: ${failed.map(row => row.script).join(', ')}`);
    if (!complete) console.error(`Native suite stopped after ${results.length}/${selected.length} scripts.`);
    process.exitCode = 1;
  } else {
    if (acceptance && !resume) {
      const persisted = JSON.parse(await readFile(file, 'utf8'));
      const journal = (await readFile(checkpointPath,'utf8')).trimEnd().split('\n').map(line => JSON.parse(line));
      const receipt = verifiedReceipt(mode, persisted, journal, identity);
      console.log('GMT accepted inventory ' + JSON.stringify(receipt));
    }
    console.log('PASS ' + results.length + ' scripts on ' + process.platform + '; fixtures do not establish live-provider or native release acceptance.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runSuite(suiteSelection(process.argv.slice(2), process.env.GITHUB_ACTIONS === 'true'));
}
