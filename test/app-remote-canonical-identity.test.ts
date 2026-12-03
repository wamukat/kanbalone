import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import Database from "better-sqlite3";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import { GitlabIssueAdapter } from "../src/remote/gitlab-adapter.js";
import { GithubIssueAdapter } from "../src/remote/github-adapter.js";
import { RedmineIssueAdapter } from "../src/remote/redmine-adapter.js";
import { createDbFile } from "./app-test-helpers.js";

const instance = "https://gitlab.fixture.invalid";
const secondInstance = "https://gitlab.other.invalid";
const timestamp = "2026-01-01T00:00:00Z";
const message = "Synthetic remote note";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

type App = ReturnType<typeof buildApp>;
type GitLabCall = { origin: string; path: string; method: string; project: string; number: string; note?: string };

function fixture(t: TestContext) {
  const dbFile = createDbFile();
  const db = new KanbanDb(dbFile);
  const { board, lanes } = db.createBoard({ name: "Remote identity fixture", laneNames: ["Todo"] });
  const laneId = lanes[0].id;
  const apps: App[] = [];
  const credential = { getCredential: () => ({ type: "token" as const, token: "synthetic" }) };
  const open = () => {
    const app = buildApp({ dbFile, remoteAdapters: { gitlab: new GitlabIssueAdapter(credential) }, remoteCredentialProviders: [], remoteCredentialScopes: [] });
    apps.push(app);
    return app;
  };
  const calls: GitLabCall[] = [];
  let override: (call: GitLabCall) => Promise<Response | undefined> | Response | undefined = () => undefined;
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.ok([instance, secondInstance].includes(url.origin));
    assert.equal(new Headers(init?.headers).get("private-token"), "synthetic");
    const match = /^\/api\/v4\/projects\/([^/]+)\/issues\/(\d+)(?:\/notes(?:\/(\d+))?)?$/.exec(url.pathname);
    assert.ok(match, url.pathname);
    const call = { origin: url.origin, path: url.pathname, method: init?.method ?? "GET",
      project: decodeURIComponent(match[1]), number: match[2], note: match[3] };
    calls.push(call);
    const overridden = await override(call);
    if (overridden) return overridden;
    const row = issue(call);
    if (call.method === "POST") return Response.json({ id: 501, created_at: timestamp });
    if (call.note) return Response.json({ id: Number(call.note), noteable_id: row.id, noteable_iid: row.iid,
      noteable_type: "Issue", system: false, body: message, created_at: timestamp });
    return Response.json(row);
  };
  t.after(async () => {
    globalThis.fetch = original;
    try { await Promise.all(apps.map(app => app.close())); }
    finally { db.close(); rmSync(dirname(dbFile), { recursive: true, force: true }); }
  });
  const importIssue = (app: App, projectKey: string, instanceUrl = instance, issueKey = "7", preview = false) => app.inject({
    method: "POST", url: `/api/boards/${board.id}/remote-import${preview ? "/preview" : ""}`,
    payload: { provider: "gitlab", instanceUrl, projectKey, issueKey, laneId },
  });
  const seed = (projectKey: string, fields: { canonicalIssueId?: string; canonicalProjectId?: string; issueKey?: string } = {}) => {
    const ticket = db.createTicket({ boardId: board.id, laneId, title: `Legacy ${projectKey}` });
    const remote = { ticketId: ticket.id, provider: "gitlab", instanceUrl: instance, resourceType: "issue",
      projectKey, issueKey: "7", displayRef: "fixture/project#7", url: `${instance}/fixture/project/-/issues/7`,
      title: ticket.title, lastSyncedAt: timestamp, ...fields };
    db.upsertTicketRemoteLink(remote);
    return { ticket, remote };
  };
  const addComment = (ticketId: number, pushing = true) => {
    const comment = db.addComment({ ticketId, bodyMarkdown: message });
    if (pushing) db.upsertCommentRemoteSync({ commentId: comment.id, status: "pushing" });
    return comment.id;
  };
  const reconcile = (app: App, comment: number, confirmationToken?: string) => app.inject({
    method: "POST", url: `/api/comments/${comment}/reconcile-remote`, payload: { remoteCommentId: "501", confirmationToken },
  });
  const preview = async (app: App, comment: number) => {
    const reply = await reconcile(app, comment);
    assert.equal(reply.statusCode, 200, reply.body);
    return reply.json<{ confirmationToken: string }>().confirmationToken;
  };
  const snapshot = () => {
    const tables = db.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[];
    assert.ok(tables.some(({ name }) => name === "sqlite_sequence"));
    return tables.map(({ name }) => [name, db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort()]);
  };
  return { db, dbFile, board, open, importIssue, seed, addComment, reconcile, preview, calls, snapshot,
    intercept: (next: typeof override) => { override = next; } };
}

