import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import test, { type TestContext } from "node:test";
import type { InjectOptions } from "fastify";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import { createDbFile } from "./app-test-helpers.js";

function fixture(t: TestContext) {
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
  const destination = db.createBoard({ name: "Destination", laneNames: ["Todo"] });
  const [todo, done] = source.lanes;
  const [target] = destination.lanes;
  db.updateLane(done.id, { isCompletionLane: true });
  const assigned = db.createGroup({ boardId: source.board.id, name: "Attached Group" });
  const empty = db.createGroup({ boardId: source.board.id, name: "Empty Group" });
  const input = { boardId: source.board.id, laneId: todo.id };
  const tag = db.createTag({ boardId: source.board.id, name: "Release" });
  const a = db.createTicket({ ...input, title: "First", bodyMarkdown: "Original", tagIds: [tag.id], groupId: assigned.id });
  const b = db.createTicket({ ...input, title: "Second" });
  const child = db.createTicket({ ...input, title: "Child", parentTicketId: a.id });
  const spare = db.createTicket({ ...input, title: "Spare" });
  db.updateTicket(a.id, { blockerIds: [b.id], relatedIds: [b.id] });
  const comment = db.addComment({ ticketId: a.id, bodyMarkdown: "Preserved comment" });
  db.setTicketTagReason({ ticketId: a.id, tagId: tag.id, reason: "Keep context", reasonCommentId: comment.id });
  const board = `/api/boards/${source.board.id}`;
  const ticket = `/api/tickets/${a.id}`;
  const group = `/api/groups/${empty.id}`;
  const membership = { ticketIds: [b.id, spare.id], groupId: empty.id };
  const expectedToken = db.previewGroupMemberships(source.board.id, membership).expectedToken;
  const snapshot = () => {
    const tables = db.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all() as { name: string }[];
    assert.ok(tables.some(({ name }) => name === "sqlite_sequence"));
    return tables.map(({ name }) => [name, db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort()]);
  };
  return {
    db, source, destination, todo, done, target, a, b, child, spare, empty,
    board, ticket, group, membership, expectedToken, snapshot,
    request: (options: InjectOptions | string) => app.inject(options),
    reopen: async () => { await app.close(); app = open(); },
  };
}

test("ticket and Group write faults return generic failures and roll back every fixture table", async t => {
  const f = fixture(t);
  const { a, b, todo, done, target, group, board, ticket, empty, spare, membership, expectedToken } = f;
  const sourceIds = [b.id, a.id];
  const move = { boardId: f.destination.board.id, laneId: target.id };
  const failures: Array<[string, InjectOptions]> = [
    ["INSERT ON activity_logs WHEN NEW.action = 'ticket_created'", { method: "POST", url: `${board}/tickets`, payload: { laneId: todo.id, title: "New", newTagNames: ["Rollback draft"], blockerIds: [b.id], groupId: empty.id } }],
    ["INSERT ON activity_logs WHEN NEW.action = 'ticket_updated'", { method: "PATCH", url: ticket, payload: { title: "Changed", tagIds: [], relatedIds: [] } }],
    ["INSERT ON activity_logs WHEN NEW.action = 'ticket_updated'", { method: "PATCH", url: ticket, payload: { appendMarkdown: " Extra" } }],
    [`DELETE ON tickets WHEN OLD.id = ${a.id} AND (SELECT parent_ticket_id FROM tickets WHERE id = ${f.child.id}) IS NULL`, { method: "DELETE", url: ticket }],
    ["INSERT ON activity_logs WHEN NEW.action = 'ticket_transitioned'", { method: "PATCH", url: `${ticket}/transition`, payload: { laneName: done.name } }],
    ["INSERT ON activity_logs WHEN NEW.action = 'ticket_transitioned'", { method: "PATCH", url: `${ticket}/position`, payload: { laneId: done.id, position: 0 } }],
    ["INSERT ON activity_logs WHEN NEW.action = 'ticket_moved_board'", { method: "POST", url: `${ticket}/move`, payload: move }],
    [`UPDATE OF lane_id ON tickets WHEN OLD.id = ${a.id} AND (SELECT lane_id FROM tickets WHERE id = ${b.id}) = ${done.id}`, { method: "POST", url: `${board}/tickets/bulk-transition`, payload: { ticketIds: sourceIds, laneName: done.name } }],
    [`UPDATE OF board_id ON tickets WHEN OLD.id = ${a.id} AND (SELECT board_id FROM tickets WHERE id = ${b.id}) = ${move.boardId}`, { method: "POST", url: `${board}/tickets/bulk-move`, payload: { ticketIds: sourceIds, ...move } }],
    [`UPDATE OF is_archived ON tickets WHEN OLD.id = ${b.id} AND (SELECT is_archived FROM tickets WHERE id = ${a.id}) = 1`, { method: "POST", url: `${board}/tickets/bulk-archive`, payload: { ticketIds: [a.id, b.id], isArchived: true } }],
    [`UPDATE OF position ON tickets WHEN OLD.id = ${a.id} AND (SELECT position FROM tickets WHERE id = ${b.id}) = 0`, { method: "POST", url: `/api/lanes/${todo.id}/tickets/reorder`, payload: { ticketIds: sourceIds } }],
    ["INSERT ON group_activity_logs WHEN NEW.action = 'group_created'", { method: "POST", url: `${board}/groups`, payload: { name: "New Group" } }],
    ["INSERT ON group_activity_logs WHEN NEW.action = 'group_updated'", { method: "PATCH", url: group, payload: { name: "Changed", expectedRevision: empty.revision } }],
    [`DELETE ON groups WHEN OLD.id = ${empty.id}`, { method: "DELETE", url: group, headers: { "if-match": `"${empty.revision}"` } }],
    ...(["PATCH", "PUT"] as const).map((method): [string, InjectOptions] => [
      `UPDATE OF group_id ON tickets WHEN OLD.id = ${spare.id} AND (SELECT group_id FROM tickets WHERE id = ${b.id}) = ${empty.id}`,
      { method, url: `${board}/group-memberships`, payload: method === "PATCH" ? membership : { ...membership, expectedToken } },
    ]),
  ];
  const before = f.snapshot();
  const previousTicket = (await f.request(ticket)).json();
  const previousGroup = (await f.request(group)).json();
  for (const [sql, request] of failures) {
    f.db.sqlite.exec(`CREATE TRIGGER injected_fault BEFORE ${sql} BEGIN SELECT RAISE(ABORT, 'Ticket not found'); END`);
    try {
      const reply = await f.request(request);
      const operation = `${request.method} ${request.url}`;
      assert.equal(reply.statusCode, 500, `${operation}: ${reply.body}`);
      assert.deepEqual(reply.json(), { error: "internal server error" });
      assert.deepEqual(f.snapshot(), before, operation);
    } finally {
      f.db.sqlite.exec("DROP TRIGGER injected_fault");
    }
  }
  await f.reopen();
  assert.deepEqual((await f.request(ticket)).json(), previousTicket);
  assert.deepEqual((await f.request(group)).json(), previousGroup);
  assert.deepEqual(f.snapshot(), before);
  t.diagnostic(`${failures.length} faults, ${before.length} tables including sqlite_sequence, reopen unchanged`);
});

