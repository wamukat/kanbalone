import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { createMockGithubAdapter } from "./app-test-helpers.js";

const options = { dbFile: ":memory:", remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] };

test("same-origin browser and Origin-free CLI writes remain available; foreign origins cannot mutate", async t => {
  const app = buildApp(options);
  t.after(() => app.close());
  for (const headers of [{ host: "localhost:3000", origin: "http://localhost:3000" }, { host: "127.0.0.1:3000" }, { host: "[::1]:3000", origin: "http://[::1]:3000" }]) {
    assert.equal((await app.inject({ method: "POST", url: "/api/boards", headers, payload: { name: "Allowed" } })).statusCode, 201);
  }
  const before = (await app.inject({ method: "GET", url: "/api/boards" })).body;
  for (const origin of ["null", "https://untrusted.example", "http://localhost:3001", "https://localhost:3000", "http://localhost:3000/", "http://user@localhost:3000", "not-an-origin"]) {
    const response = await app.inject({ method: "POST", url: "/api/boards", headers: { host: "localhost:3000", origin }, payload: { name: "Rejected" } });
    assert.equal(response.statusCode, 403, origin);
    assert.equal(response.json().code, "ORIGIN_NOT_ALLOWED");
    assert.equal(response.body.includes(origin), false);
  }
  for (const [method, url] of [["PATCH", "/api/boards/1"], ["DELETE", "/api/boards/1"], ["PUT", "/api/boards/1/completion-lanes"]] as const) {
    assert.equal((await app.inject({ method, url, headers: { origin: "https://untrusted.example" } })).statusCode, 403);
  }
  for (const site of ["cross-site", "same-site"]) {
    assert.equal((await app.inject({ method: "POST", url: "/api/boards", headers: { "sec-fetch-site": site }, payload: { name: "Rejected" } })).statusCode, 403);
  }
  assert.equal((await app.inject({ method: "POST", url: "/api/boards", headers: { host: "user@localhost:3000", origin: "http://localhost:3000" }, payload: { name: "Rejected" } })).statusCode, 403);
  assert.equal((await app.inject({ method: "GET", url: "/api/boards" })).body, before);
  assert.equal((await app.inject({ method: "GET", url: "/api/health", headers: { origin: "https://untrusted.example" } })).statusCode, 200);
});

test("explicit proxy origin is exact and untrusted forwarding headers do not authorize writes", async t => {
  const app = buildApp({ ...options, publicOrigin: "https://kanbalone.example" });
  const direct = buildApp(options);
  t.after(async () => { await app.close(); await direct.close(); });
  const payload = { name: "Proxy" };
  const headers = { host: "internal:3000", origin: "https://kanbalone.example" };
  assert.equal((await app.inject({ method: "POST", url: "/api/boards", payload, headers })).statusCode, 201);
  assert.equal((await app.inject({ method: "POST", url: "/api/boards", payload, headers: { host: "internal:3000" } })).statusCode, 201);
  assert.equal((await app.inject({ method: "POST", url: "/api/boards", payload, headers: { ...headers, origin: "http://internal:3000" } })).statusCode, 403);
  assert.equal((await direct.inject({ method: "POST", url: "/api/boards", payload, headers: { ...headers, "x-forwarded-host": "kanbalone.example", "x-forwarded-proto": "https", forwarded: "host=kanbalone.example;proto=https" } })).statusCode, 403);
  for (const publicOrigin of ["null", "https://example.test/", "https://example.test/path", "https://example.test?secret=1", "ftp://example.test"]) {
    assert.throws(() => buildApp({ ...options, publicOrigin }), /KANBALONE_PUBLIC_ORIGIN must be an exact/);
  }
});

test("rejected browser-origin remote push has no provider or stored sync side effects", async t => {
  let posts = 0;
  const adapter = createMockGithubAdapter({
    initial: { provider: "github", instanceUrl: "https://github.com", resourceType: "issue", projectKey: "example/audit", issueKey: "1", displayRef: "example/audit#1", url: "https://github.com/example/audit/issues/1", title: "Synthetic", bodyMarkdown: "", state: "open", updatedAt: "2026-12-02T00:00:00Z" },
    onPostComment: () => { posts++; },
  });
  const app = buildApp({ ...options, remoteAdapters: { github: adapter } });
  t.after(() => app.close());
  const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Audit", laneNames: ["todo"] } })).json();
  const ticket = (await app.inject({ method: "POST", url: `/api/boards/${board.board.id}/remote-import`, payload: { provider: "github", laneId: board.lanes[0].id, url: "https://github.com/example/audit/issues/1" } })).json();
  const comment = (await app.inject({ method: "POST", url: `/api/tickets/${ticket.id}/comments`, payload: { bodyMarkdown: "Synthetic" } })).json();
  const read = async () => (await app.inject({ method: "GET", url: `/api/tickets/${ticket.id}/comments` })).body;
  const before = await read();
  const rejected = await app.inject({ method: "POST", url: `/api/comments/${comment.id}/push-remote`, headers: { origin: "https://untrusted.example", "content-type": "text/plain" }, payload: "" });
  assert.equal(rejected.statusCode, 403);
  assert.equal(posts, 0);
  assert.equal(await read(), before);
  const allowed = await app.inject({ method: "POST", url: `/api/comments/${comment.id}/push-remote` });
  assert.equal(allowed.statusCode, 200);
  assert.equal(posts, 1);
});
