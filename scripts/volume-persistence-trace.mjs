// Trace only Volume and the save lifecycle in the guarded disposable profile.
export async function traceVolumeWrites(app, events) {
  await app.evaluate(() => {
    const fetch = globalThis.fetch;
    globalThis.volumeWriteTrace = { events: [], hold: null, fetch, wrapper: null };
    const trace = globalThis.volumeWriteTrace;
    trace.wrapper = async (input, options) => {
      if (new URL(String(input)).pathname !== '/workspace' || options?.method !== 'PUT') return fetch(input, options);
      const workspace = JSON.parse(options.body);
      const pane = workspace.panes[0];
      const write = { id: trace.events.length, layout: workspace.layout, visible: pane.volume,
        configured: pane.volume_settings !== null };
      trace.events.push({ at: Date.now(), event: 'workspace-put-start', ...write });
      if (trace.hold && write.layout === 2 && !write.visible && write.configured) {
        const hold = trace.hold;
        hold.waiting = true;
        trace.events.push({ at: Date.now(), event: 'workspace-put-held', ...write });
        await hold.gate;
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
    arm: () => app.evaluate(() => {
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      globalThis.volumeWriteTrace.hold = { gate, release, waiting: false };
    }),
    held: () => app.evaluate(() => globalThis.volumeWriteTrace.hold?.waiting ?? false),
    release: () => app.evaluate(() => {
      const { hold } = globalThis.volumeWriteTrace;
      hold.release();
      globalThis.volumeWriteTrace.hold = null;
    }),
    async dispose() {
      events.push(...await app.evaluate(() => {
        const trace = globalThis.volumeWriteTrace;
        if (!trace) return [];
        trace.hold?.release();
        trace.hold = null;
        if (globalThis.fetch === trace.wrapper) globalThis.fetch = trace.fetch;
        delete globalThis.volumeWriteTrace;
        return trace.events;
      }));
    },
  };
}
