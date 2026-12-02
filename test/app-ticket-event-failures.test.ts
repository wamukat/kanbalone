import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import { createDbFile } from "./app-test-helpers.js";

test("event creation rolls back insertion, board updates and sequences when later work fails", async t => {
  const file = createDbFile();
  const db = new KanbanDb(file);
  let app = buildApp({ dbFile: file });
  t.after(async () => { await app.close(); db.close(); rmSync(dirname(file), { recursive: true, force: true }); });
  const board = db.createBoard({ name: "Synthetic events", laneNames: ["Todo"] });
  const ticket = db.createTicket({ boardId: board.board.id, laneId: board.lanes[0].id, title: "Synthetic" });
  const url = `/api/tickets/${ticket.id}/events`;
  const payload = { source: "evaluation", kind: "check", title: "Preserved event", data: { run: 1 } };
  const existing = await app.inject({ method: "POST", url, payload });
  assert.equal(existing.statusCode, 201);
  const snapshot = () => db.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()
    .map(row => (row as { name: string }).name)
    .map(name => [name, db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort()]);
  const before = snapshot();
  assert.ok(before.some(([name]) => name === "sqlite_sequence"));
  const faults = [
    "BEFORE UPDATE ON boards BEGIN SELECT RAISE(ABORT, 'private event storage fault'); END",
    "AFTER INSERT ON ticket_events BEGIN DELETE FROM ticket_events WHERE id = NEW.id; END",
    "BEFORE INSERT ON ticket_events BEGIN SELECT RAISE(IGNORE); END",
    "BEFORE UPDATE ON boards BEGIN SELECT RAISE(IGNORE); END",
  ];
  for (const fault of faults) {
    db.sqlite.exec(`CREATE TRIGGER injected_fault ${fault}`);
    try {
      const failed = await app.inject({ method: "POST", url, payload });
      assert.equal(failed.statusCode, 500, fault);
      assert.deepEqual(failed.json(), { error: "internal server error" });
      assert.deepEqual(snapshot(), before, fault);
    } finally { db.sqlite.exec("DROP TRIGGER injected_fault"); }
  }

  const originalPrepare = Database.prototype.prepare;
  let observedInsertedRow = false;
  const mocked = t.mock.method(Database.prototype, "prepare", function (this: Database.Database, sql: string) {
    if (sql === "SELECT * FROM ticket_events WHERE id = ?") {
      const statement = originalPrepare.call(this, "SELECT count(*) AS count FROM ticket_events") as Database.Statement<[], { count: number }>;
      const count = statement.get();
      observedInsertedRow = count?.count === 2;
      throw Object.assign(new Error("Ticket not found"), { statusCode: 404, code: "PRIVATE_READ_FAILURE" });
    }
    return originalPrepare.call(this, sql);
  });
  try {
    const failed = await app.inject({ method: "POST", url, payload });
    assert.equal(failed.statusCode, 500);
    assert.deepEqual(failed.json(), { error: "internal server error" });
    assert.equal(observedInsertedRow, true, "readback fails after the event was inserted");
  } finally { mocked.mock.restore(); }
  assert.deepEqual(snapshot(), before);
  await app.close();
  app = buildApp({ dbFile: file });
  assert.deepEqual(snapshot(), before);
  assert.deepEqual((await app.inject(url)).json().events, [existing.json()]);
  const next = await app.inject({ method: "POST", url, payload });
  assert.equal(next.statusCode, 201);
  assert.equal(next.json().id, existing.json().id + 1);
  assert.equal((await app.inject(url)).json().events.length, 2, "repeated successful requests remain distinct events");
  t.diagnostic(`${faults.length + 1} write/readback failures; ${before.length} tables including sqlite_sequence unchanged after reopen`);
});

test("events and activity distinguish unavailable storage from absent tickets and retain deleted-ticket history", async t => {
  const file = createDbFile();
  const db = new KanbanDb(file);
  const app = buildApp({ dbFile: file });
  t.after(async () => { await app.close(); db.close(); rmSync(dirname(file), { recursive: true, force: true }); });
  const board = db.createBoard({ name: "Synthetic reads", laneNames: ["Todo"] });
  const ticket = db.createTicket({ boardId: board.board.id, laneId: board.lanes[0].id, title: "Synthetic" });
  for (const [table, route] of [["ticket_events", "events"], ["activity_logs", "activity"]]) {
    db.sqlite.exec(`ALTER TABLE ${table} RENAME TO ${table}_evaluation`);
    try {
      const failed = await app.inject(`/api/tickets/${ticket.id}/${route}`);
      assert.equal(failed.statusCode, 500);
      assert.deepEqual(failed.json(), { error: "internal server error" });
    } finally { db.sqlite.exec(`ALTER TABLE ${table}_evaluation RENAME TO ${table}`); }
    const missing = await app.inject(`/api/tickets/999999/${route}`);
    assert.equal(missing.statusCode, 404);
    assert.deepEqual(missing.json(), { error: "ticket not found" });
  }
  const missingWrite = await app.inject({ method: "POST", url: "/api/tickets/999999/events", payload: { source: "evaluation", kind: "check", title: "Missing" } });
  assert.equal(missingWrite.statusCode, 404);
  assert.deepEqual(missingWrite.json(), { error: "ticket not found" });
  db.deleteTicket(ticket.id);
  for (const suffix of ["", "?compact=true", "?after=0&through=9007199254740991"]) {
    const history = await app.inject(`/api/tickets/${ticket.id}/activity${suffix}`);
    assert.equal(history.statusCode, 200);
    assert.ok(history.json().activity.some((entry: { action: string }) => entry.action === "ticket_deleted"));
  }
  assert.equal((await app.inject(`/api/tickets/${ticket.id}/events`)).statusCode, 404);
});
