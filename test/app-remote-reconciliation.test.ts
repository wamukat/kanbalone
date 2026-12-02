import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import test, { type TestContext } from "node:test";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import type { RemoteCommentPushResult, RemoteCommentSnapshot } from "../src/remote/adapters.js";
import { createDbFile, createMockGithubAdapter } from "./app-test-helpers.js";

const time = "2026-01-01T00:00:00.000Z";
const bodyMarkdown = "Deployment notes are ready.";
const snapshotComment = { remoteCommentId: "501", bodyMarkdown, createdAt: time };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(t: TestContext) {
  const dbFile = createDbFile();
  const db = new KanbanDb(dbFile);
  const board = db.createBoard({ name: "Reconciliation", laneNames: ["Todo"] });
  const ticket = db.createTicket({ boardId: board.board.id, laneId: board.lanes[0].id, title: "Release" });
  const link = {
    ticketId: ticket.id, provider: "github", instanceUrl: "https://github.com", resourceType: "issue",
    projectKey: "fixture/project", issueKey: "1", displayRef: "fixture/project#1",
    url: "https://github.com/fixture/project/issues/1", title: ticket.title, bodyMarkdown: "",
    state: "open", updatedAt: time, lastSyncedAt: time,
  };
  db.upsertTicketRemoteLink(link);
  const comment = db.addComment({ ticketId: ticket.id, bodyMarkdown });
  const adapter = createMockGithubAdapter({ initial: link });
  let posts = 0;
  let reads = 0;
  let candidate: RemoteCommentSnapshot | null = snapshotComment;
  adapter.postComment = async () => {
    posts++;
    return { remoteCommentId: snapshotComment.remoteCommentId, pushedAt: time };
  };
  const readComment: NonNullable<typeof adapter.fetchComment> = async (target, id) => {
    reads++;
    assert.equal(target.ticketId, ticket.id);
    return id === candidate?.remoteCommentId ? candidate : null;
  };
  adapter.fetchComment = readComment;
  const apps = new Set<ReturnType<typeof buildApp>>();
  const open = () => {
    const app = buildApp({ dbFile, remoteAdapters: { github: adapter }, remoteCredentialProviders: [], remoteCredentialScopes: [] });
    apps.add(app);
    return app;
  };
  const close = async (app: ReturnType<typeof buildApp>) => {
    await app.close();
    apps.delete(app);
  };
  t.after(async () => {
    await Promise.all([...apps].map(close));
    db.close();
    rmSync(dirname(dbFile), { recursive: true, force: true });
  });
  const snapshot = () => {
    const tables = db.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all() as { name: string }[];
    return tables.map(({ name }) => [name, db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort()]);
  };
  type App = ReturnType<typeof open>;
  const send = (app: App, id = comment.id) => app.inject({ method: "POST", url: `/api/comments/${id}/push-remote` });
  const reconcile = (app: App, payload: object = { remoteCommentId: "501" }) =>
    app.inject({ method: "POST", url: `/api/comments/${comment.id}/reconcile-remote`, payload });
  const preview = async (app: App) => {
    const response = await reconcile(app);
    assert.equal(response.statusCode, 200, response.body);
    const { status, confirmationToken, destination, remoteCommentId } = response.json();
    assert.equal(status, "preview");
    assert.equal(remoteCommentId, "501");
    assert.match(destination, /fixture\/project/);
    assert.match(confirmationToken, /^[a-f0-9]{64}$/);
    return confirmationToken as string;
  };
  const apply = (app: App, confirmationToken: string) =>
    reconcile(app, { remoteCommentId: "501", confirmationToken, updater: "Checked the remote" });
  const status = () => db.getComment(comment.id)?.sync.status;
  return { db, ticket, comment, link, adapter, readComment, open, close, status, preview, reconcile, apply, send, snapshot,
    counts: () => ({ posts, reads }), setCandidate: (value: RemoteCommentSnapshot | null) => { candidate = value; } };
}

