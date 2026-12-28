import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import test, { type TestContext } from "node:test";
import type { HTTPMethods } from "fastify";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import { createDbFile } from "./app-test-helpers.js";

const firstOrigin = "00000000-0000-4000-8000-000000000001";
const secondOrigin = "00000000-0000-4000-8000-000000000002";

function fixture(t: TestContext) {
  const dbFile = createDbFile();
  const db = new KanbanDb(dbFile);
  const app = buildApp({ dbFile });
  const streams = new AbortController();
  t.after(async () => {
    streams.abort();
    try { await app.close(); }
    finally { db.close(); rmSync(dirname(dbFile), { recursive: true, force: true }); }
  });
  const write = async (method: HTTPMethods, url: string, expectedStatus: number, payload?: Record<string, unknown>, origin?: string) => {
    const response = await app.inject({
      method, url, payload, headers: origin ? { "x-kanbalone-mutation-origin": origin } : undefined,
    });
    assert.equal(response.statusCode, expectedStatus, response.body);
    return response;
  };
  const watch = async (address: string, boardId: number, additions = false) => {
    const response = await fetch(`${address}/api/boards/${boardId}/events${additions ? "?additions=true" : ""}`, {
      signal: AbortSignal.any([streams.signal, AbortSignal.timeout(12000)]),
    });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    return async () => {
      try {
        // A delete frame marks the end of this board's observed updates without
        // relying on a timer to detect spurious events from previews or failures.
        const decoder = new TextDecoder();
        let frames = "";
        while (!frames.includes('"event":"board_deleted"')) {
          const chunk = await reader.read();
          assert.equal(chunk.done, false);
          frames += decoder.decode(chunk.value, { stream: true });
        }
        return Array.from(frames.matchAll(/^data: (.+)$/gm), ([, payload]) => {
          const { sentAt, ...event } = JSON.parse(payload);
          if (!additions || event.event !== "board_created") assert.equal(event.boardId, boardId);
          assert.ok(Number.isFinite(Date.parse(sentAt)));
          event.affectedTicketIds?.sort((a: number, b: number) => a - b);
          return event;
        });
      } finally {
        reader.releaseLock();
      }
    };
  };
  return { db, app, watch, write };
}

test("only opted-in board streams receive additions, without other boards' ticket updates", async t => {
  const { app, db, watch, write } = fixture(t);
  const { board } = db.createBoard({ name: "Studio" });
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const original = await watch(address, board.id);
  const sidebar = await watch(address, board.id, true);
  const response = await write("POST", "/api/boards", 201, { name: "Orchard", laneNames: ["Ready"] });
  const { board: added, lanes } = response.json();
  await write("POST", `/api/boards/${added.id}/tickets`, 201, { laneId: lanes[0].id, title: "Sample" });
  await write("DELETE", `/api/boards/${board.id}`, 204);
  const end = { event: "board_deleted", boardId: board.id };
  assert.deepEqual(await original(), [end]);
  assert.deepEqual(await sidebar(), [{ event: "board_created", boardId: added.id }, end]);
});

function update(boardId: number, affectedTicketIds?: number[], origin?: string) {
  return {
    event: "board_updated", boardId,
    ...(affectedTicketIds ? { affectedTicketIds } : {}),
    ...(origin ? { origin } : {}),
  };
}

