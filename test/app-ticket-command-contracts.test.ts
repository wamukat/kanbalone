import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import test, { type TestContext } from "node:test";
import type { InjectOptions } from "fastify";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import type { TicketSummaryView, TicketView } from "../src/types.js";
import { createDbFile } from "./app-test-helpers.js";

type Page = { tickets: TicketSummaryView[]; page?: { nextCursor: string | null } };
const ids = (tickets: TicketSummaryView[]) => tickets.map(ticket => ticket.id);

function fixture(t: TestContext) {
  let now = Date.UTC(2026, 1, 1);
  t.mock.method(KanbanDb.prototype, "now", () => new Date(now++).toISOString());
  const dbFile = createDbFile();
  const db = new KanbanDb(dbFile);
  const open = () => buildApp({ dbFile, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  let app = open();
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(dirname(dbFile), { recursive: true, force: true });
  });
  const source = db.createBoard({ name: "Source", laneNames: ["Todo", "Done"] });
  const destination = db.createBoard({ name: "Destination", laneNames: ["Inbox"] });
  const [todo, done] = source.lanes;
  const [inbox] = destination.lanes;
  db.updateLane(done.id, { isCompletionLane: true });
  const create = (title: string, laneId = todo.id, isArchived = false) => db.createTicket({
    boardId: source.board.id, laneId, title, bodyMarkdown: "Ticket text", isArchived,
  });
  const list = `/api/boards/${source.board.id}/tickets`;
  const request = async (options: InjectOptions | string, status = 200) => {
    const reply = await app.inject(options);
    assert.equal(reply.statusCode, status, reply.body);
    return reply;
  };
  const snapshot = () => {
    const tables = db.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all() as { name: string }[];
    assert.ok(tables.some(({ name }) => name === "sqlite_sequence"));
    return tables.map(({ name }) => [name, db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort()]);
  };
  const history = () => db.sqlite.prepare("SELECT subject_ticket_id AS ticketId, action FROM activity_logs ORDER BY id").all() as {
    ticketId: number; action: string;
  }[];
  return {
    db, create, list, todo, done, destination, inbox, source, request, snapshot, history,
    reopen: async () => { await app.close(); app = open(); },
  };
}

test("board ticket listing normalizes archive filters and accepts equivalent cursor requests", async t => {
  const f = fixture(t);
  const a = f.create("Open first");
  const b = f.create("Open second");
  const archived = f.create("Archived", f.todo.id, true);
  const done = f.create("Resolved", f.done.id);
  const archivedDone = f.create("Resolved and archived", f.done.id, true);
  const activeIds = [a.id, b.id, done.id];
  const allIds = [a.id, b.id, archived.id, done.id, archivedDone.id];
  const archivedIds = [archived.id, archivedDone.id];
  const cases = [
    ["", activeIds],
    ["includeArchived=false", activeIds],
    ["includeArchived=true", allIds],
    ["archived=all&includeArchived=false", allIds],
    ["archived=false&includeArchived=true", activeIds],
    ["archived=true&includeArchived=false", archivedIds],
    ["archived=all&resolved=true", [done.id, archivedDone.id]],
    ["archived=all&resolved=false", [a.id, b.id, archived.id]],
  ] as const;
  const before = f.snapshot();
  for (const [query, expected] of cases) {
    const reply = await f.request(`${f.list}?${query}`);
    assert.deepEqual(ids(reply.json<Page>().tickets), expected, query);
  }
  // A supplied legacy value must still pass validation when the canonical filter wins.
  for (const query of ["archived=all&includeArchived=bad", "completed=true", `laneId=${f.todo.id}`, "tagIds=1", "isResolved=true", "isArchived=false"]) {
    await f.request(`${f.list}?${query}`, 400);
  }
  for (const [legacy, canonical] of [["includeArchived=true", "archived=all"], ["includeArchived=false", "archived=false"]]) {
    for (const [initialFilter, equivalentFilter] of [[legacy, canonical], [canonical, legacy]]) {
      const first = (await f.request(`${f.list}?limit=1&${initialFilter}`)).json<Page>();
      const cursor = first.page?.nextCursor;
      assert.ok(cursor);
      const continuation = `${f.list}?limit=1&cursor=${encodeURIComponent(cursor)}`;
      const original = (await f.request(`${continuation}&${initialFilter}`)).json<Page>();
      const equivalent = (await f.request(`${continuation}&${equivalentFilter}`)).json<Page>();
      assert.deepEqual(equivalent, original);
    }
  }
  assert.deepEqual(f.snapshot(), before);
});