test("remote verification checks eligibility and fresh content, then commits association and history together", async t => {
  const f = fixture(t);
  let app = f.open();
  assert.equal((await f.reconcile(app)).json().code, "REMOTE_COMMENT_RECONCILIATION_STALE");
  assert.deepEqual(f.counts(), { posts: 0, reads: 0 });
  f.db.sqlite.exec(`CREATE TRIGGER fail_remote_history BEFORE INSERT ON activity_logs
    WHEN NEW.action IN ('remote_comment_pushed', 'remote_comment_reconciled')
    BEGIN SELECT RAISE(ABORT, 'private storage details'); END`);
  const send = await f.send(app);
  assert.equal(send.statusCode, 500);
  assert.doesNotMatch(send.body, /private storage/);
  assert.equal(f.status(), "pushing");
  await f.close(app);
  app = f.open();
  const pushing = f.snapshot();
  for (const invalid of [{ remoteCommentId: 501 }, { remoteCommentId: "0" }, { remoteCommentId: "01" },
    { remoteCommentId: "https://example.invalid/501" }, { remoteCommentId: "501", confirmationToken: true },
    { remoteCommentId: "501", unknown: true }]) {
    assert.equal((await f.reconcile(app, invalid)).statusCode, 400);
  }
  f.adapter.fetchComment = undefined;
  assert.equal((await f.reconcile(app)).json().code, "REMOTE_COMMENT_LOOKUP_UNSUPPORTED");
  f.adapter.fetchComment = async () => { throw new Error("provider echoed private credential"); };
  const unreadable = await f.reconcile(app);
  assert.equal(unreadable.json().code, "REMOTE_COMMENT_LOOKUP_FAILED");
  assert.doesNotMatch(unreadable.body, /private credential/);
  f.adapter.fetchComment = f.readComment;
  assert.equal((await f.reconcile(app, { remoteCommentId: "502" })).json().code, "REMOTE_COMMENT_NOT_VERIFIED");
  for (const createdAt of ["invalid date", "2026", "2026-02-29T00:00:00Z", "2026-04-31T00:00:00Z",
    "2026-01-01T00:00Z", "2026-01-01T00:00:00", "2026-01-01T00:00:00+25:00", "2026-01-01T00:00:00Z\n"]) {
    f.setCandidate({ ...snapshotComment, createdAt });
    assert.equal((await f.reconcile(app)).json().code, "REMOTE_COMMENT_NOT_VERIFIED", createdAt);
    assert.deepEqual(f.snapshot(), pushing);
  }
  const normalized = "2026-01-01T00:00:00.123Z";
  const dated = { ...snapshotComment, createdAt: normalized };
  f.setCandidate({ ...dated, createdAt: "2026-01-01T02:30:00.123+02:30" });
  const preview = await f.reconcile(app);
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.json().remoteCreatedAt, normalized);
  const token = preview.json().confirmationToken;
  f.setCandidate({ ...dated, bodyMarkdown: `${bodyMarkdown} ` });
  assert.equal((await f.apply(app, token)).json().code, "REMOTE_COMMENT_NOT_VERIFIED");
  f.setCandidate({ ...dated, updatedAt: "2026-01-02T00:00:00Z" });
  assert.equal((await f.apply(app, token)).json().code, "REMOTE_COMMENT_RECONCILIATION_STALE");
  f.setCandidate(dated);
  const rolledBack = await f.apply(app, token);
  assert.equal(rolledBack.statusCode, 500);
  assert.doesNotMatch(rolledBack.body, /private storage/);
  assert.deepEqual(f.snapshot(), pushing, "preview, rejection and local rollback (including sequences) make no writes");
  f.db.sqlite.exec("DROP TRIGGER fail_remote_history");
  const second = f.open();
  const results = await Promise.all([f.apply(app, token), f.apply(second, token)]);
  assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 409]);
  const associated = results.find(result => result.statusCode === 200)!.json();
  assert.equal(associated.status, "applied");
  assert.equal(associated.comment.sync.remoteCommentId, "501");
  assert.equal(associated.comment.sync.pushedAt, normalized);
  assert.equal(f.counts().posts, 1, "only the original send contacted the outbound adapter");
  const activity = f.db.listActivity(f.ticket.id).filter(entry => entry.action === "remote_comment_reconciled");
  assert.equal(activity.length, 1);
  assert.equal(activity[0].updater, "Checked the remote");
  await f.close(app);
  await f.close(second);
  const restarted = f.open();
  const response = await restarted.inject({ method: "GET", url: `/api/comments/${f.comment.id}` });
  assert.deepEqual(response.json(), associated.comment);
});

