import { createFlow } from "./app-flow-model.js";
import { t } from "./app-i18n.js";
import { icon } from "./icons.js";

const cardSelector = "[data-flow-ticket]";
const nodeSelector = "[data-flow-node]";
const titleSelector = id => `#flow-open-ticket-${id}`;
const maxTaskReads = 4;

export function createFlowBoard({ state, elements, api, openEditor, escapeHtml: esc, refreshBoardDetail, hasActiveTicketFilters, showToast }) {
  const host = elements.flowBoard;
  let detail = null;
  let boardId = null;
  let signature = "";
  let model;
  let loading = false;
  let sourceError = "";
  let onlyOpen = false;
  let graphObserver;
  let hoveredNode = null;
  let openRequest = 0;
  let redrawGraph = null;
  let wireFrame = 0;
  let visibleTaskOwners = new Set();
  const taskResults = new Map();
  const taskRequests = new Map();
  const expandedTasks = new Set();

  const tr = (text, values) => esc(t(text, values));
  const refs = ids => ids.map(id => `#${id}`).join(", ");
  const preferenceKey = id => `kanbalone:flow-unfinished:${id}`;
  const isCurrent = () => state.viewMode === "flow" && state.activeBoardId === boardId
    && !elements.shell.classList.contains("custom-view-active");

  function disconnectGraph() {
    hoveredNode = null;
    graphObserver?.disconnect();
    graphObserver = undefined;
    cancelAnimationFrame(wireFrame);
    wireFrame = 0;
    redrawGraph = null;
  }

  function clear() {
    openRequest++;
    disconnectGraph();
    visibleTaskOwners.clear();
    expandedTasks.clear();
    taskResults.clear();
    for (const controller of taskRequests.values()) controller.abort();
    detail = null;
    model = undefined;
    signature = "";
    boardId = null;
    sourceError = "";
    host.replaceChildren();
  }

  function start(id) {
    if (id !== boardId) {
      clear();
      boardId = id;
      try { onlyOpen = localStorage.getItem(preferenceKey(id)) === "true"; }
      catch { onlyOpen = false; }
    }
    loading = true;
    sourceError = "";
    if (detail) paint();
    else host.innerHTML = `<p class="muted" role="status">${tr("Loading flow…")}</p>`;
  }

  function fail(message) {
    loading = false;
    sourceError = message;
    if (detail) paint();
    else host.innerHTML = `<p role="status">${esc(message)}</p><button type="button" data-flow-action="refresh">${tr("Refresh flow")}</button>`;
  }

  function load(next) {
    if (!next) {
      clear();
      return;
    }
    if (boardId !== next.board.id) start(next.board.id);
    const firstLoad = !detail;
    // Include the actual flow inputs for lane changes or servers that omit the revision header.
    const key = JSON.stringify([next.flowRevision, next.lanes.map(lane =>
      [lane.id, lane.name, lane.position, lane.isProgressExcludedLane]), next.tickets.map(ticket =>
      [ticket.id, ticket.title, ticket.laneId, ticket.position, ticket.parentTicketId, ticket.hasChildren,
        ticket.isArchived, ticket.isResolved, ticket.blockerIds, ticket.taskCount, ticket.doneTaskCount])]);
    loading = false;
    sourceError = "";
    detail = next;
    if (key !== signature) {
      signature = key;
      taskResults.clear();
      for (const controller of taskRequests.values()) controller.abort();
      model = createFlow(detail.tickets, detail.lanes);
    }
    paint(firstLoad);
  }

  function describeProgress(id) {
    if (model.done.has(id)) return t(model.isParent(id) ? "Join complete" : "Completed");
    if (model.plan[0] === id) return t("Next ready ticket");
    const waits = model.waits(id);
    const excluded = waits.filter(model.excluded);
    const visible = waits.filter(input => !model.excluded(input));
    return [
      visible.length && t("Waiting on {refs}", { refs: refs(visible) }),
      excluded.length && t("Waiting on progress-excluded tickets {refs}", { refs: refs(excluded) }),
      model.taskWait(id) && t("Waiting for parent Tasks"),
      model.cyclic.has(id) && t("Waiting on a dependency cycle"),
    ].filter(Boolean).join(" · ");
  }

  function renderTaskStack(id) {
    const result = taskResults.get(id);
    if (!result) return `<span class="flow-task-message muted">${tr("Loading Tasks…")}</span>`;
    if (result.error) return `<div class="flow-task-message" role="status">
      <span>${tr("Could not load Tasks")}</span>
      <button type="button" data-flow-task-retry="${id}" aria-label="${tr("Retry Tasks for #{id}", { id })}">${tr("Retry")}</button>
    </div>`;
    return result.items.map(({ number, preview, done }) => `
      <button type="button" id="flow-open-task-${id}-${number}" class="flow-task${done ? " is-done" : ""}"
        data-flow-node="task-${id}-${number}" data-flow-open="${id}" title="${esc(preview)}">
        <span class="flow-task-label">
          ${tr("Task {number}", { number })}
          <span class="flow-task-mark" aria-hidden="true">${done ? "✓" : "○"}</span>
          <span class="visually-hidden">${tr(done ? "Completed" : "Incomplete")}</span>
        </span>
        <span class="flow-task-body">${esc(preview)}</span>
      </button>`).join("");
  }

  function syncTaskLoads(tickets) {
    visibleTaskOwners = new Set(tickets.filter(ticket => ticket.taskCount > 0 && expandedTasks.has(ticket.id)).map(ticket => ticket.id));
    for (const [id, controller] of taskRequests) {
      if (!visibleTaskOwners.has(id)) controller.abort();
    }
    pumpTasks();
  }

  function pumpTasks() {
    if (!isCurrent() || loading) return;
    for (const id of visibleTaskOwners) {
      if (taskRequests.size >= maxTaskReads) return;
      if (!taskResults.has(id) && !taskRequests.has(id)) void readTasks(id);
    }
  }

  async function readTasks(id) {
    const controller = new AbortController();
    taskRequests.set(id, controller);
    // Abort invalidates requests from previous snapshots as well as hidden stacks.
    const accepts = () => !controller.signal.aborted && !loading && isCurrent() && visibleTaskOwners.has(id);
    try {
      const result = await api(`/api/tickets/${id}/tasks`, { signal: controller.signal });
      if (accepts()) {
        const template = document.createElement("template");
        const items = result.tasks.map(task => {
          // Extract plain text from the server-rendered Task without mounting its markup.
          template.innerHTML = task.bodyHtml;
          const preview = template.content.textContent.trim() || task.bodyMarkdown;
          return { number: Number(task.number), preview, done: task.done };
        });
        taskResults.set(id, { items });
      }
    } catch {
      if (accepts()) taskResults.set(id, { error: true });
    } finally {
      taskRequests.delete(id);
      if (accepts() && taskResults.has(id)) updateTaskStack(id);
      pumpTasks();
    }
  }

  function updateTaskStack(id) {
    const stack = host.querySelector(`[data-flow-task-owner="${id}"]`);
    if (!stack) return;
    const focused = stack.contains(document.activeElement);
    stack.innerHTML = renderTaskStack(id);
    if (focused) {
      const focus = stack.querySelector("button") ?? host.querySelector(titleSelector(id));
      focus?.focus({ preventScroll: true });
    }
    if (!wireFrame) wireFrame = requestAnimationFrame(() => {
      wireFrame = 0;
      redrawGraph?.();
    });
  }

  function flowEmptyMessage() {
    if (onlyOpen && model.inspect(false).visible.length) return "No unfinished tickets. Clear the filter to show completed tickets.";
    if (!detail.tickets.length) return "Add a ticket in Kanban to start a flow.";
    const unarchived = detail.tickets.filter(ticket => !ticket.isArchived);
    if (!unarchived.length) return "All tickets are archived.";
    if (unarchived.every(ticket => model.excluded(ticket.id))) {
      return "All unarchived tickets are in progress-excluded lanes. Review the lane settings in Kanban.";
    }
    return "No unfinished tickets in the progress scope. Completed tickets are shown with related unfinished work.";
  }

  function renderPlan(next, singleColumn) {
    if (!next) return "";
    const items = model.plan.map(id => {
      const label = tr(singleColumn ? "Show #{id} in list: {title}" : "Show #{id} in diagram: {title}", { id, title: model.byId.get(id).title });
      return `<li${id === next ? ' aria-current="step"' : ""}><button type="button" class="ghost"
        id="flow-jump-${id}" data-flow-jump="${id}" title="${label}" aria-label="${label}">#${id}</button></li>`;
    });
    const list = `<ol class="flow-plan" aria-label="${tr("Planned order")}">${items.join("")}</ol>`;
    if (items.length <= 8) return list;
    const expanded = host.querySelector(".flow-plan-details")?.open;
    return `<details class="flow-plan-details"${expanded ? " open" : ""}>
      <summary id="flow-plan-toggle">${tr("Planned order")} (${items.length})</summary>${list}</details>`;
  }

  function paint(revealNext = false) {
    if (!detail || !model) return;
    const scroll = host.querySelector(".flow-scroll");
    const offset = [scroll?.scrollLeft ?? 0, scroll?.scrollTop ?? 0];
    const planScroll = host.querySelector(".flow-plan")?.scrollTop ?? 0;
    const previousFocus = host.contains(document.activeElement) ? document.activeElement : null;
    const focusedId = previousFocus?.id;
    const focusedAction = previousFocus?.dataset.flowAction;
    const focusedRetry = previousFocus?.dataset.flowTaskRetry;
    const focusedOwner = previousFocus?.dataset.flowOpen ?? focusedRetry;
    const current = model.inspect(onlyOpen);
    const next = model.plan[0];
    const message = sourceError || (loading ? t("Refreshing flow…") : "");
    const filterHidesAll = onlyOpen && !current.visible.length && model.inspect(false).visible.length > 0;
    let firstColumn = Infinity, lastColumn = 0;
    for (const ticket of current.visible) {
      const column = model.columns.get(ticket.id);
      firstColumn = Math.min(firstColumn, column);
      lastColumn = Math.max(lastColumn, column);
    }
    const columns = lastColumn - firstColumn + 1;
    const showsTasks = current.visible.some(ticket => ticket.taskCount > 0 && expandedTasks.has(ticket.id));
    const singleColumn = columns === 1 && !current.edges.length && !showsTasks;
    const readyStatus = next ? tr("Next ready ticket: {ref}", { ref: refs([next]) })
      : current.visible.length ? tr(singleColumn ? "No ticket ready" : "No ticket ready. Check the waiting reasons in the diagram.") : "";
    disconnectGraph();
    host.innerHTML = `
      <div class="flow-toolbar">
        <label class="flow-check"><input type="checkbox" id="flow-unfinished" ${onlyOpen ? "checked" : ""}> ${tr("Show unfinished only")}</label>
        <button type="button" class="icon-button ghost" data-flow-action="refresh" aria-label="${tr("Refresh flow")}" title="${tr("Refresh flow")}">${icon("rotate-ccw")}</button>
        ${hasActiveTicketFilters() ? `<span class="flow-filter-scope muted">${tr("Board search and filters do not apply in Flow.")}</span>` : ""}
      </div>
      ${readyStatus || message ? `<div class="flow-summary" aria-live="polite">
        ${readyStatus ? `<span>${readyStatus}</span>` : ""}
        ${next ? `<strong class="flow-next-title" title="${esc(model.byId.get(next).title)}">${esc(model.byId.get(next).title)}</strong>
          <button type="button" class="ghost filter-text-action" data-flow-jump="${next}" id="flow-show-next">${tr(singleColumn ? "Show in list" : "Show in diagram")}</button>` : ""}
        ${message ? `<span class="flow-notice">${esc(message)}</span>` : ""}
      </div>` : ""}
      ${renderPlan(next, singleColumn)}
      ${current.visible.length ? `
        ${singleColumn ? "" : `<div class="flow-legend muted"><span>${tr("Dependency")}</span><span>${tr("Child completion")}</span>${showsTasks ? `<span>${tr("Task")}</span>` : ""}</div>`}
        <div class="flow-scroll" role="region" aria-label="${tr(singleColumn ? "Ticket list" : "Ticket dependency diagram")}" tabindex="0">
          <div class="flow-graph${singleColumn ? " flow-graph-wide-titles" : ""}" style="--flow-columns:${columns}">
            <svg class="flow-wires" aria-hidden="true">
              <defs>
                <marker id="flow-blocker-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z"/></marker>
                <marker id="flow-child-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z"/></marker>
                <marker id="flow-highlight-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z"/></marker>
              </defs>
              <g></g>
            </svg>
            ${current.visible.map(ticket => {
              const id = ticket.id;
              const hasTasks = ticket.taskCount > 0;
              const tasksOpen = hasTasks && expandedTasks.has(id);
              const taskLabel = tr(tasksOpen ? "Hide Tasks for #{id}" : "Show Tasks for #{id}", { id });
              const done = model.done.has(id);
              const progress = describeProgress(id);
              const tooltip = progress ? `${ticket.title}\n${progress}` : ticket.title;
              return `<div class="flow-ticket-group${tasksOpen ? " has-task-column" : ""}" style="grid-column:${model.columns.get(id) - firstColumn + 1}">
                <article class="flow-card${done ? " is-done" : ""}${next === id ? " is-next" : ""}" data-flow-ticket="${id}" data-flow-node="${id}">
                  <span class="flow-card-identity"><span class="flow-card-id">#${id}</span>
                    ${hasTasks ? `<button type="button" id="flow-toggle-tasks-${id}" class="flow-task-toggle ghost" data-flow-toggle-tasks="${id}" aria-expanded="${tasksOpen}" aria-controls="flow-tasks-${id}" aria-label="${taskLabel}" title="${taskLabel}">${tr("Task")} ${ticket.taskCount}${icon("chevron-right")}</button>` : ""}
                  </span>
                  <button type="button" id="flow-open-ticket-${id}" class="flow-card-title" data-flow-open="${id}"
                    title="${esc(tooltip)}"${progress ? ` aria-description="${esc(progress)}"` : ""}>${esc(ticket.title)}</button>
                </article>
                ${hasTasks ? `<div id="flow-tasks-${id}"${tasksOpen ? ` class="flow-task-stack" data-flow-task-owner="${id}"` : " hidden"}>${tasksOpen ? renderTaskStack(id) : ""}</div>` : ""}
              </div>`;
            }).join("")}
          </div>
        </div>` : `<div class="flow-empty">
          <span role="status">${tr(flowEmptyMessage())}</span>
          ${filterHidesAll ? "" : `<button type="button" class="ghost" data-flow-action="kanban">${tr("Open Kanban")}</button>`}
        </div>`}`;
    const after = host.querySelector(".flow-scroll");
    if (after) {
      [after.scrollLeft, after.scrollTop] = offset;
      const graph = after.querySelector(".flow-graph");
      redrawGraph = () => {
        if (!graph.isConnected) return;
        if (!hoveredNode?.isConnected || !hoveredNode.matches(":hover")) hoveredNode = null;
        drawWires(graph, current.edges);
        syncHighlight();
      };
      redrawGraph();
      graphObserver = new ResizeObserver(redrawGraph);
      graphObserver.observe(graph);
      graphObserver.observe(after);
      if (revealNext && next != null) revealCard(after, next);
    }
    const plan = host.querySelector(".flow-plan");
    if (plan && planScroll) plan.scrollTop = planScroll;
    const focus = focusedId ? host.querySelector(`#${focusedId}`) : focusedRetry
      ? host.querySelector(`[data-flow-task-retry="${focusedRetry}"]`) : focusedAction
        ? host.querySelector(`[data-flow-action="${focusedAction}"]`) : null;
    if (focus && !focus.disabled) focus.focus({ preventScroll: true });
    else if (previousFocus) {
      const fallback = (focusedOwner && host.querySelector(titleSelector(focusedOwner))) || host.querySelector("#flow-unfinished");
      fallback?.focus({ preventScroll: true });
    }
    syncTaskLoads(current.visible);
  }

  function syncHighlight() {
    const graph = host.querySelector(".flow-graph");
    if (!graph) return;
    const focusedNode = graph.querySelector("[data-flow-open]:focus-visible")?.closest(nodeSelector);
    highlightConnections(graph, hoveredNode ?? focusedNode);
  }

  host.addEventListener("pointerover", event => {
    if (!isCurrent() || event.pointerType === "touch") return;
    const node = event.target.closest(nodeSelector);
    if (!node || node === hoveredNode) return;
    hoveredNode = node;
    syncHighlight();
  });

  host.addEventListener("pointerout", event => {
    if (!hoveredNode || hoveredNode !== event.target.closest(nodeSelector) || hoveredNode.contains(event.relatedTarget)) return;
    hoveredNode = null;
    syncHighlight();
  });

  host.addEventListener("focusin", event => {
    if (!event.target.matches("[data-flow-open]:focus-visible")) return;
    hoveredNode = null;
    syncHighlight();
  });

  host.addEventListener("focusout", event => {
    if (event.target.matches("[data-flow-open]")) queueMicrotask(syncHighlight);
  });

  host.addEventListener("change", event => {
    if (!isCurrent() || !detail || event.target.id !== "flow-unfinished") return;
    onlyOpen = event.target.checked;
    try { localStorage.setItem(preferenceKey(boardId), String(onlyOpen)); }
    catch { /* Session-only preference. */ }
    paint();
  });

  host.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || !isCurrent()) return;
    const action = button.dataset.flowAction;
    if (button.dataset.flowJump) {
      const id = Number(button.dataset.flowJump);
      const target = host.querySelector(titleSelector(id));
      if (!target) return;
      target.focus();
      revealCard(host.querySelector(".flow-scroll"), id);
    } else if (action === "refresh") {
      void refreshBoardDetail().catch(error => showToast(error.message, "error"));
    } else if (action === "kanban") {
      const kanban = elements.viewModeButtons.find(control => control.dataset.viewMode === "kanban");
      kanban?.focus({ preventScroll: true });
      kanban?.click();
    } else if (button.dataset.flowToggleTasks) {
      const id = Number(button.dataset.flowToggleTasks);
      if (expandedTasks.has(id)) expandedTasks.delete(id);
      else expandedTasks.add(id);
      button.focus({ preventScroll: true });
      paint();
      if (expandedTasks.has(id)) revealCard(host.querySelector(".flow-scroll"), id, true);
    } else if (button.dataset.flowTaskRetry) {
      const id = Number(button.dataset.flowTaskRetry);
      if (!visibleTaskOwners.has(id) || !taskResults.get(id)?.error) return;
      taskResults.delete(id);
      updateTaskStack(id);
      pumpTasks();
    } else if (button.dataset.flowOpen) {
      const id = Number(button.dataset.flowOpen);
      const originBoard = boardId;
      const request = ++openRequest;
      const stillOpening = () => isCurrent() && boardId === originBoard && request === openRequest
        && host.querySelector(titleSelector(id)) != null;
      button.focus({ preventScroll: true });
      void openEditor(id, "view", null, null, stillOpening).catch(error => {
        if (stillOpening()) showToast(error.message, "error");
      });
    }
  });

  return { load, start, fail, clear };
}

