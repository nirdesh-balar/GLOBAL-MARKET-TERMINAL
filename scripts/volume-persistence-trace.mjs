// Trace only Volume and the save lifecycle in the guarded disposable profile.
export async function traceVolumeWrites(app, events) {
  await app.evaluate(() => {
    const fetch = globalThis.fetch;
    globalThis.volumeWriteTrace = { events: [], holds: [], fetch, wrapper: null };
    const trace = globalThis.volumeWriteTrace;
    trace.wrapper = async (input, options) => {
      if (new URL(String(input)).pathname !== '/workspace' || options?.method !== 'PUT') return fetch(input, options);
      const workspace = JSON.parse(options.body);
      const pane = workspace.panes[0];
      const write = { id: trace.events.length, layout: workspace.layout, visible: pane.volume,
        configured: pane.volume_settings !== null };
      trace.events.push({ at: Date.now(), event: 'workspace-put-start', ...write });
      const hold = trace.holds.find(item => !item.waiting && item.visible === write.visible);
      if (hold && write.layout === 2 && write.configured) {
        hold.waiting = true;
        trace.events.push({ at: Date.now(), event: 'workspace-put-held', ...write });
        if (!await hold.gate) {
          trace.events.push({ at: Date.now(), event: 'workspace-put-failed', ...write });
          return Response.json({ detail: 'Fixture workspace write failed' }, { status: 503 });
        }
        trace.events.push({ at: Date.now(), event: 'workspace-put-released', ...write });
      }
      const response = await fetch(input, options);
      const { saved } = await response.clone().json();
      trace.events.push({ at: Date.now(), event: 'workspace-put-ack', ...write, saved: saved === true,
        status: response.status });
      return response;
    };
    globalThis.fetch = trace.wrapper;
  });
  return {
    arm: (visible = false) => app.evaluate((_, visible) => {
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      globalThis.volumeWriteTrace.holds.push({ visible, gate, release, waiting: false });
    }, visible),
    held: () => app.evaluate(() => globalThis.volumeWriteTrace.holds[0]?.waiting ?? false),
    release: (success = true) => app.evaluate((_, success) => {
      const hold = globalThis.volumeWriteTrace.holds.shift();
      if (!hold?.waiting) throw new Error('No matching workspace write is held');
      hold.release(success);
    }, success),
    async dispose() {
      events.push(...await app.evaluate(() => {
        const trace = globalThis.volumeWriteTrace;
        if (!trace) return [];
        for (const hold of trace.holds.splice(0)) hold.release(true);
        if (globalThis.fetch === trace.wrapper) globalThis.fetch = trace.fetch;
        delete globalThis.volumeWriteTrace;
        return trace.events;
      }));
    },
  };
}
