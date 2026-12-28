import { subscribeGlobalEvents } from "./app-global-events.js";

const batchDelay = 120;
const retryLimit = 8_000;

// The event stream is an invalidation signal. Read the complete ID range
// from the last snapshot, including operations with backdated timestamps.
export function createActivityLive({ api, params, receive }) {
  let unsubscribe;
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
    unsubscribe ??= subscribeGlobalEvents({
      open: invalidate,
      message(payload) {
        if (payload?.event === "board_updated") invalidate();
      },
    });
  }

  function reset() {
    unsubscribe?.();
    unsubscribe = null;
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
