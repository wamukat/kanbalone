import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";

test("unknown and mistyped mutation fields fail before changing stored data", async t => {
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(() => app.close());
  const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Strict", laneNames: ["Todo"] } })).json();
  const boardId = board.board.id;
  const laneId = board.lanes[0].id;
  const ticket = (await app.inject({ method: "POST", url: `/api/boards/${boardId}/tickets`, payload: { title: "Keep", laneId, bodyMarkdown: "Must keep" } })).json();
  const ticketUrl = `/api/tickets/${ticket.id}`;
  const tag = (await app.inject({ method: "POST", url: `/api/boards/${boardId}/tags`, payload: { name: "Tag" } })).json();
  const group = (await app.inject({ method: "POST", url: `/api/boards/${boardId}/groups`, payload: { name: "Group" } })).json();
  const comment = (await app.inject({ method: "POST", url: `${ticketUrl}/comments`, payload: { bodyMarkdown: "Comment" } })).json();
  const snapshot = async () => JSON.stringify({
    board: (await app.inject(`/api/boards/${boardId}/export`)).json(),
    ticket: (await app.inject(ticketUrl)).json(),
    activity: (await app.inject(`${ticketUrl}/activity`)).json(),
  });
  const before = await snapshot();
  const mutations = [
    { url: ticketUrl, payload: {} },
    { url: ticketUrl, payload: { updater: "No mutation" } },
    { url: ticketUrl, payload: { expectedEditToken: ticket.editToken } },
    { url: ticketUrl, payload: { expectedSelectedParents: [] } },
    { url: ticketUrl, payload: { titlle: "Typo" } },
    { url: ticketUrl, payload: { title: "Changed", mystery: 1 } },
    { url: ticketUrl, payload: { title: "Changed", id: ticket.id } },
    ...[null, 123, true].map(bodyMarkdown => ({ url: ticketUrl, payload: { bodyMarkdown } })),
    { url: ticketUrl, payload: { priority: "2" } },
    { url: ticketUrl, payload: { title: "" } },
    { url: ticketUrl, payload: { title: "Keep", updater: "\uD800" } },
    { url: ticketUrl, payload: { isArchived: "false" } },
    { url: ticketUrl, payload: { laneId: String(laneId) } },
    { url: ticketUrl, payload: { tagIds: [String(tag.id)] } },
    { url: ticketUrl, payload: { tagIds: tag.id } },
    { url: ticketUrl, payload: { groupResolution: { groupId: group.id, unknown: true } } },
    { url: ticketUrl, payload: { expectedSelectedParents: [{ ticketId: ticket.id, parentTicketId: null, unknown: true }] } },
    { url: `/api/boards/${boardId}`, payload: { name: "Changed", id: boardId } },
    { url: `/api/lanes/${laneId}`, payload: { name: "Changed", unknown: true } },
    { url: `/api/tags/${tag.id}`, payload: { name: "Changed", unknown: true } },
    { url: `/api/groups/${group.id}`, payload: { expectedRevision: group.revision, nam: "Typo" } },
    { url: `/api/comments/${comment.id}`, payload: { bodyMarkdown: "Changed", id: comment.id } },
    { url: `/api/comments/${comment.id}`, payload: { bodyMarkdown: "" } },
  ];
  for (const { url, payload } of mutations) {
    const response = await app.inject({ method: "PATCH", url, payload });
    assert.equal(response.statusCode, 400, `${url} ${JSON.stringify(payload)}: ${response.body}`);
    assert.equal(await snapshot(), before, "rejected requests must preserve data, timestamps and history");
  }
  assert.equal((await app.inject({ method: "POST", url: `${ticketUrl}/move`, payload: { boardId, laneId: 0 } })).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: `${ticketUrl}/tasks`, payload: { bodyMarkdown: "\uD800" } })).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: `${ticketUrl}/external-references/-invalid/refresh` })).statusCode, 400);
  assert.equal((await app.inject(`/api/boards/0`)).statusCode, 400);
  assert.equal((await app.inject(`/api/boards/${boardId}/tickets?lane_id=0`)).statusCode, 400);
  assert.equal((await app.inject({ method: "DELETE", url: `/api/custom-views/1?expectedVersion=${Number.MAX_SAFE_INTEGER + 1}` })).statusCode, 400);
  assert.equal(await snapshot(), before, "rejected request bounds must preserve data, timestamps and history");
  const viewBody = { name: "View", scope: "selected", boardIds: [boardId], rules: [{ boardId, mode: "all", tagIds: [], unknown: true }], completion: "all", showBody: false, showLatestComment: false };
  assert.equal((await app.inject({ method: "POST", url: "/api/custom-views", payload: viewBody })).statusCode, 400);
  assert.deepEqual((await app.inject("/api/custom-views")).json().views, []);
});

test("valid JSON, nullable fields, updater attribution and textual URL parameters remain supported", async t => {
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(() => app.close());
  const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Compatible", laneNames: ["Todo"] } })).json();
  const created = await app.inject({ method: "POST", url: `/api/boards/${board.board.id}/tickets`, payload: { title: "Typed", laneId: board.lanes[0].id, parentTicketId: null, groupId: null, bodyMarkdown: "Clear explicitly", updater: "Typed client" } });
  assert.equal(created.statusCode, 201, created.body);
  const ticket = created.json();
  const edited = await app.inject({ method: "PATCH", url: `/api/tickets/${ticket.id}`, payload: { bodyMarkdown: "", parentTicketId: null, priority: 2, isArchived: false, updater: "Typed client" } });
  assert.equal(edited.statusCode, 200, edited.body);
  assert.equal(edited.json().bodyMarkdown, "");
  assert.match((await app.inject(`/api/tickets/${ticket.id}/activity`)).body, /Typed client/);
  const page = await app.inject(`/api/boards/${board.board.id}/tickets?limit=1&lane_id=${board.lanes[0].id}&resolved=false`);
  assert.equal(page.statusCode, 200, page.body);
  assert.equal(page.json().tickets[0].id, ticket.id);
  assert.equal((await app.inject(`/api/boards/${board.board.id}/tickets?limt=1`)).statusCode, 400);
  const exported = (await app.inject(`/api/boards/${board.board.id}/export`)).json();
  const imported = await app.inject({ method: "POST", url: "/api/boards/import", payload: exported });
  assert.equal(imported.statusCode, 201, imported.body);
  const importedTickets = (await app.inject(`/api/boards/${imported.json().board.id}/tickets`)).json().tickets;
  assert.equal(importedTickets[0].title, "Typed");
  const { formatVersion, groups, tickets, ...legacyBoard } = exported;
  const legacy = await app.inject({
    method: "POST", url: "/api/boards/import",
    payload: { ...legacyBoard, tickets: tickets.map(({ groupId, ...row }: Record<string, unknown>) => row) },
  });
  assert.equal(legacy.statusCode, 201, legacy.body);
  const task = await app.inject({
    method: "POST", url: `/api/tickets/${ticket.id}/tasks`,
    payload: { bodyMarkdown: "😀", updater: "😀" },
  });
  assert.equal(task.statusCode, 201, task.body);
  assert.equal(task.json().bodyMarkdown, "😀");
  assert.ok((await app.inject(`/api/tickets/${ticket.id}/activity`)).json().activity.some((entry: { updater: string }) => entry.updater === "😀"));
});
