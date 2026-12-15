import {boundedNativeOperation} from './native-cleanup.mjs';

// Runs inside the isolated renderer, from immediately before fitContent until the
// second historical screenshot. All strings in records are fixed categories.
export function installBbpObserver(studyId) {
  const start = performance.now();
  const rows = [], disposers = [], identities = new WeakMap();
  let nextId = 0, bytes = 2, dropped = 0, errors = 0, callbacks = 0, callbackMs = 0;
  let setupMs, ready = false;
  const number = x => Number.isFinite(x) ? x : null;
  const timestamp = x => x && Number.isFinite(Number(x)) ? Number(x) : null;
  const pair = range => range ? [number(range.from), number(range.to)] : null;
  const identity = obj => {
    if (!obj) return null;
    if (!identities.has(obj)) identities.set(obj, ++nextId);
    return identities.get(obj);
  };
  function finish(failed) {
    const subscriptions = disposers.length;
    for (const dispose of disposers.splice(0).reverse()) {
      try { dispose(); } catch { errors++; }
    }
    delete window.__gmtFinishBbpEvidence;
    const result = {ready, setupMs, callbacks, callbackMs, records:rows.length, bytes, dropped,
      subscriptions, errors, complete:ready && !errors && !dropped};
    if (failed) result.rows = rows.splice(0);
    else rows.length = 0;
    return result;
  }
  window.__gmtFinishBbpEvidence = finish;
  try {
    const host = document.querySelector('[data-testid="pane-0"] .chart-canvas');
    const dock = document.querySelector('[data-testid="chart-data-window"]');
    const reading = () => {
      const raw = dock.querySelector('[data-inspected-study="'+CSS.escape(studyId)+'"] [data-output]')?.getAttribute('data-value');
      return raw == null || raw === '' ? null : number(Number(raw));
    };
    const chart = host.__chart, scale = chart.timeScale();
    const plot = chart.panes()[0].getHTMLElement().cells[1];
    const category = node => !node ? 'none' : plot.contains(node)
      ? (node.tagName === 'CANVAS' ? 'canvas' : 'plot') : 'other';
    function record(kind, fields = {}) {
      // Retain the most recent boundary even under sustained movement.
      const row = {ms:performance.now()-start, kind, chart:identity(host.__chart), series:identity(host.__mainSeries),
        logical:pair(scale.getVisibleLogicalRange()), visible:pair(scale.getVisibleRange()),
        displayed:timestamp(host.dataset.crosshairTime), dock:timestamp(dock.dataset.candleTime), reading:reading(), ...fields};
      const size = JSON.stringify(row).length + (rows.length ? 1 : 0);
      if (size + 2 > 24576) { dropped++; return; }
      while (rows.length && (rows.length >= 96 || bytes + size > 24576)) {
        bytes -= JSON.stringify(rows.shift()).length + 1;
        dropped++;
      }
      rows.push(row);
      bytes += size;
    }
    function measured(fn) {
      return (...args) => {
        const t = performance.now();
        try { fn(...args); } catch { errors++; }
        finally { callbacks++; callbackMs += performance.now()-t; }
      };
    }
    const pointer = measured(e => {
      const r = plot.getBoundingClientRect(), x = e.clientX, y = e.clientY;
      if (!e.isTrusted || x < r.left || x >= r.right || y < r.top || y >= r.bottom) return;
      record('pointermove',{x:number(x), y:number(y), trusted:true, target:category(e.target),
        hit:category(document.elementFromPoint(x,y)), mapped:number(scale.coordinateToTime(x-r.left)),
        index:number(scale.coordinateToLogical(x-r.left))});
    });
    document.addEventListener('pointermove',pointer,{capture:true,passive:true});
    disposers.push(() => document.removeEventListener('pointermove',pointer,true));
    // Keep no nodes, event objects, raw stack strings, paths or DOM text in the report.
    const kinds = ['mouseenter','mouseleave','mouseout','mousemove','pointerout','pointerleave',
      'pointerenter','pointercancel','lostpointercapture','gotpointercapture','touchstart','touchend',
      'touchcancel','visibilitychange','focus','blur','terminal-sync'];
    const target = node => node === window ? 'window' : node === document ? 'document'
      : node?.nodeType ? category(node) : 'other';
    const eventInfo = e => e && kinds.includes(e.type) ? {
      event:e.type, trusted:e.isTrusted === true, eventMs:number(e.timeStamp-start),
      target:target(e.target), node:identity(e.target), current:identity(e.currentTarget),
      related:identity(e.relatedTarget), to:target(e.relatedTarget),
      x:number(e.clientX), y:number(e.clientY)
    } : null;
    const boundary = measured(e => {
      if (e.type.endsWith('enter') || e.type.endsWith('leave')) {
        if (!e.target?.nodeType || !(host.contains(e.target) || e.target.contains(host))) return;
      }
      record('boundary',{...eventInfo(e), focused:document.hasFocus(),hidden:document.hidden});
    });
    for (const kind of kinds) {
      window.addEventListener(kind,boundary,{passive:true,capture:true});
      disposers.push(() => window.removeEventListener(kind,boundary,true));
    }
    const frames = () => {
      // Vite bundle line/column only. Include the initiator beyond V8's ten-frame default.
      const limit=Error.stackTraceLimit;
      try {
        Error.stackTraceLimit=24;
        const stack = String(new Error().stack).slice(0,4096);
        return Array.from(stack.matchAll(/index-[A-Za-z0-9_-]{1,64}\.js:(\d{1,8}):(\d{1,8})/g),
          m => [+m[1],+m[2]]).slice(0,16);
      } catch { errors++; return []; }
      finally { Error.stackTraceLimit=limit; }
    };
    const valueKind = x => x === undefined ? 'missing' : x === null ? 'null' :
      Number.isFinite(x) ? 'number' : 'invalid';
    const cross = measured(p => record('callback',{native:number(p.time), index:number(p.logical),
      timeKind:valueKind(p.time), indexKind:valueKind(p.logical), point:p.point?[number(p.point.x),number(p.point.y)]:null,
      pane:number(p.paneIndex), event:eventInfo(window.event), focused:document.hasFocus(),
      ...(number(p.logical)===null && {frames:frames()}),
      hasSourceEvent:Boolean(p.sourceEvent), subscribedChart:identity(chart)}));
    chart.subscribeCrosshairMove(cross);
    disposers.push(() => chart.unsubscribeCrosshairMove(cross));
    const range = measured(r => record('range',{emitted:pair(r)}));
    scale.subscribeVisibleLogicalRangeChange(range);
    disposers.push(() => scale.unsubscribeVisibleLogicalRangeChange(range));
    const resize = new ResizeObserver(measured(() => {
      const r = plot.getBoundingClientRect();
      record('layout',{left:number(r.left), top:number(r.top), width:number(r.width), height:number(r.height)});
    }));
    disposers.push(() => resize.disconnect());
    resize.observe(plot);
    const state = new MutationObserver(measured(() => record('display-sample')));
    disposers.push(() => state.disconnect());
    state.observe(host,{attributes:true, attributeFilter:['data-crosshair-time']});
    state.observe(dock,{attributes:true, attributeFilter:['data-candle-time']});
    record('before-fit');
    ready = true;
  } catch { errors++; }
  setupMs = performance.now()-start;
  return {rendererElapsedMs:performance.now()-start, ready};
}

