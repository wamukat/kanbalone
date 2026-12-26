import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { KanbanDb } from "../src/db.js";
import { buildApp } from "../src/app.js";
import { parseIfMatch } from "../src/conditional-request.js";
import { migrate } from "../src/db-modules/migration.js";
import { migrateArchiveOrigin } from "../src/db-modules/archive-origin.js";
import type { OperationError } from "../src/db-modules/operation-error.js";
import { createDbFile } from "./app-test-helpers.js";

function fixture(t: { after(fn: () => void): void }) {
  const dbFile = createDbFile();
  const db = new KanbanDb(dbFile);
  t.after(() => db.close());
  const board = db.createBoard({ name: "Release work" });
  const boardId = board.board.id;
  const [todo, backlog, , done] = board.lanes;
  const group = db.createGroup({ boardId, name: "Milestone" });
  const create = (title: string, overrides: Partial<Parameters<KanbanDb["createTicket"]>[0]> = {}) =>
    db.createTicket({ boardId, laneId: todo.id, title, groupId: group.id, ...overrides });
  return { db, dbFile, boardId, board, todo, backlog, done, group, create };
}

function conflict(fn: () => unknown, expectedCode: string) {
  try { fn(); } catch (e) {
    const error = e as OperationError;
    assert.equal(error.code, expectedCode);
    return error.details as { expectedToken: string; conflicts: Array<{ticketId: number; peerId: number}>; reblocked: unknown[] };
  }
  assert.fail(`Expected ${expectedCode}`);
}

test("a live child beneath an archived ancestor can still save ordinary edits", t => {
  const { db, group, create } = fixture(t);
  const originalParent = create("Original parent");
  const independentParent = create("New parent", { parentTicketId: originalParent.id });
  db.updateTicket(originalParent.id, { isArchived: true });
  const child = create("Child", { parentTicketId: independentParent.id });
  const edited = db.updateTicket(child.id, { title: "Updated child", bodyMarkdown: "Content edit" });
  assert.equal(edited.title, "Updated child");
  assert.equal(edited.bodyMarkdown, "Content edit");
  assert.equal(edited.groupId, group.id);
  assert.equal(edited.parentTicketId, independentParent.id);
  assert.equal(db.getTicket(independentParent.id)?.parentTicketId, originalParent.id);
});

test("alternating live and archived ancestors do not block content or unchanged full-editor saves", t => {
  const { db, group, create } = fixture(t);
  const top = create("Top");
  const liveParent = create("Live parent", { parentTicketId: top.id });
  db.updateTicket(top.id, { isArchived: true });
  const parkedParent = create("Parked parent", { parentTicketId: liveParent.id });
  db.updateTicket(liveParent.id, { isArchived: true });
  const child = create("Edited child", { parentTicketId: parkedParent.id });
  db.updateTicket(parkedParent.id, { isArchived: true });
  db.updateTicket(top.id, { isArchived: false });
  db.updateTicket(liveParent.id, { isArchived: false });
  const inline = db.updateTicket(child.id, { bodyMarkdown: "Inline save" });
  const full = db.updateTicket(child.id, { bodyMarkdown: "Full save", parentTicketId: parkedParent.id,
    childTicketIds: [], expectedEditToken: inline.editToken! });
  assert.equal(full.bodyMarkdown, "Full save");
  assert.equal(full.parentTicketId, parkedParent.id);
  assert.equal(full.groupId, group.id);
  assert.equal(db.getTicket(parkedParent.id)?.parentTicketId, liveParent.id);
  assert.equal(db.getTicket(liveParent.id)?.parentTicketId, top.id);
});

