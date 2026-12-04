import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { createMockGithubAdapter } from "./app-test-helpers.js";

test("comment Location supports create/read/edit/reopen/delete with the collection representation", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kanbalone-comment-resource-"));
  const options = { dbFile: path.join(directory, "test.sqlite"), remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] };
  let app = buildApp(options);
  try {
    const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Comments", laneNames: ["Todo"] } })).json();
    const ticket = (await app.inject({ method: "POST", url: `/api/boards/${board.board.id}/tickets`, payload: { laneId: board.lanes[0].id, title: "Local" } })).json();
    const collection = `/api/tickets/${ticket.id}/comments`;
    const created = await app.inject({ method: "POST", url: collection, payload: { bodyMarkdown: "**First**", updater: "Author" } });
    assert.equal(created.statusCode, 201);
    const location = created.headers.location as string;
    assert.equal(location, `/api/comments/${created.json().id}`);
    const history = (await app.inject(`/api/tickets/${ticket.id}/activity`)).body;
    assert.deepEqual((await app.inject(location)).json(), created.json());
    assert.deepEqual((await app.inject(collection)).json().comments, [{ ...created.json(), etag: created.headers.etag }]);
    assert.equal((await app.inject(`/api/tickets/${ticket.id}/activity`)).body, history);
    const edited = await app.inject({ method: "PATCH", url: location, payload: { bodyMarkdown: "**Edited**", updater: "Editor" } });
    assert.equal(edited.statusCode, 200);
    assert.deepEqual((await app.inject(location)).json(), edited.json());
    assert.equal(edited.json().updater, "Author", "creation attribution remains stable");
    await app.close();
    app = buildApp(options);
    assert.deepEqual((await app.inject(location)).json(), edited.json());
    assert.equal((await app.inject({ method: "DELETE", url: location })).statusCode, 204);
    assert.equal((await app.inject(location)).statusCode, 404);
    assert.equal((await app.inject({ method: "DELETE", url: location })).statusCode, 404);
    assert.deepEqual((await app.inject(collection)).json().comments, []);
    assert.equal((await app.inject("/api/comments/0")).statusCode, 400);
    assert.equal((await app.inject("/api/comments/999999")).statusCode, 404);
  } finally {
    await app.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("single comment reads retain remote sync state and never bypass pushed-comment editing restrictions", async t => {
  let posts = 0;
  const adapter = createMockGithubAdapter({
    initial: { provider: "github", instanceUrl: "https://github.com", resourceType: "issue", projectKey: "example/audit", issueKey: "1", displayRef: "example/audit#1", url: "https://github.com/example/audit/issues/1", title: "Synthetic", bodyMarkdown: "", state: "open", updatedAt: "2026-12-02T00:00:00Z" },
    onPostComment: () => { posts++; },
  });
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: { github: adapter }, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(() => app.close());
  const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Remote", laneNames: ["Todo"] } })).json();
  const ticket = (await app.inject({ method: "POST", url: `/api/boards/${board.board.id}/remote-import`, payload: { provider: "github", laneId: board.lanes[0].id, url: "https://github.com/example/audit/issues/1" } })).json();
  const comment = (await app.inject({ method: "POST", url: `/api/tickets/${ticket.id}/comments`, payload: { bodyMarkdown: "Send once" } })).json();
  const url = `/api/comments/${comment.id}`;
  const priorETag = (await app.inject(url)).headers.etag;
  assert.ok(typeof priorETag === "string");
  assert.equal((await app.inject({ method: "POST", url: `${url}/push-remote` })).statusCode, 200);
  const current = await app.inject(url);
  const pushed = current.json();
  assert.notEqual(current.headers.etag, priorETag, "the sync state is part of the validator");
  assert.equal(pushed.sync.status, "pushed");
  assert.equal((await app.inject({ method: "PATCH", url, payload: { bodyMarkdown: "Rejected" } })).statusCode, 400);
  assert.equal((await app.inject({ method: "DELETE", url })).statusCode, 400);
  const guarded = await app.inject({ method: "PATCH", url, headers: { "If-Match": priorETag }, payload: { bodyMarkdown: "Rejected" } });
  assert.equal(guarded.statusCode, 400);
  assert.equal(guarded.json().code, "COMMENT_READ_ONLY");
  assert.deepEqual((await app.inject(url)).json(), pushed);
  assert.deepEqual((await app.inject(`/api/tickets/${ticket.id}/comments`)).json().comments, [{ ...pushed, etag: current.headers.etag }]);
  assert.equal(posts, 1);
});
