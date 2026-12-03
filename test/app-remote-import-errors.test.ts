import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import { OperationError } from "../src/db-modules/operation-error.js";
import { createDbFile, createMockGithubAdapter } from "./app-test-helpers.js";

const internalError = { error: "internal server error" };

function fixture(t: TestContext, options: { fetchError?: Error; postError?: Error } = {}) {
  const file = createDbFile();
  let db = new KanbanDb(file);
  const { board, lanes } = db.createBoard({ name: "Storage boundary", laneNames: ["Todo"] });
  const existing = db.createTicket({ boardId: board.id, laneId: lanes[0].id, title: "Existing ticket" });
  db.addComment({ ticketId: existing.id, bodyMarkdown: "Existing comment" });
  let sends = 0;
  let onSend: (() => void) | undefined;
  const adapter = createMockGithubAdapter({
    initial: {
      provider: "github", instanceUrl: "https://github.com", resourceType: "issue",
      projectKey: "fixture/project", issueKey: "7", canonicalIssueId: "107",
      displayRef: "fixture/project#7", url: "https://github.com/fixture/project/issues/7",
      title: "Imported remote issue", bodyMarkdown: "Fixture body", state: "open",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    onFetch() { if (options.fetchError) throw options.fetchError; },
    onPostComment() { sends++; onSend?.(); },
    postCommentError: options.postError,
  });
  const open = () => buildApp({ dbFile: file, remoteAdapters: { github: adapter },
    remoteCredentialProviders: [], remoteCredentialScopes: [] });
  let app = open();
  t.after(async () => {
    await app.close();
    db.close();
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });
  const snapshot = () => {
    const tables = db.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[];
    assert.ok(tables.some(row => row.name === "sqlite_sequence"));
    return tables.map(({ name }) => [name,
      db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort()]);
  };
  return {
    snapshot,
    adapter,
    boardId: board.id,
    get app() { return app; },
    get db() { return db; },
    get sends() { return sends; },
    observeSend(callback: () => void) { onSend = callback; },
    request: (preview = false, backlink = false, laneId = lanes[0].id) => app.inject({
      method: "POST", url: `/api/boards/${board.id}/remote-import${preview ? "/preview" : ""}`,
      payload: { provider: "github", laneId, projectKey: "fixture/project", issueKey: "7", postBacklinkComment: backlink },
    }),
    reopen: async () => { await app.close(); db.close(); db = new KanbanDb(file); app = open(); },
  };
}

test("repeated previews neither write local rows nor send requested backlinks", async t => {
  const f = fixture(t);
  const before = f.snapshot();
  for (let attempt = 0; attempt < 2; attempt++) {
    const preview = await f.request(true, true);
    assert.equal(preview.statusCode, 200, preview.body);
    assert.equal(preview.json().duplicate, false);
    assert.deepEqual(f.snapshot(), before);
    assert.equal(f.sends, 0);
  }
  const imported = await f.request(false, true);
  assert.equal(imported.statusCode, 201, imported.body);
  assert.equal(f.sends, 1);
  const committedSends = f.sends;
  const committed = f.snapshot();
  await f.reopen();
  const preview = await f.request(true, true);
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.json().existingTicketId, imported.json().id);
  assert.equal(preview.json().duplicate, true);
  assert.deepEqual(f.snapshot(), committed);
  assert.equal(f.sends, committedSends);
});

test("import rechecks a removed destination after the provider lookup without sending a backlink", async t => {
  for (const target of ["board", "lane"]) await t.test(target, { timeout: 15000 }, async t => {
    const f = fixture(t);
    const lane = f.db.createLane({ boardId: f.boardId, name: "Import target" });
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    const fetchIssue = f.adapter.fetchIssue.bind(f.adapter);
    f.adapter.fetchIssue = async input => { enter(); await held; return fetchIssue(input); };
    const pending = Promise.resolve(f.request(false, true, lane.id));
    try {
      await Promise.race([entered, pending.then(() => assert.fail("expected provider lookup to wait"))]);
      if (target === "board") f.db.deleteBoard(f.boardId);
      else f.db.deleteLane(lane.id);
      const current = f.snapshot();
      release();
      const response = await pending;
      assert.equal(response.statusCode, 400, response.body);
      assert.deepEqual(f.snapshot(), current);
      assert.equal(f.sends, 0);
      await f.reopen();
      assert.deepEqual(f.snapshot(), current);
      assert.equal(f.sends, 0);
    } finally { release(); await pending.catch(() => {}); }
  });
});