function issue(call: GitLabCall) {
  const projectId = ["fixture/project", "24"].includes(call.project) ? 24 : 25;
  return { id: projectId === 24 && call.number === "7" ? 870 : projectId * 100 + Number(call.number),
    project_id: projectId, iid: Number(call.number), web_url: `${call.origin}/fixture/project/-/issues/${call.number}`,
    title: "Alias issue", description: "", state: "opened", updated_at: timestamp };
}

test("GitLab path and numeric imports share an identity across apps, while different instances stay separate", async t => {
  const f = fixture(t);
  const first = f.open(), second = f.open();
  const attempts = await Promise.all([f.importIssue(first, "fixture/project"), f.importIssue(second, "24")]);
  assert.deepEqual(attempts.map(response => response.statusCode).sort(), [201, 409]);
  const winner = attempts.find(response => response.statusCode === 201)!.json();
  assert.equal(winner.remote.canonicalIssueId, undefined, "stored identity stays outside ticket JSON");
  const saved = f.db.getTicketRemoteLink(winner.id)!;
  assert.ok(["fixture/project", "24"].includes(saved.projectKey));
  assert.deepEqual([saved.canonicalIssueId, saved.canonicalProjectId], ["870", "24"]);
  assert.equal(f.db.sqlite.prepare("SELECT count(*) FROM ticket_remote_links").pluck().get(), 1);
  const preview = await f.importIssue(first, saved.projectKey === "24" ? "fixture/project" : "024", instance, "007", true);
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.json().existingTicketId, winner.id);
  assert.equal((await f.importIssue(second, "fixture/project", secondInstance)).statusCode, 201);
  assert.equal(f.db.sqlite.prepare("SELECT count(*) FROM ticket_remote_links").pluck().get(), 2);
});

for (const change of ["relink", "insert"]) test(`preview refuses candidate ${change} during alias verification without writing`, { timeout: 15000 }, async t => {
  const f = fixture(t);
  const app = f.open();
  const legacy = f.seed("legacy/path");
  const entered = deferred(), held = deferred();
  f.intercept(async call => {
    if (call.project !== "legacy/path") return undefined;
    entered.resolve(); await held.promise;
    return Response.json({ ...issue(call), id: 870, project_id: 24 });
  });
  const pending = Promise.resolve(f.importIssue(app, "24", instance, "7", true));
  try {
    await Promise.race([entered.promise, pending.then(() => assert.fail("expected alias verification to wait"))]);
    if (change === "relink") f.db.upsertTicketRemoteLink({ ...legacy.remote,
      canonicalIssueId: "970", canonicalProjectId: "25" });
    else f.seed("24", { canonicalIssueId: "870", canonicalProjectId: "24" });
    const current = f.snapshot();
    held.resolve();
    const response = await pending;
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(response.json().code, "REMOTE_ISSUE_IDENTITY_CHANGED");
    assert.deepEqual(f.snapshot(), current);
    assert.ok(f.calls.every(call => call.method === "GET"));
  } finally { held.resolve(); await pending.catch(() => {}); }
});