test("the token is bound to the local body, target and claim at preview and at commit", async t => {
  const f = fixture(t);
  const app = f.open();
  f.db.upsertCommentRemoteSync({ commentId: f.comment.id, status: "pushing" });
  const token = await f.preview(app);
  const updateBody = f.db.sqlite.prepare("UPDATE comments SET body_markdown = ? WHERE id = ?");
  updateBody.run(bodyMarkdown + " edited", f.comment.id);
  f.setCandidate({ ...snapshotComment, bodyMarkdown: bodyMarkdown + " edited" });
  assert.equal((await f.apply(app, token)).json().code, "REMOTE_COMMENT_RECONCILIATION_STALE");
  updateBody.run(bodyMarkdown, f.comment.id);
  f.setCandidate(snapshotComment);
  f.db.upsertTicketRemoteLink({ ...f.link, issueKey: "2", displayRef: "fixture/project#2" });
  assert.equal((await f.apply(app, token)).json().code, "REMOTE_ISSUE_IDENTITY_UNVERIFIED");
  f.db.upsertTicketRemoteLink(f.link);
  const ready = await f.preview(app);
  const entered = deferred<void>();
  const release = deferred<void>();
  f.adapter.fetchComment = async (target, id) => {
    const result = await f.readComment(target, id);
    entered.resolve();
    await release.promise;
    return result;
  };
  const applying = Promise.resolve(f.apply(app, ready));
  await Promise.race([entered.promise, applying.then(() => assert.fail("expected a remote read"))]);
  f.db.upsertCommentRemoteSync({ commentId: f.comment.id, status: "pushing" });
  const afterNewClaim = f.snapshot();
  release.resolve();
  assert.equal((await applying).json().code, "REMOTE_COMMENT_RECONCILIATION_STALE");
  assert.deepEqual(f.snapshot(), afterNewClaim);
  assert.equal(f.counts().posts, 0);
});

