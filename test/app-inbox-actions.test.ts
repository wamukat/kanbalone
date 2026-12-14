import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";

import { buildApp } from "../src/app.js";
import type { InboxAction, InboxActionInput } from "../src/db-modules/inbox-actions.js";
import type { CustomViewDefinition } from "../src/db-modules/custom-views.js";
import { KanbanDb } from "../src/db.js";
import { createDbFile } from "./app-test-helpers.js";

function fixture(t: TestContext) {
  const dbFile = createDbFile();
  const db = new KanbanDb(dbFile);
  const app = buildApp({ dbFile });
  const boardA = db.createBoard({ name: "Development" });
  const boardB = db.createBoard({ name: "Operations" });
  t.after(async () => {
    await app.close();
    db.close();
    fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
  });
  const definition: CustomViewDefinition = {
    name: "Decision queue", scope: "all", boardIds: [], completion: "all",
    rules: [boardA, boardB].map(({ board }) => ({ boardId: board.id, mode: "all", tagIds: [] })),
    showBody: false, showLatestComment: false, sort: "latest_comment_asc", presentation: "inbox",
  };
  const query = (options: { limit?: number; cursor?: string; trackedTicketIds?: number[] } = {}) =>
    app.inject({ method: "POST", url: "/api/custom-views/query", payload: { definition, ...options } });
  const token = async (ticketId: number): Promise<string> => (await query({ trackedTicketIds: [ticketId] })).json().trackedTickets[0].actionToken;
  const settings = (boardId: number) => `/api/boards/${boardId}/inbox-actions`;
  const execute = (ticketId: number, payload: InboxActionInput) => app.inject({ method: "POST", url: `/api/tickets/${ticketId}/inbox-actions`, payload });
  const undo = (ticketId: number, requestId: string) => app.inject({ method: "POST", url: `/api/tickets/${ticketId}/inbox-actions/${requestId}/undo` });
  return { db, dbFile, app, boardA, boardB, definition, query, token, settings, execute, undo };
}

test("inbox actions work with board-first sorts without changing legacy row projections", async t => {
  const { db, app, boardA, definition, token } = fixture(t);
  const ticket = db.createTicket({ boardId: boardA.board.id, laneId: boardA.lanes[0].id, title: "Review" });
  for (const sort of ["position_asc", "content_activity_desc", "priority_desc"]) {
    const read = async (includeActionToken?: boolean) => (await app.inject({
      method: "POST", url: "/api/custom-views/query",
      payload: { definition: { ...definition, sort }, trackedTicketIds: [ticket.id], includeActionToken },
    })).json();
    assert.equal((await read()).tickets[0].actionToken, undefined);
    const page = await read(true);
    const expected = await token(ticket.id);
    assert.ok(expected);
    assert.equal(page.tickets[0].actionToken, expected);
    assert.equal(page.trackedTickets[0].actionToken, expected);
    assert.equal(page.tickets[0].latestComment, undefined);
    db.addComment({ ticketId: ticket.id, bodyMarkdown: sort });
    assert.notEqual((await read(true)).tickets[0].actionToken, expected);
  }
});

test("Inbox pages use latest comment order across boards, track off-page matches, and reject stale cursors", async t => {
  const { db, app, boardA, boardB, definition, query } = fixture(t);
  const empty = db.createTicket({ boardId: boardA.board.id, laneId: boardA.lanes[0].id, title: "No comment" });
  const newer = db.createTicket({ boardId: boardA.board.id, laneId: boardA.lanes[0].id, title: "Newer request" });
  const older = db.createTicket({ boardId: boardB.board.id, laneId: boardB.lanes[0].id, title: "Oldest request" });
  const archived = db.createTicket({ boardId: boardA.board.id, laneId: boardA.lanes[0].id, title: "Archived" });
  db.updateTicket(archived.id, { isArchived: true });
  const dated = (ticketId: number, day: number) => db.addComment({
    ticketId, bodyMarkdown: `Request ${day}`, historical: { createdAt: `2026-11-0${day}T00:00:00.000Z`, updater: null },
  });
  dated(newer.id, 1);
  dated(older.id, 2);
  const latest = dated(newer.id, 3);
  const first = (await query({ limit: 1, trackedTicketIds: [newer.id, empty.id, archived.id] })).json();
  assert.deepEqual(first.tickets.map((row: { id: number }) => row.id), [older.id]);
  assert.deepEqual(first.trackedTickets.map((row: { id: number }) => row.id), [newer.id, empty.id]);
  assert.equal(first.trackedTickets[0].latestComment.id, latest.id);
  assert.equal(first.trackedTickets[1].latestComment, null);
  const rest = (await query({ limit: 2, cursor: first.nextCursor })).json();
  assert.deepEqual(rest.tickets.map((row: { id: number }) => row.id), [newer.id, empty.id]);
  assert.equal(rest.nextCursor, null);
  dated(older.id, 4);
  const stale = await query({ cursor: first.nextCursor });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().code, "stale_cursor");

  const created = await app.inject({ method: "POST", url: "/api/custom-views", payload: definition });
  assert.equal(created.statusCode, 201, created.body);
  const { presentation: _presentation, ...oldClient } = definition;
  const saved = await app.inject({
    method: "PUT", url: `/api/custom-views/${created.json().id}`, payload: { ...oldClient, expectedVersion: 1 },
  });
  assert.equal(saved.json().presentation, "inbox");
});