test("an unresolved legacy alias blocks only its candidate import, and existing ambiguous aliases are preserved", async t => {
  const f = fixture(t);
  const app = f.open();
  const old = f.seed("legacy/path");
  f.intercept(call => call.project === "legacy/path" ? new Response("private fixture diagnostics", { status: 401 }) : undefined);
  const before = f.snapshot();
  const blocked = await f.importIssue(app, "24");
  assert.equal(blocked.statusCode, 409);
  assert.equal(blocked.json().code, "REMOTE_ISSUE_IDENTITY_UNVERIFIED");
  assert.deepEqual(blocked.json().details.ticketIds, [old.ticket.id]);
  assert.doesNotMatch(blocked.body, /private fixture/);
  assert.deepEqual(f.snapshot(), before);
  assert.equal((await f.importIssue(app, "24", instance, "8")).statusCode, 201);
  assert.equal((await f.importIssue(app, "24", secondInstance)).statusCode, 201);
  f.intercept(call => call.project === "legacy/path" ? Response.json({ ...issue(call), id: 870, project_id: 24 }) : undefined);
  const lookedUp = f.snapshot();
  const found = await f.importIssue(app, "24", instance, "7", true);
  assert.equal(found.statusCode, 200);
  assert.equal(found.json().existingTicketId, old.ticket.id);
  assert.deepEqual(f.snapshot(), lookedUp, "resolving a legacy alias for this import makes no local writes");
  f.intercept(() => undefined);
  const first = f.seed("fixture/project", { canonicalIssueId: "870", canonicalProjectId: "24" });
  const second = f.seed("24", { canonicalIssueId: "870", canonicalProjectId: "24" });
  const duplicates = f.snapshot();
  const collision = await f.importIssue(app, "24", instance, "7", true);
  assert.equal(collision.statusCode, 409);
  assert.equal(collision.json().code, "REMOTE_ISSUE_IDENTITY_AMBIGUOUS");
  assert.deepEqual(collision.json().details.ticketIds, [first.ticket.id, second.ticket.id]);
  assert.deepEqual(f.snapshot(), duplicates);
});

test("legacy candidate lookup bounds concurrent reads and evaluates the final candidate", async t => {
  const f = fixture(t);
  const app = f.open();
  const legacy = Array.from({ length: 9 }, (_, index) => f.seed(`legacy/project-${index}`));
  const last = legacy[legacy.length - 1];
  const visited = new Set<string>();
  let active = 0;
  let peak = 0;
  f.intercept(async call => {
    if (!call.project.startsWith("legacy/")) return undefined;
    visited.add(call.project);
    peak = Math.max(peak, ++active);
    try {
      await new Promise(resolve => setTimeout(resolve, 10));
      return call.project === last.remote.projectKey
        ? Response.json({ ...issue(call), id: 870, project_id: 24 }) : undefined;
    } finally {
      active--;
    }
  });
  const before = f.snapshot();
  const reply = await f.importIssue(app, "24", instance, "7", true);
  assert.equal(reply.statusCode, 200, reply.body);
  assert.equal(reply.json().existingTicketId, last.ticket.id);
  assert.equal(visited.size, legacy.length);
  assert.ok(peak > 0 && peak <= 4, `observed ${peak} concurrent legacy lookups`);
  assert.deepEqual(f.snapshot(), before);
});

test("legacy GitLab aliases cannot associate the same note twice and later relinking cannot move a recorded association", async t => {
  const f = fixture(t);
  const first = f.open(), second = f.open();
  const legacy = ["fixture/project", "24"].map(project => f.seed(project));
  const comments = legacy.map(({ ticket }) => f.addComment(ticket.id));
  const tokens = await Promise.all([f.preview(first, comments[0]), f.preview(second, comments[1])]);
  const results = await Promise.all([f.reconcile(first, comments[0], tokens[0]), f.reconcile(second, comments[1], tokens[1])]);
  assert.deepEqual(results.map(response => response.statusCode).sort(), [200, 409]);
  const winner = results.findIndex(response => response.statusCode === 200);
  const other = 1 - winner;
  const canonical = JSON.stringify(["gitlab", instance, "issue", "870"]);
  assert.equal(f.db.getRemoteCommentContext(comments[winner])?.canonicalDestination, canonical);
  assert.equal(f.db.getComment(comments[other])?.sync.status, "pushing");
  assert.equal(f.db.getRemoteCommentContext(comments[other])?.canonicalDestination, undefined);
  assert.equal(results[other].json().code, "REMOTE_COMMENT_ID_IN_USE");
  assert.equal(results[winner].json().comment.sync.canonicalDestination, undefined);
  for (const [index, row] of legacy.entries()) {
    assert.equal(f.db.getTicketRemoteLink(row.ticket.id)?.projectKey, index === 0 ? "fixture/project" : "24");
  }

  f.db.upsertTicketRemoteLink({ ...legacy[winner].remote, projectKey: "different/project", issueKey: "8",
    canonicalIssueId: "2508", canonicalProjectId: "25" });
  const retryToken = await f.preview(second, comments[other]);
  const unchanged = f.snapshot();
  const refused = await f.reconcile(second, comments[other], retryToken);
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.json().code, "REMOTE_COMMENT_ID_IN_USE");
  assert.deepEqual(f.snapshot(), unchanged);
  assert.equal(f.db.getRemoteCommentContext(comments[winner])?.canonicalDestination, canonical);
  assert.ok(f.calls.filter(call => call.note).every(call => call.project === "24"));
  assert.equal(f.calls.filter(call => call.method === "POST").length, 0);
});

