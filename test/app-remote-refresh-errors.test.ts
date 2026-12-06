import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import test, { type TestContext } from "node:test";
import Database from "better-sqlite3";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import type { RemoteIssueSnapshot } from "../src/remote/adapters.js";
import { createDbFile, createMockGithubAdapter } from "./app-test-helpers.js";

const remote: RemoteIssueSnapshot = {
  provider: "github", instanceUrl: "https://github.com", resourceType: "issue", projectKey: "fixture/project",
  issueKey: "7", canonicalIssueId: "107", displayRef: "fixture/project#7",
  url: "https://github.com/fixture/project/issues/7", title: "Old fixture title", bodyMarkdown: "Old remote body",
  state: "open", updatedAt: "2026-01-01T00:00:00Z",
};
const refreshed: RemoteIssueSnapshot = {
  ...remote, title: "Refreshed fixture title", bodyMarkdown: "Current remote body", state: "closed", updatedAt: "2026-01-02T00:00:00Z",
};
const generic = { error: "internal server error" };

function snapshot(sqlite: Database.Database) {
  const tables = sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[];
  assert.ok(tables.some(({ name }) => name === "sqlite_sequence"));
  return tables.map(({ name }) => [
    name, sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort(),
  ]);
}

function fixture(t: TestContext) {
  const dbFile = createDbFile();
  const db = new KanbanDb(dbFile);
  const { board, lanes } = db.createBoard({ name: "Refresh boundary", laneNames: ["Todo"] });
  const ticket = db.createTicket({ boardId: board.id, laneId: lanes[0].id, title: remote.title, bodyMarkdown: "Retain the local body" });
  db.upsertTicketRemoteLink({ ...remote, ticketId: ticket.id, lastSyncedAt: remote.updatedAt! });
  let reads = 0;
  let lookup = async () => refreshed;
  const adapter = createMockGithubAdapter({ initial: remote });
  adapter.refreshIssue = async () => { reads++; return lookup(); };
  adapter.fetchIssue = async () => assert.fail("Refresh must use the stored link");
  adapter.postComment = async () => assert.fail("Refresh must not send a remote comment");
  const app = buildApp({ dbFile, remoteAdapters: { github: adapter }, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => {
    try { await app.close(); }
    finally { db.close(); rmSync(dirname(dbFile), { recursive: true, force: true }); }
  });
  const readStored = () => {
    const reader = new Database(dbFile, { readonly: true });
    try { return snapshot(reader); }
    finally { reader.close(); }
  };
  return { app, db, dbFile, adapter, board, ticket, readStored,
    setLookup: (fn: typeof lookup) => { lookup = fn; },
    reads: () => reads,
    refresh: (origin?: string) => app.inject({
      method: "POST", url: `/api/tickets/${ticket.id}/remote-refresh`, payload: { updater: "Fixture importer" },
      headers: origin ? { "x-kanbalone-mutation-origin": origin } : undefined,
    }),
    actions: () => db.listActivity(ticket.id).filter(row => row.action.startsWith("remote_refresh")),
  };
}

test("local refresh failures leave every stored row unchanged and only a committed refresh publishes an update", { timeout: 15000 }, async t => {
  const f = fixture(t);
  const before = snapshot(f.db.sqlite);
  const origin = await f.app.listen({ host: "127.0.0.1", port: 0 });
  const controller = new AbortController();
  const stream = await fetch(`${origin}/api/boards/${f.board.id}/events`, {
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
  });
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  try {
    const faults = [
      ["ticket update", "BEFORE UPDATE OF title ON tickets"],
      ["link update", "BEFORE UPDATE ON ticket_remote_links"],
      ["success history", "BEFORE INSERT ON activity_logs WHEN NEW.action = 'remote_refreshed'"],
    ];
    for (const [name, trigger] of faults) {
      f.db.sqlite.exec(`CREATE TRIGGER fail_local_refresh ${trigger} BEGIN SELECT RAISE(ABORT, 'private refresh storage fault'); END`);
      try {
        const response = await f.refresh();
        assert.equal(response.statusCode, 500, name);
        assert.deepEqual(response.json(), generic);
        assert.deepEqual(snapshot(f.db.sqlite), before, name);
        assert.deepEqual(f.readStored(), before, name);
      } finally {
        f.db.sqlite.exec("DROP TRIGGER fail_local_refresh");
      }
    }

    const prepare = Database.prototype.prepare;
    let readbackInsideTransaction: boolean | undefined;
    const mock = t.mock.method(Database.prototype, "prepare", function (this: Database.Database, source: string) {
      if (source === "SELECT * FROM tickets WHERE id = ?" &&
          prepare.call(this, "SELECT title FROM tickets WHERE id = ?").pluck().get(f.ticket.id) === refreshed.title) {
        readbackInsideTransaction = this.inTransaction;
        throw Object.assign(new Error("private final refresh readback"), {
          statusCode: 409, code: "REMOTE_ISSUE_IDENTITY_CHANGED",
        });
      }
      return prepare.call(this, source);
    });
    try {
      const response = await f.refresh();
      assert.equal(response.statusCode, 500, response.body);
      assert.deepEqual(response.json(), generic);
      assert.equal(readbackInsideTransaction, true);
    } finally {
      mock.mock.restore();
    }
    assert.deepEqual(snapshot(f.db.sqlite), before);
    assert.deepEqual(f.readStored(), before);
    assert.deepEqual(f.actions(), []);

    const other = f.db.createTicket({ boardId: f.board.id, laneId: f.ticket.laneId!, title: "Concurrent ticket" });
    const refreshOrigin = "00000000-0000-4000-8000-000000000001";
    const otherOrigin = "00000000-0000-4000-8000-000000000002";
    let begin!: () => void, release!: () => void;
    const started = new Promise<void>(resolve => { begin = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    f.setLookup(async () => {
      begin();
      await held;
      return refreshed;
    });
    const pending = Promise.resolve(f.refresh(refreshOrigin));
    try {
      await Promise.race([started, pending.then(() => assert.fail("Expected the provider lookup to wait"))]);
      for (const [title, origin] of [["From another document", otherOrigin], ["Without an origin", undefined]]) {
        const edit = await f.app.inject({
          method: "PATCH", url: `/api/tickets/${other.id}`, payload: { title, updater: "Fixture importer" },
          headers: origin ? { "x-kanbalone-mutation-origin": origin } : undefined,
        });
        assert.equal(edit.statusCode, 200, edit.body);
      }
    } finally {
      release();
      await pending.catch(() => {});
    }
    const success = await pending;
    assert.equal(success.statusCode, 200, success.body);
    const ticket = success.json();
    assert.equal(ticket.title, refreshed.title);
    assert.equal(ticket.bodyMarkdown, "Retain the local body");
    assert.equal(ticket.remote.bodyMarkdown, refreshed.bodyMarkdown);
    assert.deepEqual(f.actions().map(row => [row.action, row.updater]), [["remote_refreshed", "Fixture importer"]]);
    assert.deepEqual(f.readStored(), snapshot(f.db.sqlite));
    assert.equal(f.reads(), 5);

    // The delete event is a sentinel emitted after all tested refresh requests.
    const last = await f.app.inject({ method: "DELETE", url: `/api/boards/${f.board.id}` });
    assert.equal(last.statusCode, 204, last.body);
    const decoder = new TextDecoder();
    let events = "";
    while (!events.includes('"event":"board_deleted"')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      events += decoder.decode(chunk.value, { stream: true });
    }
    const observed = Array.from(events.matchAll(/^data: (.+)$/gm), match => {
      const { event, origin, affectedTicketIds } = JSON.parse(match[1]);
      return { event, origin, affectedTicketIds };
    });
    assert.deepEqual(observed, [
      { event: "board_updated", origin: otherOrigin, affectedTicketIds: [other.id] },
      { event: "board_updated", origin: undefined, affectedTicketIds: [other.id] },
      { event: "board_updated", origin: refreshOrigin, affectedTicketIds: [f.ticket.id] },
      { event: "board_deleted", origin: undefined, affectedTicketIds: undefined },
    ]);
  } finally {
    controller.abort();
    reader.releaseLock();
  }
});

test("remote lookup failure keeps its sanitized 400, while failure to save its history returns generic 500", async t => {
  const f = fixture(t);
  f.setLookup(async () => {
    throw new Error("GitHub request failed: 401 private provider credential");
  });
  const response = await f.refresh();
  assert.equal(response.statusCode, 400);
  assert.deepEqual(response.json(), { error: "remote provider authentication failed" });
  assert.equal(f.db.getTicket(f.ticket.id)?.title, remote.title);
  const [activity] = f.actions();
  assert.equal(activity.action, "remote_refresh_failed");
  assert.equal(activity.details.error, "remote provider authentication failed");
  assert.equal(activity.updater, "Fixture importer");

  const before = snapshot(f.db.sqlite);
  f.db.sqlite.exec(`CREATE TRIGGER fail_refresh_failure_history BEFORE INSERT ON activity_logs
    WHEN NEW.action = 'remote_refresh_failed' BEGIN SELECT RAISE(ABORT, 'private failure history fault'); END`);
  try {
    const refused = await f.refresh();
    assert.equal(refused.statusCode, 500, refused.body);
    assert.deepEqual(refused.json(), generic);
    assert.deepEqual(snapshot(f.db.sqlite), before);
    assert.deepEqual(f.readStored(), before);
  } finally {
    f.db.sqlite.exec("DROP TRIGGER fail_refresh_failure_history");
  }

  const mock = t.mock.method(KanbanDb.prototype, "recordRemoteRefreshFailure", () => {
    throw Object.assign(new Error("private history fault with status metadata"), { statusCode: 409 });
  });
  try {
    const refused = await f.refresh();
    assert.equal(refused.statusCode, 500, refused.body);
    assert.deepEqual(refused.json(), generic);
  } finally {
    mock.mock.restore();
  }
  assert.deepEqual(f.readStored(), before);
  assert.equal(f.reads(), 3);
});

test("a provider conflict retains its sanitized error-only 409 and failure history", async t => {
  const f = fixture(t);
  f.setLookup(async () => {
    throw Object.assign(new Error("private provider conflict"), { statusCode: 409 });
  });
  const response = await f.refresh();
  assert.equal(response.statusCode, 409);
  assert.deepEqual(response.json(), { error: "remote refresh failed" });
  assert.equal(f.db.getTicket(f.ticket.id)?.title, remote.title);
  assert.deepEqual(f.actions().map(row => [row.action, row.details.error]),
    [["remote_refresh_failed", "remote refresh failed"]]);
});

test("refresh rejects a changed link with error-only 409 and leaves no provider failure history", async t => {
  const f = fixture(t);
  let begin!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { begin = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  f.setLookup(async () => { begin(); await held; return refreshed; });
  const pending = Promise.resolve(f.refresh());
  try {
    await Promise.race([entered, pending.then(() => assert.fail("expected the provider lookup to wait"))]);
    f.db.upsertTicketRemoteLink({ ...remote, ticketId: f.ticket.id, lastSyncedAt: remote.updatedAt!,
      projectKey: "fixture/other-project", canonicalIssueId: "207" });
    const current = snapshot(f.db.sqlite);
    release();
    const stale = await pending;
    assert.equal(stale.statusCode, 409, stale.body);
    assert.deepEqual(stale.json(), { error: "The local link changed. Check it again." });
    assert.deepEqual(snapshot(f.db.sqlite), current);
    assert.deepEqual(f.readStored(), current);
    assert.deepEqual(f.actions(), []);
  } finally {
    release();
    await pending.catch(() => {});
  }
});

test("overlapping refreshes commit once, while a later repeat records another observation", { timeout: 15000 }, async t => {
  const f = fixture(t);
  const second = buildApp({ dbFile: f.dbFile, remoteAdapters: { github: f.adapter },
    remoteCredentialProviders: [], remoteCredentialScopes: [] });
  let entered!: () => void;
  const releases: (() => void)[] = [];
  const gates = [0, 1].map(index => new Promise<void>(resolve => { releases[index] = resolve; }));
  const bothEntered = new Promise<void>(resolve => { entered = resolve; });
  let waiting = 0;
  f.setLookup(async () => {
    const index = waiting++;
    if (waiting === 2) entered();
    await gates[index];
    return refreshed;
  });
  const attempts = [Promise.resolve(f.refresh()),
    Promise.resolve(second.inject({ method: "POST", url: `/api/tickets/${f.ticket.id}/remote-refresh` }))];
  const requests = Promise.all(attempts);
  try {
    await Promise.race([bothEntered, ...attempts.map(attempt =>
      attempt.then(() => assert.fail("expected both provider reads to wait")))]);
    releases[0]();
    const winner = await Promise.race(attempts);
    assert.equal(winner.statusCode, 200, winner.body);
    const committed = snapshot(f.db.sqlite);
    releases[1]();
    const responses = await requests;
    assert.deepEqual(responses.map(response => response.statusCode).sort(), [200, 409]);
    assert.deepEqual(responses.find(response => response.statusCode === 409)!.json(),
      { error: "The local link changed. Check it again." });
    assert.deepEqual(f.actions().map(row => row.action), ["remote_refreshed"]);
    const firstLink = f.db.getTicketRemoteLink(f.ticket.id)!;
    assert.deepEqual(snapshot(f.db.sqlite), committed);
    assert.deepEqual(f.readStored(), committed);
    f.setLookup(async () => refreshed);
    const repeat = await f.refresh();
    assert.equal(repeat.statusCode, 200, repeat.body);
    assert.equal(repeat.json().title, refreshed.title);
    assert.equal(repeat.json().bodyMarkdown, "Retain the local body");
    assert.equal(f.actions().length, 2);
    assert.ok(f.db.getTicketRemoteLink(f.ticket.id)!.updatedAt > firstLink.updatedAt);
    const repeated = snapshot(f.db.sqlite);
    await second.close();
    await f.app.close();
    const reopened = buildApp({ dbFile: f.dbFile, remoteAdapters: { github: f.adapter },
      remoteCredentialProviders: [], remoteCredentialScopes: [] });
    try {
      const read = await reopened.inject({ method: "GET", url: `/api/tickets/${f.ticket.id}` });
      assert.equal(read.statusCode, 200);
      assert.equal(read.json().title, refreshed.title);
      assert.equal(read.json().bodyMarkdown, "Retain the local body");
      assert.deepEqual(f.readStored(), repeated);
    } finally { await reopened.close(); }
  } finally {
    releases.forEach(release => release());
    await requests.catch(() => {});
    await second.close();
  }
});

test("refresh resolves movement, deletion and stale failure history at commit time", async t => {
  for (const [mutation, providerFails] of [["move", false], ["move", true], ["delete", false],
    ["delete", true], ["relink", true]] as const) {
    await t.test(`${mutation}, provider ${providerFails ? "failure" : "success"}`, { timeout: 15000 }, async t => {
      const f = fixture(t);
      const destination = f.db.createBoard({ name: "Refresh destination", laneNames: ["Todo"] });
      let enter!: () => void, release!: () => void;
      const entered = new Promise<void>(resolve => { enter = resolve; });
      const held = new Promise<void>(resolve => { release = resolve; });
      f.setLookup(async () => {
        enter(); await held;
        if (providerFails) throw new Error("private provider failure");
        return refreshed;
      });
      const pending = Promise.resolve(f.refresh());
      try {
        await Promise.race([entered, pending.then(() => assert.fail("expected a pending provider read"))]);
        if (mutation === "move") f.db.moveTicket(f.ticket.id, {
          boardId: destination.board.id, laneId: destination.lanes[0].id,
        });
        else if (mutation === "delete") f.db.deleteTicket(f.ticket.id);
        else f.db.upsertTicketRemoteLink({ ...remote, ticketId: f.ticket.id, canonicalIssueId: "207",
          projectKey: "fixture/other", lastSyncedAt: remote.updatedAt! });
        const current = snapshot(f.db.sqlite);
        release();
        const response = await pending;
        if (mutation === "move") {
          assert.equal(response.statusCode, providerFails ? 400 : 200, response.body);
          assert.deepEqual(f.actions().map(row => [row.action, row.boardId]),
            [[providerFails ? "remote_refresh_failed" : "remote_refreshed", destination.board.id]]);
          const read = await f.app.inject({ method: "GET", url: `/api/tickets/${f.ticket.id}` });
          assert.equal(read.statusCode, 200);
          assert.equal(read.json().boardId, destination.board.id);
          assert.equal(read.json().title, providerFails ? remote.title : refreshed.title);
          assert.equal(read.json().bodyMarkdown, "Retain the local body");
          assert.equal(read.json().remote.title, providerFails ? remote.title : refreshed.title);
          if (providerFails) assert.deepEqual(response.json(), { error: "remote refresh failed" });
          else assert.equal(response.json().boardId, destination.board.id);
        } else {
          assert.equal(response.statusCode, mutation === "delete" ? 404 : 409, response.body);
          assert.deepEqual(response.json(), mutation === "delete" ? { error: "ticket not found" } :
            { error: "The local link changed. Check it again." });
          assert.deepEqual(snapshot(f.db.sqlite), current);
          assert.deepEqual(f.actions(), []);
        }
        assert.deepEqual(f.readStored(), snapshot(f.db.sqlite));
      } finally { release(); await pending.catch(() => {}); }
    });
  }
});

test("a local read failure before the provider lookup returns generic 500 without history", async t => {
  const f = fixture(t);
  const before = snapshot(f.db.sqlite);
  const prepare = Database.prototype.prepare;
  const mock = t.mock.method(Database.prototype, "prepare", function (this: Database.Database, source: string) {
    if (source === "SELECT * FROM tickets WHERE id = ?") {
      throw Object.assign(new Error("private initial read fault"), { statusCode: 409 });
    }
    return prepare.call(this, source);
  });
  try {
    const failure = await f.refresh();
    assert.equal(failure.statusCode, 500, failure.body);
    assert.deepEqual(failure.json(), generic);
    assert.equal(f.reads(), 0);
  } finally {
    mock.mock.restore();
  }
  assert.deepEqual(snapshot(f.db.sqlite), before);
  assert.deepEqual(f.readStored(), before);
});
