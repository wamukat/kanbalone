import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import type { InjectOptions } from "fastify";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import { createDbFile } from "./app-test-helpers.js";

test("storage failures stay server errors and roll back rows, history and ordering", async t => {
  const file = createDbFile();
  const db = new KanbanDb(file);
  const app = buildApp({ dbFile: file, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(async () => { await app.close(); db.close(); fs.rmSync(path.dirname(file), { recursive: true, force: true }); });
  const board = db.createBoard({ name: "Fixture", laneNames: ["Todo", "Empty"] });
  const peer = db.createBoard({ name: "Peer" });
  const ticket = db.createTicket({ boardId: board.board.id, laneId: board.lanes[0].id, title: "Keep" });
  const tag = db.createTag({ boardId: board.board.id, name: "Tag" });
  const comment = db.addComment({ ticketId: ticket.id, bodyMarkdown: "Keep" });
  const snapshot = () => {
    const tables = db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[];
    return JSON.stringify(tables.map(({ name }) => [name, db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort()]));
  };
  const cases: Array<[string, string, InjectOptions]> = [
    ["boards", "UPDATE", { method: "PATCH", url: `/api/boards/${board.board.id}`, payload: { name: "Changed" } }],
    ["boards", "DELETE", { method: "DELETE", url: `/api/boards/${board.board.id}` }],
    ["lanes", "UPDATE", { method: "PATCH", url: `/api/lanes/${board.lanes[0].id}`, payload: { name: "Changed" } }],
    ["lanes", "DELETE", { method: "DELETE", url: `/api/lanes/${board.lanes[1].id}` }],
    ["tags", "INSERT", { method: "POST", url: `/api/boards/${board.board.id}/tags`, payload: { name: "New" } }],
    ["tags", "UPDATE", { method: "PATCH", url: `/api/tags/${tag.id}`, payload: { name: "Changed" } }],
    ["tags", "DELETE", { method: "DELETE", url: `/api/tags/${tag.id}` }],
    ["activity_logs", "INSERT", { method: "POST", url: `/api/tickets/${ticket.id}/comments`, payload: { bodyMarkdown: "New" } }],
    ["activity_logs", "INSERT", { method: "PATCH", url: `/api/comments/${comment.id}`, payload: { bodyMarkdown: "Changed" } }],
    ["activity_logs", "INSERT", { method: "DELETE", url: `/api/comments/${comment.id}` }],
    ["activity_logs", "INSERT", { method: "PATCH", url: `/api/tickets/${ticket.id}/archive`, payload: { isArchived: true, expectedArchiveVersion: ticket.archiveVersion, expectedBoardId: board.board.id } }],
    ["boards", "UPDATE", { method: "POST", url: "/api/boards/reorder", payload: { boardIds: [peer.board.id, board.board.id] } }],
    ["lanes", "UPDATE", { method: "POST", url: `/api/boards/${board.board.id}/lanes/reorder`, payload: { laneIds: board.lanes.map(lane => lane.id).reverse() } }],
  ];
  for (const [table, event, request] of cases) {
    // A storage exception with a domain-looking message must not become 404.
    const when = typeof request.url === "string" && request.url.endsWith("/reorder") ? ` WHEN OLD.id = ${table === "boards" ? board.board.id : board.lanes[0].id}` : "";
    db.sqlite.exec(`CREATE TRIGGER injected_failure BEFORE ${event} ON ${table}${when} BEGIN SELECT RAISE(ABORT, 'Lane not found'); END`);
    const before = snapshot();
    const response = await app.inject(request);
    assert.equal(response.statusCode, 500, `${request.method} ${request.url}: ${response.body}`);
    assert.deepEqual(response.json(), { error: "internal server error" }, "storage details must stay out of the response");
    assert.equal(snapshot(), before, `${request.method} ${request.url} must roll back all stored rows`);
    db.sqlite.exec("DROP TRIGGER injected_failure");
  }
  for (const request of [
    { method: "POST", url: `/api/boards/${board.board.id}/tags`, payload: { name: tag.name } },
    { method: "PATCH", url: `/api/tags/${db.createTag({ boardId: board.board.id, name: "Other" }).id}`, payload: { name: tag.name } },
  ] as InjectOptions[]) {
    const before = snapshot();
    const response = await app.inject(request);
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(response.json().code, "TAG_NAME_EXISTS");
    assert.equal(snapshot(), before);
  }
  const missing = await app.inject({ method: "PATCH", url: "/api/comments/999999", payload: { bodyMarkdown: "Missing" } });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().code, "COMMENT_NOT_FOUND");
  const invalidOrder = await app.inject({ method: "POST", url: "/api/boards/reorder", payload: { boardIds: [board.board.id] } });
  assert.equal(invalidOrder.statusCode, 400);
  assert.equal(invalidOrder.json().code, "INVALID_BOARD_ORDER");
  const saved = await app.inject({ method: "PATCH", url: `/api/comments/${comment.id}`, payload: { bodyMarkdown: "Saved" } });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal((await app.inject(`/api/comments/${comment.id}`)).json().bodyMarkdown, "Saved");
  db.upsertCommentRemoteSync({ commentId: comment.id, status: "pushing" });
  const beforeReadOnly = snapshot();
  for (const method of ["PATCH", "DELETE"] as const) {
    const refused = await app.inject({ method, url: `/api/comments/${comment.id}`, ...(method === "PATCH" ? { payload: { bodyMarkdown: "Must not save" } } : {}) });
    assert.equal(refused.statusCode, 400, refused.body);
    assert.equal(refused.json().code, "COMMENT_READ_ONLY");
    assert.equal(snapshot(), beforeReadOnly);
  }
});