test("board presets persist independently and validate references and reviewed versions", async t => {
  const { db, dbFile, app, boardA, boardB, token, settings, execute } = fixture(t);
  const ticket = db.createTicket({ boardId: boardA.board.id, laneId: boardA.lanes[0].id, title: "Decision" });
  const action: InboxAction = {
    id: "approve", name: "Approve", commentMarkdown: "OK", laneId: boardA.lanes[1].id, removeTagIds: [], requiresSupplement: true,
  };
  const pathA = settings(boardA.board.id);
  const put = (expectedVersion: number, actions: InboxAction[]) => app.inject({ method: "PUT", url: pathA, payload: { expectedVersion, actions } });
  assert.deepEqual((await app.inject(pathA)).json(), { version: 0, actions: [] });
  assert.equal((await put(0, [{ ...action, laneId: boardB.lanes[0].id }])).statusCode, 400);
  assert.equal((await put(0, [action, action])).statusCode, 400);
  assert.equal((await put(0, [{ ...action, name: " " }])).statusCode, 400);
  assert.deepEqual((await put(0, [action])).json(), { version: 1, actions: [action] });
  assert.equal((await put(0, [])).statusCode, 409);
  assert.deepEqual((await app.inject(settings(boardB.board.id))).json(), { version: 0, actions: [] });
  const reopened = buildApp({ dbFile });
  try { assert.deepEqual((await reopened.inject(pathA)).json(), { version: 1, actions: [action] }); }
  finally { await reopened.close(); }
  assert.equal(db.getTicket(ticket.id)?.laneId, boardA.lanes[0].id);
  const expectedActionToken = await token(ticket.id);
  const request = { requestId: "reply", expectedActionToken, actionId: action.id, expectedActionsVersion: 1 };
  assert.equal((await execute(ticket.id, { ...request, supplement: " " })).statusCode, 400);
  assert.equal((await execute(ticket.id, { ...request, supplement: "Detail", expectedActionsVersion: 0 })).statusCode, 409);
  assert.equal((await execute(ticket.id, { ...request, supplement: "Detail", laneId: boardA.lanes[2].id })).statusCode, 400);
  const success = await execute(ticket.id, { ...request, supplement: "Detail" });
  assert.equal(success.statusCode, 200, success.body);
  assert.equal(success.json().actionName, "Approve");
  assert.equal(db.listComments(ticket.id)[0].bodyMarkdown, "OK\n\nDetail");
});

