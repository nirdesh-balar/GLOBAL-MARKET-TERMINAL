import {writeFile} from 'node:fs/promises';
import {boundedNativeOperation} from './native-cleanup.mjs';

// Runs in the test renderer. Only fixed target categories and numeric layout data leave it.
export function observeLayoutReturn() {
  const started = performance.now();
  const records = [];
  const controller = new AbortController();
  const encoder = new TextEncoder();
  const root = document.querySelector('.layout-control');
  const grid = document.querySelector('.chart-grid');
  const opener = root?.querySelector('[aria-label="Chart layout"]');
  const option = () => root?.querySelector('[aria-label="Layout 1"]');
  const belongs = (node, target) => !!node && target instanceof Node && node.contains(target);
  function targetKind(target) {
    if (belongs(opener, target)) return 'opener';
    if (belongs(option(), target)) return 'layout-1';
    if (belongs(root, target)) return 'layout-control';
    return target ? 'outside' : 'none';
  }
  const elapsed = () => Math.round((performance.now() - started) * 10) / 10;
  let used = 0, dropped = 0, errors = 0, previousInput = null;
  let timer, observer, stopped = false, samplingMs = 0;
  function sample(kind, event) {
    if (stopped) return;
    const before = performance.now();
    try {
      if (records.length >= 64) { dropped++; return; }
      const item = option();
      const r = item?.getBoundingClientRect();
      const row = {ms:elapsed(),kind,opener:!!opener?.isConnected,expanded:opener?.getAttribute('aria-expanded') ?? null,
        menu:!!root?.querySelector('.layout-menu'),layout:Number(opener?.textContent) || null,
        panes:grid?.querySelectorAll('.chart-pane').length ?? null,
        modal:!!document.querySelector('[role="dialog"],[role="alertdialog"]'),
        flyout:!!document.querySelector('[data-testid="drawing-flyout"]'),
        option:r ? {visible:r.width > 0 && r.height > 0 && item.checkVisibility({visibilityProperty:true,opacityProperty:true}),
          enabled:!item.matches(':disabled,[aria-disabled="true"]'),rect:[r.x,r.y,r.width,r.height],
          center:targetKind(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))} : null};
      if (event) {
        row.target = targetKind(event.target);
        row.trusted = event.isTrusted;
        if (typeof event.clientX === 'number') row.hit = targetKind(document.elementFromPoint(event.clientX,event.clientY));
        previousInput = {kind,target:row.target,ms:row.ms};
      }
      if (kind === 'menu-removed') row.precedingEvent = previousInput;
      const size = encoder.encode(JSON.stringify(row)).length + 1;
      // Reserve space for summary fields, delimiters and counters.
      if (used + size > 15872) { dropped++; return; }
      records.push(row);
      used += size;
    } catch { errors++; } finally { samplingMs += performance.now()-before; }
  }
  function input(event) {
    if (event.type === 'keydown' && event.key !== 'Escape') return;
    sample(event.type === 'keydown' ? 'escape' : event.type,event);
  }
  function mutations(batch) {
    for (const change of batch) {
      if (change.type === 'attributes') sample(change.attributeName);
      else {
        for (const [nodes,kind] of [[change.addedNodes,'menu-mounted'],[change.removedNodes,'menu-removed']]) {
          if (Array.from(nodes).some(n => n.matches?.('.layout-menu') || n.querySelector?.('.layout-menu'))) sample(kind);
        }
      }
    }
  }
  function stop() {
    stopped = true;
    controller.abort();
    observer?.disconnect();
    clearTimeout(timer);
  }
  try {
    observer = new MutationObserver(mutations);
    if (root) observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-expanded']});
    if (grid) observer.observe(grid,{attributes:true,attributeFilter:['data-count']});
    for (const type of ['pointerdown','pointerup','click','keydown','focusin','focusout'])
      document.addEventListener(type,input,{capture:true,passive:true,signal:controller.signal});
    for (const type of ['focus','blur']) window.addEventListener(type,input,{signal:controller.signal});
    sample('start');
    // Backstop for a lost protocol handle. It never controls the Playwright actions.
    timer = setTimeout(stop,65000);
    return {finish(detail) {
      const expired = stopped;
      if (!expired) { mutations(observer.takeRecords()); sample('end'); }
      stop();
      const summary = {observedMs:elapsed(),recordCount:records.length,dropped,errors,
        samplingMs:Math.round(samplingMs*10)/10,
        complete:!!opener?.isConnected && !!grid?.isConnected && !expired && !dropped && !errors};
      return detail ? {...summary,records} : summary;
    }};
  } catch (error) { stop(); throw error; }
}

const bounded = (label, operation) => boundedNativeOperation(label,operation,750);
export async function startLayoutReport(page) {
  const start = performance.now();
  const now = () => Math.round((performance.now()-start)*10)/10;
  const times = {};
  let handle, unavailable = false;
  const setup = Promise.resolve().then(()=>page.evaluateHandle(observeLayoutReturn));
  try { handle = await bounded('Layout observer setup',()=>setup); }
  catch {
    unavailable = true;
    // A late installation must still be disconnected.
    setup.then(async late => {
      try { await late.evaluate(o=>o.finish(false)); } finally { await late.dispose(); }
    }).catch(()=>{});
  }
  times.setupMs = now();
  return {
    mark(name) { times[name] = now(); },
    async finish(detail) {
      const before = now();
      let renderer = null;
      if (handle) {
        try { renderer = await bounded('Layout observer teardown',()=>handle.evaluate((o,d)=>o.finish(d),detail)); }
        catch { unavailable = true; }
        try { await bounded('Release layout observer',()=>handle.dispose()); } catch { unavailable = true; }
      }
      return {times,teardownMs:Math.round((now()-before)*10)/10,unavailable,renderer};
    }
  };
}

export function encodeLayoutFailure(report,error) {
  const message = String(error?.message ?? error).split('\n',1)[0];
  const data = {...report, error:message.slice(0,2048),errorTruncated:message.length>2048,
    limitation:'DOM events and mutation delivery do not establish React handler completion or dismissal cause.'};
  if (Buffer.byteLength(JSON.stringify(data.renderer ?? null)) > 16384) {
    data.renderer = null; data.unavailable = true; data.rendererOversize = true;
  }
  const encoded = JSON.stringify(data);
  if (Buffer.byteLength(encoded)>32768) throw Error('Layout report exceeded byte budget');
  return encoded;
}

export async function saveLayoutFailure(report,error,save=writeFile) {
  try {
    await bounded('Save layout evidence',()=>save('test-results/stage1-layout-failure.json',encodeLayoutFailure(report,error),{mode:0o600}));
  } catch { console.error('Layout transition failure evidence unavailable'); }
}
