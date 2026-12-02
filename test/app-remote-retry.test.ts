import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import { createDbFile, createMockGithubAdapter } from "./app-test-helpers.js";

function fixture() {
  const dbFile = createDbFile();
  const db = new KanbanDb(dbFile);
  const board = db.createBoard({ name: "Retry fixture", laneNames: ["Todo"] });
  const ticket = db.createTicket({ boardId: board.board.id, laneId: board.lanes[0].id, title: "Remote" });
  const remote = { provider: "github", instanceUrl: "https://github.com", resourceType: "issue", projectKey: "fixture/project", issueKey: "1", displayRef: "fixture/project#1", url: "https://github.com/fixture/project/issues/1", title: "Remote", bodyMarkdown: "", state: "open", updatedAt: "2026-01-01T00:00:00.000Z" };
  db.upsertTicketRemoteLink({ ...remote, ticketId: ticket.id, lastSyncedAt: remote.updatedAt });
  const comment = db.addComment({ ticketId: ticket.id, bodyMarkdown: "Keep this comment" });
  const adapter = createMockGithubAdapter({ initial: remote });
  const open = () => buildApp({ dbFile, remoteAdapters: { github: adapter }, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  const snapshot = () => JSON.stringify(["comments", "comment_remote_sync", "activity_logs", "tickets", "boards"].map(table => db.sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()));
  return { db, ticket, remote, comment, adapter, open, snapshot };
}

test("unknown remote outcomes survive restart and require a current explicit retry token", async () => {
  const f = fixture();
  let effects = 0;
  f.adapter.postComment = async () => {
    effects++;
    if (effects === 1) throw new Error("accepted remotely, response lost");
    return { remoteCommentId: "remote-2", pushedAt: "2026-01-01T00:00:00.000Z" };
  };
  let app = f.open();
  const url = `/api/comments/${f.comment.id}/push-remote`;
  try {
    assert.equal((await app.inject({ method: "POST", url })).statusCode, 400);
    assert.equal(effects, 1);
    await app.close();
    app = f.open();
    const before = f.snapshot();
    const refused = await app.inject({ method: "POST", url });
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().code, "REMOTE_COMMENT_OUTCOME_UNKNOWN");
    const token = refused.json().details.retryToken;
    assert.equal(effects, 1);
    assert.equal(f.snapshot(), before);
    for (const payload of [null, [], { retryToken: true }, { retryToken: token, unknown: true }]) {
      assert.equal((await app.inject({ method: "POST", url, payload: JSON.stringify(payload), headers: { "content-type": "application/json" } })).statusCode, 400);
      assert.equal(f.snapshot(), before);
    }
    f.db.updateComment({ commentId: f.comment.id, bodyMarkdown: "Edited elsewhere" });
    const afterEdit = f.snapshot();
    const stale = await app.inject({ method: "POST", url, payload: { retryToken: token } });
    assert.equal(stale.statusCode, 409);
    assert.notEqual(stale.json().details.retryToken, token);
    assert.equal(f.snapshot(), afterEdit);
    assert.equal(effects, 1);
    const tokenAfterEdit = stale.json().details.retryToken;
    const newRemote = {
      ...f.remote, ticketId: f.ticket.id, issueKey: "2", displayRef: "fixture/project#2",
      url: "https://github.com/fixture/project/issues/2", lastSyncedAt: f.remote.updatedAt,
    };
    f.db.upsertTicketRemoteLink(newRemote);
    const afterRelink = f.snapshot();
    const relinked = await app.inject({ method: "POST", url, payload: { retryToken: tokenAfterEdit } });
    assert.equal(relinked.statusCode, 409);
    assert.equal(relinked.json().code, "REMOTE_ISSUE_IDENTITY_UNVERIFIED");
    assert.equal(relinked.json().details, undefined);
    assert.equal(f.snapshot(), afterRelink);
    assert.equal(effects, 1);
    const verified = { ...newRemote, canonicalIssueId: "1002" };
    f.db.upsertTicketRemoteLink(verified);
    f.adapter.refreshIssue = async () => verified;
    const savedRelink = f.snapshot();
    const rejectedOldToken = await app.inject({ method: "POST", url, payload: { retryToken: tokenAfterEdit } });
    assert.equal(rejectedOldToken.json().code, "REMOTE_COMMENT_OUTCOME_UNKNOWN");
    assert.notEqual(rejectedOldToken.json().details.retryToken, tokenAfterEdit);
    assert.equal(effects, 1);
    assert.equal(f.snapshot(), savedRelink);
    const retry = await app.inject({ method: "POST", url, payload: { retryToken: rejectedOldToken.json().details.retryToken, updater: "Checked remote" } });
    assert.equal(retry.statusCode, 200);
    assert.equal(retry.json().bodyMarkdown, "Edited elsewhere");
    assert.equal(f.db.listActivity(f.ticket.id).find(entry => entry.action === "remote_comment_pushed")?.updater, "Checked remote");
    assert.equal(effects, 2, "explicit retries can still duplicate a remotely accepted comment");
    assert.equal((await app.inject({ method: "POST", url })).statusCode, 400);
    assert.equal(effects, 2);
  } finally { await app.close(); f.db.close(); }
});

test("a retry can claim the failed state once and a second uncertain outcome needs a new token", async () => {
  const f = fixture();
  let effects = 0;
  let markEntered!: () => void;
  let release!: () => void;
  const entered = new Promise<void>(resolve => { markEntered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  f.adapter.postComment = async () => {
    if (++effects === 2) {
      markEntered();
      await held;
    }
    throw new Error("accepted remotely, response lost");
  };
  const app = f.open();
  const url = `/api/comments/${f.comment.id}/push-remote`;
  const send = (retryToken?: string) => app.inject({ method: "POST", url, ...(retryToken ? { payload: { retryToken } } : {}) });
  let inflight: ReturnType<typeof send> | undefined;
  try {
    const initial = f.snapshot();
    assert.equal((await send("a".repeat(64))).statusCode, 400);
    assert.equal(f.snapshot(), initial);
    assert.equal(effects, 0);
    assert.equal((await send()).statusCode, 400);
    const token = (await send()).json().details.retryToken;
    inflight = send(token);
    await Promise.race([entered, inflight.then(() => assert.fail("retry finished before reaching adapter"))]);
    const pending = f.snapshot();
    const second = await send(token);
    assert.equal(second.statusCode, 409);
    assert.equal(second.json().code, "REMOTE_COMMENT_PUSH_UNRESOLVED");
    assert.equal(second.json().details, undefined);
    assert.equal((await app.inject({ method: "PATCH", url: `/api/comments/${f.comment.id}`, payload: { bodyMarkdown: "Concurrent edit" } })).statusCode, 400);
    assert.equal((await app.inject({ method: "DELETE", url: `/api/comments/${f.comment.id}` })).statusCode, 400);
    assert.equal(f.snapshot(), pending);
    assert.equal(effects, 2);

    const destination = f.db.createBoard({ name: "Destination", laneNames: ["Todo"] });
    const moved = await app.inject({
      method: "POST",
      url: `/api/tickets/${f.ticket.id}/move`,
      payload: { boardId: destination.board.id, laneId: destination.lanes[0].id },
    });
    assert.equal(moved.statusCode, 200);
    release();
    assert.equal((await inflight).statusCode, 400);
    const activity = f.db.listActivity(f.ticket.id).find(entry => entry.action === "remote_comment_push_failed");
    assert.equal(activity?.boardId, destination.board.id);
    const failed = f.snapshot();
    const stale = await send(token);
    assert.equal(stale.statusCode, 409);
    assert.notEqual(stale.json().details.retryToken, token);
    assert.equal(f.snapshot(), failed);
    assert.equal(effects, 2);
  } finally {
    release();
    await inflight?.catch(() => undefined);
    await app.close();
    f.db.close();
  }
});

test("remote success followed by local activity failure retains unresolved pushing and forbids resend", async () => {
  const f = fixture();
  let effects = 0;
  f.adapter.postComment = async () => { effects++; return { remoteCommentId: "remote-1", pushedAt: "2026-01-01T00:00:00.000Z" }; };
  let app = f.open();
  const url = `/api/comments/${f.comment.id}/push-remote`;
  try {
    f.db.sqlite.exec("CREATE TRIGGER fail_push_activity BEFORE INSERT ON activity_logs WHEN NEW.action = 'remote_comment_pushed' BEGIN SELECT RAISE(ABORT, 'injected local failure'); END");
    assert.equal((await app.inject({ method: "POST", url })).statusCode, 500);
    assert.equal(effects, 1);
    assert.equal(f.db.getCommentRemoteSync(f.comment.id)?.status, "pushing");
    assert.equal(f.db.listActivity(f.ticket.id).some(entry => entry.action.startsWith("remote_comment_push")), false);
    f.db.sqlite.exec("DROP TRIGGER fail_push_activity");
    f.db.sqlite.prepare("UPDATE comment_remote_sync SET updated_at = ? WHERE comment_id = ?").run("2026-01-01T00:00:00.000Z", f.comment.id);
    await app.close();
    app = f.open();
    const before = f.snapshot();
    const refused = await app.inject({ method: "POST", url });
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().code, "REMOTE_COMMENT_PUSH_UNRESOLVED");
    assert.equal(refused.json().details, undefined);
    assert.equal(effects, 1);
    assert.equal(f.snapshot(), before);
  } finally { await app.close(); f.db.close(); }
});