test("accepted sends with contradictory parents or invalid IDs stay unresolved without another GitLab POST", async t => {
  const f = fixture(t);
  const app = f.open();
  const { ticket } = f.seed("fixture/project", { canonicalIssueId: "870", canonicalProjectId: "24" });
  for (const invalid of [
    { noteable_id: 999 }, { noteable_iid: 8 }, { noteable_type: "MergeRequest" }, { system: true }, { id: 0 },
  ]) {
    const id = f.addComment(ticket.id, false);
    f.intercept(call => call.method === "POST" ? Response.json({
      id: 501, noteable_id: 870, noteable_iid: 7, noteable_type: "Issue", system: false, created_at: timestamp, ...invalid,
    }, { status: 201 }) : undefined);
    const before = f.calls.filter(call => call.method === "POST").length;
    const send = () => app.inject({ method: "POST", url: `/api/comments/${id}/push-remote` });
    const rejected = await send();
    assert.equal(rejected.statusCode, 409);
    assert.equal(rejected.json().code, "REMOTE_COMMENT_PUSH_UNRESOLVED");
    assert.equal(rejected.json().details, undefined);
    const sync = f.db.getCommentRemoteSync(id);
    assert.ok(sync);
    assert.equal(sync.status, "pushing");
    assert.equal(sync.remoteCommentId, null);
    const after = f.snapshot();
    assert.equal((await send()).json().code, "REMOTE_COMMENT_PUSH_UNRESOLVED");
    assert.deepEqual(f.snapshot(), after);
    assert.equal(f.calls.filter(call => call.method === "POST").length, before + 1);
  }
  const id = f.addComment(ticket.id, false);
  f.intercept(() => undefined);
  const acceptedWithoutParent = await app.inject({ method: "POST", url: `/api/comments/${id}/push-remote` });
  assert.equal(acceptedWithoutParent.statusCode, 200, acceptedWithoutParent.body);
  assert.equal(f.db.getCommentRemoteSync(id)?.remoteCommentId, "501");
});

test("issue proof is rechecked before sending, and a changed local locator makes the pending proof stale", async t => {
  const f = fixture(t);
  const app = f.open();
  const { ticket, remote } = f.seed("fixture/project", { canonicalIssueId: "870", canonicalProjectId: "24" });
  const id = f.addComment(ticket.id, false);
  const send = () => app.inject({ method: "POST", url: `/api/comments/${id}/push-remote` });
  f.intercept(call => Response.json({ ...issue(call), id: 999 }));
  const before = f.snapshot();
  const wrong = await send();
  assert.equal(wrong.statusCode, 409);
  assert.equal(wrong.json().code, "REMOTE_ISSUE_IDENTITY_UNVERIFIED");
  assert.deepEqual(f.snapshot(), before);
  f.intercept(() => new Response("private credentials", { status: 401 }));
  const unavailable = await send();
  assert.equal(unavailable.statusCode, 409);
  assert.doesNotMatch(unavailable.body, /private credentials/);
  assert.deepEqual(f.snapshot(), before);

  const entered = deferred(), release = deferred();
  f.intercept(async () => { entered.resolve(); await release.promise; return undefined; });
  const pending = Promise.resolve(send());
  try {
    await Promise.race([entered.promise, pending.then(() => assert.fail("expected a provider lookup"))]);
    f.db.upsertTicketRemoteLink({ ...remote, projectKey: "different/project", issueKey: "8", canonicalIssueId: "2508", canonicalProjectId: "25" });
    const changed = f.snapshot();
    release.resolve();
    const response = await pending;
    assert.equal(response.statusCode, 409);
    assert.equal(response.json().code, "REMOTE_ISSUE_IDENTITY_UNVERIFIED");
    assert.deepEqual(f.snapshot(), changed);
    assert.equal(f.calls.filter(call => call.method === "POST").length, 0);
  } finally {
    release.resolve();
    await pending.catch(() => undefined);
  }
});