test("remote import storage faults return generic 500 and roll back every table across reopening", async t => {
  for (const [table, condition] of [["tickets", "NEW.title = 'Imported remote issue'"],
    ["ticket_remote_links", "1"], ["activity_logs", "NEW.action = 'remote_imported'"]]) {
    await t.test(table, async t => {
      const f = fixture(t);
      const before = f.snapshot();
      f.db.sqlite.exec(`CREATE TRIGGER import_fault BEFORE INSERT ON ${table} WHEN ${condition}
        BEGIN SELECT RAISE(ABORT, 'private remote storage fault'); END;`);
      const response = await f.request(false, true);
      assert.equal(response.statusCode, 500, response.body);
      assert.deepEqual(response.json(), internalError);
      assert.equal(f.sends, 0);
      assert.deepEqual(f.snapshot(), before);
      f.db.sqlite.exec("DROP TRIGGER import_fault");
      await f.reopen();
      assert.deepEqual(f.snapshot(), before);
      assert.equal((await f.request()).statusCode, 201);
    });
  }
});

test("import and preview distinguish local read failures from sanitized provider failures", async t => {
  const f = fixture(t);
  const before = f.snapshot();
  for (const shaped of [false, true]) {
    const mock = t.mock.method(KanbanDb.prototype, "findRemoteImportCandidates", function (this: KanbanDb) {
      if (shaped) throw Object.assign(new Error("private local failure"), { statusCode: 415, code: "UPSTREAM_ERROR" });
      this.sqlite.prepare("SELECT private_missing_column FROM ticket_remote_links").all();
      throw new Error("Expected SQL failure");
    });
    try {
      for (const preview of [false, true]) {
        const response = await f.request(preview);
        assert.equal(response.statusCode, 500, response.body);
        assert.deepEqual(response.json(), internalError);
        assert.deepEqual(f.snapshot(), before);
      }
    } finally { mock.mock.restore(); }
  }
  const provider = fixture(t, { fetchError: new Error("GitHub request failed: 401 private provider response") });
  const unchanged = provider.snapshot();
  for (const preview of [false, true]) {
    const response = await provider.request(preview);
    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), { error: "remote provider authentication failed" });
    assert.deepEqual(provider.snapshot(), unchanged);
  }
  const domain = t.mock.method(KanbanDb.prototype, "createTrackedTicketFromRemote", () => {
    throw new OperationError("Expected domain failure", 400);
  });
  try {
    const response = await f.request();
    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), { error: "remote import failed" });
    assert.deepEqual(f.snapshot(), before);
  } finally { domain.mock.restore(); }
});

test("a local backlink history fault never fabricates a provider failure or retries the call", async t => {
  for (const failed of [false, true]) {
    await t.test(failed ? "failed provider call" : "accepted provider call", async t => {
      const f = fixture(t, failed ? { postError: new Error("Remote response lost") } : {});
      let committed: ReturnType<typeof f.snapshot> | undefined;
      f.observeSend(() => { committed = f.snapshot(); });
      const action = failed ? "remote_backlink_failed" : "remote_backlink_posted";
      f.db.sqlite.exec(`CREATE TRIGGER backlink_history_fault BEFORE INSERT ON activity_logs
        WHEN NEW.action = '${action}' BEGIN SELECT RAISE(ABORT, 'private backlink history fault'); END;`);
      const response = await f.request(false, true);
      assert.equal(response.statusCode, 500, response.body);
      assert.deepEqual(response.json(), internalError);
      assert.equal(f.sends, 1);
      assert.ok(committed);
      assert.deepEqual(f.snapshot(), committed);
      assert.equal(f.db.sqlite.prepare("SELECT count(*) FROM activity_logs WHERE action LIKE 'remote_backlink_%'").pluck().get(), 0);
      f.db.sqlite.exec("DROP TRIGGER backlink_history_fault");
      await f.reopen();
      assert.deepEqual(f.snapshot(), committed);
      const preview = await f.request(true);
      assert.equal(preview.statusCode, 200, preview.body);
      assert.equal(preview.json().duplicate, true);
      assert.equal((await f.request(false, true)).statusCode, 409);
      assert.equal(f.sends, 1);
      assert.deepEqual(f.snapshot(), committed);
    });
  }
});

