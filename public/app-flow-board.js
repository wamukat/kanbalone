import { createFlow } from "./app-flow-model.js";
import { t } from "./app-i18n.js";
import { icon } from "./icons.js";

export function createFlowBoard({ state, elements, api, openEditor, escapeHtml: esc, refreshBoardDetail, showToast }) {
  const host = elements.flowBoard;
  let detail = null;
  let boardId = null;
  let signature = "";
  let rootId = null;
  let selected = null;
  let trial = [];
  let model;
  let current;
  let loading = false;
  let sourceError = "";
  let resetNotice = false;
  let onlyOpen = false;
  let taskRequest;
  let taskResult;
  let graphObserver;

  const tr = (text, values) => esc(t(text, values));
  const refs = ids => ids.map(id => `#${id}`).join(", ");
  const preferenceKey = id => `kanbalone:flow-unfinished:${id}`;
  const isCurrent = () => state.viewMode === "flow" && state.activeBoardId === boardId
    && !elements.shell.classList.contains("custom-view-active");
  const laneNames = () => new Map(detail.lanes.map(lane => [lane.id, lane.name]));

  function clear() {
    taskRequest?.abort();
    taskRequest = undefined;
    taskResult = undefined;
    graphObserver?.disconnect();
    graphObserver = undefined;
    detail = null;
    model = undefined;
    current = undefined;
    signature = "";
    boardId = null;
    rootId = null;
    selected = null;
    trial = [];
    sourceError = "";
    resetNotice = false;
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
    // Include the revision for Task-body edits and the actual flow inputs for
    // lane changes or servers that omit the revision header.
    const key = JSON.stringify([next.flowRevision, next.lanes.map(lane =>
      [lane.id, lane.name, lane.position, lane.isProgressExcludedLane]), next.tickets.map(ticket =>
      [ticket.id, ticket.title, ticket.laneId, ticket.position, ticket.parentTicketId, ticket.hasChildren,
        ticket.isArchived, ticket.isResolved, ticket.blockerIds, ticket.taskCount, ticket.doneTaskCount])]);
    loading = false;
    sourceError = "";
    detail = next;
    if (key !== signature) {
      resetNotice = Boolean(signature && trial.length);
      signature = key;
      if (!next.tickets.some(ticket => ticket.id === rootId && !ticket.isArchived)) rootId = null;
      trial = [];
      taskRequest?.abort();
      taskRequest = undefined;
      taskResult = undefined;
      model = createFlow(detail.tickets, detail.lanes, rootId);
    }
    paint(firstLoad);
  }

  function status(ticket) {
    const id = ticket.id;
    if (current.done.has(id)) return model.isParent(id) ? t("Joined and completed")
      : ticket.isResolved ? t("Completed") : t("Completed in trial");
    if (current.run === id) return t("Current trial ticket");
    const waits = current.waits(id);
    if (!model.allowed.has(id)) return t("Outside trial scope");
    if (model.excluded(id) && !model.isParent(id)) return t("Excluded from progress");
    if (current.cyclic.has(id) && waits.length) return t("Waiting on a dependency cycle");
    if (model.isParent(id)) {
      const children = model.children.get(id) ?? [];
      const joined = children.filter(child => current.done.has(child)).length;
      return [
        children.length ? t("{count}/{total} children complete", { count: joined, total: children.length }) : t("Child data unavailable"),
        ...(model.taskWait(id) ? [t("Waiting for parent Tasks")] : []),
        ...(model.blockers.get(id).some(input => !current.done.has(input)) ? [t("Waiting on dependencies")] : []),
      ].join(" · ");
    }
    if (waits.length) return t("Waiting on {refs}", { refs: refs(waits) });
    return t("Ready, waiting for the slot");
  }

  function paint(revealSelected = false) {
    if (!detail || !model) return;
    const scroll = host.querySelector(".flow-scroll");
    const offset = [scroll?.scrollLeft ?? 0, scroll?.scrollTop ?? 0];
    const previousFocus = host.contains(document.activeElement) ? document.activeElement : null;
    const focusedId = previousFocus?.id;
    const focusedNode = previousFocus?.dataset.flowSelect;
    const focusedAction = previousFocus?.dataset.flowAction;
    current = model.inspect(trial, onlyOpen);
    const shown = new Set(current.visible.map(ticket => ticket.id));
    if (!shown.has(selected)) {
      selected = shown.has(current.run) ? current.run : shown.has(rootId) ? rootId : current.visible[0]?.id ?? null;
    }
    const names = laneNames();
    const scopeOptions = detail.tickets.filter(ticket => !ticket.isArchived)
      .toSorted((a, b) => Number(model.isParent(b.id)) - Number(model.isParent(a.id)) || a.id - b.id)
      .map(ticket => `<option value="${ticket.id}" ${ticket.id === rootId ? "selected" : ""}>#${ticket.id} ${esc(ticket.title)}</option>`);
    const plan = onlyOpen ? current.plan : [...trial, ...current.plan];
    const message = sourceError || (loading ? t("Refreshing flow…") : resetNotice ? t("Board changed. The trial was reset.") : "");
    let firstColumn = Infinity, lastColumn = 0;
    for (const ticket of current.visible) {
      const column = model.columns.get(ticket.id);
      firstColumn = Math.min(firstColumn, column);
      lastColumn = Math.max(lastColumn, column);
    }
    host.innerHTML = `
      <div class="flow-toolbar">
        <label for="flow-scope">${tr("Flow scope")}</label>
        <select id="flow-scope"><option value="">${tr("Entire board")}</option>${scopeOptions.join("")}</select>
        <label class="flow-check"><input type="checkbox" id="flow-unfinished" ${onlyOpen ? "checked" : ""}> ${tr("Show unfinished only")}</label>
        <button type="button" class="icon-button ghost" data-flow-action="refresh" aria-label="${tr("Refresh flow")}" title="${tr("Refresh flow")}">${icon("rotate-ccw")}</button>
      </div>
      <div class="flow-summary" aria-live="polite">
        <span>${tr("Trial · one ticket at a time")}</span>
        <span>${current.run ? tr("Current: {ref}", { ref: refs([current.run]) }) : tr("No ticket ready")}</span>
        <span class="muted">${tr("{count}/{total} trial steps complete", { count: trial.length, total: model.work.length })}</span>
        ${message ? `<span class="flow-notice">${esc(message)}</span>` : ""}
      </div>
      ${plan.length ? `<ol class="flow-plan" aria-label="${tr("Trial order")}">${plan.map(id =>
        `<li class="${current.done.has(id) ? "is-done" : ""}" ${id === current.run ? 'aria-current="step"' : ""}>#${id}</li>`).join("")}</ol>` : ""}
      ${current.visible.length ? `
        <div class="flow-legend muted"><span>${tr("Dependency")}</span><span>${tr("Child completion")}</span></div>
        <div class="flow-scroll" role="region" aria-label="${tr("Ticket dependency diagram")}" tabindex="0">
          <div class="flow-graph" style="--flow-columns:${lastColumn - firstColumn + 1}">
            <svg class="flow-wires" aria-hidden="true">
              <defs>
                <marker id="flow-blocker-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z"/></marker>
                <marker id="flow-child-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z"/></marker>
              </defs>
              <g></g>
            </svg>
            ${current.visible.map(ticket => {
              const id = ticket.id;
              const parent = model.isParent(id);
              return `<article class="flow-card ${parent ? "is-parent" : ""} ${current.done.has(id) ? "is-done" : ""} ${current.run === id ? "is-running" : ""}" data-flow-ticket="${id}" style="grid-column:${model.columns.get(id) - firstColumn + 1}">
                <div class="flow-card-meta"><span>#${id}${parent ? ` · ${tr("Parent join")}` : ticket.parentTicketId != null ? ` · ${tr("Child ticket")}` : ""}</span><span>${esc(names.get(ticket.laneId) ?? "")}</span></div>
                <button type="button" class="flow-card-title" data-flow-select="${id}" aria-pressed="${id === selected}">${esc(ticket.title)}</button>
                <div class="flow-card-status">${esc(status(ticket))}</div>
                ${ticket.taskCount ? `<div class="flow-task-count">${tr("Tasks {count}/{total}", { count: ticket.doneTaskCount, total: ticket.taskCount })}</div>` : ""}
              </article>`;
            }).join("")}
          </div>
        </div>` : `<p class="flow-empty">${tr(onlyOpen ? "No unfinished tickets. Clear the filter to show completed tickets." : "No tickets in this flow.")}</p>`}
      <div class="flow-detail"></div>`;
    const after = host.querySelector(".flow-scroll");
    if (after) {
      [after.scrollLeft, after.scrollTop] = offset;
      const graph = after.querySelector(".flow-graph");
      graphObserver?.disconnect();
      graphObserver = new ResizeObserver(() => drawWires(graph, current.edges));
      graphObserver.observe(graph);
      drawWires(graph, current.edges);
      if (revealSelected) revealCard(after, selected);
    } else graphObserver?.disconnect();
    paintDetail();
    const focus = focusedId ? host.querySelector(`#${focusedId}`) : focusedNode
      ? host.querySelector(`[data-flow-select="${focusedNode}"]`) : focusedAction
        ? host.querySelector(`[data-flow-action="${focusedAction}"]`) : null;
    if (focus && !focus.disabled) focus.focus({ preventScroll: true });
    else if (previousFocus) host.querySelector("#flow-unfinished")?.focus({ preventScroll: true });
  }

  function paintDetail() {
    const panel = host.querySelector(".flow-detail");
    if (!panel) return;
    const ticket = model.byId.get(selected);
    const controls = `<button type="button" class="icon-button ghost" data-flow-action="reset" ${trial.length ? "" : "disabled"} title="${tr("Reset trial")}" aria-label="${tr("Reset trial")}">${icon("rotate-ccw")}</button>`;
    if (!ticket) {
      panel.innerHTML = trial.length ? controls : "";
      return;
    }
    const parent = model.isParent(ticket.id);
    const inputs = model.blockers.get(ticket.id) ?? [];
    const children = model.children.get(ticket.id) ?? [];
    const renderRefs = ids => ids.map(id => `<span class="flow-ref">${current.done.has(id) ? "✓ " : ""}#${id}</span>`).join("");
    const tasks = taskResult?.id === ticket.id ? taskResult : null;
    const taskList = tasks?.error ? `<p role="status">${esc(tasks.error)}</p><button type="button" data-flow-action="tasks">${tr("Retry Tasks")}</button>`
      : tasks ? tasks.items.map(task => `<details><summary>${tr("Task {number}", { number: task.number })} · ${tr(task.done ? "Completed" : "Unfinished")}</summary>
         <div class="markdown">${task.bodyHtml}</div></details>`).join("")
        : `<span class="muted">${tr("Loading Tasks…")}</span>`;
    panel.innerHTML = `
      <div class="flow-detail-top">
        <div><h3>#${ticket.id} ${esc(ticket.title)}</h3><span>${esc(status(ticket))}</span></div>
        <div class="flow-detail-actions">
          <button type="button" data-flow-action="open">${tr("Open ticket")}</button>
          ${controls}
          ${current.run === ticket.id ? `<button type="button" class="primary-action" data-flow-action="complete" ${loading || sourceError ? "disabled" : ""}>${tr("Try completion")}</button>` : ""}
        </div>
      </div>
      ${inputs.length ? `<div class="flow-detail-refs"><span>${tr("Dependencies")}</span>${renderRefs(inputs)}</div>` : ""}
      ${parent ? `<div class="flow-detail-refs"><span>${tr("Children")}</span>${renderRefs(children)}</div>` : ""}
      ${ticket.taskCount ? `<section class="flow-tasks"><h4>${tr("Tasks {count}/{total}", { count: ticket.doneTaskCount, total: ticket.taskCount })}</h4>${taskList}</section>` : ""}`;
    if (!loading && ticket.taskCount && !tasks && taskRequest?.ticketId !== ticket.id) void loadTasks(ticket.id);
  }

  async function loadTasks(id) {
    taskRequest?.abort();
    const request = Object.assign(new AbortController(), { ticketId: id });
    taskRequest = request;
    const source = signature;
    const scope = rootId;
    const accepts = () => request === taskRequest && isCurrent() && source === signature && scope === rootId && selected === id;
    try {
      const result = await api(`/api/tickets/${id}/tasks`, { signal: request.signal });
      if (!accepts()) return;
      taskResult = { id, items: result.tasks };
    } catch (error) {
      if (!accepts() || request.signal.aborted) return;
      taskResult = { id, error: error.message };
    } finally {
      if (taskRequest === request) taskRequest = undefined;
    }
    paintDetail();
  }

  host.addEventListener("change", event => {
    if (!isCurrent() || !detail) return;
    if (event.target.id === "flow-unfinished") {
      onlyOpen = event.target.checked;
      try { localStorage.setItem(preferenceKey(boardId), String(onlyOpen)); }
      catch { /* Session-only preference. */ }
    } else if (event.target.id === "flow-scope") {
      rootId = Number(event.target.value) || null;
      trial = [];
      selected = null;
      taskRequest?.abort();
      taskRequest = undefined;
      taskResult = undefined;
      resetNotice = false;
      model = createFlow(detail.tickets, detail.lanes, rootId);
      const region = host.querySelector(".flow-scroll");
      if (region) region.scrollTo(0, 0);
    } else return;
    paint(event.target.id === "flow-scope");
  });

  host.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || !isCurrent()) return;
    const action = button.dataset.flowAction;
    if (action === "refresh") {
      void refreshBoardDetail().catch(error => showToast(error.message, "error"));
    } else if (button.dataset.flowSelect) {
      selected = Number(button.dataset.flowSelect);
      paint();
    } else if (action === "open") {
      const id = selected;
      void openEditor(id, "view", null, null, () => isCurrent() && selected === id)
        .catch(error => showToast(error.message, "error"));
    } else if (action === "tasks") {
      taskResult = undefined;
      paintDetail();
    } else if (action === "reset") {
      trial = [];
      selected = null;
      resetNotice = false;
      paint(true);
    } else if (action === "complete" && !loading && !sourceError && state.boardNavigationReady && current.run === selected) {
      trial.push(selected);
      selected = model.inspect(trial, onlyOpen).run ?? rootId ?? model.byId.get(selected).parentTicketId ?? selected;
      paint(true);
    }
  });

  return { load, start, fail, clear };
}