for (const late of ["same ID", "different ID", "failure", "changed destination"] as const) {
  test(`a late original send preserves a cross-app association (${late})`, async t => {
    const f = fixture(t);
    const sendingApp = f.open();
    const checkingApp = f.open();
    const entered = deferred<void>();
    const release = deferred<void>();
    let sends = 0;
    f.adapter.postComment = async (): Promise<RemoteCommentPushResult> => {
      sends++;
      entered.resolve();
      await release.promise;
      if (late === "failure") throw new Error("provider echoed private content");
      return { remoteCommentId: late === "different ID" ? "502" : "501", pushedAt: time };
    };
    const pending = Promise.resolve(f.send(sendingApp));
    try {
      await Promise.race([entered.promise, pending.then(() => assert.fail("expected outstanding send"))]);
      const busy = await f.reconcile(sendingApp);
      assert.equal(busy.statusCode, 409);
      assert.equal(busy.json().code, "REMOTE_COMMENT_PUSH_BUSY");
      assert.equal(f.counts().reads, 0);
      const moved = f.db.createBoard({ name: "Destination", laneNames: ["Todo"] });
      f.db.moveTicket(f.ticket.id, { boardId: moved.board.id, laneId: moved.lanes[0].id });
      if (late === "changed destination") {
        const changed = { ...f.link, issueKey: "2", displayRef: "fixture/project#2", canonicalIssueId: "102" };
        f.db.upsertTicketRemoteLink(changed);
        f.adapter.refreshIssue = async () => changed;
        assert.equal((await f.reconcile(checkingApp)).json().code, "REMOTE_ISSUE_IDENTITY_UNVERIFIED");
        assert.equal(f.status(), "pushing");
      } else {
        const result = await f.apply(checkingApp, await f.preview(checkingApp));
        assert.equal(result.statusCode, 200, result.body);
      }
      const recorded = f.db.getCommentRemoteSync(f.comment.id);
      release.resolve();
      const completion = await pending;
      assert.equal(completion.statusCode, late === "same ID" ? 200 : 409);
      assert.deepEqual(f.db.getCommentRemoteSync(f.comment.id), recorded);
      const activities = f.db.listActivity(f.ticket.id);
      assert.equal(activities.filter(row => row.action === "remote_comment_reconciled" && row.boardId === moved.board.id).length,
        late === "changed destination" ? 0 : 1);
      assert.equal(activities.some(row => row.action === "remote_comment_pushed" || row.action === "remote_comment_push_failed"), false);
      const conflict = activities.find(row => row.action === "remote_comment_push_conflict");
      if (late === "same ID") assert.equal(conflict, undefined);
      else {
        assert.equal(completion.json().code, "REMOTE_COMMENT_PUSH_CONFLICT");
        assert.equal(completion.json().details, undefined);
        assert.equal(conflict?.boardId, moved.board.id);
        assert.equal(conflict?.details.currentRemoteCommentId, late === "changed destination" ? null : "501");
        assert.deepEqual(conflict?.details.originalDestination, ["github", "https://api.github.com", "issue", "fixture/project", "1"]);
        assert.equal(conflict?.details.originalCanonicalDestination, undefined);
        assert.equal(conflict?.details.currentCanonicalDestination, undefined);
        if (late === "different ID") assert.equal(conflict?.details.remoteCommentId, "502");
        if (late === "failure") assert.doesNotMatch(JSON.stringify(conflict), /private content/);
      }
      assert.equal(sends, 1);
    } finally {
      release.resolve();
      await pending.catch(() => undefined);
    }
  });
}

test("neither reconcile nor normal push creates a duplicate association for the same destination", async t => {
  const f = fixture(t);
  const app = f.open();
  const associated = f.db.addComment({ ticketId: f.ticket.id, bodyMarkdown });
  f.db.upsertCommentRemoteSync({ commentId: associated.id, status: "pushed", remoteCommentId: "501", pushedAt: time });
  f.db.upsertCommentRemoteSync({ commentId: f.comment.id, status: "pushing" });
  const beforeApply = f.snapshot();
  assert.equal((await f.apply(app, await f.preview(app))).json().code, "REMOTE_COMMENT_ID_IN_USE");
  assert.deepEqual(f.snapshot(), beforeApply);
  const waiting = f.db.addComment({ ticketId: f.ticket.id, bodyMarkdown });
  const sent = await f.send(app, waiting.id);
  assert.equal(sent.statusCode, 409);
  assert.equal(sent.json().code, "REMOTE_COMMENT_ID_IN_USE");
  assert.equal(sent.json().details, undefined);
  assert.equal(f.db.getCommentRemoteSync(waiting.id)?.status, "pushing");
  assert.equal(f.db.getCommentRemoteSync(associated.id)?.remoteCommentId, "501");
  assert.equal(f.db.listActivity(f.ticket.id).find(row => row.action === "remote_comment_push_collision")?.details.remoteCommentId, "501");
  assert.equal(f.counts().posts, 1);
});

test("an accepted send without a provider ID stays pushing and cannot be resent", async t => {
  const f = fixture(t);
  const app = f.open();
  let sends = 0;
  f.adapter.postComment = async () => { sends++; return { status: "accepted" }; };
  const accepted = await f.send(app);
  assert.equal(accepted.statusCode, 409);
  assert.equal(accepted.json().code, "REMOTE_COMMENT_PUSH_UNRESOLVED");
  assert.equal(accepted.json().details, undefined);
  assert.equal(f.status(), "pushing");
  assert.equal((await f.send(app)).json().code, "REMOTE_COMMENT_PUSH_UNRESOLVED");
  assert.equal(sends, 1);
});