test("live projections promote a ticket whose parent is archived without changing stored relations", t => {
  const { db, boardId, create } = fixture(t);
  const parent = create("Archived ancestor"), middle = create("Working parent", { parentTicketId: parent.id });
  db.updateTicket(parent.id, { isArchived: true });
  const active = create("Working child", { parentTicketId: middle.id });
  const parked = create("Archived child", { parentTicketId: middle.id, isArchived: true });
  const expected = [[middle.id, null], [active.id, middle.id], [parent.id, null], [parked.id, null]];
  const query = { includeArchived: true };
  assert.deepEqual(db.listTicketSummaries(boardId, query).map(ticket => [ticket.id, ticket.parentTicketId]), expected);
  assert.deepEqual(db.listTicketReferencePage(boardId, query, { limit: 10 }).tickets.map(ticket => [ticket.id, ticket.parentTicketId]), expected);
  assert.deepEqual(db.listTicketSummaries(boardId, { parentTicketId: null }).map(ticket => ticket.id), [middle.id]);
  assert.deepEqual(db.listTicketSummaries(boardId, { includeArchived: true, parentTicketId: middle.id })
    .map(ticket => [ticket.id, ticket.parentTicketId]), [[active.id, middle.id], [parked.id, null]]);
  assert.equal(db.getTicket(middle.id)?.parentTicketId, parent.id);
  assert.equal(db.exportBoard(boardId).tickets.find(ticket => ticket.id === parked.id)?.parentTicketId, middle.id);
});

test("live writes can retain or remove dormant relationships, and require restoration before adding one", t => {
  const { db, create } = fixture(t);
  const target = create("Target");
  const archived = create("Archived", { blockerIds: [target.id] });
  const previous = create("Existing", { blockerIds: [archived.id], relatedIds: [archived.id] });
  db.updateTicket(archived.id, { isArchived: true });
  for (const input of [{ parentTicketId: archived.id }, { blockerIds: [archived.id] }, { relatedIds: [archived.id] }]) {
    const before = db.getTicket(target.id);
    assert.throws(() => db.updateTicket(target.id, { ...input, title: "No partial edit" }), { code: "TICKET_ARCHIVED" });
    assert.deepEqual(db.getTicket(target.id), before);
  }
  assert.throws(() => create("New ticket", { blockerIds: [archived.id] }), { code: "TICKET_ARCHIVED" });
  assert.deepEqual(db.updateTicket(previous.id, { blockerIds: [archived.id], relatedIds: [archived.id] }).blockerIds, [archived.id]);
  const removed = db.updateTicket(previous.id, { blockerIds: [], relatedIds: [] });
  assert.deepEqual(removed.blockerIds, []);
  assert.deepEqual(removed.relatedIds, []);
});

test("archive migration rechecks the schema when a second connection wins the write lock", t => {
  const dbFile = createDbFile();
  const first = new Database(dbFile);
  const second = new Database(dbFile);
  t.after(() => { first.close(); second.close(); });
  first.pragma("foreign_keys = ON");
  second.pragma("foreign_keys = ON");
  first.transaction(() => migrate(first)).immediate();
  first.exec(`
    INSERT INTO boards(id, name, created_at, updated_at) VALUES (1, 'Old board', 'old', 'old');
    INSERT INTO lanes(id, board_id, name, position) VALUES (1, 1, 'Old lane', 0);
    INSERT INTO tickets(id, board_id, lane_id, title, is_archived, position, created_at, updated_at)
      VALUES (1, 1, 1, 'Archived ticket', 1, 0, 'old', 'old');
    INSERT INTO comments(ticket_id, body_markdown, created_at) VALUES (1, 'Keep me', 'old');
  `);
  let otherMigrated = false;
  const prepare = first.prepare.bind(first);
  t.mock.method(first, "prepare", (sql: string) => {
    const statement = prepare(sql);
    if (sql === "PRAGMA table_info(tickets)" && !otherMigrated) {
      const all = statement.all.bind(statement);
      t.mock.method(statement, "all", () => {
        const stale = all();
        otherMigrated = true;
        migrateArchiveOrigin(second);
        return stale;
      });
    }
    return statement;
  });
  migrateArchiveOrigin(first);
  assert.ok(otherMigrated);
  assert.deepEqual(first.pragma("foreign_key_check"), []);
  assert.equal(first.pragma("foreign_keys", { simple: true }), 1);
  assert.equal(first.prepare("SELECT body_markdown FROM comments WHERE ticket_id = 1").pluck().get(), "Keep me");
  const origin = first.prepare("SELECT json_extract(archive_origin, '$.lane.name') FROM tickets WHERE id = 1").pluck().get();
  assert.equal(origin, "Old lane");
});

