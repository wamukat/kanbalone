import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import test, { type TestContext } from "node:test";
import type { HTTPMethods, InjectOptions } from "fastify";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import type { TicketTask, TicketTaskCounts } from "../src/types.js";
import { createDbFile } from "./app-test-helpers.js";

type TaskList = TicketTaskCounts & { tasks: TicketTask[] };
type Problem = { code?: string; error: string };

function fixture(t: TestContext) {
  const file = createDbFile();
  const db = new KanbanDb(file);
  const open = () => buildApp({ dbFile: file, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  let app = open();
  t.after(async () => {
    try {
      await app.close();
    } finally {
      db.close();
      rmSync(dirname(file), { recursive: true, force: true });
    }
  });
  const { board, lanes } = db.createBoard({ name: "Task boundaries", laneNames: ["Todo"] });
  const ticket = db.createTicket({ boardId: board.id, laneId: lanes[0].id, title: "Task boundary fixture" });
  const collection = `/api/tickets/${ticket.id}/tasks`;

  const request = async (method: HTTPMethods, url: string, expected: number, payload?: object, headers?: InjectOptions["headers"]) => {
    const response = await app.inject({ method, url, payload, headers });
    assert.equal(response.statusCode, expected, `${method} ${url}: ${response.body}`);
    return response;
  };
  const snapshot = () => {
    const tables = db.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
      .all() as { name: string }[];
    assert.ok(tables.some(({ name }) => name === "sqlite_sequence"));
    return tables.map(({ name }) => [
      name,
      db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort(),
    ]);
  };
  const create = async (bodyMarkdown = "Task fixture") =>
    (await request("POST", collection, 201, { bodyMarkdown })).json<TicketTask>();
  const writes = (task: TicketTask) => [
    ["POST", collection, { bodyMarkdown: "Another Task" }],
    ["PATCH", `${collection}/${task.number}`, { expectedRevision: task.revision, done: true }],
    ["DELETE", `${collection}/${task.number}`, { expectedRevision: task.revision }],
  ] as const;

  return {
    sqlite: db.sqlite, ticketId: ticket.id, collection, request, snapshot, create, writes,
    reopen: async () => { await app.close(); app = open(); },
  };
}

test("Task writes reject a foreign Origin and Task GET and HEAD preserve stored rows", async t => {
  const f = fixture(t);
  const task = await f.create();
  const item = `${f.collection}/${task.number}`;
  const origin = { host: "localhost:3000", origin: "https://foreign.example" };
  const before = f.snapshot();
  for (const [method, url, payload] of f.writes(task)) {
    const reply = await f.request(method, url, 403, payload, origin);
    assert.equal(reply.json<Problem>().code, "ORIGIN_NOT_ALLOWED");
    assert.deepEqual(f.snapshot(), before);
  }
  const list = (await f.request("GET", f.collection, 200, undefined, origin)).json<TaskList>();
  assert.deepEqual(list, { tasks: [task], taskCount: 1, doneTaskCount: 0 });
  assert.deepEqual((await f.request("GET", item, 200, undefined, origin)).json<TicketTask>(), task);
  for (const url of [f.collection, item]) {
    assert.equal((await f.request("HEAD", url, 200, undefined, origin)).body, "");
  }
  const invalidQuery = await f.request("GET", `${f.collection}?limit=1`, 400);
  assert.equal(invalidQuery.json<Problem>().code, "INVALID_TASK_QUERY");
  assert.deepEqual(f.snapshot(), before);
});

test("Task Markdown counts Unicode code points and rejects null and read-only fields without writes", async t => {
  const f = fixture(t);
  const markdown = "🛠".repeat(100_000);
  const atLimit = await f.create(markdown);
  assert.equal(atLimit.bodyMarkdown, markdown);
  const before = f.snapshot();
  const invalid = [
    [{ bodyMarkdown: markdown + "🛠" }, "INVALID_TASK_BODY"],
    [{ bodyMarkdown: null }, "INVALID_TASK_BODY"],
    [{ bodyMarkdown: "Valid", done: null }, "INVALID_TASK_INPUT"],
    [{ bodyMarkdown: "Valid", revision: 1 }, "INVALID_TASK_INPUT"],
    [{ bodyMarkdown: "Valid", bodyHtml: "<b>Valid</b>" }, "INVALID_TASK_INPUT"],
  ] as const;
  for (const [payload, code] of invalid) {
    const reply = await f.request("POST", f.collection, 400, payload);
    assert.equal(reply.json<Problem>().code, code);
    assert.deepEqual(f.snapshot(), before);
  }
});

test("Task history failures roll back every stored table and Task reads hide storage errors", async t => {
  const f = fixture(t);
  const task = await f.create();
  const item = `${f.collection}/${task.number}`;
  const before = f.snapshot();
  f.sqlite.exec(`CREATE TRIGGER reject_task_history BEFORE INSERT ON activity_logs
    WHEN NEW.action GLOB 'task_*' BEGIN SELECT RAISE(ABORT, 'private task storage fault'); END;`);
  try {
    for (const [method, url, payload] of f.writes(task)) {
      const reply = await f.request(method, url, 500, payload);
      assert.deepEqual(reply.json<Problem>(), { error: "internal server error" });
      assert.deepEqual(f.snapshot(), before);
    }
  } finally {
    f.sqlite.exec("DROP TRIGGER reject_task_history");
  }

  await f.reopen();
  assert.deepEqual(f.snapshot(), before);
  assert.deepEqual((await f.request("GET", item, 200)).json<TicketTask>(), task);

  f.sqlite.exec("ALTER TABLE ticket_tasks RENAME TO unavailable_task_rows");
  try {
    for (const url of [f.collection, item]) {
      assert.deepEqual((await f.request("GET", url, 500)).json<Problem>(), { error: "internal server error" });
    }
  } finally {
    f.sqlite.exec("ALTER TABLE unavailable_task_rows RENAME TO ticket_tasks");
  }
  assert.deepEqual(f.snapshot(), before);
  assert.deepEqual((await f.request("GET", item, 200)).json<TicketTask>(), task);
});

test("Task number and revision limits preserve state and repeated writes have distinct outcomes", async t => {
  const f = fixture(t);
  const first = await f.create("Repeated input");
  const second = await f.create("Repeated input");
  assert.equal(second.number, first.number + 1);
  assert.deepEqual((await f.request("GET", f.collection, 200)).json<TaskList>().tasks, [first, second]);

  const limit = Number.MAX_SAFE_INTEGER;
  f.sqlite.prepare("UPDATE ticket_task_counters SET last_number = ? WHERE ticket_id = ?").run(limit, f.ticketId);
  const beforeNumberExhaustion = f.snapshot();
  const exhausted = await f.request("POST", f.collection, 409, { bodyMarkdown: "Exhausted" });
  assert.equal(exhausted.json<Problem>().code, "TASK_NUMBER_EXHAUSTED");
  assert.deepEqual(f.snapshot(), beforeNumberExhaustion);

  const item = `${f.collection}/${first.number}`;
  f.sqlite.prepare("UPDATE ticket_tasks SET revision = ? WHERE ticket_id = ? AND number = ?")
    .run(limit, f.ticketId, first.number);
  const beforeRevisionExhaustion = f.snapshot();
  const change = await f.request("PATCH", item, 409, { expectedRevision: limit, done: true });
  assert.equal(change.json<Problem>().code, "TASK_REVISION_EXHAUSTED");
  assert.deepEqual(f.snapshot(), beforeRevisionExhaustion);

  const unchanged = await f.request("PATCH", item, 200, { expectedRevision: limit, done: false });
  assert.deepEqual(unchanged.json<TicketTask>(), { ...first, revision: limit, etag: unchanged.headers.etag });
  assert.deepEqual(f.snapshot(), beforeRevisionExhaustion);

  await f.request("DELETE", item, 204, { expectedRevision: limit });
  const afterDelete = f.snapshot();
  const replay = await f.request("DELETE", item, 404, { expectedRevision: limit });
  assert.equal(replay.json<Problem>().code, "TASK_NOT_FOUND");
  assert.deepEqual(f.snapshot(), afterDelete);
});
