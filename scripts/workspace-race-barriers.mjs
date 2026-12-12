// Installed in the disposable Electron main process. Successful replies come from
// the fixture backend. Control only their delivery and the reported catalogue epoch.
export function installWorkspaceBarriers() {
  const original = globalThis.fetch;
  const gate = globalThis.workspaceBarrier = {
    epoch: 1, reads: [], writes: [], seenEpoch: 0,
    close() {
      for (const item of [...this.reads, ...this.writes]) item.release?.();
      globalThis.fetch = original;
    },
  };
  globalThis.fetch = async function(input, options) {
    const path = new URL(String(input)).pathname;
    if (path === '/health') {
      const response = await original.call(this, input, options);
      const health = await response.json();
      gate.seenEpoch = gate.epoch;
      health.catalogue.updated += gate.epoch;
      return Response.json(health, {status: response.status});
    }
    if (path !== '/workspace') return original.call(this, input, options);
    if ((options?.method ?? 'GET') === 'GET') {
      const wait = Promise.withResolvers();
      const read = {release: wait.resolve, epoch: gate.epoch};
      gate.reads.push(read);
      const response = await original.call(this, input, options);
      read.body = await response.clone().json();
      await wait.promise;
      read.delivered = true;
      return read.fail ? Response.json({detail:'fixture read failure'}, {status:503}) : response;
    }
    const write = {body: JSON.parse(options.body)};
    gate.writes.push(write);
    if (gate.failWrite) {
      gate.failWrite = false;
      write.status = 503;
      return Response.json({detail:'fixture write failure'}, {status:503});
    }
    const response = await original.call(this, input, options);
    write.status = response.status;
    write.receipt = await response.clone().json();
    if (gate.holdAck) {
      gate.holdAck = false;
      const wait = Promise.withResolvers();
      write.release = wait.resolve;
      await wait.promise;
    }
    write.ack = true;
    return response;
  };
}

// Observe the committed workspace passed to the real header, including object
// identity: equal-valued refreshed state still has to have reached React.
export function readHeaderWorkspace() {
  const container = document.getElementById('root');
  const key = Object.keys(container).find(name => name.startsWith('__reactContainer$'));
  const stack = [container[key].stateNode.current];
  while (stack.length) {
    const fiber = stack.pop();
    if (!fiber) continue;
    const props = fiber.memoizedProps;
    if (props?.workspace?.panes && typeof props.onLayout === 'function') {
      const probe = window.workspaceProbe ??= {last:null, version:0};
      if (probe.last !== props.workspace) {
        probe.last = props.workspace;
        probe.version++;
      }
      return {workspace:props.workspace, version:probe.version};
    }
    stack.push(fiber.child, fiber.sibling);
  }
  throw Error('Workspace header missing');
}

// Hold exactly the next autosave debounce. Other renderer and chart timers run
// normally. The test explicitly releases the original callback after the GET.
export function holdPendingDebounce() {
  const original = window.setTimeout;
  window.setTimeout = function(callback, delay, ...args) {
    if (delay !== 250) return original.call(window, callback, delay, ...args);
    window.setTimeout = original;
    window.releaseWorkspaceDebounce = () => callback(...args);
    return 0;
  };
}