test("backlink outcomes follow the current board and preserve post-commit deletion ambiguity", async t => {
  for (const mutation of ["move", "delete"]) for (const failed of [false, true]) {
    await t.test(`${mutation}, provider ${failed ? "failure" : "accepted"}`, { timeout: 20000 }, async t => {
      const f = fixture(t, failed ? { postError: new Error("Remote response lost") } : {});
      const destination = f.db.createBoard({ name: "Backlink destination", laneNames: ["Todo"] });
      const origin = mutation === "move" && !failed ? await f.app.listen({ host: "127.0.0.1", port: 0 }) : undefined;
      let enter!: () => void, release!: () => void;
      const entered = new Promise<void>(resolve => { enter = resolve; });
      const held = new Promise<void>(resolve => { release = resolve; });
      const postComment = f.adapter.postComment.bind(f.adapter);
      f.adapter.postComment = async (link, body) => {
        const outcome = await postComment(link, body).then(value => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }));
        enter(); await held;
        if (!outcome.ok) throw outcome.error;
        return outcome.value;
      };
      const pending = Promise.resolve(f.request(false, true));
      let stopStream = () => {};
      try {
        await Promise.race([entered, pending.then(() => assert.fail("expected backlink call to wait"))]);
        assert.equal(f.sends, 1);
        const listed = await f.app.inject({ method: "GET", url: `/api/boards/${f.boardId}/tickets` });
        assert.equal(listed.statusCode, 200);
        const imported = listed.json<{ tickets: { id: number; title: string }[] }>().tickets
          .find(ticket => ticket.title === "Imported remote issue");
        assert.ok(imported);
        const changed = mutation === "move"
          ? await f.app.inject({ method: "POST", url: `/api/tickets/${imported.id}/move`,
            payload: { boardId: destination.board.id, laneId: destination.lanes[0].id } })
          : await f.app.inject({ method: "DELETE", url: `/api/tickets/${imported.id}` });
        assert.equal(changed.statusCode, mutation === "move" ? 200 : 204, changed.body);
        const current = f.snapshot();
        let destinationUpdate: Promise<{ boardId: number; event: string }> | undefined;
        if (origin) {
          const controller = new AbortController();
          const stream = await fetch(`${origin}/api/boards/${destination.board.id}/events`, {
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
          });
          assert.equal(stream.status, 200);
          const reader = stream.body!.getReader();
          let stopped = false;
          stopStream = () => { if (!stopped) { stopped = true; controller.abort(); reader.releaseLock(); } };
          destinationUpdate = (async () => {
            const decoder = new TextDecoder(); let text = "";
            while (true) {
              const chunk = await reader.read(); assert.equal(chunk.done, false);
              text += decoder.decode(chunk.value, { stream: true });
              let end: number;
              while ((end = text.indexOf("\n\n")) !== -1) {
                const frame = text.slice(0, end); text = text.slice(end + 2);
                const data = frame.split("\n").find(line => line.startsWith("data: "));
                if (!data) continue;
                const event = JSON.parse(data.slice(6)) as { boardId: number; event: string };
                if (event.event === "board_updated") return event;
              }
            }
          })();
          void destinationUpdate.catch(() => {});
        }
        release();
        const response = await pending;
        assert.equal(f.sends, 1);
        if (mutation === "delete") {
          assert.equal(response.statusCode, 500, response.body);
          assert.deepEqual(response.json(), internalError);
          assert.deepEqual(f.snapshot(), current);
          assert.equal(f.db.getTicket(imported.id), null);
        } else {
          assert.equal(response.statusCode, 201, response.body);
          assert.equal(response.json().boardId, f.boardId, "201 retains the creation snapshot");
          assert.equal(f.db.getTicket(imported.id)?.boardId, destination.board.id);
          const history = f.db.listActivity(imported.id);
          assert.deepEqual(history.filter(row => row.action === "remote_imported").map(row => row.boardId), [f.boardId]);
          assert.deepEqual(history.filter(row => row.action.startsWith("remote_backlink_")).map(row => [row.action, row.boardId]),
            [[failed ? "remote_backlink_failed" : "remote_backlink_posted", destination.board.id]]);
          if (destinationUpdate) assert.equal((await destinationUpdate).boardId, destination.board.id);
        }
        stopStream();
        const stored = f.snapshot();
        await f.reopen();
        assert.deepEqual(f.snapshot(), stored);
        if (mutation === "move") {
          const preview = await f.request(true);
          assert.equal(preview.statusCode, 200);
          assert.equal(preview.json().existingTicketId, imported.id);
          assert.equal((await f.request(false, true)).statusCode, 409);
          assert.equal(f.sends, 1);
          assert.deepEqual(f.snapshot(), stored);
        }
      } finally { release(); await pending.catch(() => {}); stopStream(); }
    });
  }
});

