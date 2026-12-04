import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { BoardExport } from "../src/types.js";
import { createDbFile, createMockGithubAdapter } from "./app-test-helpers.js";

const plainPatch = [
  "--- a/file.txt", "+++ b/file.txt", "@@ -1 +1 @@", "-before", "+後 😀", "",
].join("\r\n");
const oid = "a".repeat(40);
const baseOid = "b".repeat(40);
const mailPatch = [
  "From " + oid + " Mon Sep 17 00:00:00 2001",
  "From: Fixture <fixture@example.test>",
  "Date: Fri, 4 Dec 2026 08:00:00 +0900",
  "Subject: [PATCH] Explain the change",
  "", "Report quotes an example:", "---", "",
  "diff --cc quoted-example", "diff --git a/phantom b/phantom", "",
  "---", " file.txt | 2 +-", " 1 file changed, 1 insertion(+), 1 deletion(-)", "",
  "diff --git a/file.txt b/file.txt", plainPatch,
].join("\n");

async function fixture(app: FastifyInstance, title = "Local ticket") {
  const board = await app.inject({ method: "POST", url: "/api/boards", payload: { name: title + " board" } });
  assert.equal(board.statusCode, 201, board.body);
  const { board: { id: boardId }, lanes } = board.json();
  const ticket = await app.inject({
    method: "POST", url: "/api/boards/" + boardId + "/tickets", payload: { title, laneId: lanes[0].id },
  });
  assert.equal(ticket.statusCode, 201, ticket.body);
  const ticketId = ticket.json().id;
  const root = "/api/tickets/" + ticketId;
  return { boardId, ticketId, laneId: lanes[0].id, root, records: root + "/implementation-records", comments: root + "/comments" };
}

