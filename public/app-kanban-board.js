import { createKanbanDragController } from "./app-kanban-drag.js";
import { t as tr } from "./app-i18n.js";
import { takeRoundRobinBatch } from "./app-board-utils.js";
import { createKanbanLane, createKanbanLaneInputColumn } from "./app-kanban-lane.js";
import { createKanbanTicketCard } from "./app-kanban-ticket-card.js";
import { createKanbanLaneWindow, discardMeasurementsOutside } from "./app-kanban-lane-window.js";
import { kanbanCardIconNames } from "./app-ticket-inline-icons.js";
import { createTicketMaskRenderer } from "./app-ticket-mask-icons.js";
import { icon } from "./icons.js";

const COMPLETION_PREVIEW_COUNT = 5;
const COMPLETION_PAGE_SIZE = 50;
const INACTIVE_COLLAPSE_THRESHOLD = 8;
const INACTIVE_PREVIEW_COUNT = 3;
const INACTIVE_SHOW_MORE_COUNT = 50;
const KANBAN_TICKET_BATCH_SIZE = 120;
const VIRTUAL_LANE_THRESHOLD = 200;

export function createKanbanBoardModule(ctx, options) {
  const { state, elements } = ctx;
  const searchSummary = document.querySelector("#kanban-search-summary");
  const matchCount = searchSummary.querySelector('[role="status"]');
  const firstMatchButton = searchSummary.querySelector("button");
  let pendingFilterReveal = null;
  let requestedFilterScope = null;
  let matchingLanes = [];
  const scrollControls = document.createElement("div");
  scrollControls.className = "kanban-scroll-controls";
  scrollControls.hidden = true;
  const scrollButtons = [-1, 1].map(direction => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost icon-button";
    button.title = tr(direction < 0 ? "Scroll lanes left" : "Scroll lanes right");
    button.setAttribute("aria-label", button.title);
    button.innerHTML = icon(direction < 0 ? "chevron-left" : "chevron-right");
    button.addEventListener("click", () => {
      pendingFilterReveal = null;
      elements.laneBoard.scrollBy({
        left: direction * elements.laneBoard.clientWidth * 0.8,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    });
    scrollControls.append(button);
    return button;
  });
  document.querySelector(".toolbar-filters")?.append(scrollControls);
  function syncScrollControls() {
    const board = elements.laneBoard;
    // The horizontal board has overflow-y:hidden. Its reserved scrollbar gutter
    // reduces clientWidth even though that gutter is part of the scroll viewport.
    const style = getComputedStyle(board);
    const viewportWidth = board.getBoundingClientRect().width
      - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
    const maximum = board.scrollWidth - viewportWidth;
    scrollControls.hidden = board.clientWidth === 0 || maximum <= 1;
    scrollButtons[0].disabled = board.scrollLeft <= 1;
    scrollButtons[1].disabled = board.scrollLeft >= maximum - 1;
  }
  elements.laneBoard.addEventListener("scroll", syncScrollControls, { passive: true });
  new ResizeObserver(syncScrollControls).observe(elements.laneBoard);
  new MutationObserver(syncScrollControls).observe(elements.laneBoard, { childList: true });

  const getCardIcon = createTicketMaskRenderer(elements.laneBoard, {
    names: kanbanCardIconNames,
    scope: ".ticket-card",
    marker: "data-kanban-card-icon",
    className: "kanban-card-icon",
  });
  let kanbanRenderToken = 0;
  let kanbanNextLaneIndex = 0;
  const laneScrollTopById = new Map();
  const completionLimits = new Map();
  const previousCompletionIds = new Map();
  const previousCompletionHeads = new Map();
  let completionBoardId = null;
  let completedLaneSnapshot = null;
  let laneSnapshotEpoch = 0;
  const laneScrollQueues = new WeakMap();
  let pendingNativeTab = null;
  const laneWindows = new Map();
  const measuredByLane = new Map();
  const plansByList = new WeakMap();
  const laneNameEdits = new Map();
  const laneCollapseFallback = new Map();
  let activeLaneResize = null;
  let pendingLaneToggleReveal = null;
  let previousSearch = null;
  let unfilteredPosition = null;
  let laneDeletionPending = false;
  const drag = createKanbanDragController(ctx, {
    laneWindows, plansByList, boardScope, invalidateLaneSnapshot, getKanbanLaneTicketGroups,
  });

  function disposeLaneWindows(retained) {
    const lists = new Set(retained ? [...retained.values()].map(lane => lane.list) : []);
    for (const [list, laneWindow] of laneWindows) {
      if (lists.has(list)) continue;
      laneWindow.dispose();
      laneWindows.delete(list);
    }
  }

  function boardScope() {
    return JSON.stringify([state.activeBoardId, state.filters]);
  }

  function beginFilterRead() {
    const scope = state.activeBoardId && state.viewMode === "kanban" && ctx.hasActiveTicketFilters() ? boardScope() : null;
    if (scope === requestedFilterScope) return;
    requestedFilterScope = scope;
    pendingFilterReveal = scope ? { scope, left: elements.laneBoard.scrollLeft } : null;
    searchSummary.hidden = true;
  }

  function showFirstMatch({ focus = false, onlyOffscreen = false } = {}) {
    const [lane] = matchingLanes;
    if (!lane?.isConnected || !state.boardNavigationReady || state.viewMode !== "kanban") return;
    const board = elements.laneBoard;
    if (onlyOffscreen && (board.contains(document.activeElement) || elements.editorDialog.open || elements.uxDialog.open)) return;
    const viewport = board.getBoundingClientRect();
    if (onlyOffscreen && matchingLanes.some(node => {
      const rect = node.getBoundingClientRect();
      // A sliver of the lane can be visible while its cards are entirely clipped.
      const overlap = Math.min(rect.right, viewport.right) - Math.max(rect.left, viewport.left);
      return overlap >= Math.min(rect.width, viewport.width) / 2;
    })) return;
    const rect = lane.getBoundingClientRect();
    if (rect.left < viewport.left) board.scrollLeft -= viewport.left - rect.left;
    else if (rect.right > viewport.right) board.scrollLeft += rect.right - viewport.right;
    const list = lane.querySelector(".ticket-list");
    if (list) {
      stopKeyboardScrollRestore(list);
      list.scrollTop = 0;
    }
    if (focus) {
      const laneWindow = laneWindows.get(list);
      const target = laneWindow?.title(laneWindow.firstId, true) ??
        lane.querySelector(".ticket-link, [data-detached-archive] a") ?? lane.querySelector("[data-lane-toggle]");
      target?.focus({ preventScroll: true });
    }
  }

  function updateSearchSummary(detail, lanes) {
    matchingLanes = lanes;
    searchSummary.hidden = !state.boardNavigationReady || !ctx.hasActiveTicketFilters();
    if (searchSummary.hidden) return;
    const unloaded = Object.values(detail.completionPages ?? {}).reduce((sum, page) =>
      sum + Math.max(0, page.total - page.tickets.length), 0);
    const count = detail.tickets.length + unloaded;
    const label = count === 1 ? tr("1 matching ticket") : tr("{count} matching tickets", { count: formatCount(count) });
    if (label !== matchCount.textContent) matchCount.textContent = label;
    firstMatchButton.hidden = count === 0;
  }

  firstMatchButton.addEventListener("click", () => {
    pendingFilterReveal = null;
    showFirstMatch({ focus: true });
  });
  for (const type of ["wheel", "touchmove", "pointerdown"]) {
    elements.laneBoard.addEventListener(type, () => { pendingFilterReveal = null; }, { passive: true });
  }

  function findKanbanTitle(ticketId, scroll) {
    for (const laneWindow of laneWindows.values()) {
      const title = laneWindow.title(ticketId, scroll);
      if (title) return title;
    }
    return null;
  }

  function firstKanbanTitle() {
    for (const list of elements.laneBoard.querySelectorAll(".ticket-list[data-lane-id]")) {
      const laneWindow = laneWindows.get(list);
      const title = laneWindow?.title(laneWindow.firstId) ?? list.querySelector(".ticket-card .ticket-link");
      if (title) return title;
    }
    return null;
  }

  function kanbanNeighbor(list, ticketId, direction) {
    return laneWindows.get(list)?.neighbor(ticketId, direction);
  }

  function invalidateLaneSnapshot() {
    completedLaneSnapshot = null;
    laneSnapshotEpoch += 1;
  }

  function cancelPendingRender() {
    pendingLaneToggleReveal = null;
    searchSummary.hidden = true;
    matchingLanes = [];
    cancelLaneResize();
    for (const edit of laneNameEdits.values()) leaveLaneNameEdit(edit);
    drag.cancel();
    disposeLaneWindows();
    invalidateLaneSnapshot();
    state.boardKeyboardRenderPending = false;
    kanbanRenderToken += 1;
    kanbanNextLaneIndex = 0;
  }

  function leaveLaneNameEdit(edit) {
    if (edit.form.getAttribute("aria-busy") === "true") {
      edit.detachedDuringSave = true;
      edit.unmount();
    } else if (!edit.detachedDuringSave) {
      edit.finish();
    }
  }

  function laneCollapseKey(lane) {
    return `kanbalone:lane-collapsed:${lane.boardId}:${lane.id}`;
  }

  function isLaneCollapsed(lane) {
    const key = laneCollapseKey(lane);
    if (laneCollapseFallback.has(key)) return laneCollapseFallback.get(key);
    try {
      return localStorage.getItem(key) === "true";
    } catch {
      return false;
    }
  }

  function focusLaneToggle(laneId, preventScroll) {
    elements.laneBoard.querySelector(`.lane[data-lane-id="${laneId}"] [data-lane-toggle]`)?.focus({ preventScroll });
  }

  function revealPendingLaneToggle() {
    const pending = pendingLaneToggleReveal;
    pendingLaneToggleReveal = null;
    if (!pending || pending.boardId !== state.activeBoardId || state.viewMode !== "kanban") return;
    const toggle = document.activeElement;
    const board = elements.laneBoard;
    if (!board.contains(toggle) || !board.clientWidth || !toggle.matches('[data-lane-toggle="collapse"]')
        || Number(toggle.closest(".lane")?.dataset.laneId) !== pending.laneId) return;
    const rect = toggle.getBoundingClientRect();
    const viewport = board.getBoundingClientRect();
    const padding = 2; // Leave room for the focus outline.
    if (rect.left < viewport.left + padding) board.scrollLeft += rect.left - viewport.left - padding;
    else if (rect.right > viewport.right - padding) board.scrollLeft += rect.right - viewport.right + padding;
  }

  function cancelLaneResize() {
    if (!activeLaneResize) return;
    const { lane, animation } = activeLaneResize;
    activeLaneResize = null;
    animation.cancel();
    lane.classList.remove("is-resizing-lane");
  }

  function animateLaneResize(lane, fromWidth) {
    const toWidth = lane.getBoundingClientRect().width;
    if (Math.abs(fromWidth - toWidth) < 1) return;
    const style = getComputedStyle(lane);
    const motion = style.getPropertyValue("--motion-slow").trim();
    const duration = parseFloat(motion) * (motion.endsWith("ms") ? 1 : 1000);
    if (!Number.isFinite(duration) || duration <= 0) return;
    lane.classList.add("is-resizing-lane");
    const keyframes = [fromWidth, toWidth].map(value => {
      const width = `${value}px`;
      return { width, minWidth: width, maxWidth: width };
    });
    const animation = lane.animate(keyframes, {
      duration,
      easing: style.getPropertyValue("--ease-standard").trim(),
    });
    activeLaneResize = { lane, animation };
    animation.addEventListener("finish", () => {
      if (activeLaneResize?.animation !== animation) return;
      cancelLaneResize();
      revealPendingLaneToggle();
      syncScrollControls();
    }, { once: true });
  }

  function toggleLane(lane, collapsed, revealToggle = false) {
    if (state.viewMode !== "kanban" || lane.boardId !== state.activeBoardId
        || state.boardDetail?.board.id !== lane.boardId || !state.boardDetail.lanes.some(item => item.id === lane.id)) return;
    const key = laneCollapseKey(lane);
    const nextCollapsed = !collapsed;
    // Read the current width so reversing a running animation starts at the visible size.
    const fromWidth = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? 0 : elements.laneBoard.querySelector(`.lane[data-lane-id="${lane.id}"]`)?.getBoundingClientRect().width;
    try {
      if (nextCollapsed) localStorage.setItem(key, "true");
      else localStorage.removeItem(key);
      laneCollapseFallback.delete(key);
    } catch {
      // Keep toggles usable for this tab when browser storage is unavailable.
      laneCollapseFallback.set(key, nextCollapsed);
    }
    const edit = laneNameEdits.get(lane.id);
    if (nextCollapsed && edit) leaveLaneNameEdit(edit);
    invalidateLaneSnapshot();
    pendingLaneToggleReveal = revealToggle ? { boardId: lane.boardId, laneId: lane.id } : null;
    options.renderBoardDetail({ laneResize: fromWidth > 0 ? { id: lane.id, fromWidth } : undefined });
    focusLaneToggle(lane.id, revealToggle);
  }

  function planLaneTickets(detail) {
    return detail.lanes.sort((a, b) => a.position - b.position).map((lane) => {
      const laneTickets = detail.tickets.filter((item) => item.laneId === lane.id).sort((a, b) => a.position - b.position);
      if (lane.isCompletionLane) {
        laneTickets.sort((a, b) => {
          const aTime = a.resolvedAt ? Date.parse(a.resolvedAt) || 0 : 0;
          const bTime = b.resolvedAt ? Date.parse(b.resolvedAt) || 0 : 0;
          return bTime - aTime || a.position - b.position || b.id - a.id;
        });
      }
      const page = detail.completionPages?.[lane.id];
      const limit = page ? page.visibleCount ?? page.tickets.length : completionLimits.get(lane.id) ?? COMPLETION_PREVIEW_COUNT;
      const { visibleTickets, hiddenInactiveTickets, inactiveTotal } = lane.isCompletionLane
        ? { visibleTickets: laneTickets.slice(0, limit), hiddenInactiveTickets: [], inactiveTotal: 0 }
        : getKanbanLaneTicketGroups(laneTickets);
      const collapsed = isLaneCollapsed(lane);
      const useWindow = !collapsed && !lane.isCompletionLane && visibleTickets.length >= VIRTUAL_LANE_THRESHOLD;
      // Recreate paging controls because their callbacks close over this response.
      const key = !collapsed && !lane.isCompletionLane && hiddenInactiveTickets.length === 0
        && visibleTickets.every((ticket) => typeof ticket.hasChildren === "boolean")
        ? JSON.stringify([lane, laneTickets]) : null;
      return { lane, laneTickets, page, visibleTickets, hiddenInactiveTickets, inactiveTotal, key, useWindow, collapsed };
    });
  }

  function retainOrdinaryLanes(scope, plans) {
    if (completedLaneSnapshot?.scope !== scope || state.boardKeyboardRenderPending || drag.writing
        || state.isCreatingLane || document.activeElement === elements.searchInput
        || elements.laneBoard.className !== "lane-board"
        || elements.laneBoard.querySelector(".ticket-card.dragging, .lane-title-edit-form, .inline-action-menu.expanded")) return null;
    const children = Array.from(elements.laneBoard.children);
    const adder = children.pop();
    if (!adder?.matches(".add-lane-button") || children.length !== plans.length
        || plans.some(({ lane }, i) => Number(children[i]?.dataset.laneId) !== lane.id)) return null;
    const retained = new Map();
    const current = new Map();
    plans.forEach(({ lane, key, visibleTickets, useWindow }, i) => {
      const element = children[i];
      current.set(lane.id, element);
      const cached = completedLaneSnapshot.lanes.get(lane.id);
      if (!key || cached?.key !== key || cached.element !== element || Boolean(laneWindows.get(cached.list)) !== useWindow) return;
      if (!useWindow) {
        if (cached.list.children.length !== visibleTickets.length) return;
        let index = 0;
        for (const card of cached.list.children) {
          if (!card.matches(".ticket-card:not(.dragging)") || Number(card.dataset.ticketId) !== visibleTickets[index++].id) return;
        }
      }
      retained.set(lane.id, cached);
    });
    // Search ArrowDown must still find the first real card while changed lanes fill.
    const first = plans.find(({ collapsed, visibleTickets }) => !collapsed && visibleTickets.length > 0);
    const firstList = first && retained.get(first.lane.id)?.list;
    const firstTitle = firstList && (
      laneWindows.get(firstList)?.peekFirstTitle() ?? firstList.querySelector(".ticket-card .ticket-link")
    );
    if (!firstTitle?.getClientRects().length || firstTitle.closest("[hidden], [inert]")
        || getComputedStyle(firstTitle).visibility !== "visible" || plans.length > KANBAN_TICKET_BATCH_SIZE) return null;
    return { retained, current };
  }

  function renderKanbanBoard(detail, { reuseReadyLanes = false, preserveCompletionScrollFor, laneResize } = {}) {
    if (completionBoardId !== state.activeBoardId) {
      completionLimits.clear();
      previousCompletionIds.clear();
      previousCompletionHeads.clear();
      measuredByLane.clear();
      unfilteredPosition = null;
      previousSearch = null;
      completionBoardId = state.activeBoardId;
    }
    const scope = boardScope();
    if (reuseReadyLanes && drag.deferRender(scope)) return;
    drag.prepareRender();
    const plans = planLaneTickets(detail);
    const firstTarget = !detail.tickets.length && !ctx.hasActiveTicketFilters()
      ? plans.find(plan => !plan.collapsed && !plan.lane.isCompletionLane)?.lane : null;
    const reuse = reuseReadyLanes ? retainOrdinaryLanes(scope, plans) : null;
    if (laneNameEdits.size > 0) {
      const laneIds = new Set(plans.map(({ lane }) => lane.id));
      for (const [id, edit] of laneNameEdits) {
        if (edit.boardId !== detail.board.id) leaveLaneNameEdit(edit);
        else if (!laneIds.has(id)) {
          edit.finish();
          ctx.showToast(tr("The lane was removed while you were editing its name."), "error");
        }
      }
    }
    const activeInput = document.activeElement;
    const focusedToggleLane = activeInput?.matches("[data-lane-toggle]") && elements.laneBoard.contains(activeInput)
      ? Number(activeInput.closest(".lane")?.dataset.laneId) : null;
    const renameSelection = activeInput?.matches("[data-lane-rename-input]") && elements.laneBoard.contains(activeInput)
      ? [activeInput.selectionStart, activeInput.selectionEnd, activeInput.selectionDirection] : null;
    const epoch = laneSnapshotEpoch;
    const canCommitSnapshot = !drag.writing && state.activeLaneDragId === null
      && !elements.laneBoard.classList.contains("is-dragging-ticket");
    completedLaneSnapshot = null;
    const nextSnapshot = new Map();
    state.boardKeyboardRenderPending = true;
    const renderToken = ++kanbanRenderToken;
    kanbanNextLaneIndex = 0;
    let scrollState = captureKanbanScrollState(new Set(plans.filter(plan => plan.useWindow).map(plan => plan.lane.id)));
    const { q, ...otherFilters } = state.filters;
    const searchScope = JSON.stringify([state.activeBoardId, otherFilters]);
    if (unfilteredPosition?.scope !== searchScope) unfilteredPosition = null;
    if (q && !previousSearch?.q && previousSearch?.scope === searchScope && laneWindows.size) {
      unfilteredPosition = { scope: searchScope, scrollState };
    } else if (!q && unfilteredPosition?.scope === searchScope) {
      scrollState = unfilteredPosition.scrollState;
      unfilteredPosition = null;
    }
    previousSearch = { q, scope: searchScope };
    cancelLaneResize();
    disposeLaneWindows(reuse?.retained);
    elements.laneBoard.className = "lane-board";
    if (!reuse) elements.laneBoard.innerHTML = "";
    const laneQueues = [];
    const matches = [];
    const obsoleteMeasurementLanes = new Set(measuredByLane.keys());

    for (const { lane, laneTickets, page, visibleTickets, hiddenInactiveTickets, inactiveTotal, key, useWindow, collapsed } of plans) {
      obsoleteMeasurementLanes.delete(lane.id);
      const measurements = detail.hasDefaultKanbanTickets && !collapsed && !useWindow && measuredByLane.get(lane.id);
      if (measurements) {
        if (!lane.isCompletionLane) discardMeasurementsOutside(measurements, new Set(visibleTickets.map(ticket => ticket.id)));
        if (lane.isCompletionLane || measurements.size === 0) measuredByLane.delete(lane.id);
      }
      const retained = reuse?.retained.get(lane.id);
      if (retained) {
        nextSnapshot.set(lane.id, retained);
        if (laneTickets.length || page?.total) matches.push(retained.element);
        continue;
      }
      const liveCount = page ? page.total - (page.archivedTotal ?? 0) : laneTickets.filter(ticket => !ticket.isArchived).length;
      const { laneElement, list } = createKanbanLane(ctx, lane, liveCount, {
        showCreateLabel: lane === firstTarget,
        collapsed,
        toggleLane,
        bindDropZone: drag.bindDropZone,
        bindLaneDrag: drag.bindLaneDrag,
        deleteLane,
        renameLane,
        refreshLaneName,
        nameEdits: laneNameEdits,
      });
      if (reuse) reuse.current.get(lane.id).replaceWith(laneElement);
      else elements.laneBoard.append(laneElement);
      if (laneTickets.length || page?.total) matches.push(laneElement);
      if (laneResize?.id === lane.id) animateLaneResize(laneElement, laneResize.fromWidth);
      if (!list) continue;
      plansByList.set(list, { visibleTickets });
      const previousIds = previousCompletionIds.get(lane.id);
      const previousHead = previousCompletionHeads.get(lane.id);
      const head = laneTickets[0];
      const headTime = head?.resolvedAt ? Date.parse(head.resolvedAt) || 0 : 0;
      const previousTime = previousHead?.resolvedAt ? Date.parse(previousHead.resolvedAt) || 0 : 0;
      // Older rows fetched by More (including a 409 restart) are not arrivals.
      // Removing the visible head must not make its older replacement an arrival.
      const hasArrival = lane.isCompletionLane && previousIds && head && !previousIds.has(head.id)
        && (headTime > previousTime || (headTime === previousTime && laneTickets.some((ticket) => ticket.id === previousHead?.id)));
      // Keep the currently viewed portion for external arrivals, including
      // updates waiting for a deferred drag render.
      const revealArrival = hasArrival && !preserveCompletionScrollFor?.(head.id) && !ctx.hasPendingExternalUpdate?.(head.id);
      if (lane.isCompletionLane) {
        previousCompletionIds.set(lane.id, new Set(laneTickets.map((ticket) => ticket.id)));
        previousCompletionHeads.set(lane.id, head ?? null);
      }
      const restoreScrollTop = revealArrival ? 0 : scrollState.laneScrollTopById.get(lane.id) ?? 0;
      if (revealArrival) laneScrollTopById.set(lane.id, 0);
      const queue = {
        laneId: lane.id,
        list,
        restoreScrollPending: restoreScrollTop > 0,
        restoreScrollTop,
        restoreAnchor: revealArrival ? null : scrollState.anchorByLane.get(lane.id),
        replacesReadyLane: Boolean(reuse),
        tickets: visibleTickets,
        useWindow,
        pruneMeasurements: detail.hasDefaultKanbanTickets,
        index: 0,
        afterRender: lane.isCompletionLane && (page?.nextCursor || laneTickets.length > COMPLETION_PREVIEW_COUNT)
          ? () => list.append(createCompletionSummary(lane, laneTickets, list, visibleTickets.length, page))
          : hiddenInactiveTickets.length > 0
            ? () => list.append(createInactiveTicketsSummary(ctx, hiddenInactiveTickets, inactiveTotal))
            : null,
        afterRenderDone: false,
      };
      trackLaneScroll(list, queue);

      laneQueues.push(queue);
      if (key) nextSnapshot.set(lane.id, { key, element: laneElement, list });
    }
    for (const laneId of obsoleteMeasurementLanes) measuredByLane.delete(laneId);

    const detachedTickets = detail.tickets.filter(ticket => ticket.isArchived && ticket.laneId === null);
    const previousArchiveList = elements.laneBoard.querySelector("[data-detached-archive]");
    previousArchiveList?.remove();
    if (detachedTickets.length) {
      const archives = document.createElement("section");
      archives.className = "lane";
      archives.dataset.detachedArchive = "";
      archives.innerHTML = `<h3>${ctx.escapeHtml(tr("Archived from deleted lanes"))}</h3><ul></ul>`;
      const list = archives.querySelector("ul");
      for (const ticket of detachedTickets) {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = `/tickets/${ticket.id}`;
        link.textContent = `#${ticket.id} ${ticket.title}`;
        link.addEventListener("click", event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          void ctx.openEditor(ticket.id, "view");
        });
        item.append(link);
        list.append(item);
      }
      elements.laneBoard.append(archives);
      matches.push(archives);
    }
    if (state.isCreatingLane) {
      elements.laneBoard.append(createLaneInputColumn());
    } else if (!reuse) {
      const addLaneButton = document.createElement("button");
      addLaneButton.type = "button";
      addLaneButton.className = "add-lane-button icon-button";
      addLaneButton.innerHTML = icon("plus");
      addLaneButton.title = tr("New lane");
      addLaneButton.setAttribute("aria-label", tr("New lane"));
      addLaneButton.addEventListener("click", createLane);
      elements.laneBoard.append(addLaneButton);
    }

    restoreKanbanBoardScrollState(scrollState);
    updateSearchSummary(detail, matches);
    if (renameSelection && activeInput.isConnected && activeInput !== document.activeElement) {
      activeInput.focus({ preventScroll: true });
      activeInput.setSelectionRange(...renameSelection);
    }
    if (focusedToggleLane && !activeInput.isConnected) focusLaneToggle(focusedToggleLane, true);
    // A live render can replace the focused toggle and cancel its animation.
    if (!activeLaneResize) revealPendingLaneToggle();
    renderKanbanTicketsInBatches(renderToken, laneQueues, Boolean(reuse), () => {
      if (canCommitSnapshot && laneSnapshotEpoch === epoch && !drag.writing && kanbanRenderToken === renderToken) {
        completedLaneSnapshot = { scope, lanes: nextSnapshot };
      }
      if (pendingFilterReveal?.scope === scope && state.boardDetail === detail) {
        const { left } = pendingFilterReveal;
        pendingFilterReveal = null;
        if (Math.abs(elements.laneBoard.scrollLeft - left) <= 1) showFirstMatch({ onlyOffscreen: true });
      }
      ctx.kanbanDidRender?.(detail);
    });
  }

  function createCompletionSummary(lane, tickets, list, initialCount, page) {
    const summary = document.createElement("div");
    summary.className = "completion-ticket-summary";
    const more = document.createElement("button");
    more.type = "button";
    more.className = "completion-show-more";
    const collapse = document.createElement("button");
    const laneCount = list.closest(".lane")?.querySelector(".lane-count");
    collapse.type = "button";
    collapse.className = "completion-collapse ghost";
    collapse.textContent = tr("Show latest 5");
    summary.append(more, collapse);
    let shown = initialCount;
    function sync() {
      if (page && laneCount) laneCount.textContent = String(page.total - (page.archivedTotal ?? 0));
      const cached = tickets.length - shown;
      const remaining = page?.nextCursor ? Math.max(cached, page.total - shown) : cached;
      more.hidden = !page?.nextCursor && cached <= 0;
      more.textContent = remaining <= 0 ? tr("Show more tickets") : tr("Show {count} more ({remaining} remaining)", {
        count: formatCount(Math.min(COMPLETION_PAGE_SIZE, remaining)),
        remaining: formatCount(remaining),
      });
      collapse.hidden = shown <= COMPLETION_PREVIEW_COUNT;
    }
    more.addEventListener("click", async () => {
      if (more.disabled) return;
      more.disabled = true;
      collapse.disabled = true;
      const renderToken = kanbanRenderToken;
      try {
        let next = tickets.slice(shown, shown + COMPLETION_PAGE_SIZE);
        if (page && next.length === 0) {
          const result = await ctx.loadMoreCompletionTickets(lane.id);
          if (!result || renderToken !== kanbanRenderToken || !list.isConnected) return;
          next = result.tickets;
          tickets.push(...next);
        }
        if (renderToken !== kanbanRenderToken || !list.isConnected) return;
        const fragment = document.createDocumentFragment();
        next.forEach((ticket) => fragment.append(createKanbanTicketCard(ctx, ticket, getCardIcon())));
        list.insertBefore(fragment, summary);
        shown += next.length;
        completionLimits.set(lane.id, shown);
        previousCompletionIds.set(lane.id, new Set(tickets.map((ticket) => ticket.id)));
        ctx.collapseCompletionTickets?.(lane.id, shown);
        sync();
        updateSearchSummary(state.boardDetail, matchingLanes);
        options.afterRender?.();
        collapse.disabled = false;
        if (more.hidden) collapse.focus({ preventScroll: true });
      } catch (error) {
        if (renderToken === kanbanRenderToken && list.isConnected) ctx.showToast(error.message, "error");
      } finally {
        more.disabled = false;
        collapse.disabled = false;
      }
    });
    collapse.addEventListener("click", () => {
      const cards = [...list.querySelectorAll(":scope > .ticket-card")];
      cards.slice(COMPLETION_PREVIEW_COUNT).forEach((card) => card.remove());
      shown = Math.min(COMPLETION_PREVIEW_COUNT, tickets.length);
      completionLimits.set(lane.id, COMPLETION_PREVIEW_COUNT);
      ctx.collapseCompletionTickets?.(lane.id);
      list.scrollTop = 0;
      laneScrollTopById.set(lane.id, 0);
      sync();
      more.focus({ preventScroll: true });
    });
    sync();
    return summary;
  }

  function captureKanbanScrollState(nextWindows) {
    const anchorByLane = new Map();
    for (const list of elements.laneBoard.querySelectorAll(".ticket-list[data-lane-id]")) {
      const laneId = Number(list.dataset.laneId);
      if (list.scrollHeight > list.clientHeight || list.scrollTop > 0) {
        laneScrollTopById.set(laneId, list.scrollTop);
      }
      const laneWindow = laneWindows.get(list);
      if (laneWindow) anchorByLane.set(laneId, laneWindow.anchor());
      else if (nextWindows.has(laneId) && list.scrollTop > 0) {
        const clip = list.getBoundingClientRect();
        const cards = [...list.querySelectorAll(":scope > .ticket-card")];
        const index = cards.findIndex(card => card.getBoundingClientRect().bottom > clip.top);
        if (index >= 0) {
          const card = cards[index];
          anchorByLane.set(laneId, { id: Number(card.dataset.ticketId), index,
            y: card.getBoundingClientRect().top - clip.top,
            bottom: list.scrollHeight - list.clientHeight - list.scrollTop <= 1 });
        }
      }
    }
    return {
      anchorByLane,
      boardScrollLeft: elements.laneBoard.scrollLeft,
      boardScrollTop: elements.laneBoard.scrollTop,
      laneScrollTopById: new Map(laneScrollTopById),
    };
  }

  function restoreKanbanBoardScrollState(scrollState) {
    elements.laneBoard.scrollLeft = scrollState.boardScrollLeft;
    elements.laneBoard.scrollTop = scrollState.boardScrollTop;
  }

  function stopKeyboardScrollRestore(list) {
    const queue = laneScrollQueues.get(list);
    if (queue?.replacesReadyLane) queue.restoreScrollPending = false;
  }

  function prepareVirtualTab(target, direction) {
    const lane = target.closest(".lane");
    if (!lane || !elements.laneBoard.contains(lane)) return;
    const list = lane.querySelector(".ticket-list");
    const laneWindow = laneWindows.get(list);
    if (!laneWindow) return;
    const card = target.closest(".ticket-card");
    const neighbor = card && laneWindow.neighbor(Number(card.dataset.ticketId), direction);
    if (neighbor != null) laneWindow.title(neighbor, false);
    else if (direction > 0 && target.closest(".lane-header")) laneWindow.title(laneWindow.firstId, false);
    else if (direction < 0 && (target.closest(".inactive-ticket-summary") || target.closest(".add-ticket-button"))) {
      laneWindow.title(laneWindow.lastId, false);
    }
  }

  function rememberNativeTab(event) {
    pendingNativeTab = null;
    if (event.key !== "Tab" || !event.isTrusted || event.defaultPrevented || event.isComposing
        || event.ctrlKey || event.metaKey || state.viewMode !== "kanban"
        || elements.editorDialog.open || elements.uxDialog.open) return;
    if (event.target instanceof Element) prepareVirtualTab(event.target, event.shiftKey ? -1 : 1);
    if (!state.boardKeyboardRenderPending) return;

    pendingNativeTab = event;
    window.setTimeout(() => {
      if (pendingNativeTab === event) pendingNativeTab = null;
    }, 0);
  }

  function stopScrollRestoreAfterNativeTab(event) {
    const keydown = pendingNativeTab;
    pendingNativeTab = null;
    // A native Tab moves focus after keydown propagation. An app focus change during keydown can precede it.
    if (!keydown || keydown.defaultPrevented || keydown.eventPhase !== Event.NONE || !event.isTrusted
        || event.relatedTarget !== keydown.target || !(event.target instanceof Element)) return;

    const list = event.target.closest(".ticket-list");
    if (!list?.isConnected || !elements.laneBoard.contains(list)) return;
    const queue = laneScrollQueues.get(list);
    if (queue?.restoreScrollPending) queue.restoreScrollPending = false;
  }

  function trackLaneScroll(list, queue) {
    laneScrollQueues.set(list, queue);
    list.addEventListener("scroll", () => {
      if (list.isConnected) laneScrollTopById.set(queue.laneId, list.scrollTop);
    });
    const stop = () => {
      queue.restoreScrollPending = false;
    };
    list.addEventListener("wheel", stop, { passive: true });
    list.addEventListener("touchmove", stop, { passive: true });
    list.addEventListener("pointerdown", stop);
  }

  function getKanbanLaneTicketGroups(laneTickets) {
    const inactiveTickets = laneTickets.filter((ticket) => ticket.isResolved || ticket.isArchived);
    if (inactiveTickets.length <= INACTIVE_COLLAPSE_THRESHOLD) {
      return {
        visibleTickets: laneTickets,
        hiddenInactiveTickets: [],
        inactiveTotal: inactiveTickets.length,
      };
    }

    const previewInactiveIds = new Set(inactiveTickets.slice(0, INACTIVE_PREVIEW_COUNT).map((ticket) => ticket.id));
    return {
      visibleTickets: laneTickets.filter((ticket) => (!ticket.isResolved && !ticket.isArchived) || previewInactiveIds.has(ticket.id)),
      hiddenInactiveTickets: inactiveTickets.slice(INACTIVE_PREVIEW_COUNT),
      inactiveTotal: inactiveTickets.length,
    };
  }

  function createInactiveTicketsSummary(ctx, hiddenTickets, inactiveTotal) {
    const summary = document.createElement("div");
    summary.className = "inactive-ticket-summary";
    const hiddenCount = hiddenTickets.length;
    summary.innerHTML = [
      '<div class="inactive-ticket-summary-text">',
      `<strong>${tr("{count} hidden tickets", { count: formatCount(hiddenCount) })}</strong>`,
      `<span>${tr("{count} resolved or archived in this lane", { count: formatCount(inactiveTotal) })}</span>`,
      '</div>',
      '<div class="inactive-ticket-summary-list" hidden></div>',
      `<button type="button" class="inactive-ticket-summary-button">${getShowMoreText(hiddenCount)}</button>`,
    ].join("");

    const button = summary.querySelector(".inactive-ticket-summary-button");
    const list = summary.querySelector(".inactive-ticket-summary-list");
    let renderedCount = 0;
    button.addEventListener("click", () => {
      if (renderedCount >= hiddenTickets.length) {
        renderedCount = 0;
        list.replaceChildren();
        list.hidden = true;
        button.textContent = getShowMoreText(hiddenTickets.length);
        return;
      }

      const nextTickets = hiddenTickets.slice(renderedCount, renderedCount + INACTIVE_SHOW_MORE_COUNT);
      const fragment = document.createDocumentFragment();
      nextTickets.forEach((ticket) => fragment.append(createKanbanTicketCard(ctx, ticket, getCardIcon())));
      list.append(fragment);
      renderedCount += nextTickets.length;
      list.hidden = false;
      const remaining = hiddenTickets.length - renderedCount;
      button.textContent = remaining > 0 ? getShowMoreText(remaining) : tr("Hide resolved or archived");
    });

    return summary;
  }

  function formatCount(count) {
    return count.toLocaleString("en-US");
  }

  function getShowMoreText(remaining) {
    const count = Math.min(INACTIVE_SHOW_MORE_COUNT, remaining);
    return remaining <= INACTIVE_SHOW_MORE_COUNT
      ? tr("Show remaining {count}", { count: formatCount(remaining) })
      : tr("Show {count} more", { count: formatCount(count) });
  }

  function createLaneInputColumn() {
    return createKanbanLaneInputColumn(submitLaneCreate, cancelLaneCreate);
  }

  function renderKanbanTicketsInBatches(renderToken, laneQueues, immediate, onComplete) {
    const stepNextFrame = () => step(KANBAN_TICKET_BATCH_SIZE);

    function step(limit) {
      if (renderToken !== kanbanRenderToken) {
        return;
      }
      for (const queue of laneQueues) {
        if (!queue.useWindow || queue.index === queue.tickets.length) continue;
        const measurements = measuredByLane.get(queue.laneId) ?? new Map();
        measuredByLane.set(queue.laneId, measurements);
        const renderCard = ticket => createKanbanTicketCard(ctx, ticket, getCardIcon());
        const laneWindow = createKanbanLaneWindow(queue.list, queue.tickets, renderCard, measurements, queue.pruneMeasurements);
        laneWindows.set(queue.list, laneWindow);
        queue.index = queue.tickets.length;
      }
      const { selections, nextLaneIndex } = takeRoundRobinBatch(laneQueues, kanbanNextLaneIndex, limit);
      kanbanNextLaneIndex = nextLaneIndex;
      const fragments = new Map();
      for (const selection of selections) {
        const queue = laneQueues[selection.laneIndex];
        const fragment = fragments.get(selection.laneIndex) ?? document.createDocumentFragment();
        fragment.append(createKanbanTicketCard(ctx, queue.tickets[selection.ticketIndex], getCardIcon()));
        fragments.set(selection.laneIndex, fragment);
      }
      for (const [laneIndex, fragment] of fragments.entries()) {
        laneQueues[laneIndex].list.append(fragment);
      }
      for (const queue of laneQueues) {
        if (!queue.afterRenderDone && queue.index >= queue.tickets.length) {
          queue.afterRender?.();
          queue.afterRenderDone = true;
        }
        restoreLaneScroll(queue);
      }
      const hasMore = laneQueues.some((queue) => queue.index < queue.tickets.length);
      state.boardKeyboardRenderPending = hasMore;
      options.afterRender?.();
      if (hasMore) requestAnimationFrame(stepNextFrame);
      else onComplete();
    }

    // Leave a target in every changed lane before keyboard input can reach the board.
    if (immediate) step(Math.max(24, laneQueues.length));
    else requestAnimationFrame(stepNextFrame);
  }

  function restoreLaneScroll(queue) {
    if (!queue.restoreScrollPending) {
      return;
    }
    const list = queue.list;
    const laneWindow = laneWindows.get(list);
    const position = queue.restoreAnchor;
    if (position && laneWindow) {
      laneWindow.restore(position);
      queue.restoreScrollPending = false;
      laneScrollTopById.set(queue.laneId, list.scrollTop);
      return;
    }
    const maxScrollTop = Math.max(0, list.scrollHeight - list.clientHeight);
    if (maxScrollTop <= 0 && queue.index < queue.tickets.length) return;
    if (position && !position.bottom) {
      const anchor = list.querySelector(`.ticket-card[data-ticket-id="${position.id}"]`);
      if (!anchor && queue.index < queue.tickets.length) return;
      if (anchor) {
        list.scrollTop += anchor.getBoundingClientRect().top - list.getBoundingClientRect().top - position.y;
        queue.restoreScrollPending = false;
        laneScrollTopById.set(queue.laneId, list.scrollTop);
        return;
      }
    }
    list.scrollTop = position?.bottom && queue.index >= queue.tickets.length ? maxScrollTop : Math.min(queue.restoreScrollTop, maxScrollTop);
    laneWindow?.paint();
    laneScrollTopById.set(queue.laneId, list.scrollTop);
    if (maxScrollTop >= queue.restoreScrollTop || queue.index >= queue.tickets.length) {
      queue.restoreScrollPending = false;
    }
  }

  async function createLane() {
    if (!state.activeBoardId) {
      return;
    }
    state.isCreatingLane = true;
    options.renderBoardDetail();
  }

  async function submitLaneCreate(input) {
    if (!state.activeBoardId) {
      return;
    }
    const name = input?.value.trim() ?? "";
    if (!name) {
      cancelLaneCreate();
      return;
    }
    await ctx.sendJson(`/api/boards/${state.activeBoardId}/lanes`, {
      method: "POST",
      body: { name },
    });
    state.isCreatingLane = false;
    await ctx.refreshBoardDetail();
  }

  function cancelLaneCreate() {
    if (!state.isCreatingLane) {
      return;
    }
    state.isCreatingLane = false;
    options.renderBoardDetail();
  }

  async function renameLane(lane, name) {
    if (state.activeBoardId !== lane.boardId || state.viewMode !== "kanban") return false;
    await ctx.sendJson(`/api/lanes/${lane.id}`, {
      method: "PATCH",
      body: { name },
    });
    return true;
  }

  function refreshLaneName(lane) {
    if (state.activeBoardId !== lane.boardId) return;
    void ctx.refreshBoardDetail({ reuseReadyKanbanLanes: true }).catch((error) => {
      if (state.activeBoardId === lane.boardId) {
        ctx.showToast(tr("The name was saved, but the display could not be refreshed: {reason}", { reason: error.message }), "error");
      }
    });
  }

  function laneDeletionNotice(lane, counts, conflict = false) {
    const { ticketCount, archivedTicketCount } = counts ?? {};
    const args = { name: lane.name, count: ticketCount - archivedTicketCount };
    let message = tr("Lane \"{name}\" still contains tickets.", args);
    if (ticketCount !== undefined) {
      message = tr(args.count === 1 ? "Lane \"{name}\" still contains 1 ticket on the board." : "Lane \"{name}\" still contains {count} tickets on the board.", args);
    }
    const help = [tr("Move the tickets to another lane, then delete the empty lane.")];
    return {
      title: tr("Cannot delete lane"),
      message,
      help,
      warning: conflict ? tr("A ticket was added after you opened the confirmation. The lane was not deleted.") : "",
    };
  }

  async function deleteLane(lane, trigger) {
    if (laneDeletionPending) return;
    const originPath = window.location.pathname;
    const isCurrent = () => state.activeBoardId === lane.boardId
      && state.viewMode === "kanban" && window.location.pathname === originPath;
    const dismissStaleDialog = () => {
      if (window.location.pathname !== originPath) ctx.finishUxDialog(null);
    };
    const url = `/api/lanes/${lane.id}`;
    laneDeletionPending = true;
    try {
      const counts = await ctx.api(`${url}/ticket-counts`);
      if (!isCurrent() || !trigger.isConnected || elements.uxDialog.open || elements.editorDialog.open) return;
      trigger.focus({ preventScroll: true });
      window.addEventListener("popstate", dismissStaleDialog);
      if (counts.ticketCount > counts.archivedTicketCount) {
        await ctx.openConfirmDialog(laneDeletionNotice(lane, counts));
        return;
      }

      const deleted = await ctx.openConfirmDialog({
        title: tr("Delete Lane"),
        message: tr("Delete lane \"{name}\"?", { name: lane.name }),
        help: counts.archivedTicketCount ? [tr(counts.archivedTicketCount === 1
          ? "The archived ticket will be kept. Choose another lane to restore it."
          : "{count} archived tickets will be kept. Choose another lane to restore them.", { count: counts.archivedTicketCount })] : [],
        warning: tr("This action cannot be undone."),
        submitLabel: tr("Delete"),
        onSubmit: async () => {
          if (!isCurrent()) return;
          try {
            await ctx.api(`${url}?expectedArchivedTicketCount=${counts.archivedTicketCount}`, { method: "DELETE" });
          } catch (error) {
            if (!isCurrent()) return;
            if (error.status !== 409) throw error;
            if (error.code === "STALE_LANE_ARCHIVES") {
              return { title: tr("Cannot delete lane"), message: tr("Archived ticket count changed. Review the deletion again.") };
            }
            return laneDeletionNotice(lane, error.details, true);
          }
        },
      });
      if (deleted && isCurrent()) {
        await ctx.refreshBoardDetail();
        if (document.activeElement === document.body) {
          elements.laneBoard.querySelector("[data-action='toggle-lane-actions'], .add-lane-button")?.focus({ preventScroll: true });
        }
      }
    } catch (error) {
      if (isCurrent()) ctx.showToast(error.message, "error");
    } finally {
      window.removeEventListener("popstate", dismissStaleDialog);
      laneDeletionPending = false;
    }
  }

  document.addEventListener("keydown", rememberNativeTab);
  document.addEventListener("focusin", stopScrollRestoreAfterNativeTab);

  return {
    beginFilterRead,
    renderKanbanBoard,
    cancelPendingRender,
    stopKeyboardScrollRestore,
    findKanbanTitle,
    firstKanbanTitle,
    kanbanNeighbor,
    captureWindowAnchor: (list) => laneWindows.get(list)?.anchor(),
    restoreWindowAnchor: (list, anchor) => {
      const laneWindow = laneWindows.get(list);
      if (!laneWindow || !anchor) return false;
      laneWindow.restore(anchor);
      return true;
    },
    handleLaneDragOver: drag.handleLaneDragOver,
    createLane,
    cancelLaneCreate,
    deleteLane,
    renameLane,
  };
}