test("Group progress excludes candidates and archives while stale lane settings cannot overwrite either flag", t => {
  const { db, boardId, todo, backlog, done, group, create } = fixture(t);
  const target = create("Open");
  create("Completed", { laneId: done.id });
  const excluded = create("Candidate", { laneId: backlog.id, parentTicketId: target.id });
  create("Archived completed", { laneId: done.id, isArchived: true });
  create("Archived work", { isArchived: true });
  const read = () => db.getCompletionLaneSettings(boardId, "progress-excluded");
  const save = (laneIds: number[], etag = read().etag) => db.replaceCompletionLaneSettings(boardId, laneIds, undefined, parseIfMatch(etag), "progress-excluded");
  const initial = read().etag;
  db.updateTicket(target.id, { laneId: backlog.id });
  assert.equal(read().etag, initial);
  db.updateTicket(target.id, { laneId: todo.id });
  save([backlog.id], initial);
  assert.throws(() => save([], initial), { code: "PRECONDITION_FAILED" });
  assert.throws(() => save([backlog.id, done.id]), { code: "LANE_SETTINGS_CONFLICT" });
  const get = () => {
    const { progressTicketCount, progressResolvedTicketCount, progressOpenTicketCount, progressExcludedTicketCount,
      totalTicketCount, isActive } = db.getGroup(group.id)!;
    return [progressTicketCount, progressResolvedTicketCount, progressOpenTicketCount, progressExcludedTicketCount, totalTicketCount, isActive];
  };
  assert.deepEqual(get(), [2, 1, 1, 1, 5, true]);
  db.updateTicket(target.id, { isArchived: true });
  assert.deepEqual(get(), [1, 1, 0, 1, 5, false]);
  assert.ok(!db.listGroups(boardId).some(item => item.id === group.id));
  assert.equal(db.getTicket(excluded.id)?.isResolved, false);
  assert.throws(() => db.deleteLane(backlog.id), /not empty/);
  db.updateTicket(target.id, { isArchived: false });
  save([]);
  assert.deepEqual(get(), [3, 1, 2, 0, 5, true]);
  assert.throws(() => save([backlog.id], initial), { code: "PRECONDITION_FAILED" });
});

test("reviewed deletions reject a newly archived ticket without changing either origin", async t => {
  const { db, dbFile, group, todo, create } = fixture(t);
  const app = buildApp({ dbFile });
  t.after(() => app.close());
  const ticket = create("Recently archived", { isArchived: true });
  const laneUrl = `/api/lanes/${todo.id}?expectedArchivedTicketCount=`;
  const groupUrl = `/api/groups/${group.id}?expectedArchivedTicketCount=`;
  const headers = { "if-match": `"${group.revision}"` };
  const lane = await app.inject({ method: "DELETE", url: laneUrl + "0" });
  assert.equal(lane.statusCode, 409);
  assert.equal(lane.json().code, "STALE_LANE_ARCHIVES");
  const rejected = await app.inject({ method: "DELETE", url: groupUrl + "0", headers });
  assert.equal(rejected.statusCode, 409);
  assert.equal(rejected.json().code, "STALE_GROUP_ARCHIVES");
  assert.equal(db.getTicket(ticket.id)?.laneId, todo.id);
  assert.equal(db.getTicket(ticket.id)?.groupId, group.id);
  assert.equal((await app.inject({ method: "DELETE", url: laneUrl + "1" })).statusCode, 204);
  assert.equal((await app.inject({ method: "DELETE", url: groupUrl + "1", headers })).statusCode, 204);
  assert.equal(db.getTicket(ticket.id)?.laneId, null);
  assert.equal(db.getTicket(ticket.id)?.groupId, null);
});

