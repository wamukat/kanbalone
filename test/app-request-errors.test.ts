import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.js";

test("validation identifies the rejected field and constraint without echoing its value", async t => {
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(() => app.close());
  for (const [endpoint, maximum] of [
    ["/api/boards/1/tickets?limit=500", 200],
    ["/api/tickets/1/comments?limit=500", 100],
  ] as const) {
    const reply = await app.inject(endpoint);
    assert.equal(reply.statusCode, 400);
    assert.deepEqual(reply.json(), {
      error: "querystring/limit must be <= " + maximum,
      code: "VALIDATION_ERROR",
      details: {
        location: "query",
        issues: [{ path: "/limit", keyword: "maximum", expected: { maximum } }],
        openapi: "/openapi.json",
      },
    });
  }

  const pathError = await app.inject("/api/tickets/invalid/tasks");
  assert.equal(pathError.statusCode, 400);
  assert.equal(pathError.json().details.location, "path");
  assert.deepEqual(pathError.json().details.issues, [{ path: "/ticketId", keyword: "type", expected: { type: "integer" } }]);

  const secret = "example-secret-value";
  const unknown = await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Fixture", "unexpected/~": secret } });
  assert.equal(unknown.statusCode, 400);
  assert.equal(unknown.json().details.location, "body");
  assert.deepEqual(unknown.json().details.issues, [{ path: "/unexpected~1~0", keyword: "additionalProperties" }]);
  assert.ok(!unknown.body.includes(secret));

  const missing = await app.inject({ method: "POST", url: "/api/boards", payload: {} });
  assert.equal(missing.statusCode, 400);
  assert.deepEqual(missing.json().details.issues, [{ path: "/name", keyword: "required" }]);

  const malformed = await app.inject({
    method: "POST", url: "/api/remote-diagnostics",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ provider: secret }).slice(0, -1),
  });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.json().code, "INVALID_JSON");
  assert.equal(malformed.json().details.location, "body");
  assert.deepEqual(malformed.json().details.issues, [{ path: "", keyword: "invalidJson" }]);
  assert.ok(!malformed.body.includes(secret));
});

test("bodyless JSON GET and DELETE work while invalid mutations remain client errors", async () => {
  const app = buildApp({ dbFile: ":memory:" });
  try {
    for (const headers of [{}, { "content-type": "application/json" }, { "content-type": "application/json", "content-length": "0" }]) {
      const health = await app.inject({ method: "GET", url: "/api/health", headers });
      assert.equal(health.statusCode, 200);
      const created = await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Disposable", laneNames: ["todo"] } });
      assert.equal(created.statusCode, 201);
      const id = created.json().board.id;
      const removed = await app.inject({ method: "DELETE", url: `/api/boards/${id}`, headers });
      assert.equal(removed.statusCode, 204);
      assert.equal((await app.inject({ method: "GET", url: `/api/boards/${id}` })).statusCode, 404);
    }
    for (const payload of [undefined, "", "{", " "]) {
      const response = await app.inject({ method: "POST", url: "/api/boards", headers: { "content-type": "application/json" }, payload });
      assert.equal(response.statusCode, 400);
    }
    const invalidDelete = await app.inject({ method: "DELETE", url: "/api/boards/999", headers: { "content-type": "application/json" }, payload: "{" });
    assert.equal(invalidDelete.statusCode, 400);
  } finally {
    await app.close();
  }
});

test("error handler preserves HTTP errors and reports unexpected failures as 500", async () => {
  const app = buildApp({ dbFile: ":memory:" });
  app.get("/test-error", async () => { throw new Error("unexpected failure"); });
  app.get("/test-unavailable", async () => { throw Object.assign(new Error("private service details"), { statusCode: 503 }); });
  app.post("/test-small-body", { bodyLimit: 8 }, async () => ({ ok: true }));
  app.delete("/test-required-body", { schema: { body: { type: "object", required: ["name"], properties: { name: { type: "string" } } } } }, async () => ({ ok: true }));
  try {
    const unexpected = await app.inject({ method: "GET", url: "/test-error" });
    assert.equal(unexpected.statusCode, 500);
    assert.deepEqual(unexpected.json(), { error: "internal server error" });
    const unavailable = await app.inject({ method: "GET", url: "/test-unavailable" });
    assert.equal(unavailable.statusCode, 503);
    assert.deepEqual(unavailable.json(), { error: "internal server error" });
    assert.equal((await app.inject({ method: "POST", url: "/test-small-body", payload: { name: "too long" } })).statusCode, 413);
    assert.equal((await app.inject({ method: "POST", url: "/api/boards", headers: { "content-type": "application/unknown" }, payload: "data" })).statusCode, 415);
    assert.equal((await app.inject({ method: "DELETE", url: "/test-required-body", headers: { "content-type": "application/json" } })).statusCode, 400);
  } finally {
    await app.close();
  }
});
