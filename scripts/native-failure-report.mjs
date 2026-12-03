// Hosted output uses runner-defined names and numbers only. Keep raw child output in the local result.
const operations = new Map(Object.entries({
  'runner-interrupted': 'run-script', spawn: 'spawn-child',
  'ambiguous-process-ownership': 'verify-process-ownership',
  'electron-cleanup-timeout': 'electron-cleanup', 'stdio-still-open': 'close-child-stdio',
  'owned-process-still-running': 'wait-for-owned-process-exit',
  'suite-budget-exhausted': null, 'script-execution-timeout': null,
  'profile-or-electron-cleanup': 'verify-profile-or-electron-cleanup',
  'child-nonzero': null, 'stdio-closure-unverified': 'verify-child-stdio',
  'process-inspection-unavailable': 'inspect-processes',
}));
const completed = new Set(['script-start','child-spawn','launch-reserved','launch-process',
  'launch-verified','functional-pass','cleanup-complete','child-exit','child-close','child-stdio-close','child-stdio-end']);
const pipeStatus = pipe => pipe ? { end: pipe.end === true, close: pipe.close === true } : null;

export function nativeFailureReporter(script, write = line => console.error(line)) {
  let last = null, assertion = null, location = null, cleanupError = null, inspectionError = false;
  let failed = false;
  return {
    checkpoint({event, detail}) {
      if (!failed && completed.has(event)) last = event;
      if (event === 'cleanup-error') {
        cleanupError ??= typeof detail === 'string' && detail.startsWith('Native session marker was replaced')
          ? 'session-marker-replaced' : 'native-cleanup-error';
      }
      if (event === 'cleanup-inspection-error') inspectionError = true;
    },
    stderr(line) {
      if (!failed && !assertion && /^(?:AssertionError(?: \[ERR_ASSERTION\])?|ExpectError):/.test(line)) {
        assertion = 'assertion';
      }
      if (assertion && !location && line.length <= 4096 && line.trimStart().startsWith('at ')) {
        const match = line.trim().match(/^at .+\/([^/]+\.mjs):(\d{1,7}):(\d{1,7})\)?$/);
        if (match?.[1] === script) location = { line: Number(match[2]), column: Number(match[3]) };
      }
    },
    emit(phase, { failure, elapsed_ms, childExit, pipes, forcedCleanup, remaining_owned, ambiguous_processes }) {
      failed = true;
      const kind = operations.has(failure?.kind) ? failure.kind : null;
      const count = Array.isArray(remaining_owned) && !inspectionError && kind !== 'process-inspection-unavailable'
        ? remaining_owned.length : null;
      const uncertain = Array.isArray(ambiguous_processes) ? ambiguous_processes.length : null;
      const outcome = phase === 'before-cleanup' ? 'pending' : count === null || uncertain === null || uncertain > 0
        ? 'unverified' : count > 0 ? 'owned-processes-remain' : 'no-owned-processes-remain';
      const record = { script: /^[a-z0-9-]{1,80}\.mjs$/.test(script) ? script : null, phase,
        failure: { kind }, last_completed_checkpoint: last, operation: operations.get(kind) ?? null,
        assertion, assertion_location: location, cleanup_error: cleanupError, cleanup_inspection_error: inspectionError,
        elapsed_ms: Number.isSafeInteger(elapsed_ms) ? elapsed_ms : null,
        child_exit_code: Number.isInteger(childExit?.code) ? childExit.code : null,
        signal: /^SIG[A-Z0-9]{1,12}$/.test(childExit?.signal) ? childExit.signal : null,
        stdout: pipeStatus(pipes?.stdout), stderr: pipeStatus(pipes?.stderr),
        cleanup_outcome: outcome, forced_cleanup: forcedCleanup ?? null, remaining_owned: count,
        ambiguous_processes: uncertain, acceptance: 'FAIL' };
      // Logging is best effort. A broken diagnostic sink must not interrupt owned-process cleanup.
      try { write('GMT native failure ' + JSON.stringify(record)); } catch {}
      return record;
    },
  };
}