test("a wrong GitLab note parent is rejected, and legacy pushed IDs cannot be reattributed from a new issue observation", async t => {
  const f = fixture(t);
  const app = f.open();
  const old = f.seed("fixture/project");
  const historic = f.addComment(old.ticket.id, false);
  f.db.upsertCommentRemoteSync({ commentId: historic, status: "pushed", remoteCommentId: "501", pushedAt: timestamp });
  f.db.upsertTicketRemoteLink({ ...old.remote, canonicalIssueId: "990", canonicalProjectId: "24" });
  assert.equal(f.db.getRemoteCommentContext(historic)?.canonicalDestination, undefined);

  const other = f.seed("24");
  const candidate = f.addComment(other.ticket.id);
  f.intercept(call => call.note ? Response.json({ id: 501, noteable_id: 999, noteable_iid: 7,
    noteable_type: "Issue", system: false, body: message, created_at: timestamp }) : undefined);
  const before = f.snapshot();
  const wrong = await f.reconcile(app, candidate);
  assert.equal(wrong.statusCode, 409);
  assert.equal(wrong.json().code, "REMOTE_COMMENT_NOT_VERIFIED");
  assert.deepEqual(f.snapshot(), before);
  f.intercept(() => undefined);
  const duplicate = await f.reconcile(app, candidate, await f.preview(app, candidate));
  assert.equal(duplicate.statusCode, 409);
  assert.equal(duplicate.json().code, "REMOTE_COMMENT_ID_IN_USE");
  assert.deepEqual(f.snapshot(), before);
  assert.equal(f.db.getRemoteCommentContext(historic)?.canonicalDestination, undefined);
});

test("legacy backup restore adds identity columns without reassigning or deleting links, sync or history", async t => {
  const f = fixture(t);
  const [first, second] = ["fixture/project", "24"].map(project => f.seed(project));
  const comments = [first, second].map(({ ticket }) => f.addComment(ticket.id, false));
  for (const commentId of comments) {
    f.db.upsertCommentRemoteSync({ commentId, status: "pushed", remoteCommentId: "501", pushedAt: timestamp });
  }
  f.db.sqlite.exec(`
    DROP INDEX ticket_remote_links_canonical_issue_idx;
    DROP TRIGGER ticket_list_ticket_remote_links_update;
    ALTER TABLE ticket_remote_links DROP COLUMN canonical_issue_id;
    ALTER TABLE ticket_remote_links DROP COLUMN canonical_project_id;
    ALTER TABLE comment_remote_sync DROP COLUMN canonical_destination;
  `);
  const file = join(dirname(f.dbFile), "backup.sqlite");
  const select = (db: Database.Database, table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  const tables = ["ticket_remote_links", "comment_remote_sync", "activity_logs", "sqlite_sequence"];
  const old = tables.map(table => select(f.db.sqlite, table));
  await f.db.sqlite.backup(file);
  for (const attempt of [1, 2]) {
    const restored = new KanbanDb(file);
    try {
      const actual = tables.map(table => select(restored.sqlite, table));
      assert.deepEqual(actual[0], old[0].map(row => ({ ...row as object, canonical_issue_id: null, canonical_project_id: null })), String(attempt));
      assert.deepEqual(actual[1], old[1].map(row => ({ ...row as object, canonical_destination: null })));
      assert.deepEqual(actual.slice(2), old.slice(2));
      assert.deepEqual(restored.sqlite.pragma("foreign_key_check"), []);
    } finally { restored.close(); }
  }
});

test("a failing final remote import readback rolls back ticket, link and sequence", async t => {
  const f = fixture(t);
  const app = f.open();
  const before = f.snapshot();
  const prepare = Database.prototype.prepare;
  let injected = false;
  const mock = t.mock.method(Database.prototype, "prepare", function (this: Database.Database, source: string) {
    if (source === "SELECT * FROM tickets WHERE id = ?" &&
        prepare.call(this, "SELECT count(*) FROM ticket_remote_links").pluck().get() === 1) {
      assert.equal(this.inTransaction, true);
      injected = true;
      throw new Error("private readback fault");
    }
    return prepare.call(this, source);
  });
  try {
    const result = await f.importIssue(app, "fixture/project");
    assert.equal(result.statusCode, 500);
    assert.deepEqual(result.json(), { error: "internal server error" });
    assert.equal(injected, true);
    assert.doesNotMatch(result.body, /private readback/);
  } finally { mock.mock.restore(); }
  assert.deepEqual(f.snapshot(), before);
  const reopened = new KanbanDb(f.dbFile);
  try { assert.equal(reopened.sqlite.prepare("SELECT count(*) FROM tickets").pluck().get(), 0); }
  finally { reopened.close(); }
});

test("GitHub public API alias uses the API root and keeps its configured credential scope", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls: string[] = [];
  const scopes: string[] = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    if (init?.method === "POST") return Response.json({
      id: 501, created_at: timestamp, issue_url: "https://api.github.com/repos/Fixture/Project/issues/8",
    }, { status: 201 });
    return Response.json({ id: 61, number: 7, html_url: "https://github.com/Fixture/Project/issues/7",
      title: "Fixture", body: null, state: "open", updated_at: timestamp });
  };
  const adapter = new GithubIssueAdapter({
    getCredential(scope) { scopes.push(scope.instanceUrl); return null; },
  });
  const snapshot = await adapter.fetchIssue({ provider: "github", instanceUrl: "https://api.github.com", projectKey: "Fixture/Project", issueKey: "7" });
  assert.equal(snapshot.canonicalIssueId, "61");
  const link = { ...snapshot, ticketId: 1, bodyHtml: "", remoteUpdatedAt: timestamp,
    lastSyncedAt: timestamp, createdAt: timestamp, updatedAt: timestamp };
  assert.deepEqual(await adapter.postComment(link, message), { status: "accepted" });
  assert.deepEqual(calls, ["https://api.github.com/repos/Fixture/Project/issues/7", "https://api.github.com/repos/Fixture/Project/issues/7/comments"]);
  assert.deepEqual(scopes, ["https://api.github.com", "https://api.github.com"]);
});