test("read faults and untyped errors with domain-looking messages or properties stay 500", async t => {
  const f = fixture(t);
  const faults = [
    ["getBoard", { method: "POST", url: `${f.board}/tickets`, payload: { title: "Candidate", laneId: f.todo.id } }, "Board not found"],
    ["previewTicketCreate", { method: "POST", url: `${f.board}/tickets/preview`, payload: { title: "Candidate", laneId: f.todo.id } }, "Board not found"],
    ["previewTicketChange", { method: "POST", url: `${f.ticket}/change-preview`, payload: { title: "Candidate" } }, "Ticket not found"],
    ["transitionTicket", { method: "PATCH", url: `${f.ticket}/transition`, payload: { laneName: "Done" } }, "Ticket not found"],
    ["reorderLaneTickets", { method: "POST", url: `/api/lanes/${f.todo.id}/tickets/reorder`, payload: { ticketIds: [] } }, "Lane not found"],
    ["deleteTicket", { method: "DELETE", url: f.ticket }, "Ticket not found"],
    ["listGroups", { method: "GET", url: `${f.board}/groups` }, "Board not found"],
    ["getGroup", { method: "GET", url: f.group }, "Group not found"],
    ["previewGroupMemberships", { method: "POST", url: `${f.board}/group-memberships/preview`, payload: f.membership }, "Board not found"],
    ["listGroupActivity", { method: "GET", url: `${f.board}/group-activity` }, "Group not found"],
  ] as const;
  const before = f.snapshot();
  for (const [method, request, message] of faults) {
    const mocked = t.mock.method(KanbanDb.prototype, method, () => {
      const err = new Error(message);
      throw method === "transitionTicket" || method === "reorderLaneTickets"
        ? err
        : Object.assign(err, { statusCode: 404, code: "PRIVATE_STORAGE_CODE", details: "private storage context" });
    });
    try {
      const reply = await f.request(request);
      assert.equal(reply.statusCode, 500, `${method}: ${reply.body}`);
      assert.deepEqual(reply.json(), { error: "internal server error" });
      assert.deepEqual(f.snapshot(), before);
    } finally {
      mocked.mock.restore();
    }
  }
});

