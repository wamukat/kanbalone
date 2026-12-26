const batchDelay = 120;
const retryLimit = 8_000;

// The event stream is an invalidation signal. Read the complete ID range
// from the last snapshot, including operations with backdated timestamps.
export function createActivityLive({ api, params, receive }) {
  let source = null;
  let reconnectTimer = null;
  let reconnectDelay = 1000;
  let controller = null;
  let timer = null;
  let afterId = null;
  let dirty = false;
  let retryDelay = batchDelay;

  function schedule(delay = batchDelay) {
    if (dirty && afterId !== null && !timer && !controller) {
      timer = setTimeout(() => {
        timer = null;
        void reconcile();
      }, delay);
    }
  }

  function invalidate() {
    dirty = true;
    schedule();
  }

  async function reconcile() {
    const request = new AbortController();
    controller = request;
    dirty = false;
    let nextId = afterId;
    let throughId = null;
    const activity = [];
    let updaters;
    try {
      do {
        const query = params();
        query.set("afterId", nextId);
        if (throughId !== null) query.set("throughId", throughId);
        const result = await api(`/api/activity?${query}`, { signal: request.signal });
        if (controller !== request) return;
        activity.push(...result.activity);
        throughId = result.activityThrough;
        updaters = result.updaters;
        nextId = result.nextAfterId;
      } while (nextId !== null);
      receive(activity, updaters);
      afterId = throughId;
      retryDelay = batchDelay;
    } catch {
      if (controller === request) {
        dirty = true;
        retryDelay = Math.min(retryDelay * 2, retryLimit);
      }
    } finally {
      if (controller === request) {
        controller = null;
        schedule(retryDelay);
      }
    }
  }

  function connect() {
    if (source || !globalThis.EventSource) return;
    const connection = new EventSource("/api/custom-views/events");
    source = connection;
    connection.onopen = () => {
      // The initial connection and every reconnect can follow a write that
      // was not delivered by the stream.
      if (source !== connection) return;
      reconnectDelay = 1000;
      invalidate();
    };
    connection.onerror = () => {
      // Native retries cover CONNECTING, but a 503 can close the stream permanently.
      if (source !== connection || connection.readyState !== EventSource.CLOSED) return;
      source = null;
      reconnectTimer = setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, retryLimit);
    };
    connection.onmessage = event => {
      if (source !== connection) return;
      try {
        if (JSON.parse(event.data)?.event === "board_updated") invalidate();
      } catch {
        // Ignore malformed events. Reconnection still checks the watermark.
      }
    };
  }

  function reset() {
    clearTimeout(reconnectTimer);
    reconnectDelay = 1000;
    source?.close();
    source = null;
    controller?.abort();
    controller = null;
    clearTimeout(timer);
    timer = null;
    afterId = null;
    dirty = false;
    retryDelay = batchDelay;
  }

  return {
    connect,
    reset,
    seed(id) {
      afterId = id;
      schedule();
    },
  };
}
