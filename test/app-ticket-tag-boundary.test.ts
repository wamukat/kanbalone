import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import { OperationError } from "../src/db-modules/operation-error.js";
import { createDbFile } from "./app-test-helpers.js";

test("ticket tag selections enforce board scope atomically while legacy links remain repairable", async t => {
  const file = createDbFile();
  const openApp = () => buildApp({ dbFile: file, remoteAdapters: {} });
  let app = openApp();
  let db = new KanbanDb(file);
  t.after(async () => {
    await app.close();
    db.close();
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });
  const request = async (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, status: number, payload?: object) => {
    const result = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
    assert.equal(result.statusCode, status, `${method} ${url}: ${result.body}`);
    return status === 204 ? undefined : result.json();
  };
  const makeBoard = (name: string) => request("POST", "/api/boards", 201, { name, laneNames: ["Todo"] });
  const own = await makeBoard("Local");
  const other = await makeBoard("Other");
  const tag = await request("POST", `/api/boards/${own.board.id}/tags`, 201, { name: "Release" });
  const foreign = await request("POST", `/api/boards/${other.board.id}/tags`, 201, { name: "Foreign" });
  const targetMatch = await request("POST", `/api/boards/${other.board.id}/tags`, 201, { name: "Release" });
  const collection = `/api/boards/${own.board.id}/tickets`;
  const input = { boardId: own.board.id, laneId: own.lanes[0].id, title: "Candidate" };
  const ticket = await request("POST", collection, 201, { laneId: input.laneId, title: input.title, tagIds: [tag.id, tag.id] });
  const parent = await request("POST", collection, 201, { laneId: input.laneId, title: "Parent" });
  const url = `/api/tickets/${ticket.id}`;
  const reasons = () => request("GET", `${url}/tag-reasons`, 200);
  await request("POST", `${url}/tags/${tag.id}`, 200, { reason: "Keep local reason" });

  const snapshot = () => {
    const tables = db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[];
    return tables.map(({ name }) => [name, db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort()]);
  };
  const mismatch = (error: unknown) => error instanceof OperationError
    && error.statusCode === 400 && error.code === "TAG_BOARD_MISMATCH";
  const before = snapshot();
  for (const id of [foreign.id, 999_999]) {
    const invalid = { tagIds: [tag.id, id], newTagNames: ["Would create"], bodyMarkdown: "Would update" };
    const create = { laneId: input.laneId, title: input.title, ...invalid };
    for (const [method, endpoint, payload] of [
      ["POST", collection, create],
      ["POST", `${collection}/preview`, create],
      ["PATCH", url, invalid],
      ["POST", `${url}/change-preview`, invalid],
    ] as const) {
      assert.equal((await request(method, endpoint, 400, payload)).code, "TAG_BOARD_MISMATCH");
      assert.deepEqual(snapshot(), before);
    }
    assert.throws(() => db.createTicket({ ...input, ...invalid }), mismatch);
    assert.throws(() => db.previewTicketCreate({ ...input, ...invalid }), mismatch);
    assert.throws(() => db.updateTicket(ticket.id, invalid), mismatch);
    assert.throws(() => db.previewTicketChange(ticket.id, invalid), mismatch);
    assert.deepEqual(snapshot(), before);
  }

  const gone = await request("POST", `/api/boards/${own.board.id}/tags`, 201, { name: "Disappears after preview" });
  const preview = await request("POST", `${url}/change-preview`, 200, { tagIds: [gone.id] });
  await request("DELETE", `/api/tags/${gone.id}`, 204);
  const afterDelete = snapshot();
  assert.equal((await request("PATCH", url, 400, { tagIds: [gone.id], expectedToken: preview.expectedToken })).code, "TAG_BOARD_MISMATCH");
  assert.deepEqual(snapshot(), afterDelete);

  // Seed data a previous release could store, including reason metadata.
  db.sqlite.prepare("INSERT INTO ticket_tags (ticket_id, tag_id) VALUES (?, ?)").run(ticket.id, foreign.id);
  db.sqlite.prepare("INSERT INTO ticket_tag_reasons (ticket_id, tag_id, reason, updated_at) VALUES (?, ?, ?, ?)")
    .run(ticket.id, foreign.id, "Existing foreign reason", ticket.updatedAt);
  const legacyReasons = await reasons();
  assert.deepEqual((await request("GET", url, 200)).tags.map((item: { boardId: number }) => item.boardId).sort(), [own.board.id, other.board.id]);
  const legacyUpdate = { bodyMarkdown: "Keep legacy membership on content save", newTagNames: [] };
  await request("POST", `${url}/change-preview`, 200, legacyUpdate);
  await request("PATCH", url, 200, legacyUpdate);
  assert.deepEqual(await reasons(), legacyReasons);
  const legacyState = snapshot();
  for (const [method, endpoint] of [["PATCH", url], ["POST", `${url}/change-preview`]] as const) {
    assert.equal((await request(method, endpoint, 400, { newTagNames: ["No implicit repair"] })).code, "TAG_BOARD_MISMATCH");
    assert.deepEqual(snapshot(), legacyState);
  }

  const late = { parentTicketId: parent.id, tagIds: [tag.id], newTagNames: ["Roll back draft"] };
  db.sqlite.exec(`
    CREATE TRIGGER fail_ticket_tag_write BEFORE INSERT ON activity_logs
    WHEN NEW.action IN ('ticket_created', 'ticket_updated')
    BEGIN SELECT RAISE(ABORT, 'late injected failure'); END;
  `);
  assert.throws(() => db.createTicket({ ...input, ...late }), /late injected failure/);
  assert.throws(() => db.updateTicket(ticket.id, { ...late, title: "Changed title" }), /late injected failure/);
  assert.deepEqual(snapshot(), legacyState);
  db.sqlite.exec("DROP TRIGGER fail_ticket_tag_write");

  await app.close();
  db.close();
  app = openApp();
  db = new KanbanDb(file);
  assert.deepEqual(await reasons(), legacyReasons);
  const exported = await request("GET", `/api/boards/${own.board.id}/export`, 200);
  assert.deepEqual(exported.tags.map((item: { id: number }) => item.id), [tag.id]);
  assert.ok(exported.tickets.find((item: { id: number }) => item.id === ticket.id).tags.some((item: { id: number }) => item.id === foreign.id));
  const imported = await request("POST", "/api/boards/import", 201, exported);
  const importedTicket = imported.tickets.find((item: { title: string }) => item.title === ticket.title);
  assert.equal(importedTicket.tags.length, 1);
  assert.equal(importedTicket.tags[0].name, tag.name);
  assert.equal(importedTicket.tags[0].boardId, imported.board.id);
  assert.deepEqual(await reasons(), legacyReasons);
  await request("PATCH", url, 200, { tagIds: [tag.id] });
  assert.deepEqual((await reasons()).tags, legacyReasons.tags.filter((entry: { tag: { id: number } }) => entry.tag.id === tag.id));
  db.sqlite.prepare("INSERT INTO ticket_tags (ticket_id, tag_id) VALUES (?, ?)").run(ticket.id, foreign.id);
  await request("PATCH", url, 200, { tagIds: [] });
  assert.deepEqual(await reasons(), { tags: [] });
  await request("PATCH", url, 200, { tagIds: [tag.id] });
  const moved = await request("POST", `${url}/move`, 200, { boardId: other.board.id, laneId: other.lanes[0].id });
  assert.deepEqual(moved.tags.map((item: { id: number }) => item.id), [targetMatch.id]);
});
