import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { buildApp } from "../src/app.js";

type App = ReturnType<typeof buildApp>;
const originalBody = '**First** "quoted"\n\n- [ ] #123 😀';

async function fixture(app: App) {
  const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Comment preconditions", laneNames: ["Todo"] } })).json();
  const ticket = (await app.inject({ method: "POST", url: `/api/boards/${board.board.id}/tickets`, payload: { title: "Review", laneId: board.lanes[0].id } })).json();
  const created = await app.inject({ method: "POST", url: `/api/tickets/${ticket.id}/comments`, payload: { bodyMarkdown: originalBody, updater: "Author" } });
  assert.equal(created.statusCode, 201, created.body);
  const url = created.headers.location;
  assert.ok(typeof url === "string");
  const snapshot = async (current: App) => Promise.all([
    current.inject(url),
    current.inject(`/api/tickets/${ticket.id}/activity`),
    current.inject(`/api/boards/${board.board.id}/export`),
  ]).then(replies => replies.map(response => [response.statusCode, response.body]));
  return { url, snapshot };
}

async function readComment(app: App, url: string) {
  const response = await app.inject(url);
  assert.equal(response.statusCode, 200);
  const { etag } = response.headers;
  assert.ok(typeof etag === "string");
  assert.equal(etag, `"${createHash("sha256").update(response.rawPayload).digest("hex")}"`);
  return { etag, comment: response.json() };
}

test("comment If-Match accepts HTTP lists, uses strong comparison and validates GET and HEAD", async t => {
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(() => app.close());
  const { url, snapshot } = await fixture(app);
  const initial = await readComment(app, url);
  const before = await snapshot(app);
  const head = await app.inject({ method: "HEAD", url, headers: { "If-Match": initial.etag } });
  assert.equal(head.statusCode, 200);
  assert.equal(head.headers.etag, initial.etag);
  assert.equal(head.body, "");
  const read = await app.inject({ method: "GET", url, headers: { "If-Match": "*" } });
  assert.equal(read.statusCode, 200);
  assert.equal(read.headers.etag, initial.etag);
  const staleHead = await app.inject({ method: "HEAD", url, headers: { "If-Match": '"other"' } });
  assert.equal(staleHead.statusCode, 412);
  assert.equal(staleHead.body, "");

  for (const value of [`W/${initial.etag}`, '""', ", ,"]) {
    const refused = await app.inject({ method: "PATCH", url, headers: { "If-Match": value }, payload: { bodyMarkdown: "Refused" } });
    assert.equal(refused.statusCode, 412, value);
    assert.equal(refused.json().code, "COMMENT_PRECONDITION_FAILED");
  }
  for (const value of ['"unterminated', 'unquoted', '"bad space"', `*, ${initial.etag}`]) {
    const refused = await app.inject({ method: "DELETE", url, headers: { "If-Match": value } });
    assert.equal(refused.statusCode, 400, value);
    assert.equal(refused.json().code, "INVALID_IF_MATCH");
  }
  assert.deepEqual(await snapshot(app), before);

  const list = ` , "other,opaque", W/${initial.etag}, ${initial.etag}, `;
  const changed = await app.inject({ method: "PATCH", url, headers: { "If-Match": list }, payload: { bodyMarkdown: "Second" } });
  assert.equal(changed.statusCode, 200, changed.body);
  const second = await readComment(app, url);
  assert.notEqual(second.etag, initial.etag);
  const restored = await app.inject({
    method: "PATCH", url, headers: { "If-Match": ['"other,opaque"', second.etag] }, payload: { bodyMarkdown: originalBody },
  });
  assert.equal(restored.statusCode, 200, restored.body);
  assert.deepEqual(await readComment(app, url), initial, "restoring the same representation restores its tag");
  const repeated = await app.inject({ method: "PATCH", url, headers: { "If-Match": initial.etag }, payload: { bodyMarkdown: originalBody } });
  assert.equal(repeated.statusCode, 200, repeated.body);
  assert.deepEqual(await readComment(app, url), initial, "a write of the same representation retains the tag");
});

