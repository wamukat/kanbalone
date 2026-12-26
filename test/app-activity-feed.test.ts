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
};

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

  for (const query of ["limit=0", "limit=101", "boardId=9007199254740992", "updater=%20", "updater=%00",
    "cursor=invalid", "cursor=%2F", "unknown=true"]) {
    assert.equal((await app.inject("/api/activity?" + query)).statusCode, 400, query);
  }
});
