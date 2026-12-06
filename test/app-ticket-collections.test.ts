import test from "node:test";
import assert from "node:assert/strict";
import { loadGroupTicketCollection, loadKanbanTicketCollections, loadListTicketCollection } from "../public/app-ticket-collections.js";
import { api } from "../public/app-api.js";

test("Group width metadata is optional and does not change the JSON page contract", async t => {
  const body = { tickets: [], page: { total: 0, nextCursor: null } };
  let header: string | null = "400";
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(body), {
    headers: header === null ? {} : { "X-Kanbalone-Max-Ticket-Id": header },
  }));
  for (const [value, expected] of [["400", 400], ["0", 0], [null, undefined], ["invalid", undefined], ["-1", undefined]] as const) {
    header = value;
    const result = await api("/api/boards/1/group-tickets?limit=200") as { maxTicketId?: number };
    assert.deepEqual(result, body);
    assert.equal(result.maxTicketId, expected);
  }
});

const page = <T extends {id:number}>(tickets: T[], revision:string) => ({tickets,page:{total:tickets.length,nextCursor:null},ticketRevision:revision});
test("moving a ticket between separately queried lanes yields one row without refetching lanes", async () => {
  let calls = 0;
  const result = await loadKanbanTicketCollections(async url => {
    const lane = new URL(url,"http://localhost").searchParams.get("lane_id");
    calls++;
    return page([{id:7, laneId:Number(lane)}], lane === "1" ? "1" : "2");
  },[{id:1},{id:2,isCompletionLane:true}],"/api/boards/1/tickets",{limits:new Map(),isCurrent:()=>true});
  assert.equal(calls,2);
  assert.deepEqual(result.tickets,[{id:7,laneId:2}]);
  assert.equal(result.completionPages[2].total,1);
});
test("completion lanes request the current expansion while other lanes use bounded full collection", async () => {
  const seen = new Map<string,string>();
  await loadKanbanTicketCollections(async url => {
    const query = new URL(url,"http://localhost").searchParams;
    seen.set(query.get("lane_id")!,`${query.get("limit")}:${query.get("order")}:${query.get("priority")}`);
    return page([],"1");
  },[{id:1},{id:2,isCompletionLane:true}],"/api/boards/1/tickets?priority=4",{limits:new Map([[2,55]]),isCurrent:()=>true});
  assert.equal(seen.get("1"),"200:position_asc:4");
  assert.equal(seen.get("2"),"55:completed_desc:4");
});
test("a reverse lane move keeps the newest individual read and drops the stale completion row", async () => {
  const result = await loadKanbanTicketCollections(async url => {
    const query = new URL(url, "http://localhost").searchParams;
    if (query.get("lane_id") === "1") return page([{ id: 7, laneId: 1 }], "2");
    if (query.has("cursor")) return page([{ id: 8, laneId: 2 }], "3");
    return {
      tickets: [{ id: 7, laneId: 2 }],
      page: { total: 2, nextCursor: "second-completion-page" },
      ticketRevision: "1",
    };
  }, [{ id: 1 }, { id: 2, isCompletionLane: true }], "/api/boards/1/tickets", { limits: new Map(), isCurrent: () => true });
  assert.deepEqual(result.tickets, [{ id: 7, laneId: 1 }, { id: 8, laneId: 2 }]);
  assert.deepEqual(result.completionPages[2].tickets, [{ id: 8, laneId: 2 }]);
});
test("List keeps live reference parents separate from exact matches and omits archived parents", async () => {
  const result = await loadListTicketCollection(async url => {
    const { pathname, searchParams: query } = new URL(url, "http://localhost");
    if (pathname.endsWith("/list-ticket-references")) {
      assert.equal(query.has("archived"), false);
      assert.equal(query.has("q"), false);
      return page([{id:2}, {id:3}, {id:8}], "1");
    }
    if (query.get("parent") === "none") {
      assert.equal(query.has("archived"), false);
      assert.equal(query.has("priority"), false);
      return page([{id:3}, {id:8}], "1");
    }
    assert.equal(query.get("priority"), "4");
    assert.equal(query.get("q"), "release");
    assert.equal(query.get("include_blocker_references"), "true");
    return page([{id:2, parentTicketId:1}, {id:4, parentTicketId:8}], "1");
  }, "/api/boards/1/tickets?priority=4&q=release", {isCurrent:()=>true});
  assert.deepEqual(result.tickets.map(ticket => ticket.id), [2, 4]);
  assert.deepEqual(result.contextTickets, [{id:8}]);
  assert.deepEqual(result.referenceTickets.map(ticket => ticket.id), [2, 3, 8]);
});

test("List loads matched rows, references and parents across revisions without refetching", async () => {
  let calls = 0;
  const result = await loadListTicketCollection(async url => {
    const { pathname, searchParams } = new URL(url, "http://localhost");
    calls++;
    if (pathname.endsWith("/list-ticket-references")) return page([{id:1}, {id:2}], "1");
    if (searchParams.has("parent")) return page([{id:1}], "3");
    return page([{id:2, parentTicketId:1}], "2");
  }, "/api/boards/1/tickets?priority=4", {isCurrent:()=>true});
  assert.equal(calls, 3);
  assert.deepEqual(result.contextTickets, [{id:1}]);
  assert.deepEqual(result.tickets, [{id:2, parentTicketId:1}]);
});

test("Group preserves family and scoped matches across projection revisions without refetching", async () => {
  let calls = 0;
  const result = await loadGroupTicketCollection(async url => {
    const { pathname, searchParams } = new URL(url, "http://localhost");
    calls++;
    assert.equal(pathname.endsWith("/list-ticket-references"), false);
    assert.equal(searchParams.get("groupId"), "5");
    if (pathname.endsWith("/group-tickets")) {
      assert.equal(searchParams.has("q"), false);
      return { ...page([{id:1, isArchived:true}, {id:2, parentTicketId:1}], "1"), maxTicketId: 400 };
    }
    assert.equal(searchParams.get("q"), "body term");
    assert.equal(searchParams.get("resolved"), "false");
    return page([{id:2}], "2");
  }, "/api/boards/1/tickets?groupId=5&q=body+term&resolved=false", {isCurrent:()=>true});
  assert.equal(calls, 2);
  assert.deepEqual(result.scope.tickets.map(ticket => ticket.id), [1, 2]);
  assert.deepEqual(result.matchingIds, [2]);
  assert.equal(result.matchingRevision, "2");
  assert.equal(result.boardIdDigits, 3);
});

test("No Group evaluates completion and archive flags on its scoped projection", async () => {
  const seen: string[] = [];
  const result = await loadGroupTicketCollection(async url => {
    seen.push(url);
    return page([{id:1, isArchived:true}, {id:2, isResolved:true}, {id:3}], "1");
  }, "/api/boards/1/tickets?ungrouped=true&archived=all&resolved=false", {isCurrent:()=>true});
  assert.equal(seen.length, 1);
  assert.ok(seen[0]?.startsWith("/api/boards/1/group-tickets?"));
  assert.deepEqual(result.matchingIds, [1, 3]);
  assert.equal(result.boardIdDigits, 1);
});