test("combined action rolls back on late failure, replays once, and restores a single answer and tag reason", async t => {
  const { db, dbFile, boardA, token, execute, undo } = fixture(t);
  const lane = boardA.lanes[0].id;
  const destination = boardA.lanes[3].id;
  const decision = db.createTag({ boardId: boardA.board.id, name: "Decision needed" });
  const kept = db.createTag({ boardId: boardA.board.id, name: "Keep" });
  const earlier = db.createTicket({ boardId: boardA.board.id, laneId: destination, title: "Earlier in destination" });
  const ticket = db.createTicket({ boardId: boardA.board.id, laneId: lane, title: "Review", tagIds: [decision.id, kept.id] });
  const other = db.createTicket({ boardId: boardA.board.id, laneId: lane, title: "Another review" });
  const source = db.addComment({ ticketId: ticket.id, bodyMarkdown: "Original request" });
  db.setTicketTagReason({ ticketId: ticket.id, tagId: decision.id, reason: "Needs answer", reasonCommentId: source.id, details: { important: true } });
  const reasons = db.listTicketTagReasons(ticket.id);
  const payload = { requestId: "one", expectedActionToken: await token(ticket.id), commentMarkdown: "Approved", laneId: destination, removeTagIds: [decision.id] };
  db.sqlite.exec(`CREATE TRIGGER fail_inbox AFTER INSERT ON ticket_inbox_action_receipts BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
  assert.equal((await execute(ticket.id, payload)).statusCode, 500);
  assert.equal(db.getTicket(ticket.id)?.laneId, lane);
  assert.deepEqual(db.listTicketTagReasons(ticket.id), reasons);
  assert.deepEqual(db.listComments(ticket.id).map(item => item.bodyMarkdown), ["Original request"]);
  db.sqlite.exec("DROP TRIGGER fail_inbox");
  const concurrent = buildApp({ dbFile });
  const replies = await Promise.all([execute(ticket.id, payload), concurrent.inject({
    method: "POST", url: `/api/tickets/${ticket.id}/inbox-actions`, payload,
  })]).finally(() => concurrent.close());
  assert.ok(replies.every(reply => reply.statusCode === 200), replies.map(reply => reply.body).join("\n"));
  const result = replies[0].json();
  assert.deepEqual(replies[1].json(), result);
  assert.equal(result.sourceComment.bodyMarkdown, "Original request");
  assert.equal(db.getTicket(ticket.id)?.isResolved, true);
  assert.deepEqual(db.getTicket(ticket.id)?.tags.map(tag => tag.id), [kept.id]);
  assert.equal((await execute(ticket.id, { ...payload, commentMarkdown: "Changed request" })).json().code, "INBOX_REQUEST_REUSED");
  assert.deepEqual(db.listComments(ticket.id).map(item => item.bodyMarkdown), ["Approved", "Original request"]);
  const otherSaved = await execute(other.id, { requestId: "two", expectedActionToken: await token(other.id), commentMarkdown: "Other reply" });
  assert.equal(otherSaved.statusCode, 200, otherSaved.body);
  assert.equal((await undo(other.id, "one")).statusCode, 404);
  db.updateTicket(earlier.id, { laneId: lane });
  const reopened = buildApp({ dbFile });
  try {
    const url = `/api/tickets/${ticket.id}/inbox-actions/one/undo`;
    const undone = await reopened.inject({ method: "POST", url, payload: {} });
    assert.equal(undone.statusCode, 200, undone.body);
    assert.deepEqual((await undo(ticket.id, "one")).json(), undone.json());
  } finally { await reopened.close(); }
  assert.equal((await execute(ticket.id, payload)).json().code, "INBOX_ACTION_UNDONE");
  assert.equal(db.getTicket(ticket.id)?.laneId, lane);
  assert.equal(db.getTicket(ticket.id)?.isResolved, false);
  assert.deepEqual(db.listTicketTagReasons(ticket.id), reasons);
  assert.deepEqual(db.listComments(ticket.id).map(item => item.bodyMarkdown), ["Original request"]);
  assert.deepEqual(db.listComments(other.id).map(item => item.bodyMarkdown), ["Other reply"]);
  db.deleteBoard(boardA.board.id);
  assert.equal(db.sqlite.prepare("SELECT count(*) FROM ticket_inbox_action_receipts").pluck().get(), 0);
  assert.deepEqual(db.sqlite.prepare("PRAGMA foreign_key_check").all(), []);
});

test("new comments and ordinary edits stop stale answers and stop undo from deleting later updates", async t => {
  const { db, app, boardA, token, execute, undo } = fixture(t);
  const ticket = db.createTicket({ boardId: boardA.board.id, laneId: boardA.lanes[0].id, title: "Decision" });
  const initial = await token(ticket.id);
  const added = await app.inject({ method: "POST", url: `/api/tickets/${ticket.id}/comments`, payload: { bodyMarkdown: "Wait" } });
  assert.equal(added.statusCode, 201, added.body);
  const request = { requestId: "answer", expectedActionToken: initial, commentMarkdown: "Approved" };
  assert.equal((await execute(ticket.id, request)).json().code, "INBOX_TICKET_CHANGED");
  const reviewed = await token(ticket.id);
  db.updateTicket(ticket.id, { title: "Changed decision" });
  assert.equal((await execute(ticket.id, { ...request, expectedActionToken: reviewed })).json().code, "INBOX_TICKET_CHANGED");
  const saved = await execute(ticket.id, { ...request, expectedActionToken: await token(ticket.id) });
  assert.equal(saved.statusCode, 200, saved.body);
  const edited = await app.inject({ method: "PATCH", url: `/api/comments/${saved.json().comment.id}`, payload: { bodyMarkdown: "Revised answer" } });
  assert.equal(edited.statusCode, 200, edited.body);
  assert.equal((await undo(ticket.id, "answer")).json().code, "INBOX_UNDO_CONFLICT");
  assert.deepEqual(db.listComments(ticket.id).map(item => item.bodyMarkdown), ["Revised answer", "Wait"]);
});

test("Inbox writes apply the browser origin guard and reject unknown payload fields", async t => {
  const { db, app, boardA, token, settings, execute } = fixture(t);
  const ticket = db.createTicket({ boardId: boardA.board.id, laneId: boardA.lanes[0].id, title: "Unanswered" });
  const actionUrl = `/api/tickets/${ticket.id}/inbox-actions`;
  const payload = { requestId: "write", expectedActionToken: await token(ticket.id), commentMarkdown: "Local only" };
  const headers = { origin: "https://foreign.example", cookie: "session=fixture" };
  assert.equal((await app.inject({ method: "POST", url: actionUrl, headers, payload })).statusCode, 403);
  assert.equal((await app.inject({ method: "PUT", url: settings(boardA.board.id), headers, payload: { expectedVersion: 0, actions: [] } })).statusCode, 403);
  assert.equal((await app.inject({ method: "POST", url: actionUrl, payload: { ...payload, extra: true } })).statusCode, 400);
  assert.deepEqual(db.listComments(ticket.id), []);
  assert.equal((await execute(ticket.id, payload)).statusCode, 200);
  const undoUrl = `${actionUrl}/write/undo`;
  assert.equal((await app.inject({ method: "POST", url: undoUrl, headers })).statusCode, 403);
  assert.equal((await app.inject({ method: "POST", url: undoUrl, payload: { extra: true } })).statusCode, 400);
  assert.equal(db.listComments(ticket.id).length, 1);
});
