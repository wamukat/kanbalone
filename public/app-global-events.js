// One stream per page, shared by the sidebar and transient views.
const listeners = new Set();
let source;
let reconnectTimer;
let reconnectDelay = 1000;

function connect() {
  const connection = new EventSource("/api/custom-views/events");
  source = connection;
  connection.onopen = () => {
    if (source !== connection) return;
    reconnectDelay = 1000;
    for (const listener of listeners) listener.open();
  };
  connection.onerror = () => {
    // Native retries cover CONNECTING, but a 503 can close the stream permanently.
    if (source !== connection || connection.readyState !== EventSource.CLOSED) return;
    reconnectTimer = setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 8000);
    connection.onerror = null;
  };
  connection.onmessage = event => {
    if (source !== connection) return;
    let payload;
    try { payload = JSON.parse(event.data); }
    catch { return; }
    for (const listener of listeners) listener.message(payload);
  };
}

export function subscribeGlobalEvents(listener) {
  if (!globalThis.EventSource) return;
  listeners.add(listener);
  if (!source) connect();
  else if (source.readyState === EventSource.OPEN) listener.open();
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearTimeout(reconnectTimer);
    reconnectDelay = 1000;
    source.close();
    source = null;
  };
}
