import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { HTTPMethods } from "fastify";
import { buildApp } from "../src/app.js";

async function fixture(t: TestContext) {
  const app = buildApp({ dbFile: ":memory:" });
  t.after(() => app.close());
  const request = async (method: HTTPMethods, url: string, status: number, payload?: object, ifMatch?: string) => {
    const reply = await app.inject({ method, url, payload, headers: ifMatch === undefined ? {} : { "If-Match": ifMatch } });
    assert.equal(reply.statusCode, status, `${method} ${url}: ${reply.body}`);
    if (status === 412 || status === 428) {
      assert.equal(reply.json().code, status === 412 ? "PRECONDITION_FAILED" : "PRECONDITION_REQUIRED");
    }
    return reply;
  };
  const board = (await request("POST", "/api/boards", 201, { name: "Conditional writes", laneNames: ["Todo", "Done"] })).json();
  const base = `/api/boards/${board.board.id}`;
  const create = (title: string, fields: object = {}) => request("POST", base + "/tickets", 201, { title, laneId: board.lanes[0].id, ...fields });
  return { app, request, board, base, create };
}

function tag(reply: { headers: Record<string, unknown> }) {
  const etag = reply.headers.etag;
  assert.ok(typeof etag === "string" && /^"[^"]+"$/.test(etag));
  return etag;
}

test("Ticket validators follow editable state and protect transitions, deletion and archive round trips", async t => {
  const { request, base, create } = await fixture(t);
  const created = await create("Original", { bodyMarkdown: "Original body" });
  const url = `/api/tickets/${created.json().id}`;
  const original = tag(created);
  const page = (await request("GET", base + "/tickets?limit=10", 200)).json();
  assert.equal(page.tickets[0].etag, original);
  assert.equal(tag(await request("GET", url, 200)), original);
  await request("POST", url + "/comments", 201, { bodyMarkdown: "Independent comment" });
  assert.equal(tag(await request("GET", url, 200)), original);
  const updated = await request("PATCH", url, 200, { title: "Changed" }, `W/${original}, "elsewhere,opaque", ${original}`);
  const edited = tag(updated);
  assert.notEqual(edited, original);
  assert.equal(updated.json().bodyMarkdown, "Original body");
  await request("PATCH", url, 412, { bodyMarkdown: "Lost update" }, original);
  await request("PATCH", url + "/transition", 412, { laneName: "Done" }, original);
  await request("DELETE", url, 412, undefined, original);
  const malformed = await request("PATCH", url, 400, { title: "Never stored" }, '*, "other"');
  assert.equal(malformed.json().code, "INVALID_IF_MATCH");
  await request("PATCH", url, 412, { title: "Weak cannot match" }, `W/${edited}`);
  await request("PATCH", url + "/archive", 428, { isArchived: true }, "*");
  const moved = await request("PATCH", url + "/transition", 200, { laneName: "Done" }, edited);
  assert.equal(moved.json().bodyMarkdown, "Original body");
  const archive = (isArchived: boolean, etag: string, status = 200) => request("PATCH", url + "/archive", status, { isArchived }, etag);
  const before = tag(moved);
  const archived = await archive(true, before);
  assert.equal(archived.json().previousETag, before);
  const activity = (await request("GET", url + "/activity", 200)).body;
  assert.equal(tag(await archive(true, tag(archived))), tag(archived));
  assert.equal((await request("GET", url + "/activity", 200)).body, activity);
  const restored = await archive(false, tag(archived));
  assert.notEqual(tag(restored), before);
  await archive(true, before, 412);
  assert.equal((await request("GET", url, 200)).json().isArchived, false);
  await request("DELETE", url, 204, undefined, tag(restored));
});

test("Single-child edits use the child's tag and full replacement also checks the selected child's parent", async t => {
  const { request, create } = await fixture(t);
  const target = await create("Target");
  const other = await create("Other");
  const child = await create("Child");
  const targetUrl = `/api/tickets/${target.json().id}`;
  const childUrl = `/api/tickets/${child.json().id}`;
  const replace = {
    title: "Replacement", childTicketIds: [child.json().id],
    expectedSelectedParents: [{ ticketId: child.json().id, parentTicketId: null }],
  };
  await request("PATCH", targetUrl, 428, replace);
  const attached = await request("PATCH", childUrl, 200, { parentTicketId: other.json().id }, tag(child));
  const staleSelection = await request("PATCH", targetUrl, 409, replace, tag(target));
  assert.equal(staleSelection.json().code, "STALE_RELATIONS");
  assert.equal((await request("GET", targetUrl, 200)).json().title, "Target");
  await request("PATCH", childUrl, 412, { parentTicketId: null }, tag(child));
  const detached = await request("PATCH", childUrl, 200, { parentTicketId: null }, tag(attached));
  assert.equal(detached.json().parentTicketId, null);
  const replaced = await request("PATCH", targetUrl, 200, replace, tag(target));
  assert.equal(replaced.json().children[0].id, child.json().id);
  const staleLegacy = await request("PATCH", targetUrl, 409, { title: "Never stored", expectedEditToken: target.json().editToken }, tag(replaced));
  assert.equal(staleLegacy.json().code, "STALE_TICKET_EDIT");
});