function highlightConnections(graph, node) {
  const id = node?.dataset.flowNode;
  const neighbors = new Set();
  graph.classList.toggle("has-highlight", id != null);
  for (const path of graph.querySelectorAll("[data-flow-from]")) {
    const { flowFrom, flowTo } = path.dataset;
    const incident = id === flowFrom || id === flowTo;
    path.classList.toggle("is-highlighted", incident);
    if (incident) neighbors.add(id === flowFrom ? flowTo : flowFrom);
  }
  for (const other of graph.querySelectorAll(nodeSelector)) {
    other.classList.toggle("is-highlight-source", other === node);
    other.classList.toggle("is-highlighted", other === node || neighbors.has(other.dataset.flowNode));
  }
}

function revealCard(region, id, includeTasks = false) {
  const card = region.querySelector(`[data-flow-ticket="${id}"]`);
  if (!card) return;
  const view = region.getBoundingClientRect();
  const rect = card.getBoundingClientRect();
  const horizontal = includeTasks ? card.closest(".flow-ticket-group").getBoundingClientRect() : rect;
  const left = horizontal.left - view.left;
  const top = rect.top - view.top;
  const spacing = 12;
  if (left < spacing) region.scrollLeft += left - spacing;
  else if (left + horizontal.width > region.clientWidth - spacing) {
    region.scrollLeft += Math.min(left - spacing, left + horizontal.width - region.clientWidth + spacing);
  }
  if (top < spacing) region.scrollTop += top - spacing;
  else if (top + rect.height > region.clientHeight - spacing) region.scrollTop += top + rect.height - region.clientHeight + spacing;
}