test("ticket and Group domain errors preserve status, message case and conflict details", async t => {
  const f = fixture(t);
  const absent = 999_999;
  const batch = [f.a.id, f.b.id];
  const membershipPath = `${f.board}/group-memberships`;
  const absentDestination = { boardId: absent, laneId: f.target.id };
  const controls: Array<[number, string, InjectOptions]> = [
    [404, "ticket not found", { method: "DELETE", url: `/api/tickets/${absent}` }],
    [400, "lane not found", { method: "PATCH", url: `${f.ticket}/transition`, payload: { laneName: "Missing" } }],
    [404, "ticket not found", { method: "PATCH", url: `/api/tickets/${absent}/position`, payload: { laneId: f.todo.id } }],
    [409, "ticket position changed; refresh the board", { method: "PATCH", url: `/api/tickets/${absent}/position`, payload: { laneId: f.todo.id, expectedSourceLaneId: f.todo.id, expectedSourcePosition: 0 } }],
    [400, "anchor ticket does not belong to lane", { method: "PATCH", url: `${f.ticket}/position`, payload: { laneId: f.done.id, beforeTicketId: f.b.id } }],
    [404, "board not found", { method: "POST", url: `${f.ticket}/move`, payload: absentDestination }],
    [400, "board not found", { method: "POST", url: `${f.board}/tickets/bulk-move`, payload: { ...absentDestination, ticketIds: batch } }],
    [404, "board not found", { method: "POST", url: `/api/boards/${absent}/tickets/bulk-move`, payload: { ...absentDestination, ticketIds: batch } }],
    [400, "some tickets do not belong to board", { method: "POST", url: `${f.board}/tickets/bulk-archive`, payload: { isArchived: true, ticketIds: [absent] } }],
    [404, "Lane not found", { method: "POST", url: `/api/lanes/${absent}/tickets/reorder`, payload: { ticketIds: [] } }],
    [400, "ticketIds must be unique non-archived tickets in the target lane", { method: "POST", url: `/api/lanes/${f.done.id}/tickets/reorder`, payload: { ticketIds: batch } }],
    [400, "Lane does not belong to board", { method: "POST", url: `${f.board}/tickets`, payload: { title: "Foreign lane", laneId: f.target.id } }],
    [400, "blocker ticket does not belong to board", { method: "PATCH", url: f.ticket, payload: { blockerIds: [absent] } }],
    [400, "related ticket does not belong to board", { method: "PATCH", url: f.ticket, payload: { relatedIds: [absent] } }],
  ];
  const before = f.snapshot();
  for (const [status, error, request] of controls) {
    const reply = await f.request(request);
    assert.equal(reply.statusCode, status, reply.body);
    assert.deepEqual(reply.json(), { error });
    assert.deepEqual(f.snapshot(), before);
  }
  const stale = await f.request({ method: "PATCH", url: membershipPath, payload: { ...f.membership, expectedToken: "obsolete" } });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().code, "STALE_GROUP_CONTEXT");
  assert.equal(stale.json().details.expectedToken, f.expectedToken);
  for (const [status, code, request] of [
    [409, "GROUP_CONFIRMATION_REQUIRED", { method: "PUT", url: membershipPath, payload: { ticketIds: [f.a.id], groupId: f.empty.id } }],
    [409, "GROUP_NAME_EXISTS", { method: "POST", url: `${f.board}/groups`, payload: { name: f.empty.name } }],
    [428, "PRECONDITION_REQUIRED", { method: "DELETE", url: f.group }],
    [412, "PRECONDITION_FAILED", { method: "DELETE", url: f.group, headers: { "if-match": `"${f.empty.revision + 1}"` } }],
  ] as const) {
    const reply = await f.request(request);
    assert.equal(reply.statusCode, status, reply.body);
    assert.equal(reply.json().code, code);
  }
  const unsupported = await f.request({ method: "POST", url: `${f.board}/tickets`, headers: { "content-type": "application/x-test" }, payload: "test" });
  assert.equal(unsupported.statusCode, 415);
  assert.deepEqual(f.snapshot(), before);

  f.db.setGroupMemberships(f.source.board.id, { ...f.membership, expectedToken: f.expectedToken });
  const conflictBefore = f.snapshot();
  const conflict = await f.request({ method: "PATCH", url: `/api/tickets/${f.b.id}`, payload: { parentTicketId: f.a.id } });
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.json().code, "GROUP_CONFLICT");
  assert.equal(conflict.json().details.requiresResolution, true);
  assert.equal(conflict.json().details.candidates.length, 2);
  assert.deepEqual(f.snapshot(), conflictBefore);

  f.db.upsertTicketRemoteLink({
    ticketId: f.a.id, provider: "github", instanceUrl: "https://example.invalid", projectKey: "fixture/project",
    issueKey: "1", displayRef: "fixture/project#1", url: "https://example.invalid/fixture/project/issues/1",
    title: f.a.title, lastSyncedAt: f.a.createdAt,
  });
  const trackedBefore = f.snapshot();
  const readOnly = await f.request({ method: "PATCH", url: f.ticket, payload: { title: "Changed" } });
  assert.equal(readOnly.statusCode, 400);
  assert.deepEqual(readOnly.json(), { error: "remote tracked ticket title is read-only" });
  assert.deepEqual(f.snapshot(), trackedBefore);
});