test("a batch restore reviews the final graph and cannot discard newer edits or partially save", t => {
  const { db, boardId, group, create } = fixture(t);
  const parent = create("Parent"), child = create("Child", { parentTicketId: parent.id });
  const nextGroup = db.createGroup({ boardId, name: "Other work" });
  db.bulkArchiveTickets({ boardId, ticketIds: [parent.id, child.id], isArchived: true });
  db.updateTicket(parent.id, { isArchived: false });
  db.setGroupMemberships(boardId, { ticketIds: [parent.id], groupId: nextGroup.id });
  const related = create("Blocker", { blockerIds: [parent.id] });
  const dependent = create("Dependent", { blockerIds: [related.id] });
  db.bulkArchiveTickets({ boardId, ticketIds: [parent.id, related.id], isArchived: true });
  const batch = { boardId, ticketIds: [parent.id, child.id, related.id], isArchived: false };
  const raw = () => batch.ticketIds.map(id => db.getTicket(id));
  const untouched = raw();
  const first = conflict(() => db.bulkArchiveTickets(batch), "RESTORE_CONFIRMATION_REQUIRED");
  assert.deepEqual(first.conflicts.map(edge => [edge.ticketId, edge.peerId]), [[child.id, parent.id]]);
  assert.ok(first.reblocked.length);
  assert.deepEqual(raw(), untouched);
  db.updateTicket(dependent.id, { blockerIds: [] });
  const edited = raw();
  const stale = conflict(() => db.bulkArchiveTickets({ ...batch, restore: { expectedToken: first.expectedToken, detachConflicts: true } }), "STALE_RESTORE_CONTEXT");
  assert.deepEqual(raw(), edited);
  const result = db.bulkArchiveTickets({ ...batch, restore: { expectedToken: stale.expectedToken, detachConflicts: true } });
  assert.deepEqual(result.map(ticket => ticket.id), batch.ticketIds);
  assert.ok(result.every(ticket => !ticket.isArchived));
  assert.equal(db.getTicket(child.id)?.parentTicketId, null);
  assert.equal(db.getTicket(child.id)?.groupId, group.id);
  assert.equal(db.getTicket(parent.id)?.groupId, nextGroup.id);
  assert.deepEqual(db.getTicket(dependent.id)?.blockerIds, []);
});