test("implementation record and comment commit together, retain their patch and retry identity on reopen, and delete independently", async t => {
  const dbFile = createDbFile();
  const options = { dbFile, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] };
  let app = buildApp(options);
  t.after(async () => { await app.close(); fs.rmSync(path.dirname(dbFile), { recursive: true, force: true }); });
  const f = await fixture(app);
  await app.close();
  const sqlite = new Database(dbFile);
  t.after(() => sqlite.close());
  // Simulate opening a previous database with an existing ticket.
  sqlite.exec("DROP TABLE implementation_record_requests; DROP TABLE implementation_records");
  app = buildApp(options);
  assert.deepEqual((await app.inject(f.records)).json().records, []);
  const input = { patch: mailPatch, repository: "project", baseOid, commentMarkdown: "確認 + 100% & OK\n\n詳細", updater: "開発者" };
  const headers = { "idempotency-key": "first-submission" };
  const jsonPost = () => app.inject({ method: "POST", url: f.records, headers, payload: input });
  sqlite.exec("CREATE TRIGGER fail_record BEFORE INSERT ON implementation_records BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
  assert.equal((await jsonPost()).statusCode, 500);
  assert.deepEqual((await app.inject(f.comments)).json().comments, []);
  assert.deepEqual((await app.inject(f.records)).json().records, []);
  sqlite.exec("DROP TRIGGER fail_record");
  const form = new URLSearchParams(input).toString();
  const formPost = () => app.inject({
    method: "POST", url: f.records, headers: { ...headers, "content-type": "application/x-www-form-urlencoded" }, payload: form,
  });
  const concurrent = await Promise.all([formPost(), jsonPost(), formPost()]);
  assert.deepEqual(concurrent.map(r => r.statusCode).sort(), [200, 200, 201], concurrent.map(r => r.body).join("\n"));
  const initial = concurrent.find(r => r.statusCode === 201)!;
  const location = String(initial.headers.location);
  const body = initial.json();
  const { record, comment } = body;
  assert.deepEqual(concurrent.map(r => r.json()), [body, body, body]);
  assert.equal(record.commitOid, oid);
  assert.equal(record.baseOid, baseOid);
  assert.equal(record.summary, "Explain the change");
  assert.equal(record.commentId, comment.id);
  assert.equal(record.patchBytes, Buffer.byteLength(mailPatch));
  assert.equal(comment.updater, "開発者");
  assert.equal(comment.bodyMarkdown, input.commentMarkdown);
  const commentETag = (await app.inject(`/api/comments/${comment.id}`)).headers.etag;
  assert.deepEqual((await app.inject(f.comments)).json().comments, [{ ...comment, etag: commentETag }]);
  assert.deepEqual((await app.inject(f.records)).json().records, [record]);
  assert.equal("patch" in record, false);
  const download = await app.inject(location + "/patch");
  assert.equal(download.headers["content-type"], "text/plain; charset=utf-8");
  assert.match(String(download.headers["content-disposition"]), /^attachment;/);
  assert.deepEqual(download.rawPayload, Buffer.from(mailPatch));

  const otherPayload = { ...input, commentMarkdown: "Another report for the same commit" };
  const conflict = await app.inject({ method: "POST", url: f.records, headers, payload: otherPayload });
  assert.equal(conflict.statusCode, 409);
  const separate = await app.inject({ method: "POST", url: f.records, headers: { "idempotency-key": "second-submission" }, payload: otherPayload });
  assert.equal(separate.statusCode, 201, separate.body);
  const separateBody = separate.json();
  const secondTag = (await app.inject(String(separate.headers.location))).headers.etag as string;
  assert.equal((await app.inject({ method: "DELETE", url: String(separate.headers.location), headers: { "if-match": secondTag } })).statusCode, 204);
  assert.equal((await app.inject("/api/comments/" + separateBody.comment.id)).statusCode, 200);
  await app.close();
  app = buildApp(options);
  const reopened = await jsonPost();
  assert.equal(reopened.statusCode, 200);
  assert.deepEqual(reopened.json(), body);
  const staleTag = String((await app.inject(location)).headers.etag);
  const commentUrl = "/api/comments/" + comment.id;
  assert.equal((await app.inject({ method: "PATCH", url: commentUrl, payload: { bodyMarkdown: "Edited explanation" } })).statusCode, 200);
  assert.equal((await app.inject(location + "/patch")).body, mailPatch);
  assert.equal((await jsonPost()).json().comment.bodyMarkdown, "Edited explanation");
  assert.equal((await app.inject({ method: "DELETE", url: commentUrl })).statusCode, 204);
  const unlinked = await app.inject(location);
  assert.equal(unlinked.json().commentId, null);
  assert.equal((await jsonPost()).json().comment, null);
  assert.equal((await app.inject({ method: "DELETE", url: location, headers: { "if-match": staleTag } })).statusCode, 412);
  assert.equal((await app.inject({ method: "DELETE", url: location })).statusCode, 428);
  assert.equal((await app.inject({ method: "DELETE", url: location, headers: { "if-match": String(unlinked.headers.etag) } })).statusCode, 204);
  assert.equal((await app.inject(location + "/patch")).statusCode, 404);
  assert.equal((await jsonPost()).statusCode, 409);
  assert.deepEqual((await app.inject(f.records)).json().records, []);
  assert.deepEqual(sqlite.pragma("foreign_key_check"), []);
});