test("bulk priority updates are atomic and publish only committed changes", { timeout: 20000 }, async t => {
  const { app, db, watch, write } = fixture(t);
  const { board, lanes: [lane] } = db.createBoard({ name: "Priorities" });
  const other = db.createBoard({ name: "Other" });
  const create = (title: string, priority: number, isArchived = false) => db.createTicket({
    boardId: board.id, laneId: lane.id, title, priority, isArchived,
  });
  const first = create("First", 2);
  const second = create("Second", 1, true);
  const unchanged = create("Already high", 3);
  const outside = db.createTicket({ boardId: other.board.id, laneId: other.lanes[0].id, title: "Outside" });
  const url = `/api/boards/${board.id}/tickets/bulk-priority`;
  const target = ({ id, priority }: { id: number; priority: number }) => ({ id, expectedPriority: priority });
  const tickets = [second, unchanged, first].map(target);
  const readActivity = async (id: number) => (await write("GET", `/api/tickets/${id}/activity`, 200)).json().activity;
  const historyBefore = await readActivity(first.id);
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const events = await watch(address, board.id);

  await write("POST", url, 400, { tickets: [], priority: 3 });
  await write("POST", url, 400, { tickets, priority: 5 });
  await write("POST", url, 400, { tickets: [target(first), { id: first.id, expectedPriority: 3 }], priority: 3 });
  await write("POST", `/api/boards/${other.board.id + 99}/tickets/bulk-priority`, 404, { tickets, priority: 3 });
  const stale = await write("POST", url, 409, { tickets: [target(first), { id: second.id, expectedPriority: 4 }], priority: 3 });
  assert.equal(stale.json().code, "STALE_BULK_PRIORITY");
  await write("POST", url, 409, { tickets: [target(first), target(outside)], priority: 3 });
  assert.equal(db.getTicket(first.id)?.priority, 2);
  assert.deepEqual(await readActivity(first.id), historyBefore);

  db.sqlite.exec(`CREATE TRIGGER fail_priority_history BEFORE INSERT ON activity_logs
    WHEN NEW.action = 'ticket_updated' AND NEW.ticket_id = ${first.id}
    BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END`);
  await write("POST", url, 500, { tickets, priority: 3 });
  assert.equal(db.getTicket(first.id)?.priority, 2);
  assert.equal(db.getTicket(second.id)?.priority, 1);
  assert.deepEqual(await readActivity(first.id), historyBefore);
  db.sqlite.exec("DROP TRIGGER fail_priority_history");

  const saved = await write("POST", url, 200, { tickets, priority: 3, updater: "Bulk triage" }, firstOrigin);
  assert.deepEqual(saved.json().changedTicketIds, [second.id, first.id]);
  assert.deepEqual(saved.json().tickets.map(({ id, priority }: { id: number; priority: number }) => [id, priority]), [
    [second.id, 3], [unchanged.id, 3], [first.id, 3],
  ]);
  assert.equal(db.getTicket(second.id)?.isArchived, true);
  assert.equal(db.getTicket(unchanged.id)?.updatedAt, unchanged.updatedAt);
  for (const ticket of [second, first]) {
    const [entry] = await readActivity(ticket.id);
    assert.equal(entry.action, "ticket_updated");
    assert.equal(entry.updater, "Bulk triage");
    assert.deepEqual(entry.details.changes, { priority: { before: ticket.priority, after: 3 } });
  }
  assert.deepEqual((await write("POST", url, 200, { tickets: saved.json().tickets.map(target), priority: 3 })).json().changedTicketIds, []);
  assert.equal((await readActivity(first.id)).length, historyBefore.length + 1);
  await write("DELETE", `/api/boards/${board.id}`, 204);
  assert.deepEqual(await events(), [update(board.id, [first.id, second.id], firstOrigin), { event: "board_deleted", boardId: board.id }]);
});

test("board stream reports committed relationship changes and omits preview, conflict, and rollback", { timeout: 20000 }, async t => {
  const { app, db, watch, write } = fixture(t);
  const { board, lanes: [lane] } = db.createBoard({ name: "Relationships", laneNames: ["Todo"] });
  const group = db.createGroup({ boardId: board.id, name: "Family" });
  const create = (title: string, extra = {}) => db.createTicket({ boardId: board.id, laneId: lane.id, title, ...extra });
  const oldParent = create("Old parent");
  const child = create("Child", { parentTicketId: oldParent.id });
  const unlinked = create("Unlinked child", { parentTicketId: oldParent.id });
  const newParent = create("New parent", { groupId: group.id });
  const sibling = create("Sibling", { parentTicketId: newParent.id });
  const unrelated = create("Other ticket");
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const events = await watch(address, board.id);

  await write("PATCH", `/api/tickets/${child.id}`, 200, { parentTicketId: newParent.id }, firstOrigin);
  assert.equal(db.getTicket(child.id)?.parentTicketId, newParent.id);
  assert.equal(db.getTicket(child.id)?.groupId, group.id);
  await write("PATCH", `/api/tickets/${oldParent.id}`, 200, {
    childTicketIds: [], expectedEditToken: db.getTicket(oldParent.id)?.editToken,
  });
  assert.equal(db.getTicket(unlinked.id)?.parentTicketId, null);

  const memberships = `/api/boards/${board.id}/group-memberships`;
  const proposal = { ticketIds: [child.id], groupId: null };
  const preview = await write("POST", `${memberships}/preview`, 200, proposal, firstOrigin);
  await write("PATCH", memberships, 409, { ...proposal, expectedToken: "stale" }, firstOrigin);
  assert.equal(db.getTicket(child.id)?.groupId, group.id);
  await write("PATCH", memberships, 200, { ...proposal, expectedToken: preview.json().expectedToken }, secondOrigin);
  for (const ticket of [child, newParent, sibling]) assert.equal(db.getTicket(ticket.id)?.groupId, null);

  db.sqlite.exec(`CREATE TRIGGER fail_relationship_history BEFORE INSERT ON activity_logs
    WHEN NEW.action = 'ticket_updated' AND NEW.ticket_id = ${unlinked.id}
    BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END`);
  await write("PATCH", `/api/tickets/${unlinked.id}`, 500, { parentTicketId: oldParent.id }, firstOrigin);
  assert.equal(db.getTicket(unlinked.id)?.parentTicketId, null);

  await write("PATCH", `/api/boards/${board.id}`, 200, { name: "Renamed board" }, firstOrigin);
  await write("PATCH", `/api/tickets/${unrelated.id}`, 200, { title: "Renamed ticket" }, "invalid origin");
  const newChild = (await write("POST", `/api/boards/${board.id}/tickets`, 201, {
    laneId: lane.id, title: "New child", parentTicketId: newParent.id,
  })).json();
  await write("DELETE", `/api/boards/${board.id}`, 204);
  assert.deepEqual(await events(), [
    update(board.id, [oldParent.id, child.id, newParent.id], firstOrigin),
    update(board.id, [oldParent.id, unlinked.id]),
    update(board.id, [child.id, newParent.id, sibling.id], secondOrigin),
    update(board.id),
    update(board.id, [unrelated.id]),
    update(board.id, [newParent.id, newChild.id]),
    { event: "board_deleted", boardId: board.id },
  ]);
});