test("archive restoration paths retain IDs and expose the same review contract after lane and Group deletion", async t => {
  const { db, dbFile, board, boardId, todo, done, group, create } = fixture(t);
  const ticket = create("Detached", { bodyMarkdown: "Keep this", isArchived: true });
  db.addComment({ ticketId: ticket.id, bodyMarkdown: "Keep this too" });
  db.deleteGroup(group.id, group.revision);
  for (const lane of board.lanes) db.deleteLane(lane.id);
  assert.deepEqual(db.listLanes(boardId), []);
  const app = buildApp({ dbFile });
  t.after(() => app.close());
  const url = `/api/tickets/${ticket.id}`;
  const request = (restore?: object) => app.inject({ method: "PATCH", url, payload: { isArchived: false, restore } });
  const stillArchived = (await app.inject(url)).json();
  assert.equal(stillArchived.laneId, null);
  assert.deepEqual(stillArchived.archiveOrigin.lane, { id: todo.id, name: todo.name });
  assert.deepEqual(stillArchived.archiveOrigin.group, { id: group.id, name: group.name });
  const tag = db.createTag({ boardId, name: "Archive label" });
  const edited = await app.inject({ method: "PATCH", url, payload: { title: "Edited archive", priority: 3, tagIds: [tag.id] } });
  assert.equal(edited.statusCode, 200, edited.body);
  const history = db.sqlite.prepare("SELECT details_json FROM activity_logs WHERE ticket_id = ? AND action = 'ticket_updated' ORDER BY id DESC LIMIT 1")
    .pluck().get(ticket.id) as string;
  assert.deepEqual(JSON.parse(history).changes, {
    title: { before: "Detached", after: "Edited archive" }, priority: { before: 2, after: 3 },
    tags: { before: [], after: [{ id: tag.id, label: tag.name, color: tag.color }] },
  });
  assert.equal((await app.inject(`/api/boards/${boardId}/tickets?archived=all&detached=true&order=position_asc&limit=1`)).json().tickets[0].id, ticket.id);
  const missing = await request();
  assert.equal(missing.statusCode, 409);
  assert.equal(missing.json().code, "RESTORE_DESTINATION_REQUIRED");
  assert.deepEqual(missing.json().details.lanes, []);
  const renamed = db.createLane({ boardId, name: todo.name });
  const completion = db.createLane({ boardId, name: done.name, isCompletionLane: true });
  assert.notEqual(renamed.id, todo.id);
  assert.equal((await request()).json().code, "RESTORE_DESTINATION_REQUIRED");
  const choices = { destinations: [{ ticketId: ticket.id, laneId: completion.id }] };
  const dedicated = { method: "PATCH" as const, url: url + "/archive" };
  const payload = { isArchived: false, expectedBoardId: boardId, expectedArchiveVersion: stillArchived.archiveVersion };
  const review = await app.inject({ ...dedicated, payload: { ...payload, restore: choices } });
  assert.equal(review.statusCode, 409);
  assert.equal(review.json().code, "RESTORE_CONFIRMATION_REQUIRED");
  assert.equal(review.json().details.tickets[0].lostGroup, group.name);
  assert.deepEqual((await app.inject(url)).json(), edited.json());
  const confirmed = await request({ ...choices, expectedToken: review.json().details.expectedToken });
  assert.equal(confirmed.statusCode, 200, confirmed.body);
  assert.equal(confirmed.json().id, ticket.id);
  assert.equal(confirmed.json().laneId, completion.id);
  assert.equal(confirmed.json().isResolved, true);
  assert.ok(confirmed.json().resolvedAt);
  assert.equal(confirmed.json().comments[0].bodyMarkdown, "Keep this too");
});

test("restoring removes a mismatched parent edge and retains the valid child edge", t => {
  const { db, boardId, group, create } = fixture(t);
  const parent = create("Parent");
  const middle = create("Middle", { parentTicketId: parent.id });
  db.updateTicket(parent.id, { isArchived: true });
  const child = create("Child", { parentTicketId: middle.id });
  db.updateTicket(middle.id, { isArchived: true });
  db.updateTicket(parent.id, { isArchived: false });
  const other = db.createGroup({ boardId, name: "Unrelated work" });
  db.setGroupMemberships(boardId, { ticketIds: [parent.id], groupId: other.id });
  const preview = conflict(() => db.updateTicket(middle.id, { isArchived: false }), "RESTORE_CONFIRMATION_REQUIRED");
  assert.deepEqual(preview.conflicts.map(edge => [edge.ticketId, edge.peerId]), [[middle.id, parent.id]]);
  db.updateTicket(middle.id, { isArchived: false, restore: { expectedToken: preview.expectedToken, detachConflicts: true } });
  assert.equal(db.getTicket(middle.id)?.parentTicketId, null);
  assert.equal(db.getTicket(child.id)?.parentTicketId, middle.id);
  assert.equal(db.getTicket(child.id)?.groupId, group.id);
});

