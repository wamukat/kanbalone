import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";

import { buildApp } from "../src/app.js";
import type { ActivityLogView, BoardDetailView, TicketView } from "../src/types.js";
import { createDbFile } from "./app-test-helpers.js";

type ActivityPage = {
  activity: Array<ActivityLogView & { boardName: string; ticketTitle: string | null }>;
  updaters: string[];
  nextCursor: string | null;
  nextAfterId?: number | null;
  activityThrough?: number;
};

test("activity snapshots and bounded update ranges include backdated operations without paging them twice", async t => {
  const dbFile = createDbFile();
  const app = buildApp({ dbFile, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => {
    await app.close();
    fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
  });
  const { board, lanes } = (await app.inject({
    method: "POST", url: "/api/boards", payload: { name: "Updates", laneNames: ["Review"] },
  })).json<BoardDetailView>();
  const { id } = (await app.inject({
    method: "POST", url: `/api/boards/${board.id}/tickets`, payload: { laneId: lanes[0].id, title: "Updates" },
  })).json<TicketView>();
  const commentsUrl = `/api/tickets/${id}/comments`;
  async function addComment(bodyMarkdown: string, updater = "Codex") {
    assert.equal((await app.inject({ method: "POST", url: commentsUrl, payload: { bodyMarkdown, updater } })).statusCode, 201);
  }
  async function read(query: string) {
    const response = await app.inject(`/api/activity?boardId=${board.id}&${query}`);
    assert.equal(response.statusCode, 200, response.body);
    return response.json<ActivityPage>();
  }
  await addComment("Initial");
  assert.deepEqual(Object.keys(await read("limit=1")).sort(), ["activity", "nextCursor", "updaters"]);
  const initial = await read("limit=1&snapshot=true");
  assert.ok(initial.nextCursor);
  assert.equal(initial.activityThrough, initial.activity[0].id);
  await addComment("Backdated");
  const db = new Database(dbFile);
  try {
    db.prepare("UPDATE activity_logs SET created_at = ? WHERE id > ?").run("2000-01-01T00:00:00.000Z", initial.activityThrough);
  } finally {
    db.close();
  }
  await addComment("Skipped operator", "Updater B");
  await addComment("Second matching");
  const delta = await read(`kind=comment&updater=Codex&limit=1&afterId=${initial.activityThrough}`);
  assert.deepEqual(delta.activity.map(entry => [entry.createdAt, entry.details.bodyExcerpt]), [["2000-01-01T00:00:00.000Z", "Backdated"]]);
  assert.equal(delta.nextAfterId, delta.activity[0].id);
  assert.equal(delta.nextCursor, null);

  await addComment("After the delta snapshot");
  const next = await read(`kind=comment&updater=Codex&afterId=${delta.nextAfterId}&throughId=${delta.activityThrough}`);
  assert.deepEqual(next.activity.map(entry => entry.details.bodyExcerpt), ["Second matching"]);
  assert.equal(next.nextAfterId, null);
  assert.equal(next.activityThrough, delta.activityThrough);
  const following = await read(`afterId=${next.activityThrough}`);
  assert.deepEqual(following.activity.map(entry => entry.details.bodyExcerpt), ["After the delta snapshot"]);
  const older = await read(`cursor=${initial.nextCursor}&throughId=${initial.activityThrough}`);
  assert.deepEqual(older.activity.map(entry => entry.action), ["ticket_created"]);
  assert.equal(older.nextCursor, null);
  assert.equal((await app.inject(`/api/activity?afterId=0&cursor=${initial.nextCursor}`)).statusCode, 400);
  assert.equal((await app.inject("/api/activity?afterId=5&throughId=4")).statusCode, 400);
});

test("activity HTML is opt-in, bounded in the feed and derived from the stored Markdown", async t => {
  const dbFile = createDbFile();
  const app = buildApp({ dbFile, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => {
    await app.close();
    fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
  });
  const { board, lanes } = (await app.inject({
    method: "POST", url: "/api/boards", payload: { name: "Markdown", laneNames: ["Review"] },
  })).json<BoardDetailView>();
  const markdown = "## Original heading\n\n- **Step**\n- [x] Done\n\n![Chart](/chart.png)\n\n" +
    "https://example.invalid/" + "x".repeat(300) + "\n\n<em>Raw HTML</em>";
  const { id } = (await app.inject({
    method: "POST", url: `/api/boards/${board.id}/tickets`,
    payload: { laneId: lanes[0].id, title: "Recorded Markdown", bodyMarkdown: markdown },
  })).json<TicketView>();
  const plainPage = await app.inject("/api/activity");
  assert.equal(plainPage.statusCode, 200);
  assert.equal(plainPage.json().activity[0].textHtml, undefined);
  const htmlPage = await app.inject("/api/activity?includeHtml=true");
  assert.equal(htmlPage.statusCode, 200);
  const [entry] = htmlPage.json().activity;
  assert.match(entry.textHtml.excerpt, /Original heading/);
  assert.match(entry.textHtml.excerpt, /<strong>Step<\/strong>/);
  assert.doesNotMatch(entry.textHtml.excerpt, /##|<a |<img|kanbalone-/);
  assert.equal(entry.textHtml.excerptExpandable, true);
  assert.deepEqual(entry.details, plainPage.json().activity[0].details);

  const detailPath = `/api/tickets/${id}/activity/${entry.id}`;
  const plainDetail = await app.inject(detailPath);
  assert.equal(plainDetail.json().textHtml, undefined);
  const detail = await app.inject(detailPath + "?includeHtml=true");
  assert.equal(detail.statusCode, 200);
  const recorded = detail.json().textHtml.recorded;
  assert.match(recorded, /<h2>Original heading<\/h2>/);
  assert.match(recorded, /<ul>/);
  assert.match(recorded, /<img src="\/chart.png"/);
  assert.match(recorded, /&lt;em&gt;Raw HTML&lt;\/em&gt;/);
  assert.match(recorded, /href="https:\/\/example\.invalid\/x+"/);
  assert.doesNotMatch(recorded, /<input|data-task-offset|kanbalone-/);
  assert.deepEqual(detail.json().details, plainDetail.json().details);
  assert.equal(detail.json().details.bodyMarkdown, markdown);

  // A literal ellipsis or exactly 160 characters need not mean truncation.
  for (const bodyMarkdown of ["[Guide](/tickets/2)…", "[Guide](/tickets/2)".padEnd(160, ".")]) {
    const task = await app.inject({ method: "POST", url: `/api/tickets/${id}/tasks`, payload: { bodyMarkdown } });
    assert.equal(task.statusCode, 201);
    const page = await app.inject("/api/activity?includeHtml=true&kind=task");
    assert.match(page.json().activity[0].textHtml.excerpt, /href="\/tickets\/2"/);
  }
});

test("activity spans recorded boards and filters by exact updater while keeping retained history", async t => {
  const dbFile = createDbFile();
  const app = buildApp({ dbFile, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => {
    await app.close();
    fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
  });
  async function makeBoard(name: string) {
    const response = await app.inject({ method: "POST", url: "/api/boards", payload: { name, laneNames: ["todo"] } });
    assert.equal(response.statusCode, 201);
    return response.json<BoardDetailView>();
  }
  const source = await makeBoard("Source");
  const target = await makeBoard("Destination");
  const newTicket = await app.inject({
    method: "POST",
    url: `/api/boards/${source.board.id}/tickets`,
    payload: { laneId: source.lanes[0].id, title: "Moving ticket", updater: "Codex" },
  });
  assert.equal(newTicket.statusCode, 201);
  const { id } = newTicket.json<TicketView>();
  const ticketUrl = `/api/tickets/${id}`;

  const markdown = "Long Markdown ".repeat(2_000);
  const edit = await app.inject({ method: "PATCH", url: ticketUrl, payload: { bodyMarkdown: markdown, updater: " Codex " } });
  assert.equal(edit.statusCode, 200);
  const move = await app.inject({ method: "POST", url: ticketUrl + "/move",
    payload: { boardId: target.board.id, laneId: target.lanes[0].id },
  });
  assert.equal(move.statusCode, 200);
  const removed = await app.inject({ method: "DELETE", url: ticketUrl, payload: { updater: "Reviewer" } });
  assert.equal(removed.statusCode, 204);

  async function read(query = "") {
    const response = await app.inject("/api/activity" + query);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    return response.json<ActivityPage>();
  }
  const page = await read();
  assert.deepEqual(page.updaters, [" Codex ", "API", "Codex", "Reviewer"]);
  assert.deepEqual(page.activity.map(row => row.action), [
    "ticket_deleted", "ticket_moved_board", "ticket_updated", "ticket_created",
  ]);
  assert.equal(page.nextCursor, null);
  assert.ok(page.activity.every(row => row.ticketId === null && row.subjectTicketId === id && row.ticketTitle === "Moving ticket"));
  assert.deepEqual(page.activity.map(row => row.boardName), ["Destination", "Destination", "Source", "Source"]);
  assert.equal(page.activity[2].details.bodyDetailsDeferred, true);
  assert.equal(JSON.stringify(page.activity[2]).includes(markdown), false);
  const full = (await app.inject(ticketUrl + "/activity/" + page.activity[2].id)).json<ActivityLogView>();
  assert.ok(JSON.stringify(full).includes(markdown));

  const sourceAndActor = await read(`?boardId=${source.board.id}&updater=Codex`);
  assert.deepEqual(sourceAndActor.activity.map(row => row.action), ["ticket_created"]);
  assert.deepEqual(sourceAndActor.updaters, page.updaters);
  assert.deepEqual((await read(`?boardId=${source.board.id}&updater=%20Codex%20`)).activity.map(row => row.action), ["ticket_updated"]);
  assert.deepEqual((await read(`?boardId=${target.board.id}&updater=Codex`)).activity, []);
  assert.deepEqual((await read("?updater=codex")).activity, []);
  assert.deepEqual((await read("?boardId=99999")).activity, []);

  const shell = await app.inject(`/activity?boardId=${source.board.id}`);
  assert.equal(shell.statusCode, 200);
  assert.match(shell.headers["content-type"]!, /^text\/html/);
});

test("activity uses an exclusive timestamp and ID cursor across ties and newer inserts", async t => {
  const dbFile = createDbFile();
  const app = buildApp({ dbFile, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => {
    await app.close();
    fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
  });
  const { board, lanes } = (await app.inject({
    method: "POST", url: "/api/boards", payload: { name: "Cursor fixtures", laneNames: ["todo"] },
  })).json<BoardDetailView>();
  const url = `/api/boards/${board.id}/tickets`;
  for (const title of ["First", "Second", "Backdated"]) {
    const response = await app.inject({ method: "POST", url, payload: { laneId: lanes[0].id, title } });
    assert.equal(response.statusCode, 201);
  }
  const sql = new Database(dbFile);
  try {
    sql.prepare("UPDATE activity_logs SET created_at = ?, updater = NULL WHERE id = 1").run("2020-01-02T00:00:00.000Z");
    sql.prepare("UPDATE activity_logs SET created_at = ? WHERE id = 2").run("2020-01-02T00:00:00.000Z");
    sql.prepare("UPDATE activity_logs SET created_at = ? WHERE id = 3").run("2020-01-01T00:00:00.000Z");
  } finally {
    sql.close();
  }
  const initial = (await app.inject("/api/activity?limit=1")).json<ActivityPage>();
  assert.equal(initial.activity[0].ticketTitle, "Second");
  assert.ok(initial.nextCursor);
  const inserted = await app.inject({ method: "POST", url, payload: { laneId: lanes[0].id, title: "Newest" } });
  assert.equal(inserted.statusCode, 201);
  const continued = (await app.inject("/api/activity?limit=2&cursor=" + initial.nextCursor)).json<ActivityPage>();
  assert.deepEqual(continued.activity.map(row => [row.ticketTitle, row.updater]), [["First", null], ["Backdated", "API"]]);
  assert.deepEqual(continued.updaters, ["API"]);
  assert.equal(continued.nextCursor, null);
  assert.equal((await app.inject("/api/activity")).json<ActivityPage>().activity[0].ticketTitle, "Newest");

  for (const query of ["limit=0", "limit=101", "boardId=9007199254740992", "updater=%20", "updater=%00", "kind=unknown",
    "cursor=invalid", "cursor=%2F", "unknown=true"]) {
    assert.equal((await app.inject("/api/activity?" + query)).statusCode, 400, query);
  }
});

test("activity filters operation types before paging and includes only bounded inline Task changes", async t => {
  const dbFile = createDbFile();
  const app = buildApp({ dbFile, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => {
    await app.close();
    fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
  });
  const { board, lanes } = (await app.inject({
    method: "POST", url: "/api/boards", payload: { name: "Operation types", laneNames: ["Todo"] },
  })).json<BoardDetailView>();
  const ticket = (await app.inject({
    method: "POST", url: `/api/boards/${board.id}/tickets`, payload: { laneId: lanes[0].id, title: "Changes", updater: "Codex" },
  })).json<TicketView>();
  const url = `/api/tickets/${ticket.id}`;
  const initial = "初回の確認";
  const revised = "実機で確認";
  const long = "確認する項目 ".repeat(400);
  const task = await app.inject({ method: "POST", url: url + "/tasks", payload: { bodyMarkdown: initial, updater: "Codex" } });
  assert.equal(task.statusCode, 201);
  const taskUrl = url + "/tasks/" + task.json().number;
  const comment = await app.inject({
    method: "POST", url: url + "/comments", payload: { bodyMarkdown: "Comment between Task operations", updater: "Codex" },
  });
  assert.equal(comment.statusCode, 201);
  for (const [expectedRevision, bodyMarkdown] of [[1, revised], [2, long]] as const) {
    const saved = await app.inject({ method: "PATCH", url: taskUrl, payload: { expectedRevision, bodyMarkdown, updater: "Codex" } });
    assert.equal(saved.statusCode, 200);
  }
  const group = await app.inject({ method: "POST", url: `/api/boards/${board.id}/groups`, payload: { name: "Release" } });
  assert.equal(group.statusCode, 201);
  const membership = { ticketIds: [ticket.id], groupId: group.json().id, updater: "Codex" };
  const membershipUrl = `/api/boards/${board.id}/group-memberships`;
  const plan = await app.inject({ method: "POST", url: membershipUrl + "/preview", payload: {
    ticketIds: membership.ticketIds, groupId: membership.groupId,
  } });
  assert.equal(plan.statusCode, 200);
  assert.equal((await app.inject({
    method: "PATCH", url: membershipUrl, payload: { ...membership, expectedToken: plan.json().expectedToken },
  })).statusCode, 200);

  async function read(filters: string) {
    const page = await app.inject(`/api/activity?boardId=${board.id}&updater=Codex&${filters}`);
    assert.equal(page.statusCode, 200);
    return page.json<ActivityPage>();
  }
  const page = await read("kind=task&limit=1");
  const [longUpdate] = page.activity;
  assert.equal(longUpdate.action, "task_updated");
  assert.equal(longUpdate.details.bodyDetailsDeferred, true);
  assert.equal(longUpdate.details.taskTextChange, undefined);
  assert.equal(JSON.stringify(longUpdate).includes(long), false);
  const full = await app.inject(url + "/activity/" + longUpdate.id);
  assert.equal(full.json<ActivityLogView>().details.newBodyMarkdown, long);
  assert.ok(page.nextCursor);
  const older = await read("kind=task&limit=2&cursor=" + page.nextCursor);
  assert.deepEqual(older.activity.map(row => row.action), ["task_updated", "task_created"]);
  assert.equal(older.nextCursor, null);
  assert.deepEqual(older.activity[0].details.taskTextChange, { before: initial, after: revised });
  assert.equal(older.activity[0].details.oldBodyMarkdown, undefined);
  assert.equal(older.activity[0].details.newBodyMarkdown, undefined);
  for (const [kind, action] of [["group", "ticket_group_changed"], ["ticket", "ticket_created"], ["comment", "comment_added"]]) {
    assert.deepEqual((await read("kind=" + kind)).activity.map(row => row.action), [action]);
  }
  // Simulate a remote delivery failure without contacting a provider.
  const sqlite = new Database(dbFile);
  try {
    sqlite.prepare(`INSERT INTO activity_logs (board_id, ticket_id, subject_ticket_id, updater, action, message, created_at)
      VALUES (?, ?, ?, 'Codex', 'remote_comment_push_failed', 'Remote comment push failed', ?)`)
      .run(board.id, ticket.id, ticket.id, new Date().toISOString());
  } finally {
    sqlite.close();
  }
  assert.deepEqual((await read("kind=comment")).activity.map(row => row.action), ["remote_comment_push_failed", "comment_added"]);
  assert.deepEqual((await read("kind=ticket")).activity.map(row => row.action), ["ticket_created"]);
});

test("ticket creation retains the initial Markdown without returning it in compact feeds", async t => {
  const dbFile = createDbFile();
  const app = buildApp({ dbFile, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => {
    await app.close();
    fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
  });
  const boardResponse = await app.inject({
    method: "POST", url: "/api/boards", payload: { name: "Creation fixtures", laneNames: ["Todo"] },
  });
  assert.equal(boardResponse.statusCode, 201);
  const { board, lanes } = boardResponse.json<BoardDetailView>();
  const create = async (title: string, bodyMarkdown: string) => {
    const result = await app.inject({
      method: "POST", url: `/api/boards/${board.id}/tickets`, payload: { laneId: lanes[0].id, title, bodyMarkdown },
    });
    assert.equal(result.statusCode, 201);
    return result.json<TicketView>().id;
  };
  const original = "  **Initial**\n\n" + "長".repeat(4_000) + "\nInitial ending.  ";
  const id = await create("Recorded body", original);
  const blank = await create("No body", " \n ");
  const legacy = await create("Older body", "A body on the ticket");
  const sqlite = new Database(dbFile);
  try {
    sqlite.prepare(`
      UPDATE activity_logs SET details_json = json_remove(details_json, '$.bodyMarkdown', '$.bodyExcerpt', '$.bodyExcerptShortened')
      WHERE subject_ticket_id = ? AND action = 'ticket_created'
    `).run(legacy);
  } finally {
    sqlite.close();
  }
  const ticket = `/api/tickets/${id}`;
  assert.equal((await app.inject({ method: "PATCH", url: ticket, payload: { bodyMarkdown: "Edited later." } })).statusCode, 200);
  assert.equal((await app.inject({ method: "DELETE", url: ticket })).statusCode, 204);

  const read = async (url: string) => {
    const result = await app.inject(url);
    assert.equal(result.statusCode, 200);
    return result.json<ActivityPage>().activity;
  };
  const global = await read("/api/activity");
  const creation = (activity: ActivityLogView[], ticketId: number) => activity.find(entry =>
    entry.action === "ticket_created" && entry.subjectTicketId === ticketId);
  const globalCreation = creation(global, id);
  assert.ok(globalCreation);
  const ticketCreation = creation(await read(ticket + "/activity?compact=true"), id);
  assert.ok(ticketCreation);
  assert.deepEqual(ticketCreation.details, globalCreation.details);
  assert.equal(globalCreation.details.bodyDetailsDeferred, true);
  assert.equal(globalCreation.details.bodyExcerptShortened, true);
  assert.equal(globalCreation.details.bodyExcerpt, "**Initial** " + "長".repeat(147) + "…");
  assert.equal(globalCreation.details.title, "Recorded body");
  assert.equal(globalCreation.details.changeVersion, 1);
  assert.equal(globalCreation.details.bodyMarkdown, undefined);
  assert.doesNotMatch(JSON.stringify(globalCreation.details), /Initial ending\./);
  for (const other of [blank, legacy]) {
    const details = creation(global, other)?.details;
    assert.ok(details);
    for (const key of ["bodyMarkdown", "bodyExcerpt", "bodyDetailsDeferred"]) assert.equal(Object.hasOwn(details, key), false);
  }

  const retained = await app.inject(ticket + "/activity/" + globalCreation.id);
  assert.equal(retained.statusCode, 200);
  assert.equal(retained.json<ActivityLogView>().details.bodyMarkdown, original);
  assert.equal(retained.json<ActivityLogView>().ticketId, null);
});
