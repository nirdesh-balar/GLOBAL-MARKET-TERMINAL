// Runs in the test-owned Electron main process. The original window method is
// invoked exactly once per real caller, with the original receiver and arguments.
export function observeFullscreen({BrowserWindow}, addonPath) {
  const windows = BrowserWindow.getAllWindows();
  if (windows.length !== 1) return;
  const w = windows[0];
  let observer, enterCalls = 0, exitCalls = 0, entries = 0, leaves = 0;
  const original = w.setFullScreen;
  const descriptor = Object.getOwnPropertyDescriptor(w,'setFullScreen');
  let first = null, exitRequestedAt = null, leftAt = null;
  const monotonicMs = () => Number(process.hrtime.bigint()) / 1e6;
  if (addonPath) {
    try {
      const module = {exports:{}};
      process.dlopen(module,addonPath);
      if (module.exports.install(w.getNativeWindowHandle())) observer = module.exports;
    } catch { /* leave native cancellation evidence unavailable */ }
  }
  function enter() { entries++; }
  function leave() { leaves++; leftAt = monotonicMs(); }
  w.on('enter-full-screen',enter);
  w.on('leave-full-screen',leave);
  w.setFullScreen = function(target) {
    if (target === true) {
      enterCalls++;
      if (enterCalls === 1) {
        first = {visible:w.isVisible(),focused:w.isFocused(),ms:performance.now()};
        observer?.arm();
      }
    } else if (target === false) {
      exitCalls++;
      if (exitCalls === 1 && entries === 1 && leaves === 0) exitRequestedAt = monotonicMs();
      observer?.stop();
    }
    return original.apply(this,arguments);
  };
  globalThis.__gmtReadFullscreenFailure = () => ({
    pid:process.pid,window:w.id,enterCalls,exitCalls,entries,leaves,exitRequestedAt,leftAt,
    full:w.isFullScreen(),visible:w.isVisible(),focused:w.isFocused(),
    requestVisible:first?.visible,requestFocused:first?.focused,
    elapsed:first ? performance.now()-first.ms : null,native:observer?.snapshot(),
  });
  function dispose() {
    observer?.stop();
    const removed = observer ? observer.snapshot().removed : null;
    w.off('closed',dispose);
    w.off('enter-full-screen',enter);
    w.off('leave-full-screen',leave);
    if (descriptor) Object.defineProperty(w,'setFullScreen',descriptor);
    else delete w.setFullScreen;
    delete globalThis.__gmtReadFullscreenFailure;
    delete globalThis.__gmtDisposeFullscreenObserver;
    return {installed:!!observer,removed};
  }
  globalThis.__gmtDisposeFullscreenObserver = dispose;
  w.once('closed',dispose);
  return {pid:process.pid,window:w.id};
}

// Record the actual click and controller broadcasts through the normal preload API.
export function watchFullscreenButton() {
  let clicked = false, clicks = 0, pending = null, sawPending = false;
  document.addEventListener('click',event=>{
    if (event.target.closest('button[aria-label="Enter macOS Fullscreen"]')) { clicked=true; clicks++; }
  },{capture:true,passive:true});
  window.terminal.onWindowState(state=>{
    pending=state.transitioning;
    if (clicked && pending) sawPending=true;
  });
  window.__gmtReadFullscreenButton = () => ({clicked,clicks,pending,sawPending});
}