test("implementation record input rejects invalid patches, forms, origins and sizes without saving comments", async t => {
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: {} });
  t.after(() => app.close());
  const f = await fixture(app);
  const post = (payload: object | string, headers: Record<string, string> = { "idempotency-key": "same-key" }) =>
    app.inject({ method: "POST", url: f.records, headers, payload });
  for (const [name, patch] of Object.entries({
    garbage: "diff --git a/a b/a\n",
    truncated: "--- a/a\n+++ b/a\n@@ -1,2 +1 @@\n-old\n+new\n",
    combined: "diff --cc file\n@@@ -1,1 -1,1 +1,1 @@@\n +change\n",
    multiMail: mailPatch + "\n" + mailPatch,
    invalidUnicode: plainPatch + "\uD801",
    nul: plainPatch + "\0",
    large: plainPatch + "😀".repeat(262144),
    badBinary: "diff --git a/a b/a\nGIT binary patch\n",
    ambiguousMail: "From " + oid + " Mon Sep 17 00:00:00 2001\nSubject: Example\n\nUnbounded prose\n\n" + plainPatch,
  })) {
    const r = await post({ patch, commentMarkdown: "Do not save" });
    assert.equal(r.statusCode, 400, name + " " + r.body);
  }
  for (const payload of [
    { patch: mailPatch, commitOid: baseOid },
    { patch: plainPatch, baseOid: "short" },
    { patch: plainPatch, commentId: 1 },
    { patch: plainPatch, commentMarkdown: "   " },
  ]) assert.equal((await post(payload)).statusCode, 400);
  const formHeaders = { "content-type": "application/x-www-form-urlencoded", "idempotency-key": "same-key" };
  assert.equal((await post("patch=a&patch=b", formHeaders)).statusCode, 400);
  assert.equal((await post("patch=%FF", formHeaders)).statusCode, 400);
  assert.equal((await post("patch=" + "a".repeat(8 * 1024 * 1024), formHeaders)).statusCode, 413);
  assert.equal((await post(new URLSearchParams({ patch: plainPatch }).toString(), { ...formHeaders, origin: "https://unrelated.example" })).statusCode, 403);
  assert.equal((await post({ patch: plainPatch }, {})).statusCode, 428);
  assert.deepEqual((await app.inject(f.comments)).json().comments, []);
  assert.deepEqual((await app.inject(f.records)).json().records, []);
  const manual = await post({ patch: plainPatch });
  assert.equal(manual.statusCode, 201, manual.body);
  assert.equal(manual.json().record.commitOid, null);
  assert.equal(manual.json().record.repository, null);
  assert.equal(manual.json().comment, null);
  assert.deepEqual((await app.inject(String(manual.headers.location) + "/patch")).rawPayload, Buffer.from(plainPatch));
  const root = ["diff --git a/new b/new", "new file mode 100644", "--- /dev/null", "+++ b/new", "@@ -0,0 +1 @@", "+new", ""].join("\n");
  const longOid = "c".repeat(64);
  const rootResponse = await post({ patch: root, commitOid: longOid }, { "idempotency-key": "root" });
  assert.equal(rootResponse.statusCode, 201, rootResponse.body);
  assert.equal(rootResponse.json().record.commitOid, longOid);
  assert.equal(rootResponse.json().record.baseOid, null);
});

