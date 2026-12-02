import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['desktop/electron/windowControls.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  define: { 'process.platform': '"darwin"' },
});
const { windowControls } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
);

const window = new EventEmitter();
let actual = false;
const calls = [];
const announcements = [];
Object.assign(window, {
  isDestroyed: () => false,
  isFullScreen: () => actual,
  setFullScreen: target => {
    calls.push(target);
    actual = target;
  },
  webContents: {
    send: (channel, state) => {
      assert.equal(channel, 'window-state');
      announcements.push(state);
    },
  },
});

const controller = windowControls(() => window);
controller.observe(window);
const state = (fullscreen, transitioning = false) => ({ fullscreen, transitioning });

// The green button can flip Electron's flag before entering the Space.
actual = true;
assert.deepEqual(await controller.control('enter'), state(false));
assert.deepEqual(await controller.control('toggle'), state(false));
assert.deepEqual(calls, []);
assert.deepEqual(announcements, []);
window.emit('enter-full-screen');
assert.deepEqual(announcements.pop(), state(true));

// Ignore another click while an external exit is still unconfirmed.
actual = false;
assert.deepEqual(await controller.control('exit'), state(true));
assert.deepEqual(await controller.control('toggle'), state(true));
assert.deepEqual(calls, []);
window.emit('leave-full-screen');
assert.deepEqual(announcements.pop(), state(false));

// The View menu and toolbar share one pending request.
const enter = controller.control('toggle');
assert.deepEqual(await controller.control('enter'), state(false, true));
assert.deepEqual(await controller.control('toggle'), state(false, true));
assert.deepEqual(calls, [true]);
window.emit('enter-full-screen');
assert.deepEqual(await enter, state(true));

const exit = controller.control('exit');
assert.deepEqual(await controller.control('toggle'), state(true, true));
window.emit('leave-full-screen');
assert.deepEqual(await exit, state(false));
assert.deepEqual(calls, [true, false]);
assert.deepEqual(announcements.at(-1), state(false));
assert.equal(window.listenerCount('enter-full-screen'), 1);
assert.equal(window.listenerCount('leave-full-screen'), 1);

console.log('PASS native-first entry/exit and shared menu/toolbar coordination');