function revealCard(region, selected) {
  const card = region.querySelector(`[data-flow-ticket="${selected}"]`);
  if (!card) return;
  const view = region.getBoundingClientRect();
  const rect = card.getBoundingClientRect();
  const left = rect.left - view.left;
  const top = rect.top - view.top;
  const spacing = 12;
  if (left < spacing) region.scrollLeft += left - spacing;
  else if (left + rect.width > region.clientWidth - spacing) region.scrollLeft += left + rect.width - region.clientWidth + spacing;
  if (top < spacing) region.scrollTop += top - spacing;
  else if (top + rect.height > region.clientHeight - spacing) region.scrollTop += top + rect.height - region.clientHeight + spacing;
}

function drawWires(graph, edges) {
  const svg = graph.querySelector("svg");
  const origin = graph.getBoundingClientRect();
  const positions = new Map([...graph.querySelectorAll("[data-flow-ticket]")].map(card => {
    const rect = card.getBoundingClientRect();
    return [Number(card.dataset.flowTicket), {
      left: rect.left - origin.left, right: rect.right - origin.left,
      y: rect.top - origin.top + rect.height / 2, column: Number(card.style.gridColumn),
    }];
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
    const ay = a.y + route.output({ min: -16, max: 16 }), by = b.y + route.input({ min: -16, max: 16 });
    let d;
    if (route.usesRail) {
      const outX = a.right + route.depart({ min: 4, max: 14 });
      const inX = b.left - route.arrive({ min: 4, max: 14 });
      const rail = railStart + 8 * rails.get(railKey);
      d = `M${a.right} ${ay}H${outX}V${rail}H${inX}V${by}H${b.left}`;
    } else {
      const x = a.right + route.cross({ min: 16, max: 32 });
      d = `M${a.right} ${ay}H${x}V${by}H${b.left}`;
    }
    return `<path class="flow-edge-${kind}" d="${d}" marker-end="url(#flow-${kind}-arrow)"/>`;
  });
  svg.querySelector("g").innerHTML = paths.join("");
}
