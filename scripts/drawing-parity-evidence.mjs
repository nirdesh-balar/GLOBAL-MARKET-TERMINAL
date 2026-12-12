import { writeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

export function parityMark(record) {
  try { writeSync(2, 'GMT drawing parity ' + record + '\n'); } catch { /* diagnostic sink closed */ }
}

// fd 3 carries only fixed milestones; Python's JSON output and stderr retain their original pipes.
export const pythonMilestone = `import os
def milestone(phase):
    try: os.write(3, b'GMT drawing parity ' + phase + b'\\n')
    except OSError: pass
`;

export function runParityPython(executable, code, input) {
  const start = performance.now();
  parityMark('invocation-started');
  const result = spawnSync(executable, ['-c', code], {input, encoding:'utf8', stdio:['pipe','pipe','pipe',2]});
  const signal = ['SIGTERM','SIGKILL','SIGINT','SIGABRT','SIGSEGV','SIGHUP','SIGPIPE'].includes(result.signal)
    ? result.signal : result.signal ? 'other' : '-';
  const codeName = result.error?.code;
  const spawnError = ['ENOENT','EACCES','EPERM','ENOBUFS','EAGAIN','ENOMEM','ETIMEDOUT','EINVAL'].includes(codeName)
    ? codeName : result.error ? 'other' : '-';
  parityMark('returned ' + [result.status ?? '-', signal, spawnError, Math.round(performance.now()-start)].join(' '));
  return result;
}
