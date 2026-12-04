import assert from 'node:assert/strict';
import { lstat, readFile, unlink } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';

export const CLEANUP_BUDGET_MS = 20000;
export const NATIVE_EVENT = 'GMT native lifecycle ';
export const inside = (path, root) => {
  const child = relative(root, path);
  return Boolean(child && !isAbsolute(child) && child !== '..' && !child.startsWith('..' + sep));
};

export function nativeCheckpoint(event, fields = {}) {
  if (process.env.GMT_NATIVE_SESSION) console.error(NATIVE_EVENT + JSON.stringify({ event, ...fields }));
}

export async function boundedNativeOperation(label, operation, timeoutMs = CLEANUP_BUDGET_MS) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + ' exceeded ' + timeoutMs + ' ms')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function releaseNativeMarker(path, token, owner, ownerField = 'pid') {
  const file = await lstat(path);
  assert.ok(file.isFile() && !file.isSymbolicLink(), 'Expected a regular native session marker');
  const marker = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(marker.token, token, 'Native session marker was replaced');
  assert.equal(marker[ownerField], owner, 'Native session marker has a different owner');
  await unlink(path);
}