test("board streams attribute moved tickets to the destination and exclude position-normalized neighbors", { timeout: 20000 }, async t => {
  const { app, db, watch, write } = fixture(t);
  const source = db.createBoard({ name: "Source", laneNames: ["Todo"] });
  const target = db.createBoard({ name: "Target", laneNames: ["Todo"] });
  const create = (fixture: typeof source, title: string, extra = {}) => db.createTicket({
    boardId: fixture.board.id, laneId: fixture.lanes[0].id, title, ...extra,
  });
  const parent = create(source, "Parent");
  const child = create(source, "Child", { parentTicketId: parent.id });
  const firstBulk = create(source, "First bulk ticket");
  const secondBulk = create(source, "Second bulk ticket");
  const neighbor = create(target, "Neighbor");
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const sourceEvents = await watch(address, source.board.id);
  const targetEvents = await watch(address, target.board.id);
  const destination = { boardId: target.board.id, laneId: target.lanes[0].id };

  await write("POST", `/api/tickets/${parent.id}/move`, 200, destination, firstOrigin);
  assert.equal(db.getTicket(child.id)?.parentTicketId, null);
  await write("POST", `/api/boards/${source.board.id}/tickets/bulk-move`, 200, {
    ...destination, ticketIds: [firstBulk.id, secondBulk.id],
  }, secondOrigin);
  for (const ticket of [parent, firstBulk, secondBulk]) assert.equal(db.getTicket(ticket.id)?.boardId, target.board.id);

  await write("POST", `/api/lanes/${destination.laneId}/tickets/reorder`, 200, { ticketIds: [secondBulk.id] });
  assert.equal(db.getTicket(secondBulk.id)?.position, 0);
  assert.equal(db.getTicket(neighbor.id)?.position, 1);
  await write("POST", `/api/boards/${target.board.id}/tickets/bulk-archive`, 200, {
    ticketIds: [firstBulk.id, secondBulk.id], isArchived: true,
  });
  assert.equal(db.getTicket(firstBulk.id)?.isArchived, true);
  assert.equal(db.getTicket(secondBulk.id)?.isArchived, true);
  assert.equal(db.getTicket(neighbor.id)?.isArchived, false);

  await write("DELETE", `/api/boards/${source.board.id}`, 204);
  await write("DELETE", `/api/boards/${target.board.id}`, 204);
  assert.deepEqual(await sourceEvents(), [
    update(source.board.id, [child.id], firstOrigin),
    update(source.board.id),
    { event: "board_deleted", boardId: source.board.id },
  ]);
  assert.deepEqual(await targetEvents(), [
    update(target.board.id, [parent.id], firstOrigin),
    update(target.board.id, [firstBulk.id, secondBulk.id], secondOrigin),
    update(target.board.id, [secondBulk.id]),
    update(target.board.id, [firstBulk.id, secondBulk.id]),
    { event: "board_deleted", boardId: target.board.id },
  ]);
});