test("portable board format 5 remaps record comments and keeps Tasks and images through import and ticket move", async t => {
  const dbFile = createDbFile();
  const app = buildApp({ dbFile, remoteAdapters: {} });
  t.after(async () => { await app.close(); fs.rmSync(path.dirname(dbFile), { recursive: true, force: true }); });
  const source = await fixture(app, "Source");
  const dest = await fixture(app, "Destination");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2uoAAAAASUVORK5CYII=", "base64");
  const upload = await app.inject({ method: "POST", url: "/api/attachments", headers: { "content-type": "image/png" }, payload: png });
  assert.equal(upload.statusCode, 201, upload.body);
  const commentMarkdown = "![Proof](" + upload.json().url + ")";
  const created = await app.inject({
    method: "POST", url: source.records, headers: { "idempotency-key": "portable-record" },
    payload: { patch: mailPatch, commentMarkdown },
  });
  assert.equal(created.statusCode, 201, created.body);
  assert.equal((await app.inject({ method: "POST", url: source.root + "/tasks", payload: { bodyMarkdown: "Check later" } })).statusCode, 201);
  const moved = await app.inject({
    method: "POST", url: source.root + "/move", payload: { boardId: dest.boardId, laneId: dest.laneId },
  });
  assert.equal(moved.statusCode, 200, moved.body);
  assert.equal((await app.inject(String(created.headers.location) + "/patch")).body, mailPatch);
  const boardResponse = await app.inject("/api/boards/" + dest.boardId + "/export");
  assert.equal(boardResponse.statusCode, 200, boardResponse.body);
  const portable = boardResponse.json<BoardExport>();
  assert.equal(portable.formatVersion, 5);
  assert.equal(portable.attachments?.length, 1);
  const ticket = portable.tickets.find(ticket => ticket.id === source.ticketId)!;
  assert.equal(ticket.taskState?.tasks[0].bodyMarkdown, "Check later");
  assert.equal(ticket.implementationRecords?.[0].patch, mailPatch);
  assert.equal(ticket.implementationRecords?.[0].commentId, created.json().comment.id);
  assert.equal("idempotencyKey" in ticket.implementationRecords![0], false);
  const before = (await app.inject("/api/boards")).json();
  const copy = structuredClone(portable);
  copy.tickets.find(ticket => ticket.id === source.ticketId)!.implementationRecords![0].commentId = 999999;
  const importBoard = (payload: BoardExport) => app.inject({ method: "POST", url: "/api/boards/import", payload });
  assert.equal((await importBoard(copy)).statusCode, 400);
  assert.equal((await importBoard({ ...portable, formatVersion: 4 })).statusCode, 400);
  assert.deepEqual((await app.inject("/api/boards")).json(), before);
  const imported = await importBoard(portable);
  assert.equal(imported.statusCode, 201, imported.body);
  const importedTicket = imported.json().tickets.find((ticket: { title: string }) => ticket.title === "Source");
  const root = "/api/tickets/" + importedTicket.id;
  const records = (await app.inject(root + "/implementation-records")).json().records;
  assert.equal(records.length, 1);
  const record = records[0];
  assert.notEqual(record.id, created.json().record.id);
  assert.notEqual(record.commentId, created.json().comment.id);
  assert.equal((await app.inject("/api/comments/" + record.commentId)).json().bodyMarkdown, commentMarkdown);
  assert.equal((await app.inject("/api/implementation-records/" + record.id + "/patch")).body, mailPatch);
  assert.equal((await app.inject(root + "/tasks")).json().tasks[0].bodyMarkdown, "Check later");
  assert.deepEqual((await app.inject(upload.json().url)).rawPayload, png);
  assert.equal((await app.inject({ method: "DELETE", url: root })).statusCode, 204);
  assert.equal((await app.inject("/api/implementation-records/" + record.id)).statusCode, 404);
});

test("remote comment push keeps the submitted text separate from its local implementation record", async t => {
  const sent: string[] = [];
  const adapter = createMockGithubAdapter({
    initial: {
      provider: "github", instanceUrl: "https://github.com", resourceType: "issue",
      projectKey: "example/fixture", issueKey: "1", displayRef: "example/fixture#1",
      url: "https://github.com/example/fixture/issues/1", title: "Fixture",
      bodyMarkdown: "", state: "open", updatedAt: "2026-12-03T00:00:00Z",
    },
    onPostComment: body => sent.push(body),
  });
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: { github: adapter }, remoteCredentialProviders: ["github"] });
  t.after(() => app.close());
  const f = await fixture(app);
  const ticket = await app.inject({
    method: "POST", url: "/api/boards/" + f.boardId + "/remote-import",
    payload: { provider: "github", laneId: f.laneId, url: "https://github.com/example/fixture/issues/1" },
  });
  assert.equal(ticket.statusCode, 201, ticket.body);
  const posted = await app.inject({
    method: "POST", url: "/api/tickets/" + ticket.json().id + "/implementation-records",
    headers: { "idempotency-key": "remote-fixture" }, payload: { patch: mailPatch, commentMarkdown: "Published report" },
  });
  assert.equal(posted.statusCode, 201, posted.body);
  assert.deepEqual(sent, []);
  const pushed = await app.inject({ method: "POST", url: "/api/comments/" + posted.json().comment.id + "/push-remote" });
  assert.equal(pushed.statusCode, 200, pushed.body);
  assert.deepEqual(sent, ["Published report"]);
});