export async function startBbpEvidence(page, studyId) {
  const start = performance.now(), markers = [];
  let setup, dropped = 0, active = true;
  try {
    setup = await boundedNativeOperation('BBP observer setup', () => page.evaluate(installBbpObserver,studyId), 500);
  } catch { /* finish still tries to detach a partially installed observer */ }
  const roundTripMs = performance.now()-start;
  const phases = ['target','chart-time-pass','dock-time-pass','values-pass','shot-start','shot-end','assertion-failed'];
  return {
    mark(phase, context, position) {
      if (!active || !phases.includes(phase)) return;
      if (markers.length >= 16) { dropped++; return; }
      const n = x => Number.isFinite(x) ? x : null;
      markers.push({ms:performance.now()-start, phase, target:['above-one','below-zero'].includes(context?.label) ? context.label : null,
        time:n(context?.time), index:n(context?.sourceIndex), ...(position && {x:n(position.x), y:n(position.y),
          width:n(position.plotWidth), height:n(position.plotHeight)})});
    },
    async finish(failed) {
      active = false;
      try {
        const renderer = await boundedNativeOperation('BBP observer disposal',
          () => page.evaluate(fail => window.__gmtFinishBbpEvidence?.(fail),failed), 500);
        const report = {version:1, limits:{rendererRecords:96, rendererBytes:24576, markers:16, reportBytes:65536},
          roundTripMs, rendererElapsedAtHandshake:setup?.rendererElapsedMs ?? null, markerCount:markers.length,
          droppedMarkers:dropped, complete:Boolean(setup?.ready && renderer?.complete && !dropped), renderer:renderer ?? null};
        if (failed) report.markers = markers;
        while (Buffer.byteLength(JSON.stringify({bbpContinuous:report},null,2)) > report.limits.reportBytes) {
          if (!renderer?.rows?.length) throw Error();
          renderer.rows.shift();
          renderer.dropped++;
          renderer.records=renderer.rows.length;
          renderer.bytes=JSON.stringify(renderer.rows).length;
          report.complete=renderer.complete=false;
        }
        return report;
      } catch { return {version:1, complete:false, unavailable:true}; }
      finally { if (!failed) markers.length = 0; }
    }
  };
}
