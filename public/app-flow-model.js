// @ts-check
/** @typedef {import("./app-flow-model.js").FlowTicket} FlowTicket */
/** @typedef {import("./app-flow-model.js").FlowLane} FlowLane */
/** @typedef {import("./app-flow-model.js").FlowEdge} FlowEdge */

// Build the execution and display graphs from the same complete board snapshot.
// Only the execution scope can supply simulated completions.
/** @template {FlowTicket} Ticket
 * @param {Ticket[]} tickets
 * @param {FlowLane[]} lanes
 * @param {number | null} rootId
 */
export function createFlow(tickets, lanes, rootId = null) {
  const byId = new Map(tickets.map(ticket => [ticket.id, ticket]));
  const laneById = new Map(lanes.map(lane => [lane.id, lane]));
  const live = tickets.filter(ticket => !ticket.isArchived);
  /** @type {Map<number, number[]>} */ const children = new Map();
  for (const ticket of live) {
    if (ticket.parentTicketId == null) continue;
    const siblings = children.get(ticket.parentTicketId) ?? [];
    siblings.push(ticket.id);
    children.set(ticket.parentTicketId, siblings);
  }
  const isParent = (/** @type {number} */ id) => children.has(id) || byId.get(id)?.hasChildren === true;
  const taskWait = (/** @type {number} */ id) => {
    const ticket = byId.get(id);
    return isParent(id) && (ticket?.taskCount ?? 0) > (ticket?.doneTaskCount ?? 0);
  };
  /** @type {Map<number, number[]>} */ const blockers = new Map();
  /** @type {Map<number, number[]>} */ const requirements = new Map();
  /** @type {Map<number, number[]>} */ const successors = new Map();
  for (const ticket of live) {
    const explicit = (ticket.blockerIds ?? []).filter(id => !byId.get(id)?.isArchived);
    blockers.set(ticket.id, explicit);
    const inputs = [...new Set([...explicit, ...children.get(ticket.id) ?? []])];
    requirements.set(ticket.id, inputs);
    for (const id of inputs) {
      const outgoing = successors.get(id) ?? [];
      outgoing.push(ticket.id);
      successors.set(id, outgoing);
    }
  }
  /** @type {Set<number>} */ const allowed = new Set();
  if (rootId == null) {
    for (const ticket of live) allowed.add(ticket.id);
  } else {
    const queue = [rootId];
    for (const id of queue) {
      const ticket = byId.get(id);
      if (allowed.has(id) || !ticket || ticket.isArchived) continue;
      allowed.add(id);
      queue.push(...children.get(id) ?? []);
    }
  }
  const excluded = (/** @type {number} */ id) => {
    const lane = laneById.get(byId.get(id)?.laneId ?? 0);
    return !lane || lane.isProgressExcludedLane === true;
  };
  const sort = (/** @type {Ticket} */ a, /** @type {Ticket} */ b) => (laneById.get(b.laneId ?? 0)?.position ?? -1) - (laneById.get(a.laneId ?? 0)?.position ?? -1)
    || a.position - b.position || a.id - b.id;
  const work = live.filter(ticket => allowed.has(ticket.id) && !isParent(ticket.id) && !ticket.isResolved && !excluded(ticket.id))
    .sort(sort).map(ticket => ticket.id);
  const workIds = new Set(work);

  function progress(/** @type {number[]} */ trial = []) {
    /** @type {Set<number>} */ const done = new Set();
    const pending = new Map([...requirements].map(([id, inputs]) => [id, inputs.length]));
    const canJoin = (/** @type {number} */ id) => children.has(id) && !taskWait(id);
    function complete(/** @type {number[]} */ ids) {
      const queue = [...ids];
      for (const id of queue) {
        if (done.has(id)) continue;
        done.add(id);
        for (const next of successors.get(id) ?? []) {
          const remaining = (pending.get(next) ?? 0) - 1;
          pending.set(next, remaining);
          if (remaining === 0 && canJoin(next)) queue.push(next);
        }
      }
    }
    complete([...live.filter(ticket => ticket.isResolved && !isParent(ticket.id)).map(ticket => ticket.id),
      ...trial.filter(id => workIds.has(id))]);
    const next = () => work.find(id => !done.has(id) && pending.get(id) === 0);
    return { done, next, complete };
  }
  const initial = progress().done;
  /** @type {Set<number>} */ const visibleIds = new Set();
  const queue = rootId == null
    ? live.filter(ticket => !initial.has(ticket.id) && !excluded(ticket.id)).map(ticket => ticket.id)
    : [...allowed];
  // Include the connected family and dependency context. A selected subtree
  // follows only prerequisites outside its scope, never unrelated successors.
  for (const id of queue) {
    const ticket = byId.get(id);
    if (visibleIds.has(id) || !ticket || ticket.isArchived) continue;
    visibleIds.add(id);
    queue.push(...requirements.get(id) ?? []);
    if (rootId == null) queue.push(...successors.get(id) ?? []);
  }
  const projection = live.filter(ticket => visibleIds.has(ticket.id));
  /** @type {FlowEdge[]} */ const edges = [];
  for (const ticket of projection) {
    for (const id of blockers.get(ticket.id) ?? []) {
      if (visibleIds.has(id)) edges.push({ from: id, to: ticket.id, kind: "blocker" });
    }
    for (const id of children.get(ticket.id) ?? []) {
      if (visibleIds.has(id)) edges.push({ from: id, to: ticket.id, kind: "child" });
    }
  }
  const { columns } = flowColumns(projection.map(ticket => ticket.id), edges);
  projection.sort((a, b) => (columns.get(a.id) ?? 0) - (columns.get(b.id) ?? 0)
    || Number(initial.has(a.id)) - Number(initial.has(b.id)) || sort(a, b));

  function inspect(/** @type {number[]} */ trial, /** @type {boolean} */ unfinishedOnly) {
    const current = progress(trial);
    const done = new Set(current.done);
    const plan = [];
    for (let id = current.next(); id !== undefined; id = current.next()) {
      plan.push(id);
      current.complete([id]);
    }
    const visible = projection.filter(ticket => !unfinishedOnly || !done.has(ticket.id));
    const ids = new Set(visible.map(ticket => ticket.id));
    const incomplete = projection.filter(ticket => !done.has(ticket.id)).map(ticket => ticket.id);
    const { cyclic } = flowColumns(incomplete, edges.filter(edge => !done.has(edge.from) && !done.has(edge.to)));
    return {
      done, plan, visible, cyclic, edges: edges.filter(edge => ids.has(edge.from) && ids.has(edge.to)),
      run: plan[0],
      waits: (/** @type {number} */ id) => (requirements.get(id) ?? []).filter(input => !done.has(input)),
    };
  }
  return { byId, children, isParent, taskWait, blockers, excluded, allowed, columns, work, inspect };
}

function flowColumns(/** @type {number[]} */ ids, /** @type {FlowEdge[]} */ edges) {
  const parents = new Map(ids.map(id => [id, new Set(/** @type {number[]} */ ([]))]));
  const children = new Map(ids.map(id => [id, new Set(/** @type {number[]} */ ([]))]));
  for (const { from, to } of edges) {
    parents.get(to)?.add(from);
    children.get(from)?.add(to);
  }
  const columns = new Map(ids.map(id => [id, 0]));
  const ordered = ids.filter(id => parents.get(id)?.size === 0);
  let max = 0;
  for (const id of ordered) {
    for (const next of children.get(id) ?? []) {
      const column = Math.max(columns.get(next) ?? 0, (columns.get(id) ?? 0) + 1);
      columns.set(next, column);
      max = Math.max(max, column);
      const inputs = parents.get(next);
      inputs?.delete(id);
      if (inputs?.size === 0) ordered.push(next);
    }
  }
  // These vertices are either in a cycle or depend on one. The completion
  // calculation still checks actual prerequisites, including resolved leaves.
  const cyclic = new Set(ids.filter(id => (parents.get(id)?.size ?? 0) > 0));
  for (const id of cyclic) columns.set(id, max + 1);
  return { columns, cyclic };
}
