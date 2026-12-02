import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { fetchRemoteJson } from "../src/remote/http.js";
import { GitlabIssueAdapter } from "../src/remote/gitlab-adapter.js";
import { humanizeRemoteDiagnosticError, sanitizeRemoteCommentPushError, sanitizeRemoteIssueLookupError, sanitizeRemoteRefreshError } from "../src/remote/errors.js";

async function listen(server: http.Server) {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

async function close(server: http.Server) {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}

test("remote redirects never forward credentials or write bodies, even when follow is requested", async t => {
  let targetCalls = 0;
  const target = http.createServer((_req, res) => { targetCalls++; res.end("{}"); });
  const targetUrl = await listen(target);
  let sourceCalls = 0;
  let status = 302;
  let location = targetUrl;
  const source = http.createServer((req, res) => {
    sourceCalls++;
    assert.equal(req.headers["private-token"], "fixture-gitlab");
    assert.equal(req.headers["x-redmine-api-key"], "fixture-redmine");
    assert.equal(req.headers.authorization, "Bearer fixture-github");
    res.writeHead(status, { location }); res.end();
  });
  const sourceUrl = await listen(source);
  t.after(async () => { await close(source); await close(target); });
  for (const redirect of [301, 302, 303, 307, 308]) {
    status = redirect;
    for (const method of ["GET", "POST", "PUT"]) {
      const before = sourceCalls;
      await assert.rejects(fetchRemoteJson(sourceUrl, {
        method, redirect: "follow",
        headers: { "private-token": "fixture-gitlab", "x-redmine-api-key": "fixture-redmine", authorization: "Bearer fixture-github" },
        ...(method === "GET" ? {} : { body: "synthetic comment" }),
      }, { providerLabel: "Fixture", maxRetries: 2, retryDelayMs: 0 }), /request redirected; configure the canonical API URL/);
      assert.equal(sourceCalls, before + 1, "redirect errors must not retry the original request");
      assert.equal(targetCalls, 0);
    }
  }
  location = `${sourceUrl}/same-origin`;
  const before = sourceCalls;
  await assert.rejects(fetchRemoteJson(sourceUrl, {
    headers: { "private-token": "fixture-gitlab", "x-redmine-api-key": "fixture-redmine", authorization: "Bearer fixture-github" },
  }, { providerLabel: "Fixture" }), /request redirected/);
  assert.equal(sourceCalls, before + 1);
});

test("redirected GitLab imports do not persist and comment pushes retain failed sync state", async t => {
  let targetCalls = 0;
  const target = http.createServer((_req, res) => { targetCalls++; res.end("{}"); });
  const targetUrl = await listen(target);
  let redirect = true;
  let posts = 0;
  const source = http.createServer((req, res) => {
    assert.equal(req.headers["private-token"], "fixture-token");
    if (req.method === "POST") posts++;
    if (redirect || req.method === "POST") { res.writeHead(307, { location: targetUrl }); res.end(); return; }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: 101, project_id: 24, iid: 1, web_url: `${sourceUrl}/a/b/-/issues/1`, title: "Synthetic", description: "Remote body", state: "opened", updated_at: "2026-12-02T00:00:00Z" }));
  });
  const sourceUrl = await listen(source);
  const adapter = new GitlabIssueAdapter({ getCredential: async () => ({ type: "token", token: "fixture-token" }) });
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: { gitlab: adapter }, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => { await app.close(); await close(source); await close(target); });
  const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Redirect", laneNames: ["Todo"] } })).json();
  const payload = { provider: "gitlab", laneId: board.lanes[0].id, instanceUrl: sourceUrl, projectKey: "a/b", issueKey: "1" };
  const url = `/api/boards/${board.board.id}/remote-import`;
  const before = (await app.inject(`/api/boards/${board.board.id}/tickets`)).json();
  const rejectedImport = await app.inject({ method: "POST", url, payload });
  assert.equal(rejectedImport.statusCode, 400);
  const safeMessage = "Remote provider redirected the request. Configure the canonical provider URL and verify remote state before retrying.";
  assert.equal(rejectedImport.json().error, safeMessage);
  assert.deepEqual((await app.inject(`/api/boards/${board.board.id}/tickets`)).json(), before);
  redirect = false;
  const imported = await app.inject({ method: "POST", url, payload });
  assert.equal(imported.statusCode, 201);
  const ticket = imported.json();
  const commentUrl = `/api/tickets/${ticket.id}/comments`;
  const comment = (await app.inject({ method: "POST", url: commentUrl, payload: { bodyMarkdown: "Keep this local text" } })).json();
  const pushed = await app.inject({ method: "POST", url: `/api/comments/${comment.id}/push-remote` });
  assert.equal(pushed.statusCode, 400);
  const stored = (await app.inject(commentUrl)).json().comments[0];
  assert.equal(stored.bodyMarkdown, "Keep this local text");
  assert.equal(stored.sync.status, "push_failed");
  assert.equal(stored.sync.lastError, safeMessage);
  assert.equal(pushed.json().error, safeMessage);
  assert.equal(posts, 1);
  assert.equal(targetCalls, 0);
});

test("redirect recovery hints are fixed across remote API error sanitizers", () => {
  const message = "GitLab request redirected; configure the canonical API URL";
  const expected = "Remote provider redirected the request. Configure the canonical provider URL and verify remote state before retrying.";
  assert.equal(sanitizeRemoteIssueLookupError(new Error(message), "fallback"), expected);
  assert.equal(sanitizeRemoteRefreshError(new Error(message)), expected);
  assert.equal(sanitizeRemoteCommentPushError(message), expected);
  assert.equal(humanizeRemoteDiagnosticError(message), expected);
  const upstreamError = `GitLab request failed: 401 ${message}`;
  assert.equal(sanitizeRemoteIssueLookupError(new Error(upstreamError), "fallback"), "remote provider authentication failed");
  assert.equal(sanitizeRemoteCommentPushError(upstreamError), "Remote provider authentication failed. Check the configured token.");
});