test("SSE notifies a committed import once despite a backlink history fault, and not rolled-back or duplicate imports", { timeout: 15000 }, async t => {
  const f = fixture(t);
  const origin = await f.app.listen({ host: "127.0.0.1", port: 0 });
  const controller = new AbortController();
  const stream = await fetch(`${origin}/api/boards/${f.boardId}/events`, {
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
  });
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  try {
    f.db.sqlite.exec(`CREATE TRIGGER before_import_fault BEFORE INSERT ON tickets
      WHEN NEW.title = 'Imported remote issue' BEGIN SELECT RAISE(ABORT, 'fixture import failure'); END;`);
    const before = f.snapshot();
    assert.equal((await f.request(false, true)).statusCode, 500);
    assert.deepEqual(f.snapshot(), before);
    assert.equal(f.sends, 0);
    f.db.sqlite.exec("DROP TRIGGER before_import_fault");
    f.db.sqlite.exec(`CREATE TRIGGER after_import_fault BEFORE INSERT ON activity_logs
      WHEN NEW.action = 'remote_backlink_posted' BEGIN SELECT RAISE(ABORT, 'fixture history failure'); END;`);
    assert.equal((await f.request(false, true)).statusCode, 500);
    assert.equal(f.db.sqlite.prepare("SELECT count(*) FROM ticket_remote_links").pluck().get(), 1);
    assert.equal(f.db.sqlite.prepare("SELECT count(*) FROM tickets").pluck().get(), 2);
    assert.equal(f.sends, 1);
    assert.equal((await f.request(false, true)).statusCode, 409);
    assert.equal(f.sends, 1);
    const marker = await f.app.inject({ method: "DELETE", url: `/api/boards/${f.boardId}` });
    assert.equal(marker.statusCode, 204, marker.body);
    const decoder = new TextDecoder();
    let backlog = "";
    while (!backlog.includes('"event":"board_deleted"')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      backlog += decoder.decode(chunk.value, { stream: true });
    }
    const events = Array.from(backlog.matchAll(/^data: (.+)$/gm), match => JSON.parse(match[1]).event);
    assert.deepEqual(events.filter(event => event === "board_updated" || event === "board_deleted"),
      ["board_updated", "board_deleted"]);
  } finally {
    controller.abort();
    reader.releaseLock();
  }
});
