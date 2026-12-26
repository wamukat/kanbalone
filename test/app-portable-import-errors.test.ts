import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { buildApp } from "../src/app.js";
import { imageDigest } from "../src/attachments.js";
import { KanbanDb } from "../src/db.js";
import { imageByteLimit } from "../src/image-format.js";
import type { BoardDetailView, BoardExport } from "../src/types.js";
import { createDbFile } from "./app-test-helpers.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACAQMAAABIeJ9nAAAAA1BMVEUA//8ZXC8lAAAADElEQVQI12NgYGAAAAAEAAEnNCcKAAAAAElFTkSuQmCC", "base64");
const gif = Buffer.from("R0lGODlhAgACAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAAAAAACwAAAAAAgACAAACAoRRACH5BAAAAAAALAAAAAACAAIAgAAA/wAAAAIChFEAOw==", "base64");
const internalError = { error: "internal server error" };

function fixture(t: TestContext) {
  const file = createDbFile();
  const directory = path.dirname(file);
  const attachmentDirectory = path.join(directory, "attachments");
  const openApp = () => buildApp({ dbFile: file, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  let db = new KanbanDb(file);
  let app = openApp();
  const { board, lanes } = db.createBoard({ name: "Existing board", laneNames: ["Todo"] });
  const first = db.createTicket({ boardId: board.id, laneId: lanes[0].id, title: "First fixture ticket" });
  db.createTicket({ boardId: board.id, laneId: lanes[0].id, title: "Second fixture ticket" });
  db.addComment({ ticketId: first.id, bodyMarkdown: "Existing comment" });
  const portable = db.exportBoard(board.id);
  t.after(async () => {
    try {
      await app.close();
    } finally {
      db.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
  const request = async (input: unknown, status: number) => {
    const reply = await app.inject({ method: "POST", url: "/api/boards/import", payload: JSON.stringify(input), headers: { "content-type": "application/json" } });
    assert.equal(reply.statusCode, status, reply.body);
    return reply;
  };
  const snapshot = () => {
    const names = db.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[];
    assert.ok(names.some(({ name }) => name === "sqlite_sequence"));
    return names.map(({ name }) => [
      name,
      db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort(),
    ]);
  };
  return {
    attachmentDirectory, portable, request, snapshot,
    importDirect: (payload: BoardExport) => db.importBoard(payload),
    get sqlite() { return db.sqlite; },
    get: (url: string) => app.inject(url),
    reopen: async () => {
      await app.close();
      db.close();
      db = new KanbanDb(file);
      app = openApp();
    },
  };
}

function imagePayload(portable: BoardExport, images: Array<[mediaType: "image/png" | "image/gif", bytes: Buffer]>): BoardExport {
  const attachments = images.map(([mediaType, bytes]) => ({ id: imageDigest(bytes), mediaType, dataBase64: bytes.toString("base64") }));
  return {
    ...portable, formatVersion: 3, attachments,
    tickets: portable.tickets.map((ticket, index) => index === 0 ? {
      ...ticket, bodyMarkdown: attachments.map(({ id }) => `![Fixture](/api/attachments/${id})`).join("\n"),
    } : ticket),
  };
}

test("portable import hides late SQL failures and rolls back the new board and sequence across reopen", async t => {
  const f = fixture(t);
  const before = f.snapshot();
  f.sqlite.exec(`CREATE TRIGGER reject_late_import BEFORE INSERT ON tickets
    WHEN NEW.title = 'Second fixture ticket' BEGIN SELECT RAISE(ABORT, 'private import write fault'); END;`);
  try {
    assert.deepEqual((await f.request(f.portable, 500)).json(), internalError);
    assert.deepEqual(f.snapshot(), before);
  } finally {
    f.sqlite.exec("DROP TRIGGER reject_late_import");
  }
  await f.reopen();
  assert.deepEqual(f.snapshot(), before);
  const imported = (await f.request(f.portable, 201)).json<BoardDetailView>();
  assert.equal(imported.tickets.length, 2);
  assert.equal(imported.tickets[0].comments[0].bodyMarkdown, "Existing comment");
});

test("portable import treats final board readback as part of the transaction", async t => {
  const f = fixture(t);
  const before = f.snapshot();
  const original = KanbanDb.prototype.getBoardDetail;
  let readbackDuringTransaction: boolean | undefined;
  const mock = t.mock.method(KanbanDb.prototype, "getBoardDetail", function (this: KanbanDb, boardId: number) {
    const result = original.call(this, boardId);
    if (result.tickets.length) {
      readbackDuringTransaction = this.sqlite.inTransaction;
      throw Object.assign(new Error("private final readback failure"), { statusCode: 415, code: "INVALID_EXPORT_FORMAT" });
    }
    return result;
  });
  try {
    assert.deepEqual((await f.request(f.portable, 500)).json(), internalError);
    assert.equal(mock.mock.callCount(), 2);
    assert.equal(readbackDuringTransaction, true);
  } finally {
    mock.mock.restore();
  }
  assert.deepEqual(f.snapshot(), before);
  await f.reopen();
  assert.deepEqual(f.snapshot(), before);
});

test("portable import rolls back image metadata and the board when storage fails, and verified images remain reusable", async t => {
  const f = fixture(t);
  const payload = imagePayload(f.portable, [["image/png", png], ["image/gif", gif]]);
  const [first, second] = payload.attachments!;
  const firstPath = path.join(f.attachmentDirectory, first.id);
  const firstUrl = `/api/attachments/${first.id}`;
  const secondPath = path.join(f.attachmentDirectory, second.id);
  const secondUrl = `/api/attachments/${second.id}`;
  const before = f.snapshot();

  fs.mkdirSync(secondPath, { recursive: true });
  try {
    assert.deepEqual((await f.request(payload, 500)).json(), internalError);
    assert.deepEqual(f.snapshot(), before);
    assert.deepEqual(fs.readFileSync(firstPath), png);
    assert.equal((await f.get(firstUrl)).statusCode, 404);
  } finally {
    fs.rmdirSync(secondPath);
  }
  await f.reopen();
  assert.deepEqual(f.snapshot(), before);
  assert.equal((await f.get(firstUrl)).statusCode, 404);

  f.sqlite.exec(`CREATE TRIGGER reject_attachment_metadata BEFORE INSERT ON attachments
    WHEN NEW.media_type = 'image/gif' BEGIN SELECT RAISE(ABORT, 'private attachment catalog fault'); END;`);
  try {
    assert.deepEqual((await f.request(payload, 500)).json(), internalError);
    assert.deepEqual(f.snapshot(), before);
    assert.deepEqual(fs.readFileSync(firstPath), png);
    assert.deepEqual(fs.readFileSync(secondPath), gif);
    assert.equal((await f.get(secondUrl)).statusCode, 404);
  } finally {
    f.sqlite.exec("DROP TRIGGER reject_attachment_metadata");
  }
  await f.reopen();
  assert.deepEqual(f.snapshot(), before);
  assert.equal((await f.get(firstUrl)).statusCode, 404);
  assert.equal((await f.get(secondUrl)).statusCode, 404);

  const beforeReuse = fs.statSync(firstPath).ino;
  for (let attempt = 0; attempt < 2; attempt++) {
    const imported = (await f.request(payload, 201)).json<BoardDetailView>();
    assert.equal(imported.tickets[0].bodyMarkdown, payload.tickets[0].bodyMarkdown);
    assert.equal(fs.statSync(firstPath).ino, beforeReuse);
    assert.deepEqual((await f.get(firstUrl)).rawPayload, png);
    assert.deepEqual((await f.get(secondUrl)).rawPayload, gif);
    assert.equal(f.sqlite.prepare("SELECT count(*) FROM attachments").pluck().get(), 2);
  }
});

test("portable import keeps malformed and domain input failures at 400 with no stored writes", async t => {
  const f = fixture(t);
  const source = f.portable;
  const [first, second] = source.tickets;
  const groups = [{
    id: 1, name: "Group", descriptionMarkdown: "", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
  }];
  const cases = [
    [null, /invalid import payload/],
    [{ ...source, board: { name: true } }, /Invalid board name/],
    [{ ...source, lanes: [null] }, /Invalid lane/],
    [{ ...source, tags: [null] }, /Invalid tag/],
    [{ ...source, groups: [null] }, /Invalid Group/],
    [{ ...source, tickets: [null] }, /Invalid ticket/],
    [{ ...source, tickets: [{ ...first, tags: [null] }] }, /Invalid ticket tags/],
    [{ ...source, tickets: [{ ...first, comments: [null] }] }, /Invalid comment/],
    [{ ...source, tickets: [{ ...first, comments: [{ bodyMarkdown: 0 }] }] }, /Invalid comment/],
    [{ ...source, tickets: [{ ...first, comments: [{ bodyMarkdown: "Note", updater: 7 }] }] }, /Enter an updater/],
    [{ ...source, tickets: [{ ...first, relatedIds: "invalid" }] }, /Invalid ticket links/],
    [{ ...source, tickets: [{ ...first, position: { toString: null } }, second] }, /Invalid item order/],
    [{ ...source, tickets: [{ ...first, priority: 5 }] }, /Priority must be/],
    [{ ...source, tickets: [{ ...first, isResolved: true }] }, /Completion is determined by the lane/],
    [{ ...source, tickets: [{ ...first, blockerIds: [second.id] }, { ...second, blockerIds: [first.id] }] }, /Blocker would create a deadlock/],
    [{ ...source, groups: [...groups, { ...groups[0], id: 2, name: " Group " }] }, /Group name already exists/],
    [{ ...source, tags: [{ name: "Duplicate" }, { name: "Duplicate" }] }, /tag already exists/],
    [{ ...source, formatVersion: 4 }, /Task data missing/],
    [{ ...source, formatVersion: 1 }, /Unsupported board export format/],
  ] as const;
  const before = f.snapshot();
  for (const [input, message] of cases) {
    assert.match((await f.request(input, 400)).json<{ error: string }>().error, message);
    assert.deepEqual(f.snapshot(), before);
  }
  const mismatchedCompletion = { ...source, tickets: [{ ...first, isResolved: true }] };
  assert.throws(() => f.importDirect(mismatchedCompletion), { statusCode: 409 });
  assert.deepEqual(f.snapshot(), before);
});

test("portable import retains media and size failures and historic accepted input", async t => {
  const f = fixture(t);
  const payload = imagePayload(f.portable, [["image/png", png]]);
  const image = payload.attachments![0];
  const before = f.snapshot();
  const badType = { ...payload, attachments: [{ ...image, mediaType: "image/svg+xml" }] };
  assert.deepEqual((await f.request(badType, 415)).json(), { error: "Unsupported image media type" });
  assert.deepEqual(f.snapshot(), before);
  const invalidImage = imagePayload(f.portable, [["image/png", Buffer.from("not an image")]]);
  assert.deepEqual((await f.request(invalidImage, 400)).json(), { error: "Invalid image or media type mismatch" });
  assert.deepEqual(f.snapshot(), before);
  const oversized = imagePayload(f.portable, [["image/png", Buffer.alloc(imageByteLimit + 1)]]);
  assert.deepEqual((await f.request(oversized, 413)).json(), { error: "Image exceeds 10 MiB" });
  assert.deepEqual(f.snapshot(), before);

  const source = f.portable;
  const legacy = {
    board: { name: 42 }, lanes: [{ id: source.lanes[0].id, name: 23 }], tags: [{ name: 15 }],
    tickets: [
      { id: 1, laneId: source.lanes[0].id, title: 17, comments: "", tags: [], blockerIds: null, relatedIds: null },
      { id: 2, laneId: source.lanes[0].id, title: "Numeric legacy body", bodyMarkdown: 0, comments: [], tags: [] },
    ],
  };
  const imported = (await f.request(legacy, 201)).json<BoardDetailView>();
  assert.equal(Number(imported.board.name), 42);
  assert.equal(Number(imported.lanes[0].name), 23);
  assert.equal(Number(imported.tags[0].name), 15);
  assert.equal(Number(imported.tickets[0].title), 17);
  assert.equal(imported.tickets[0].bodyMarkdown, "");
  assert.deepEqual(imported.tickets[0].comments, []);
  const creationBody = f.sqlite.prepare("SELECT json_extract(details_json, '$.bodyMarkdown') FROM activity_logs WHERE ticket_id = ? AND action = 'ticket_created'").pluck();
  assert.equal(imported.tickets[1].bodyMarkdown, "0");
  assert.equal(creationBody.get(imported.tickets[1].id), "0");
  const archived = {
    ...source.tickets[0], bodyMarkdown: 0, isArchived: true, isResolved: false,
    archiveOrigin: { lane: null, group: null, parentTicketId: null, childTicketIds: [], blockerIds: [], blockedTicketIds: [], relatedIds: [] },
  };
  const archive = (await f.request({ ...source, formatVersion: 6, tickets: [archived] }, 201)).json<BoardDetailView>();
  assert.equal(archive.tickets[0].bodyMarkdown, "0");
  assert.equal(creationBody.get(archive.tickets[0].id), "0");
  const afterImport = f.snapshot();
  await f.request({ ...legacy, tickets: [{ ...legacy.tickets[1], bodyMarkdown: 1 }] }, 400);
  assert.deepEqual(f.snapshot(), afterImport);
  const defaultLanes = (await f.request({ board: { name: "Default lanes" }, lanes: [], tags: [], tickets: [] }, 201)).json<BoardDetailView>();
  assert.ok(defaultLanes.lanes.length > 0);
});
