import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { expectedLaunches, inventories } from './acceptance-inventory.mjs';

const jobs = {
  deterministic:'math', 'native-1':'ui-partition-1', 'native-2':'ui-partition-2', 'official-nse':'official-ui',
};
const requireTrue = (value, reason) => assert.ok(value, reason);
const digest = names => createHash('sha256').update(JSON.stringify(names)).digest('hex');
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function requirePartitionEnvironment(env) {
  requireTrue(env.IMT_OFFLINE === '1' && env.GMT_SYNTHETIC_DIRECTORY === '1' &&
    !env.GMT_OFFICIAL_TEST_DIRECTORY && !env.GMT_MAC_TEST_EXE, 'Partition requires offline deterministic source fixtures');
}

export function checkoutIdentity() {
  const git = ref => execFileSync('git',['rev-parse',ref],{encoding:'utf8'}).trim();
  const sha = git('HEAD'), tree = git('HEAD^{tree}');
  const hosted = process.env.GITHUB_ACTIONS === 'true';
  const run = hosted ? process.env.GITHUB_RUN_ID : 'local';
  const attempt = hosted ? process.env.GITHUB_RUN_ATTEMPT : 'local';
  requireTrue([sha, tree].every(value => /^[a-f0-9]{40}$/.test(value)), 'Invalid checkout');
  if (hosted) requireTrue(sha === process.env.GITHUB_SHA && [run,attempt].every(v => /^[1-9]\d{0,19}$/.test(v)),
    'Workflow checkout or run identity mismatch');
  return {sha,tree,run,attempt};
}

function expectedReceipt(mode, identity, scripts) {
  return {...identity,mode,completed:scripts.length,passed:scripts.length,digest:digest(scripts),
    launches:mode === 'math' ? 0 : scripts.reduce((n,s) => n + expectedLaunches[s],0),lifecycle:'verified'};
}

export function verifiedReceipt(mode, doc, journal, identity) {
  const expected = inventories[mode];
  requireTrue(expected && doc.mode === mode && same(doc.identity,identity) && doc.complete === true &&
    doc.host_platform === 'darwin' && doc.host_architecture === 'arm64' && uuid.test(doc.run_id) &&
    doc.expected_scripts === expected.length, 'Incomplete result or incorrect identity');
  const actual = doc.results.map(row => row.script);
  requireTrue(same(actual, expected), 'Executed inventory differs from fixed mode');
  requireTrue(journal.every(e => e.runId === doc.run_id), 'Mixed result journals');
  const order = journal.filter(e => ['dispatch','result-persisted'].includes(e.event));
  requireTrue(order.length === 2 * actual.length, 'Missing dispatch or persistence records');
  const ids = new Set();
  for (const [i,row] of doc.results.entries()) {
    const start = order[2*i], end = order[2*i+1];
    requireTrue(start.event === 'dispatch' && end.event === 'result-persisted' && start.script === row.script &&
      end.script === row.script && end.exit_code === 0, 'Dispatch or persistence sequence mismatch');
    const exited = child => child?.code === 0 && child.signal === null;
    const closed = pipe => pipe?.close === true && pipe.end === true;
    requireTrue(!row.reused && !row.failure && row.exit_code === 0 && exited(row.childExit) && exited(row.childClose) &&
      closed(row.pipes?.stdout) && closed(row.pipes?.stderr) && row.forcedCleanup === false &&
      same(row.remaining_owned,[]) && same(row.ambiguous_processes,[]), 'Unverified process result');
    if (mode === 'math') continue;
    const e = mode === 'official-ui' ? row.official_evidence : row.partition_evidence;
    const count = expectedLaunches[row.script];
    requireTrue(e?.acceptance === 'PASS' && e.cleanup === 'verified' && e.script === row.script && e.run_id === doc.run_id &&
      e.verified_launches === count && e.matched_cleanups === count && e.pending_cleanups === 0 &&
      e.forced_cleanup === false && e.remaining_owned === 0 && e.ambiguous === 0 && e.launches.length === count,
      'Missing or incomplete functional lifecycle');
    for (const launch of e.launches) {
      requireTrue(uuid.test(launch.id) && !ids.has(launch.id) && launch.verified === true && launch.matched === true &&
        launch.marker_removed === true && launch.cleanup_started === true && launch.cleanup_completed === true &&
        Number.isSafeInteger(launch.cleanup_ms) && launch.cleanup_ms >= 0 && launch.cleanup_ms <= 20000,
        'Unverified or duplicate launch');
      ids.add(launch.id);
    }
  }
  const receipt = expectedReceipt(mode, identity, actual);
  requireTrue(receipt.launches === ids.size, 'Launch inventory mismatch');
  return receipt;
}

export function verifyAggregate(needs, identity) {
  requireTrue(same(Object.keys(needs).sort(),Object.keys(jobs).sort()), 'Wrong required jobs');
  for (const [job, mode] of Object.entries(jobs)) {
    const dep = needs[job];
    requireTrue(dep.result === 'success' && same(Object.keys(dep.outputs),['receipt']), 'Required job did not publish success');
    const encoded = dep.outputs.receipt;
    requireTrue(typeof encoded === 'string' && Buffer.byteLength(encoded) <= 512,'Missing or oversized evidence');
    const actual = JSON.parse(encoded);
    const expected = expectedReceipt(mode, identity, inventories[mode]);
    requireTrue(actual && same(Object.keys(actual).sort(),Object.keys(expected).sort()) &&
      Object.entries(expected).every(([key,value]) => actual[key] === value), 'Required acceptance evidence mismatch');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const identity = checkoutIdentity();
  if (process.argv[2] === 'aggregate') {
    verifyAggregate(JSON.parse(process.env.CI_NEEDS), identity);
    console.log('PASS all four required jobs on the current checkout and workflow attempt');
  } else {
    const mode = process.argv[2];
    requireTrue(Object.values(jobs).includes(mode), 'Unknown acceptance mode');
    const base = 'test-results/macos-' + mode;
    const doc = JSON.parse(readFileSync(base+'.json','utf8'));
    const journal = readFileSync(base+'-checkpoints.jsonl','utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    const receipt = verifiedReceipt(mode,doc,journal,identity);
    appendFileSync(process.env.GITHUB_OUTPUT, 'receipt='+JSON.stringify(receipt)+'\n');
  }
}