test("escaped GitHub project and issue segments round-trip through import, send and lookup", async t => {
  const original = globalThis.fetch;
  const file = createDbFile();
  const db = new KanbanDb(file);
  const credential = { getCredential: () => ({ type: "token" as const, token: "synthetic" }) };
  const adapter = new GithubIssueAdapter(credential);
  const app = buildApp({ dbFile: file, remoteAdapters: { github: adapter }, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => {
    globalThis.fetch = original;
    await app.close();
    db.close();
    rmSync(dirname(file), { recursive: true, force: true });
  });
  const paths: string[] = [];
  const encodedParent = "https://api.github.com/repos/%46ixture/Project/issues/%37";
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic");
    paths.push(url.pathname);
    if (init?.method === "POST") {
      assert.equal(url.pathname, "/repos/Fixture/Project/issues/7/comments");
      return Response.json({ id: 501, created_at: timestamp, issue_url: encodedParent }, { status: 201 });
    }
    if (url.pathname === "/repos/Fixture/Project/issues/comments/502") {
      return Response.json({ id: 502, body: message, created_at: timestamp, issue_url: encodedParent });
    }
    assert.equal(url.pathname, "/repos/Fixture/Project/issues/7");
    return Response.json({ id: 71, number: 7, title: "Escaped GitHub", html_url: "https://github.com/Fixture/Project/issues/7",
      body: null, state: "open", updated_at: timestamp });
  };
  const { board, lanes } = db.createBoard({ name: "Escaped GitHub fixture", laneNames: ["Todo"] });
  const imported = await app.inject({ method: "POST", url: `/api/boards/${board.id}/remote-import`,
    payload: { provider: "github", laneId: lanes[0].id, url: "https://github.com/%46ixture/Project/issues/%37" } });
  assert.equal(imported.statusCode, 201, imported.body);
  const ticketId = imported.json().id;
  const link = db.getTicketRemoteLink(ticketId)!;
  assert.deepEqual([link.projectKey, link.issueKey], ["%46ixture/Project", "7"]);
  const sent = db.addComment({ ticketId, bodyMarkdown: message });
  const push = await app.inject({ method: "POST", url: `/api/comments/${sent.id}/push-remote` });
  assert.equal(push.statusCode, 200, push.body);
  assert.equal(push.json().sync.remoteCommentId, "501");
  const pending = db.addComment({ ticketId, bodyMarkdown: message });
  db.upsertCommentRemoteSync({ commentId: pending.id, status: "pushing" });
  const target = `/api/comments/${pending.id}/reconcile-remote`;
  const preview = await app.inject({ method: "POST", url: target, payload: { remoteCommentId: "502" } });
  assert.equal(preview.statusCode, 200, preview.body);
  const applied = await app.inject({ method: "POST", url: target,
    payload: { remoteCommentId: "502", confirmationToken: preview.json().confirmationToken } });
  assert.equal(applied.statusCode, 200, applied.body);
  assert.equal(db.getCommentRemoteSync(pending.id)?.remoteCommentId, "502");
  assert.equal(db.getTicketRemoteLink(ticketId)?.projectKey, "%46ixture/Project");
  assert.deepEqual(paths, [
    "/repos/Fixture/Project/issues/7", "/repos/Fixture/Project/issues/7", "/repos/Fixture/Project/issues/7/comments",
    "/repos/Fixture/Project/issues/7", "/repos/Fixture/Project/issues/comments/502",
    "/repos/Fixture/Project/issues/7", "/repos/Fixture/Project/issues/comments/502",
  ]);
  for (const path of ["/Fixture/%2F/issues/7", "/Fixture/%5c/issues/7", "/Fixture/%00/issues/7",
    "/Fixture/%2e%2e/Project/issues/7", "/Fixture//issues/7", "/Fixture/%ZZ/issues/7", "/Fixture/Project/issues/%2e"]) {
    await assert.rejects(adapter.fetchIssue({ provider: "github", url: "https://github.com" + path }), /Invalid GitHub issue URL/);
  }
  assert.equal(paths.length, 7, "structurally invalid segments never reach the provider");
});