function drawWires(graph, edges) {
  const svg = graph.querySelector("svg");
  const origin = graph.getBoundingClientRect();
  const taskPaths = [];
  const positions = new Map([...graph.querySelectorAll(".flow-ticket-group")].map(group => {
    const card = group.querySelector(cardSelector);
    const rect = card.getBoundingClientRect();
    const bounds = group.getBoundingClientRect();
    const stack = group.querySelector(".flow-task-stack");
    const id = card.dataset.flowTicket;
    const position = {
      left: rect.left - origin.left, right: rect.right - origin.left,
      bottom: rect.bottom - origin.top, y: rect.top - origin.top + rect.height / 2,
      offset: Math.max(0, Math.min(12, rect.height / 2 - 4)), column: Number(group.style.gridColumn),
      exit: bounds.right - origin.left, bottomExit: stack ? bounds.bottom - origin.top : null,
    };
    if (stack) {
      const tasks = [...stack.querySelectorAll(nodeSelector)];
      for (const [index, task] of tasks.entries()) {
        const target = task.getBoundingClientRect();
        const fromY = position.y + position.offset * (2 * (index + 1) / (tasks.length + 1) - 1);
        const toX = target.left - origin.left, toY = target.top - origin.top + target.height / 2;
        const split = (position.right + toX) / 2;
        const d = `M${position.right} ${fromY}C${split} ${fromY} ${split} ${toY} ${toX} ${toY}`;
        taskPaths.push(`<path class="flow-edge-task" data-flow-from="${id}" data-flow-to="${task.dataset.flowNode}" d="${d}"/>`);
      }
    }
    return [Number(id), position];
  }));
  const routes = edges.flatMap(({ from, to, kind }) => {
    const source = positions.get(from), target = positions.get(to);
    if (!source || !target) return [];
    return [{ from, to, kind, source, target,
      railKey: kind === "child" ? `child:${to}` : `blocker:${from}:${to}`,
      usesRail: target.column !== source.column + 1 }];
  });
  const rails = new Map();
  const tracks = new Map();
  const track = (group, key) => {
    if (!tracks.has(group)) tracks.set(group, new Map());
    const slots = tracks.get(group);
    if (!slots.has(key)) slots.set(key, slots.size + 1);
    return ({ min, max }) => min + (max - min) * slots.get(key) / (slots.size + 1);
  };
  for (const route of routes) {
    const { to, from, kind, source, target, railKey, usesRail } = route;
    // Same-source or same-destination connectors may share endpoints. Only
    // children of the same parent share a rail or a vertical gap track.
    route.output = track(`out:${from}`, kind === "child" ? railKey : `${kind}:${to}`);
    route.input = track(`in:${to}`, kind === "child" ? railKey : `${kind}:${from}`);
    if (usesRail) {
      if (!rails.has(railKey)) rails.set(railKey, rails.size);
      route.depart = track(`depart:${source.column}`, railKey);
      route.arrive = track(`arrive:${target.column}`, railKey);
    } else {
      route.cross = track(`cross:${source.column}`, kind === "child" ? railKey : `${from}:${to}`);
    }
  }
  const padding = 32 + 8 * rails.size;
  graph.style.paddingBottom = `${padding}px`;
  const railStart = graph.offsetHeight - padding + 16;
  const paths = routes.map(route => {
    const { source: a, target: b, kind, railKey } = route;
    // An ordinary connector starts on the ticket itself. If the Task stack
    // occupies its right side, leave below that stack before crossing stages.
    const bottom = a.bottomExit != null;
    const ay = bottom ? a.bottomExit - (kind === "child" ? 5 : 13) : a.y + route.output({ min: -a.offset, max: a.offset });
    const by = b.y + route.input({ min: -b.offset, max: b.offset });
    const start = bottom ? `M${a.right - (kind === "child" ? 10 : 22)} ${a.bottom}V${ay}` : `M${a.right} ${ay}`;
    let d;
    if (route.usesRail) {
      const outX = a.exit + route.depart({ min: 4, max: 14 });
      const inX = b.left - route.arrive({ min: 4, max: 14 });
      const rail = railStart + 8 * rails.get(railKey);
      d = `${start}H${outX}V${rail}H${inX}V${by}H${b.left}`;
    } else {
      const x = a.exit + route.cross({ min: 16, max: 32 });
      d = `${start}H${x}V${by}H${b.left}`;
    }
    return `<path class="flow-edge-${kind}" data-flow-from="${route.from}" data-flow-to="${route.to}" d="${d}" marker-end="url(#flow-${kind}-arrow)"/>`;
  });
  svg.querySelector("g").innerHTML = paths.concat(taskPaths).join("");
}
