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

test("flow keeps parallel branches in one stage while the trial uses lane and row order", () => {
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
  const initial = model.inspect([], false);
  assert.deepEqual(initial.plan, [3, 5, 4, 6, 7]);
  assert.equal(model.columns.get(4), model.columns.get(5));
  assert.ok(model.columns.get(6)! < model.columns.get(1)!);
  assert.ok(initial.edges.some(edge => edge.from === 2 && edge.to === 4));
  assert.ok(!initial.visible.some(item => item.id === 8), "unrelated completed ticket is not part of the board flow");
  assert.ok(initial.visible.some(item => item.id === 9), "connected completed successor remains visible");
  const filtered = model.inspect([3, 5], true);
  assert.deepEqual(filtered.plan, [4, 6, 7]);
  assert.ok(filtered.edges.every(edge => ![2, 3, 5].includes(edge.from)));
  assert.deepEqual(filtered.waits(6), [4]);
  assert.equal(filtered.done.has(1), false);
  assert.equal(model.inspect([3, 5, 4, 6], true).done.has(1), true);
});

test("flow waits for nested completion, parent Tasks and out-of-scope prerequisites", () => {
  const inputs = [
    ticket(1, { isResolved: true, taskCount: 1, doneTaskCount: 0 }),
    ticket(2, { parentTicketId: 1, taskCount: 1, doneTaskCount: 1 }),
    ticket(3, { parentTicketId: 2, blockerIds: [4, 5] }),
    ticket(4, { isArchived: true }),
    ticket(5),
    ticket(6, { parentTicketId: 1, laneId: 3 }),
    ticket(7, { parentTicketId: 1, blockerIds: [123] }),
    ticket(8, { parentTicketId: 1, blockerIds: [6] }),
  ];
  const model = createFlow(inputs, lanes, 1);
  assert.deepEqual(model.inspect([], false).waits(3), [5]);
  assert.deepEqual(model.inspect([], false).plan, []);
  assert.deepEqual(model.inspect([], false).waits(8), [6]);
  assert.deepEqual(model.inspect([], false).waits(7), [123]);
  inputs[4].isResolved = true;
  const result = createFlow(inputs, lanes, 1).inspect([3], false);
  assert.equal(result.done.has(2), true);
  assert.equal(result.done.has(1), false);
  const family = [inputs[0], inputs[1], inputs[2], inputs[3], inputs[4]];
  assert.equal(createFlow(family, lanes, 1).inspect([3], false).done.has(1), false);
  family[0].doneTaskCount = 1;
  assert.equal(createFlow(family, lanes, 1).inspect([3], false).done.has(1), true);
});

test("a child waiting on its own parent does not stop unrelated ready work", () => {
  const model = createFlow([
    ticket(1), ticket(2, { parentTicketId: 1, blockerIds: [1] }),
    ticket(3, { blockerIds: [2] }), ticket(4),
  ], lanes);
  assert.deepEqual([...model.inspect([], false).cyclic], [1, 2, 3]);
  assert.deepEqual(model.inspect([], false).plan, [4]);
  assert.deepEqual(model.inspect([4], false).waits(3), [2]);
});

test("an already completed prerequisite breaks a historical cycle for the trial", () => {
  const model = createFlow([
    ticket(1, { isResolved: true, blockerIds: [3] }),
    ticket(2, { blockerIds: [1, 4] }), ticket(3, { blockerIds: [2] }), ticket(4),
  ], lanes);
  const initial = model.inspect([], false);
  assert.deepEqual(initial.plan, [4, 2, 3]);
  assert.deepEqual(initial.waits(2), [4]);
  assert.equal(initial.cyclic.has(2), false);
  assert.equal(initial.visible[0].id, 4);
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