test("Task, Group and Custom View support header-only writes and retain supplied legacy checks", async t => {
  const { request, base, create } = await fixture(t);
  const ticket = await create("Tasks");
  const tasks = `/api/tickets/${ticket.json().id}/tasks`;
  const task = await request("POST", tasks, 201, { bodyMarkdown: "First" });
  const item = `${tasks}/${task.json().number}`;
  assert.equal((await request("GET", tasks, 200)).json().tasks[0].etag, tag(task));
  await request("PATCH", item, 428, { bodyMarkdown: "Unsafe" });
  const completed = await request("PATCH", item, 200, { done: true });
  await request("PATCH", item, 412, { bodyMarkdown: "Outdated", expectedRevision: completed.json().revision }, tag(task));
  const edited = await request("PATCH", item, 200, { bodyMarkdown: "Reviewed" }, tag(completed));
  assert.equal(edited.json().done, true);
  assert.equal((await request("PATCH", item, 409, { done: false, expectedRevision: 1 }, tag(edited))).json().code, "STALE_TASK");
  await request("DELETE", item, 428, undefined, "*");
  await request("DELETE", item, 204, undefined, tag(edited));

  const group = await request("POST", base + "/groups", 201, { name: "Group" });
  const groupUrl = `/api/groups/${group.json().id}`;
  assert.equal((await request("GET", base + "/groups", 200)).json().groups[0].etag, tag(group));
  await request("PATCH", groupUrl, 428, { name: "Unsafe" });
  const renamed = await request("PATCH", groupUrl, 200, { name: "Reviewed" }, tag(group));
  await request("DELETE", groupUrl, 412, undefined, tag(group));
  await request("DELETE", groupUrl, 204, undefined, tag(renamed));

  const definition = { name: "View", scope: "all", boardIds: [], rules: [], completion: "all", showBody: false, showLatestComment: false };
  const view = await request("POST", "/api/custom-views", 201, definition);
  const viewUrl = `/api/custom-views/${view.json().id}`;
  assert.equal((await request("GET", "/api/custom-views", 200)).json().views[0].etag, tag(view));
  await request("PUT", viewUrl, 428, definition);
  const updated = await request("PUT", viewUrl, 200, { ...definition, name: "New view" }, tag(view));
  await request("DELETE", viewUrl, 412, undefined, tag(view));
  assert.equal((await request("DELETE", viewUrl + "?expectedVersion=1", 409, undefined, tag(updated))).json().code, "version_conflict");
  assert.equal((await request("GET", viewUrl, 200)).json().name, "New view");
  await request("DELETE", viewUrl, 204, undefined, tag(updated));
});

test("Completion settings review archived-inclusive counts and reject changes to the reviewed impact", async t => {
  const { request, board, base, create } = await fixture(t);
  const [todo, done] = board.lanes;
  const archived = await create("Archived", { isArchived: true });
  const url = base + "/completion-lanes";
  const review = await request("GET", url, 200);
  assert.deepEqual(review.json().laneIds, []);
  assert.deepEqual(review.json().lanes.map(({ id, ticketCount }: { id: number; ticketCount: number }) => [id, ticketCount]), [[todo.id, 1], [done.id, 0]]);
  await request("PUT", url, 428, { laneIds: [todo.id] });
  const added = await create("Concurrent addition");
  await request("PUT", url, 412, { laneIds: [todo.id] }, tag(review));
  assert.deepEqual((await request("GET", url, 200)).json().laneIds, []);
  await request("DELETE", `/api/tickets/${archived.json().id}`, 204, undefined, tag(archived));
  const substitute = await request("GET", url, 200);
  assert.equal(tag(substitute), tag(review), "same counts capture the same impact even when tickets are substituted");
  const result = await request("PUT", url, 200, { laneIds: [todo.id] }, tag(review));
  assert.deepEqual(result.json().laneIds, [todo.id]);
  assert.notEqual(tag(result), tag(review));
  assert.equal((await request("GET", `/api/tickets/${added.json().id}`, 200)).json().isResolved, true);
});
