import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { fetchRemoteJson } from "../src/remote/http.js";

for (const status of [200, 401]) {
  test(`remote deadline aborts the ${status} response body after headers without repeating a POST`, async t => {
    let calls = 0;
    let headersReceived = false;
    const server = http.createServer((_request, response) => {
      calls++;
      response.writeHead(status, { "content-type": "application/json" });
      response.flushHeaders();
      response.write(status === 200 ? '{"ok":' : 'denied ');
      const completion = setTimeout(() => response.end(status === 200 ? 'true}' : 'detail'), 2000);
      response.once("close", () => clearTimeout(completion));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    });
    const address = server.address() as { port: number };
    await assert.rejects(fetchRemoteJson(`http://127.0.0.1:${address.port}`, { method: "POST" }, {
      providerLabel: "Mock", timeoutMs: 500, maxRetries: 0,
      fetchImpl: async (url, init) => {
        const response = await fetch(url, init);
        headersReceived = true;
        return response;
      },
    }), /Mock request timed out after 500ms/);
    assert.equal(headersReceived, true, "the deadline must cover body reading, not only connection setup");
    assert.equal(calls, 1, "an ambiguous external write must not be automatically repeated");
  });
}

test("completed remote bodies keep JSON, empty and malformed response behavior", async () => {
  for (const status of [200, 204]) {
    const result = await fetchRemoteJson("https://mock.invalid", {}, {
      providerLabel: "Mock", maxRetries: 0,
      fetchImpl: async () => new Response(status === 204 ? null : '{"ok":true}', { status }),
    });
    assert.deepEqual(result, status === 204 ? undefined : { ok: true });
  }
  let calls = 0;
  await assert.rejects(fetchRemoteJson("https://mock.invalid", {}, {
    providerLabel: "Mock", maxRetries: 2, retryDelayMs: 0,
    fetchImpl: async () => { calls++; return new Response("not JSON"); },
  }), SyntaxError);
  assert.equal(calls, 1);
});

test("a non-timeout successful-body failure retains the existing no-retry behavior", async () => {
  let calls = 0;
  await assert.rejects(fetchRemoteJson("https://mock.invalid", {}, {
    providerLabel: "Mock", maxRetries: 2, retryDelayMs: 0,
    fetchImpl: async () => {
      calls++;
      return new Response(new ReadableStream({ start(controller) { controller.error(new TypeError("broken body")); } }));
    },
  }), /broken body/);
  assert.equal(calls, 1);
});