test("format 6 retains archive origins, exclusion, Tasks, implementation records and images while remapping current relationships", async t => {
  const { db, dbFile, boardId, todo, backlog, done, group, create } = fixture(t);
  const blocker = create("Checked", { laneId: done.id, bodyMarkdown: "Checked source" });
  const archived = create("Waiting", { blockerIds: [blocker.id], parentTicketId: blocker.id, bodyMarkdown: "Old source" });
  db.updateTicket(archived.id, { isArchived: true });
  db.deleteLane(todo.id);
  const tag = db.getCompletionLaneSettings(boardId, "progress-excluded").etag;
  db.replaceCompletionLaneSettings(boardId, [backlog.id], undefined, parseIfMatch(tag), "progress-excluded");
  const app = buildApp({ dbFile });
  t.after(() => app.close());
  const task = await app.inject({ method: "POST", url: `/api/tickets/${archived.id}/tasks`, payload: { bodyMarkdown: "Preserve this", done: true } });
  assert.equal(task.statusCode, 201, task.body);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACAQMAAABIeJ9nAAAAA1BMVEUA//8ZXC8lAAAADElEQVQI12NgYGAAAAAEAAEnNCcKAAAAAElFTkSuQmCC", "base64");
  const upload = await app.inject({ method: "POST", url: "/api/attachments", headers: { "content-type": "image/png" }, payload: png });
  assert.equal(upload.statusCode, 201, upload.body);
  const imageUrl = upload.json().url as string;
  db.updateTicket(archived.id, { bodyMarkdown: `Imported context\n\n![Archived source](${imageUrl})` });
  const patch = "--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-old\n+new\n";
  const post = await app.inject({
    method: "POST", url: `/api/tickets/${archived.id}/implementation-records`,
    headers: { "idempotency-key": "portable-archive-record" },
    payload: { patch, commentMarkdown: `![Archive evidence](${imageUrl})` },
  });
  assert.equal(post.statusCode, 201, post.body);
  const payload = db.exportBoard(boardId);
  assert.equal(payload.formatVersion, 6);
  assert.equal(payload.attachments?.length, 1);
  const imported = db.importBoard(payload);
  const archivedCopy = imported.tickets.find(ticket => ticket.title === archived.title)!;
  const blockerCopy = imported.tickets.find(ticket => ticket.title === blocker.title)!;
  assert.notEqual(archivedCopy.id, archived.id);
  assert.equal(archivedCopy.laneId, null);
  assert.deepEqual(archivedCopy.archiveOrigin?.lane, { id: todo.id, name: todo.name });
  assert.deepEqual(archivedCopy.archiveOrigin?.group, { id: group.id, name: group.name });
  assert.deepEqual(archivedCopy.blockerIds, [blockerCopy.id]);
  assert.equal(archivedCopy.parentTicketId, blockerCopy.id);
  assert.equal(imported.lanes.find(lane => lane.name === backlog.name)?.isProgressExcludedLane, true);
  assert.equal(archivedCopy.doneTaskCount, 1);
  for (const copy of [archivedCopy, blockerCopy]) {
    const creation = db.listActivity(copy.id).filter(entry => entry.action === "ticket_created");
    assert.equal(creation.length, 1);
    assert.equal(creation[0].details.bodyMarkdown, copy.bodyMarkdown);
    const compact = db.listActivity(copy.id, true).find(entry => entry.id === creation[0].id);
    assert.equal(compact?.details.bodyDetailsDeferred, true);
    assert.equal(compact?.details.bodyMarkdown, undefined);
  }
  const reexport = db.exportBoard(imported.board.id);
  assert.equal(reexport.formatVersion, 6);
  assert.deepEqual(reexport.attachments, payload.attachments);
  assert.equal(reexport.tickets.find(ticket => ticket.id === archivedCopy.id)?.implementationRecords?.[0]?.patch, patch);
  const destination = buildApp({ dbFile: createDbFile() });
  t.after(() => destination.close());
  const transferred = await destination.inject({ method: "POST", url: "/api/boards/import", payload });
  assert.equal(transferred.statusCode, 201, transferred.body);
  assert.deepEqual((await destination.inject(imageUrl)).rawPayload, png);
  const invalid = structuredClone(payload);
  invalid.lanes.find(lane => lane.name === backlog.name)!.isCompletionLane = true;
  const before = db.listBoards();
  assert.throws(() => db.importBoard(invalid), /both a completion lane and excluded/);
  assert.deepEqual(db.listBoards(), before);
});
