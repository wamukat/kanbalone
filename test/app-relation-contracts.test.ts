import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { KanbanDb } from "../src/db.js";
import { createDbFile } from "./app-test-helpers.js";

test("relations and tag reasons preserve their replacement, clearing and ownership contracts", async t => {
  const file = createDbFile();
  let db = new KanbanDb(file);
  const open = () => buildApp({ dbFile: file, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  let app = open();
  t.after(async () => { await app.close(); db.close(); fs.rmSync(path.dirname(file), { recursive: true, force: true }); });
  const request = async (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, status = 200) => {
    const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
    assert.equal(response.statusCode, status, `${method} ${url}: ${response.body}`);
    return response;
  };
  const board = (await request("POST", "/api/boards", { name: "Relations", laneNames: ["Todo"] }, 201)).json();
  const create = async (title: string) => (await request("POST", `/api/boards/${board.board.id}/tickets`, { title, laneId: board.lanes[0].id }, 201)).json();
  const a = await create("A"), b = await create("B"), c = await create("C");
  const url = `/api/tickets/${a.id}`;
  const relations = async (id: number) => (await request("GET", `/api/tickets/${id}/relations`)).json();
  const ids = (values: Array<{ id: number }>) => values.map(value => value.id).sort((x, y) => x - y);
  const snapshot = () => JSON.stringify((db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[])
    .map(({ name }) => [name, db.sqlite.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all().map(row => JSON.stringify(row)).sort()]));

  await request("PATCH", url, { parentTicketId: b.id, blockerIds: [b.id, b.id, a.id], relatedIds: [c.id, c.id, a.id] });
  const linked = await relations(a.id);
  assert.equal(linked.parent.id, b.id);
  assert.deepEqual(ids(linked.blockers), [b.id]);
  assert.deepEqual(ids((await relations(b.id)).blockedBy), [a.id]);
  assert.deepEqual(ids(linked.related), [c.id]);
  assert.deepEqual(ids((await relations(c.id)).related), [a.id]);
  await request("PATCH", url, { priority: 3 });
  assert.deepEqual(await relations(a.id), linked, "omission preserves this ticket's relation representations");
  await request("PATCH", url, { parentTicketId: null, blockerIds: null, relatedIds: null });
  assert.deepEqual(await relations(a.id), { parent: null, children: [], blockers: [], blockedBy: [], related: [] });
  assert.deepEqual(ids((await relations(b.id)).blockedBy), []);
  assert.deepEqual(ids((await relations(c.id)).related), []);
  let parent = (await request("GET", `/api/tickets/${b.id}`)).json();
  await request("PATCH", `/api/tickets/${b.id}`, { childTicketIds: [a.id, c.id], expectedEditToken: parent.editToken, expectedSelectedParents: [{ ticketId: a.id, parentTicketId: null }, { ticketId: c.id, parentTicketId: null }] });
  assert.deepEqual(ids((await relations(b.id)).children), [a.id, c.id]);
  assert.equal((await relations(a.id)).parent.id, b.id);
  parent = (await request("GET", `/api/tickets/${b.id}`)).json();
  await request("PATCH", `/api/tickets/${b.id}`, { childTicketIds: [], expectedEditToken: parent.editToken });
  assert.equal((await relations(a.id)).parent, null);
  assert.equal((await relations(c.id)).parent, null);

  const tag = (await request("POST", `/api/boards/${board.board.id}/tags`, { name: "One" }, 201)).json();
  const otherTag = (await request("POST", `/api/boards/${board.board.id}/tags`, { name: "Two" }, 201)).json();
  const comment = (await request("POST", url + "/comments", { bodyMarkdown: "Reason" }, 201)).json();
  const otherComment = (await request("POST", `/api/tickets/${b.id}/comments`, { bodyMarkdown: "Other" }, 201)).json();
  const foreign = (await request("POST", "/api/boards", { name: "Foreign" }, 201)).json();
  const foreignTag = (await request("POST", `/api/boards/${foreign.board.id}/tags`, { name: "Foreign" }, 201)).json();
  const foreignTicket = (await request("POST", `/api/boards/${foreign.board.id}/tickets`, { title: "Foreign", laneId: foreign.lanes[0].id }, 201)).json();
  const tagUrl = url + `/tags/${tag.id}`;
  await request("POST", tagUrl, { reason: " First ", details: { proof: true }, reasonCommentId: comment.id });
  const initial = (await request("GET", url + "/tag-reasons")).json().tags[0];
  assert.equal(initial.reason, "First");
  assert.deepEqual(initial.details, { proof: true });
  assert.equal(initial.reasonCommentId, comment.id);
  await request("POST", tagUrl, { reason: "Second" });
  const replaced = (await request("GET", url + "/tag-reasons")).json().tags[0];
  assert.equal(replaced.reason, "Second");
  assert.equal(replaced.details, null);
  assert.equal(replaced.reasonCommentId, null);
  const count = (await request("GET", url + "/activity")).json().activity.length;
  await request("POST", tagUrl, { reason: "Second" });
  assert.equal((await request("GET", url + "/activity")).json().activity.length, count + 1);
  await request("PATCH", url, { tagIds: [tag.id, otherTag.id] });
  const retained = (await request("GET", url + "/tag-reasons")).json();
  assert.equal(retained.tags.find((entry: { tag: { id: number } }) => entry.tag.id === tag.id).reason, "Second");
  await app.close(); db.close();
  app = open(); db = new KanbanDb(file);
  assert.deepEqual((await request("GET", url + "/tag-reasons")).json(), retained);
  const beforeInvalid = snapshot();
  await request("PATCH", url, { blockerIds: [foreignTicket.id] }, 400);
  await request("PATCH", url, { relatedIds: [foreignTicket.id] }, 400);
  await request("PATCH", url, { tagIds: null }, 400);
  await request("PATCH", url, { childTicketIds: null }, 400);
  assert.equal((await request("POST", url + `/tags/${foreignTag.id}`, {}, 400)).json().code, "TAG_BOARD_MISMATCH");
  assert.equal((await request("POST", tagUrl, { reasonCommentId: otherComment.id }, 400)).json().code, "REASON_COMMENT_TICKET_MISMATCH");
  assert.equal(snapshot(), beforeInvalid);
  await request("POST", tagUrl, {});
  const clearedReason = (await request("GET", url + "/tag-reasons")).json().tags.find((entry: { tag: { id: number } }) => entry.tag.id === tag.id);
  assert.equal(clearedReason.reason, null);
  assert.equal(clearedReason.details, null);
  await request("PATCH", url, { tagIds: [] });
  assert.deepEqual((await request("GET", url + "/tag-reasons")).json(), { tags: [] });
  await request("POST", tagUrl, { reason: "Keep" });
  db.sqlite.exec("CREATE TRIGGER reason_fault BEFORE INSERT ON activity_logs BEGIN SELECT RAISE(ABORT, 'private storage details'); END");
  const beforeFault = snapshot();
  for (const method of ["POST", "DELETE"] as const) {
    const response = await request(method, tagUrl, method === "POST" ? { reason: "Changed" } : undefined, 500);
    assert.deepEqual(response.json(), { error: "internal server error" });
    assert.equal(snapshot(), beforeFault);
  }
  db.sqlite.exec("DROP TRIGGER reason_fault");
  await request("DELETE", tagUrl, undefined, 204);
  const afterRemoval = snapshot();
  await request("DELETE", tagUrl, undefined, 204);
  assert.equal(snapshot(), afterRemoval);
  assert.ok((await request("GET", `/api/boards/${board.board.id}/tags`)).json().tags.some((entry: { id: number }) => entry.id === tag.id));
  for (const suffix of ["relations", "tag-reasons"]) {
    assert.equal((await request("GET", `/api/tickets/999999/${suffix}`, undefined, 404)).json().code, "TICKET_NOT_FOUND");
  }
  for (const [table, suffix] of [["ticket_related_links", "relations"], ["ticket_tag_reasons", "tag-reasons"]]) {
    db.sqlite.exec(`ALTER TABLE ${table} RENAME TO hidden_read_table`);
    try {
      const beforeRead = snapshot();
      assert.deepEqual((await request("GET", url + "/" + suffix, undefined, 500)).json(), { error: "internal server error" });
      assert.equal(snapshot(), beforeRead);
    } finally {
      db.sqlite.exec(`ALTER TABLE hidden_read_table RENAME TO ${table}`);
    }
  }
});