test("GitHub repository case and Redmine project metadata do not create additional imports", async t => {
  const original = globalThis.fetch;
  const file = createDbFile();
  const noCredential = { getCredential: () => null };
  const app = buildApp({ dbFile: file, remoteAdapters: {
    github: new GithubIssueAdapter(noCredential), redmine: new RedmineIssueAdapter(noCredential),
  }, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => {
    globalThis.fetch = original;
    await app.close();
    rmSync(dirname(file), { recursive: true, force: true });
  });
  let redmineProject = 20;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.origin === "https://api.github.com") {
      assert.equal(url.pathname.toLowerCase(), "/repos/fixture/project/issues/7");
      return Response.json({ id: 71, number: 7, title: "GitHub", html_url: "https://github.com/Fixture/Project/issues/7",
        body: null, state: "open", updated_at: timestamp });
    }
    assert.equal(url.origin + url.pathname, "https://redmine.fixture.invalid/tracker/issues/7.json");
    return Response.json({ issue: { id: 7, project: { id: redmineProject, name: `Project ${redmineProject}` }, subject: "Redmine" } });
  };
  const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Provider aliases" } })).json();
  const importIssue = (payload: object) => app.inject({ method: "POST", url: `/api/boards/${board.board.id}/remote-import`,
    payload: { laneId: board.lanes[0].id, ...payload } });
  assert.equal((await importIssue({ provider: "github", url: "https://github.com/Fixture/Project/issues/7" })).statusCode, 201);
  assert.equal((await importIssue({ provider: "github", instanceUrl: "https://api.github.com", projectKey: "fixture/project", issueKey: "7" })).statusCode, 409);
  const redmine = { provider: "redmine", url: "https://redmine.fixture.invalid/tracker/issues/7" };
  const imported = await importIssue(redmine);
  assert.equal(imported.statusCode, 201, imported.body);
  const ticketId = imported.json().id;
  redmineProject = 25;
  assert.equal((await importIssue(redmine)).statusCode, 409);
  const refreshed = await app.inject({ method: "POST", url: `/api/tickets/${ticketId}/remote-refresh` });
  assert.equal(refreshed.statusCode, 200, refreshed.body);
  assert.equal(refreshed.json().remote.projectKey, "20");
  assert.match(refreshed.json().remote.displayRef, /Project 25/);
});