test("comment mutations compare inside the write transaction and leave state unchanged on failure", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kanbalone-comment-preconditions-"));
  const dbFile = path.join(directory, "test.sqlite");
  const open = () => buildApp({ dbFile, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  let app = open();
  try {
    const { url, snapshot } = await fixture(app);
    const first = await readComment(app, url);
    const secondApp = open();
    try {
      const writes = await Promise.all([app, secondApp].map((instance, index) =>
        instance.inject({ method: "PATCH", url, headers: { "If-Match": first.etag }, payload: { bodyMarkdown: `Writer ${index + 1}` } })));
      assert.deepEqual(writes.map(write => write.statusCode).sort(), [200, 412]);
      assert.equal(writes.find(write => write.statusCode === 412)?.json().code, "COMMENT_PRECONDITION_FAILED");
      assert.equal((await readComment(app, url)).comment.bodyMarkdown, writes.find(write => write.statusCode === 200)?.json().bodyMarkdown);
    } finally {
      await secondApp.close();
    }
    const winner = await readComment(app, url);
    const before = await snapshot(app);
    await app.close();
    app = open();
    assert.deepEqual(await readComment(app, url), winner, "tag survives reopening persisted state");
    const oldRetry = await app.inject({ method: "PATCH", url, headers: { "If-Match": first.etag }, payload: { bodyMarkdown: "Too late" } });
    assert.equal(oldRetry.statusCode, 412);
    assert.equal((await app.inject({ method: "DELETE", url, headers: { "If-Match": first.etag } })).statusCode, 412);
    assert.deepEqual(await snapshot(app), before);

    const sqlite = new Database(dbFile);
    try {
      sqlite.exec(`
        CREATE TRIGGER fail_comment_mutation BEFORE INSERT ON activity_logs
        WHEN NEW.action IN ('comment_updated', 'comment_deleted')
        BEGIN SELECT RAISE(ABORT, 'Synthetic activity failure'); END
      `);
      for (const method of ["PATCH", "DELETE"] as const) {
        const failed = await app.inject({
          method, url, headers: { "If-Match": winner.etag },
          ...(method === "PATCH" ? { payload: { bodyMarkdown: "Rollback" } } : {}),
        });
        assert.equal(failed.statusCode, 500, failed.body);
        assert.deepEqual(failed.json(), { error: "internal server error" });
        assert.deepEqual(await snapshot(app), before);
        assert.deepEqual(await readComment(app, url), winner);
      }
    } finally {
      sqlite.exec("DROP TRIGGER IF EXISTS fail_comment_mutation");
      sqlite.close();
    }
    const deleted = await app.inject({ method: "DELETE", url, headers: { "If-Match": "*" } });
    assert.equal(deleted.statusCode, 204);
    const afterDelete = await snapshot(app);
    const afterDeletePatch = await app.inject({ method: "PATCH", url, headers: { "If-Match": winner.etag }, payload: { bodyMarkdown: "Already deleted" } });
    assert.equal(afterDeletePatch.statusCode, 404);
    assert.equal((await app.inject({ method: "DELETE", url, headers: { "If-Match": winner.etag } })).statusCode, 404);
    assert.equal((await app.inject({ url, headers: { "If-Match": "*" } })).statusCode, 404);
    assert.deepEqual(await snapshot(app), afterDelete);
  } finally {
    await app.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("guarded comment delete races preserve one committed mutation across reopen and stale retries", async t => {
  for (const methods of [["PATCH", "DELETE"], ["DELETE", "PATCH"], ["DELETE", "DELETE"]] as const) {
    await t.test(methods.join(" vs "), async t => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kanbalone-comment-race-"));
      const dbFile = path.join(directory, "test.sqlite");
      const open = () => buildApp({ dbFile, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
      let apps = [open(), open()];
      const sqlite = new Database(dbFile);
      t.after(async () => {
        await Promise.all(apps.map(app => app.close()));
        sqlite.close();
        fs.rmSync(directory, { recursive: true, force: true });
      });
      await Promise.all(apps.map(app => app.ready()));
      const { url } = await fixture(apps[0]);
      const initial = await readComment(apps[0], url);
      const stored = () => (sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[])
        .map(({ name }) => [name, sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all()
          .map(row => JSON.stringify(row)).sort()]);
      assert.ok(stored().some(([name]) => name === "sqlite_sequence"));
      const request = (app: App, method: "PATCH" | "DELETE") => app.inject({
        method, url, headers: { "If-Match": initial.etag },
        ...(method === "PATCH" ? { payload: { bodyMarkdown: "Race winner" } } : {}),
      });
      const responses = await Promise.all(methods.map((method, index) => request(apps[index], method)));
      const deleted = responses.some(response => response.statusCode === 204);
      if (methods[0] === methods[1]) {
        assert.deepEqual(responses.map(response => response.statusCode).sort(), [204, 404]);
      } else {
        const edit = responses[methods.findIndex(method => method === "PATCH")];
        const deletion = responses[methods.findIndex(method => method === "DELETE")];
        assert.deepEqual([edit.statusCode, deletion.statusCode], deleted ? [404, 204] : [200, 412]);
        if (!deleted) assert.equal(deletion.json().code, "COMMENT_PRECONDITION_FAILED");
      }
      const actions = sqlite.prepare("SELECT action FROM activity_logs WHERE subject_ticket_id = ? AND action IN ('comment_updated', 'comment_deleted')")
        .all(initial.comment.ticketId) as { action: string }[];
      assert.deepEqual(actions, [{ action: deleted ? "comment_deleted" : "comment_updated" }]);
      const state = await apps[0].inject(url);
      assert.equal(state.statusCode, deleted ? 404 : 200);
      if (!deleted) assert.equal(state.json().bodyMarkdown, "Race winner");
      const after = stored();
      for (const method of methods) {
        const repeated = await request(apps[1], method);
        assert.equal(repeated.statusCode, deleted ? 404 : 412);
        assert.deepEqual(stored(), after, "a losing or repeated request must not add history or restore a deleted comment");
      }
      await Promise.all(apps.map(app => app.close()));
      apps = [open()];
      const reopened = await apps[0].inject(url);
      assert.equal(reopened.statusCode, state.statusCode);
      assert.equal(reopened.body, state.body);
      assert.deepEqual(stored(), after);
      t.diagnostic(`${methods.join("/")}: ${responses.map(response => response.statusCode).join("/")}; one history mutation, all stored rows preserved on retry and reopen`);
    });
  }
});