test("single transition and bulk commands preserve response shapes and replay side effects", async t => {
  const f = fixture(t);
  const a = f.create("First");
  const b = f.create("Second");
  const ticketIds = [b.id, a.id];
  const single = `/api/tickets/${a.id}/transition`;
  const transition = `${f.list}/bulk-transition`;
  const archive = `${f.list}/bulk-archive`;
  const move = `${f.list}/bulk-move`;
  const commands = [
    [transition, { laneName: f.done.name }, "ticket_transitioned", ticketIds],
    [move, { boardId: f.source.board.id, laneId: f.done.id }, "ticket_moved_board", ticketIds],
    [archive, { isArchived: true }, "ticket_archived", [a.id, b.id]],
  ] as const;
  const beforeInvalid = f.snapshot();
  for (const [url, fields] of commands) {
    for (const invalid of [[], [a.id, a.id]]) {
      await f.request({ method: "POST", url, payload: { ...fields, ticketIds: invalid } }, 400);
      assert.deepEqual(f.snapshot(), beforeInvalid);
    }
  }
  const singleRequest = { method: "PATCH", url: single, payload: { laneName: f.todo.name } } as const;
  const firstSingle = (await f.request(singleRequest)).json<TicketView>();
  const singleHistory = f.history().length;
  const secondSingle = (await f.request(singleRequest)).json<TicketView>();
  assert.equal(secondSingle.id, a.id);
  assert.equal(secondSingle.bodyMarkdown, a.bodyMarkdown);
  assert.equal(secondSingle.laneId, f.todo.id);
  assert.ok(secondSingle.updatedAt > firstSingle.updatedAt);
  assert.deepEqual(f.history().slice(singleHistory), [{ ticketId: a.id, action: "ticket_updated" }]);

  for (const [url, fields, action, writeOrder] of commands) {
    const options = { method: "POST", url, payload: { ...fields, ticketIds } } as const;
    const first = (await f.request(options)).json<Page>().tickets;
    const lastCount = f.history().length;
    const repeated = (await f.request(options)).json<Page>().tickets;
    assert.deepEqual(ids(first), ticketIds);
    assert.deepEqual(ids(repeated), ticketIds);
    assert.ok(repeated.every(ticket => !("bodyMarkdown" in ticket)));
    if (action === "ticket_archived") {
      assert.deepEqual(repeated, first);
      assert.deepEqual(f.history().slice(lastCount), []);
    } else {
      assert.ok(repeated.every((ticket, index) => ticket.updatedAt > first[index].updatedAt));
      assert.deepEqual(f.history().slice(lastCount), writeOrder.map(ticketId => ({ ticketId, action })));
    }
  }

  const archivedInLane = `${f.list}?archived=true&lane_id=${f.done.id}`;
  assert.deepEqual(ids((await f.request(archivedInLane)).json<Page>().tickets), [a.id, b.id]);
  const repeatedArchive = await f.request({ method: "POST", url: archive, payload: { ticketIds: [a.id], isArchived: true } });
  assert.deepEqual(ids(repeatedArchive.json<Page>().tickets), [a.id]);
  assert.deepEqual(ids((await f.request(archivedInLane)).json<Page>().tickets), [a.id, b.id]);

  const destination = { boardId: f.destination.board.id, laneId: f.inbox.id };
  const crossBoard = { method: "POST", url: move, payload: { ticketIds, ...destination } } as const;
  const beforeMove = f.snapshot();
  await f.request(crossBoard, 409);
  assert.deepEqual(f.snapshot(), beforeMove);
  await f.request({method:"POST",url:archive,payload:{ticketIds,isArchived:false}});
  const moved = (await f.request(crossBoard)).json<Page>().tickets;
  assert.deepEqual(ids(moved), ticketIds);
  assert.ok(moved.every(ticket => ticket.boardId === destination.boardId && ticket.laneId === destination.laneId && !ticket.isArchived && !ticket.isResolved));
  const afterMove = f.snapshot();
  await f.request(crossBoard, 400);
  assert.deepEqual(f.snapshot(), afterMove);
  await f.reopen();
  assert.deepEqual(f.snapshot(), afterMove);
  for (const id of ticketIds) {
    const saved = (await f.request(`/api/tickets/${id}`)).json<TicketView>();
    assert.equal(saved.boardId, destination.boardId);
    assert.equal(saved.laneId, destination.laneId);
  }
});

test("lane reorder returns the full visible lane, and same-state guarded archive is a conflict", async t => {
  const f = fixture(t);
  const a = f.create("First");
  const b = f.create("Second");
  const c = f.create("Omitted");
  const oldArchive = f.create("Archived first", f.todo.id, true);
  const otherArchive = f.create("Archived second", f.todo.id, true);
  const reorder = `/api/lanes/${f.todo.id}/tickets/reorder`;
  const request = (ticketIds: number[]) => f.request({ method: "POST", url: reorder, payload: { ticketIds } });
  const beforeEmpty = f.snapshot();
  const noop = (await request([])).json<Page>().tickets;
  assert.deepEqual(ids(noop), [a.id, b.id, c.id]);
  assert.deepEqual(f.snapshot(), beforeEmpty);

  const reordered = (await request([b.id])).json<Page>().tickets;
  assert.deepEqual(ids(reordered), [b.id, a.id, c.id]);
  const inLane = (await f.request(`${f.list}?archived=all&lane_id=${f.todo.id}`)).json<Page>().tickets;
  assert.deepEqual(ids(inLane), [b.id, a.id, c.id, oldArchive.id, otherArchive.id]);
  const beforeRepeat = f.snapshot();
  const history = f.history();
  const repeated = (await request([b.id])).json<Page>().tickets;
  assert.deepEqual(ids(repeated), ids(reordered));
  assert.ok(repeated.every((ticket, index) => ticket.updatedAt > reordered[index].updatedAt));
  assert.notDeepEqual(f.snapshot(), beforeRepeat);
  assert.deepEqual(f.history(), history);

  const current = (await f.request(`/api/tickets/${c.id}`)).json<TicketView>();
  const beforeArchive = f.snapshot();
  await f.request({
    method: "PATCH", url: `/api/tickets/${c.id}/archive`,
    payload: { isArchived: current.isArchived, expectedArchiveVersion: current.archiveVersion, expectedBoardId: current.boardId },
  }, 409);
  assert.deepEqual(f.snapshot(), beforeArchive);
});
