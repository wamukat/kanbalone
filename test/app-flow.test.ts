import assert from "node:assert/strict";
import test from "node:test";
import { createFlow, type FlowTicket } from "../public/app-flow-model.js";
import { loadFlowSnapshot } from "../public/app-flow-snapshot.js";
import type { BoardShellView } from "../src/types.js";

const lanes = [
  { id: 1, position: 0 }, { id: 2, position: 1 },
  { id: 3, position: 2, isProgressExcludedLane: true },
];
const ticket = (id: number, fields: Partial<FlowTicket> = {}): FlowTicket =>
  ({ id, laneId: 1, position: id, ...fields });

test("flow keeps parallel branches in one stage while planned order uses lane and row priority", () => {
  const model = createFlow([
    ticket(1, { taskCount: 1, doneTaskCount: 1 }),
    ticket(2, { parentTicketId: 1, isResolved: true }),
    ticket(3, { parentTicketId: 1, laneId: 2 }),
    ticket(4, { parentTicketId: 1, blockerIds: [2, 3], position: 2 }),
    ticket(5, { parentTicketId: 1, blockerIds: [2, 3], position: 1 }),
    ticket(6, { parentTicketId: 1, blockerIds: [4, 5] }),
    ticket(7, { blockerIds: [1] }),
    ticket(8, { isResolved: true }),
    ticket(9, { isResolved: true, blockerIds: [3] }),
  ], lanes);
  const initial = model.inspect(false);
  assert.deepEqual(model.plan, [3, 5, 4, 6, 7]);
  assert.equal(model.columns.get(4), model.columns.get(5));
  assert.ok(model.columns.get(6)! < model.columns.get(1)!);
  assert.ok(initial.edges.some(edge => edge.from === 2 && edge.to === 4));
  assert.ok(!initial.visible.some(item => item.id === 8), "unrelated completed ticket is not part of the board flow");
  assert.ok(initial.visible.some(item => item.id === 9), "connected completed successor remains visible");
  const filtered = model.inspect(true);
  assert.ok(filtered.edges.every(edge => ![2, 9].includes(edge.from) && edge.to !== 9));
  assert.deepEqual(model.waits(6), [4, 5]);
  assert.equal(model.done.has(1), false, "forecasting the order does not complete the displayed parent");
});

test("flow hides excluded tickets and edges while retaining their actual completion conditions", () => {
  const model = createFlow([
    ticket(1), ticket(2, { parentTicketId: 1, laneId: 3 }),
    ticket(3, { blockerIds: [2] }),
    ticket(4, { laneId: 3 }), ticket(5, { parentTicketId: 4 }),
    ticket(6, { blockerIds: [4] }),
    ticket(7, { laneId: 3, isResolved: true }), ticket(8, { blockerIds: [7] }),
    ticket(9, { blockerIds: [5] }),
  ], lanes);

  assert.deepEqual(model.plan, [5, 8, 9]);
  assert.deepEqual(model.waits(1), [2]);
  assert.deepEqual(model.waits(3), [2]);
  assert.deepEqual(model.waits(6), [4], "forecasting the child cannot complete its excluded parent");
  assert.deepEqual(model.waits(8), [], "completed hidden prerequisites satisfy their dependencies");
  for (const onlyOpen of [false, true]) {
    const { visible, edges } = model.inspect(onlyOpen);
    assert.deepEqual(visible.map(item => item.id).sort((a, b) => a - b), [1, 3, 5, 6, 8, 9]);
    assert.deepEqual(edges, [{ from: 5, to: 9, kind: "blocker" }]);
  }
});

test("flow reflects saved progress through nested joins, parent Tasks, and missing prerequisites", () => {
  const inputs = [
    ticket(1, { isResolved: true, taskCount: 1, doneTaskCount: 0 }),
    ticket(2, { parentTicketId: 1, taskCount: 1, doneTaskCount: 1 }),
    ticket(3, { parentTicketId: 2, blockerIds: [4, 5] }),
    ticket(4, { isArchived: true }),
    ticket(5),
    ticket(6, { blockerIds: [123] }),
    ticket(7, { blockerIds: [1] }),
  ];
  const model = createFlow(inputs, lanes);
  assert.deepEqual(model.waits(3), [5]);
  assert.deepEqual(model.plan, [5, 3]);
  assert.deepEqual(model.waits(6), [123]);
  inputs[2].isResolved = true;
  inputs[4].isResolved = true;
  const result = createFlow(inputs, lanes);
  assert.equal(result.done.has(2), true);
  assert.equal(result.done.has(1), false);
  inputs[0].doneTaskCount = 1;
  assert.equal(createFlow(inputs, lanes).done.has(1), true);
});

test("a child waiting on its own parent does not stop unrelated ready work", () => {
  const model = createFlow([
    ticket(1), ticket(2, { parentTicketId: 1, blockerIds: [1] }),
    ticket(3, { blockerIds: [2] }), ticket(4),
  ], lanes);
  assert.deepEqual([...model.cyclic], [1, 2, 3]);
  assert.deepEqual(model.plan, [4]);
  assert.deepEqual(model.waits(3), [2]);
});

test("an already completed prerequisite breaks a historical cycle for the planned order", () => {
  const model = createFlow([
    ticket(1, { isResolved: true, blockerIds: [3] }),
    ticket(2, { blockerIds: [1, 4] }), ticket(3, { blockerIds: [2] }), ticket(4),
  ], lanes);
  assert.deepEqual(model.plan, [4, 2, 3]);
  assert.deepEqual(model.waits(2), [4]);
  assert.equal(model.cyclic.has(2), false);
  assert.equal(model.inspect(false).visible[0].id, 4);
});

test("flow retries a mixed-revision read and returns the complete archived-inclusive snapshot", async () => {
  const shell: BoardShellView = {
    board: { id: 1, name: "Board", position: 0, createdAt: "", updatedAt: "" },
    lanes: [], tags: [],
  };
  const calls: string[] = [];
  const result = await loadFlowSnapshot(async url => {
    const parsed = new URL(url, "http://localhost");
    if (parsed.pathname === "/api/boards/1") return shell;
    assert.equal(parsed.searchParams.get("archived"), "all");
    assert.equal(parsed.searchParams.get("order"), "id_asc");
    const cursor = parsed.searchParams.get("cursor");
    calls.push(cursor ?? "first");
    const revision = calls.length === 1 ? "7" : "8";
    return {
      tickets: [cursor ? { id: 2, isArchived: true } : { id: 1, isResolved: revision === "8" }],
      ticketRevision: revision,
      page: { total: 2, nextCursor: cursor ? null : "second" },
    };
  }, shell, { isCurrent: () => true });
  assert.deepEqual(calls, ["first", "second", "first", "second"]);
  assert.equal(result?.flowRevision, "8");
  assert.deepEqual(result?.tickets, [{ id: 1, isResolved: true }, { id: 2, isArchived: true }]);
});
