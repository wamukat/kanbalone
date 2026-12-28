import { t as tr } from "./app-i18n.js";
import { describeTicketFilters } from "./app-filter-summary.js";
import { getListTicketComparator, LIST_SORT_KEYS } from "./app-ticket-sort.js";
export { getListTicketComparator, LIST_SORT_KEYS } from "./app-ticket-sort.js";
import { renderListActions, listMatchCount } from "./app-board-list-actions.js";
import { renderListRow } from "./app-board-list-row.js";
import { createListRowWindow } from "./app-board-list-window.js";
import { createListSelectionModule } from "./app-board-list-selection.js";
import { createListContextMenu } from "./app-board-list-context-menu.js";
import { indexTicketHierarchy } from "./app-ticket-hierarchy.js";
import { icon } from "./icons.js";
import { renderCreateTicketButton, renderFilterRecovery } from "./app-board-actions.js";

export { renderListActions } from "./app-board-list-actions.js";

export const LIST_ROW_HEIGHT = 52;
export const LIST_OVERSCAN = 12;
export function getListTickets(tickets, sort = null) {
  const compareTickets = getListTicketComparator(sort);
  if (sort && LIST_SORT_KEYS.has(sort.key)) {
    return [...tickets]
      .sort(compareTickets)
      .map((ticket) => ({ ticket, indent: 0 }));
  }
  const { byId, childrenByParent } = indexTicketHierarchy(tickets);
  const roots = tickets
    .filter((ticket) => ticket.parentTicketId == null || !byId.has(ticket.parentTicketId))
    .sort(compareTickets);
  const ordered = [];
  const seen = new Set();
  for (const root of roots) {
    ordered.push({ ticket: root, indent: 0 });
    seen.add(root.id);
    const children = (childrenByParent.get(root.id) ?? []).sort(compareTickets);
    for (const child of children) {
      ordered.push({ ticket: child, indent: 1 });
      seen.add(child.id);
    }
  }
  for (const ticket of [...tickets].sort(compareTickets)) {
    if (!seen.has(ticket.id)) {
      ordered.push({ ticket, indent: ticket.parentTicketId == null ? 0 : 1 });
    }
  }
  return ordered;
}

export function createListBoardModule(ctx, options) {
  const { state, elements } = ctx;
  const { hasActiveTicketFilters, renderEmptyState, renderTicketStatusIcons, group } = options;
  const listSelection = createListSelectionModule(ctx, onWritePendingChange, group);
  const contextMenu = createListContextMenu({ listSelection, ctx, restoreFocus: restoreContextFocus });
  const writeOrigins = new Map();
  let pendingFlowMenu;
  let listModel = null;
  let listSort = null;
  let listWindow = null;
  let boardId = null;
  let wideTitles = false;
  const measurements = new Map();

  function reset() {
    listWindow?.dispose();
    listWindow = null;
    listModel = null;
    measurements.clear();
    boardId = null;
  }

  function renderListBoard(detail) {
    const sameBoard = boardId === state.activeBoardId;
    const anchor = sameBoard ? listWindow?.capture() : null;
    if (!sameBoard) measurements.clear();
    boardId = state.activeBoardId;
    listWindow?.dispose();
    listWindow = null;
    const availableTicketIds = new Set(detail.tickets.map((ticket) => ticket.id));
    const retainedSelection = state.selectedListTicketIds.filter(ticketId => availableTicketIds.has(ticketId));
    const deselected = state.selectedListTicketIds.length - retainedSelection.length;
    if (deselected) {
      state.selectedListTicketIds = retainedSelection;
      if (sameBoard) ctx.showToast(tr("{count} selected tickets were outside the current filters and were deselected", { count: deselected }));
    }
    const contextTickets = detail.contextTickets ?? [];
    const matchedCount = detail.tickets.length;
    const totalCount = state.boardTickets.length;
    const matchedArchives = detail.tickets.filter(ticket => ticket.isArchived).length;
    const resultCount = matchedArchives
      ? `${tr("{count} results", { count: matchedCount })} · ${tr("{count} archived", { count: matchedArchives })}`
      : listMatchCount(matchedCount, totalCount, contextTickets.length);
    const selectedTicketIds = new Set(state.selectedListTicketIds);
    const firstLaneId = state.boardDetail?.lanes?.[0]?.id;
    if (detail.tickets.length === 0) {
      elements.listBoard.className = "list-board empty";
      const filtering = hasActiveTicketFilters();
      const noMatches = filtering && totalCount > 0;
      const searchOnly = !!state.filters.q && !hasActiveTicketFilters({ ignoreSearch: true });
      elements.listBoard.innerHTML = renderListActions([], [], false, resultCount, null, noMatches ? firstLaneId : null) + (noMatches
        ? renderEmptyState({
          iconName: "search",
          title: tr("No matching tickets"),
          body: describeTicketFilters(state.filters, detail.lanes, detail.tags, detail.groupChoices),
          actions: renderFilterRecovery({ hasSearchTerm: !!state.filters.q, searchOnly }),
        })
        : renderEmptyState({
          iconName: "list",
          title: tr(filtering ? "No tickets to show" : "No tickets yet"),
          body: tr(filtering
            ? state.filters.includeArchived
              ? "Create a ticket or adjust the search and filters."
              : "Use Include archived tickets to find archived tickets."
            : "Create the first ticket, then switch between Kanban and List as it grows."),
          actions: firstLaneId ? renderCreateTicketButton(`data-empty-create-ticket="${firstLaneId}"`, true) : "",
        }));
      listModel = null;
      return;
    }
    elements.listBoard.className = "list-board";
    const references = new Map(contextTickets.map(ticket => [ticket.id, ticket]));
    const orderedTickets = listSort
      ? getListTickets(detail.tickets, listSort).flatMap(entry => {
        const parent = references.get(entry.ticket.parentTicketId);
        if (!parent) return [entry];
        references.delete(parent.id);
        return [{ ticket: parent, indent: 0 }, entry];
      })
      : getListTickets([...detail.tickets, ...contextTickets], listSort);
    const visibleTicketIds = orderedTickets.map(({ ticket }) => ticket.id).filter(id => availableTicketIds.has(id));
    const allSelected = visibleTicketIds.length > 0 && visibleTicketIds.every((ticketId) => selectedTicketIds.has(ticketId));
    const escape = ctx.escapeHtml;
    const move = state.boards.length > 1 || detail.lanes.length > 1;
    elements.listBoard.innerHTML = `
      ${renderListActions(detail.tickets, state.selectedListTicketIds, move, resultCount, wideTitles, firstLaneId)}
      <div class="list-grid${wideTitles ? " list-wide-titles" : ""}" role="table" aria-label="${escape(tr("Ticket list"))}" aria-rowcount="${orderedTickets.length + 1}">
        <div class="list-header" role="row" aria-rowindex="1">
          <div role="columnheader"><input type="checkbox" id="list-select-all" aria-label="${escape(tr("Select all matching tickets"))}" ${allSelected ? "checked" : ""} /></div>
          ${renderSortableListHeader("id", tr("ID / Title"))}
          <div role="columnheader">${tr("Blockers")}</div>
          ${renderSortableListHeader("tags", tr("Tags / References"))}
          ${renderSortableListHeader("priority", tr("Priority"))}
          <div role="columnheader">${tr("Lane")}</div>
          <div role="columnheader">${tr("Status")}</div>
        </div>
        <div class="list-viewport" role="presentation">
          <div class="list-spacer" role="presentation">
            <div class="list-window" role="rowgroup"></div>
          </div>
        </div>
      </div>
    `;
    listModel = { visibleTicketIds };
    const viewport = elements.listBoard.querySelector(".list-viewport");
    const selectAll = elements.listBoard.querySelector("#list-select-all");
    if (selectAll) {
      const selectedCount = visibleTicketIds.filter((ticketId) => selectedTicketIds.has(ticketId)).length;
      selectAll.indeterminate = selectedCount > 0 && selectedCount < visibleTicketIds.length;
    }
    const laneNames = new Map(detail.lanes.map(lane => [lane.id, lane.name]));
    const fullHierarchy = indexTicketHierarchy(state.boardTickets);
    const digits = state.boardTickets.reduce((width, ticket) => Math.max(width, String(ticket.id).length), 1);
    const rowOptions = {
      boardTickets: state.boardTickets,
      escapeHtml: escape,
      lanes: detail.lanes,
      renderTicketStatusIcons,
      selectedTicketIds,
      matchedIds: availableTicketIds,
      fullHierarchy,
      digits,
    };
    const template = document.createElement("template");
    listWindow = createListRowWindow({
      viewport,
      canvas: viewport.querySelector(".list-window"),
      spacer: viewport.querySelector(".list-spacer"),
      entries: orderedTickets,
      estimate: () => Number.parseFloat(getComputedStyle(viewport).getPropertyValue("--list-row-estimate")) || LIST_ROW_HEIGHT,
      overscan: LIST_OVERSCAN,
      measurements,
      layoutKey: ({ ticket, indent }) => JSON.stringify([
        wideTitles, indent, digits, availableTicketIds.has(ticket.id), ticket.parentTicketId, ticket.hasChildren, ticket.title,
        (fullHierarchy.childrenByParent.get(ticket.id) ?? []).filter(child => !availableTicketIds.has(child.id)).length,
        ticket.tags?.map(tag => tag.name), ticket.taskCount, ticket.doneTaskCount, laneNames.get(ticket.laneId),
        ticket.priority, ticket.isResolved, ticket.isArchived, ticket.blockerIds, ticket.blockerReferences?.map(ref => ref.id),
        ticket.remote?.displayRef, ticket.externalReferences?.map(ref => ref.displayRef),
      ]),
      createRow(entry) {
        template.innerHTML = renderListRow(entry, rowOptions);
        return template.content.firstElementChild;
      },
      initialAnchor: anchor,
    });
  }

  function renderSortableListHeader(key, label) {
    const isActive = listSort?.key === key;
    const nextDirection = !isActive ? "asc" : listSort.direction === "asc" ? "desc" : "none";
    const iconName = !isActive ? "arrow-up-down" : listSort.direction === "asc" ? "arrow-up" : "arrow-down";
    const sortLabel = isActive
      ? tr("{label}, sorted {direction}", { label, direction: listSort.direction === "asc" ? tr("ascending") : tr("descending") })
      : tr("{label}, not sorted", { label });
    const ariaSort = isActive ? ` aria-sort="${listSort.direction === "asc" ? "ascending" : "descending"}"` : "";
    return `<div role="columnheader"${ariaSort}>
      <button
        type="button"
        class="list-sort-button ${isActive ? "active" : ""}"
        data-list-sort-key="${key}"
        data-list-sort-direction="${nextDirection}"
        aria-label="${sortLabel}"
      >
        <span>${label}</span>
        <span class="list-sort-indicator" aria-hidden="true">${icon(iconName)}</span>
      </button></div>
    `;
  }

  function paintVisibleListRows() {
    listWindow?.paint();
  }

  function getOrderedTicketIds() {
    return listModel?.visibleTicketIds ?? [];
  }

  function focusTicket(ticketId, { scroll = true } = {}) {
    const button = revealTicket(ticketId, scroll)?.querySelector(".list-ticket-link");
    button?.focus({ preventScroll: true });
    return Boolean(button);
  }

  function revealTicket(ticketId, scroll = false) {
    return listWindow?.reveal(ticketId, scroll) ?? null;
  }

  function activeSurface() {
    if (state.viewMode === "list") return { host: elements.listBoard, row: "[data-list-row-ticket-id]:not([data-reference-parent])", id: "listRowTicketId", title: ".list-ticket-link" };
    if (state.viewMode === "group") return { host: elements.groupBoard, row: "[data-group-row-id]:not(.group-ticket-context)", id: "groupRowId", title: "[data-group-ticket]" };
    if (state.viewMode === "flow") return { host: elements.flowBoard, row: ".flow-card[data-flow-ticket]", id: "flowTicket", title: ".flow-card-title" };
    if (state.viewMode === "kanban") return { host: elements.laneBoard, row: ".ticket-card[data-ticket-id]", id: "ticketId", title: ".ticket-link" };
    return null;
  }

  function selectableRow(target) {
    const surface = activeSurface();
    if (!surface || !state.boardNavigationReady || state.boardDetail?.board.id !== state.activeBoardId) return null;
    if (state.viewMode === "flow" && target.closest("[data-flow-toggle-tasks]")) return null;
    const row = target.closest(surface.row);
    return row && surface.host.contains(row) ? row : null;
  }

  function rowById(id) {
    const surface = activeSurface();
    return state.viewMode === "list" ? revealTicket(id)
      : [...(surface?.host.querySelectorAll(surface.row) ?? [])].find(row => Number(row.dataset[surface.id]) === id);
  }

  function handleModifiedSelection(event) {
    if (state.viewMode === "kanban") return false;
    const mac = /Mac/.test(navigator.platform);
    const additive = mac ? event.metaKey : event.ctrlKey;
    if (event.altKey || (mac ? event.ctrlKey : event.metaKey) || (!additive && !event.shiftKey)) return false;
    const row = selectableRow(event.target);
    const control = event.target.closest("a, button, input, select, textarea, [contenteditable]");
    if (!row || (control && !control.matches(".list-ticket-link, [data-list-ticket-id]"))) return false;
    event.preventDefault();
    const id = Number(row.dataset[activeSurface().id]);
    const ordered = state.viewMode === "group" ? group().actionOrder() : getOrderedTicketIds();
    listSelection.selectWithModifiers(id, ordered, { range: event.shiftKey, additive });
    if (!control) rowById(id)?.querySelector("[data-list-ticket-id]")?.focus({ preventScroll: true });
    return true;
  }

  function handleListBoardClick(event) {
    if (listSelection.isWritePending()) return;
    const menuTrigger = event.target.closest("[data-list-context-trigger]");
    if (menuTrigger) {
      openContextMenu(event, true);
      return;
    }
    if (handleModifiedSelection(event)) return;
    if (event.target.closest("#list-wide-titles")) {
      wideTitles = !wideTitles;
      ctx.renderBoardDetail();
      return;
    }
    const familySelectButton = event.target.closest("[data-select-family-ticket-id]");
    if (familySelectButton && elements.listBoard.contains(familySelectButton)) {
      listSelection.handleListFamilySelection(Number(familySelectButton.dataset.selectFamilyTicketId));
      return;
    }
    if (event.target.closest("[data-empty-reset-filters]")) {
      document.querySelector("#reset-filters-button")?.click();
      return;
    }
    if (event.target.closest("[data-empty-clear-search]")) {
      void ctx.clearBoardSearch();
      return;
    }
    const createTicketButton = event.target.closest("[data-empty-create-ticket], [data-list-create-ticket]");
    if (createTicketButton && elements.listBoard.contains(createTicketButton)) {
      // Same-board search refreshes do not invalidate the displayed lanes.
      if (state.viewMode !== "list" || state.boardDetail?.board.id !== state.activeBoardId) return;
      const { listCreateTicket, emptyCreateTicket } = createTicketButton.dataset;
      ctx.openEditor(null, "edit", Number(listCreateTicket ?? emptyCreateTicket));
      return;
    }
    const openButton = event.target.closest("[data-open-ticket-id]");
    if (openButton && elements.listBoard.contains(openButton)) {
      const id = Number(openButton.dataset.openTicketId);
      if (openButton.matches(".ticket-hierarchy-open") && (!state.boardNavigationReady
        || state.boardDetail?.board.id !== state.activeBoardId || !state.boardDetail.tickets.some(ticket => ticket.id === id))) return;
      ctx.openEditor(id, "view");
      return;
    }
    const sortButton = event.target.closest("[data-list-sort-key]");
    if (sortButton && elements.listBoard.contains(sortButton)) {
      updateListSort(sortButton.dataset.listSortKey, sortButton.dataset.listSortDirection);
      return;
    }
    const action = event.target.closest(".list-action-button");
    if (action && elements.listBoard.contains(action) && !action.disabled) {
      void runListAction(action);
    }
  }

  async function runListAction(action) {
    const boardId = state.activeBoardId;
    const wasFocused = document.activeElement === action;
    try {
      if (action.id === "list-clear-selection") listSelection.clearSelection();
      else if (action.hasAttribute("data-context-add-group")) await listSelection.addSelectionToGroup();
      else if (action.dataset.bulkDelete) await listSelection.deleteSelectedListTickets();
      else if (action.dataset.bulkMoveBoard) await listSelection.moveSelectedListTickets();
      else if (action.dataset.bulkArchive) await listSelection.updateSelectedListArchive(action.dataset.bulkArchive === "true");
    } catch (error) {
      ctx.showToast(error.message, "error");
    } finally {
      // A dialog may have outlived the action button that opened it.
      const active = document.activeElement;
      if (wasFocused && (active === document.body || elements.uxDialog.contains(active)) && state.activeBoardId === boardId
        && state.viewMode === "list" && !elements.uxDialog.open && !elements.editorDialog.open) {
        const target = elements.listBoard.querySelector(`#${action.id}`)
          ?? elements.listBoard.querySelector("#list-select-all") ?? elements.searchInput;
        target.focus({ preventScroll: true });
      }
    }
  }

  function updateListSort(key, direction) {
    if (!LIST_SORT_KEYS.has(key)) {
      return;
    }
    if (direction === "none") {
      listSort = null;
      ctx.renderBoardDetail();
      return;
    }
    listSort = { key, direction: direction === "desc" ? "desc" : "asc" };
    ctx.renderBoardDetail();
  }

  function handleListBoardChange(event) {
    if (listSelection.isWritePending()) return;
    const ticketCheckbox = event.target.closest("[data-list-ticket-id]");
    if (ticketCheckbox && activeSurface()?.host.contains(ticketCheckbox)) {
      listSelection.handleListTicketSelection(ticketCheckbox);
      return;
    }
    const selectAll = event.target.closest("#list-select-all");
    if (selectAll && listModel) {
      listSelection.handleListSelectAll(selectAll, listModel.visibleTicketIds);
    }
  }

  function handleListBoardScroll(event) {
    if (event.target?.classList?.contains("list-viewport")) {
      listWindow?.onScroll();
    }
  }

  function restoreContextFocus(origin, trigger) {
    if (state.viewMode !== origin.viewMode || state.activeBoardId !== origin.boardId
      || (origin.viewMode === "group" && origin.scope !== group().selectedGroupScope())) return;
    if (origin.useTrigger && trigger?.isConnected) trigger.focus({ preventScroll: true });
    else {
      const title = rowById(origin.ticketId)?.querySelector(activeSurface().title);
      if (title) title.focus({ preventScroll: true });
      else if (origin.viewMode === "flow") elements.flowBoard.querySelector("#flow-unfinished")?.focus({ preventScroll: true });
      else if (!(origin.groupFocus && group().focusEditorTicket(origin.groupFocus))) elements.searchInput.focus({ preventScroll: true });
    }
  }

  function captureOrigin(ticketId, useTrigger) {
    return { boardId: state.activeBoardId, viewMode: state.viewMode, ticketId, useTrigger,
      scope: state.viewMode === "group" ? group().selectedGroupScope() : null,
      groupFocus: state.viewMode === "group"
        ? group().captureEditorTicketFocus(rowById(ticketId)?.querySelector("[data-group-ticket]") ?? null) : null };
  }

  function onWritePendingChange(owner, message) {
    if (message) {
      const focused = document.activeElement;
      const row = focused && selectableRow(focused);
      if (row) writeOrigins.set(owner, captureOrigin(Number(row.dataset[activeSurface().id]), focused.matches("[data-list-context-trigger]")));
      ctx.syncWritePending();
      ctx.showToast(message);
      return;
    }
    ctx.syncWritePending();
    const origin = writeOrigins.get(owner);
    writeOrigins.delete(owner);
    if (origin && state.activeBoardId === owner && state.viewMode === origin.viewMode
      && document.activeElement === document.body && !document.querySelector("dialog[open]")) {
      const trigger = origin.useTrigger && rowById(origin.ticketId)?.querySelector("[data-list-context-trigger]");
      restoreContextFocus(origin, trigger);
    }
  }

  // Flow leaves the previous graph visible during the subscription catch-up.
  // Remember only the focused ticket, never actions from the old snapshot.
  function requestFlowMenu(title) {
    const { activeBoardId: boardId } = state;
    if (title !== document.activeElement || !elements.flowBoard.contains(title)
      || state.boardDetail?.board.id !== boardId || document.querySelector("dialog[open]")) return;
    const origin = {
      ...captureOrigin(Number(title.dataset.flowOpen), false),
      flowKeyboard: true, isCurrent: ctx.captureBoardNavigation(),
    };
    if (state.boardNavigationReady) return openFlowMenu(origin);
    if (!state.boardNavigationLoading) return;
    const listeners = new AbortController();
    pendingFlowMenu = { origin, listeners };
    const cancel = () => {
      listeners.abort();
      pendingFlowMenu = null;
    };
    const options = { signal: listeners.signal, capture: true };
    title.addEventListener("blur", cancel, options);
    document.addEventListener("pointerdown", cancel, options);
    document.addEventListener("wheel", cancel, { ...options, passive: true });
    document.addEventListener("keydown", cancel, options);
    window.addEventListener("blur", cancel, { signal: listeners.signal });
  }

  function openFlowMenu(origin, previous) {
    if (previous && contextMenu.focusedFlowMenu() !== previous) return;
    if (!origin.isCurrent() || state.viewMode !== "flow" || state.activeBoardId !== origin.boardId
      || !state.boardNavigationReady || document.querySelector("dialog[open]")) return contextMenu.close();
    const row = rowById(origin.ticketId);
    if (!row || row.closest("[hidden], [inert]") || !row.getClientRects().length) return contextMenu.close(true);
    if (!previous && row.querySelector(".flow-card-title") !== document.activeElement) return;
    const context = listSelection.contextForSingleTicket(origin.ticketId);
    if (!context) return contextMenu.close(true);
    const point = row.getBoundingClientRect();
    // Other tickets can shift this card without changing its actions.
    if (previous && JSON.stringify(previous.context) === JSON.stringify(context)) {
      previous.reposition(point.left, point.bottom);
      return;
    }
    contextMenu.open(context, { x: point.left, y: point.bottom, origin });
  }

  function beforeBoardRender() {
    // Detach before Flow replaces the focused title. The renderer restores
    // focus to the matching title, or to the filter if the card disappeared.
    const previous = contextMenu.focusedFlowMenu();
    const origin = pendingFlowMenu?.origin ?? previous?.origin;
    pendingFlowMenu?.listeners.abort();
    pendingFlowMenu = null;
    if (!previous || state.viewMode !== "flow" || !state.boardDetail) contextMenu.close(true);
    if (origin) return () => openFlowMenu(origin, previous);
  }

  function openContextMenu(event, anchored = false) {
    if (document.querySelector("dialog[open]")) return;
    const row = selectableRow(event.target);
    if (!row) return;
    const ticketId = Number(row.dataset[activeSurface().id]);
    const oldTrigger = row.querySelector("[data-list-context-trigger]");
    const useTrigger = Boolean(event.target.closest("[data-list-context-trigger]"));
    const point = (useTrigger ? oldTrigger : row).getBoundingClientRect();
    // Capture first, as replacing the selection repaints the list rows.
    const x = anchored ? point.left : event.clientX;
    const y = anchored ? point.bottom : event.clientY;
    const context = listSelection.contextForTicket(ticketId);
    if (!context) return;
    event.preventDefault();
    const trigger = rowById(ticketId)?.querySelector("[data-list-context-trigger]");
    contextMenu.open(context, { x, y, origin: captureOrigin(ticketId, useTrigger), trigger });
  }

  function handleAuxTicketClick(event) {
    const target = event.target.closest("[data-list-context-trigger], [data-context-clear-selection], [data-context-add-group]");
    if (!target && !handleModifiedSelection(event)) return;
    event.stopPropagation();
    if (listSelection.isWritePending() || !target) return;
    if (target.matches("[data-context-clear-selection]")) listSelection.clearSelection();
    else if (target.matches("[data-context-add-group]")) {
      const id = Number(target.dataset.contextTicketId);
      const context = id ? listSelection.contextForSingleTicket(id) : listSelection.actionContext();
      if (context) {
        const origin = captureOrigin(id || context.snapshot.ticketIds[0], false);
        void listSelection.addSelectionToGroup(context).catch(error => ctx.showToast(error.message, "error"))
          .finally(() => {
            if (document.activeElement === document.body && !document.querySelector("dialog[open]")) restoreContextFocus(origin);
          });
      }
    } else openContextMenu(event, true);
  }

  function handleListBoardContextMenu(event) {
    const selection = window.getSelection();
    if (event.shiftKey || event.target.closest("a, textarea, select, [contenteditable], input:not([type=checkbox])")
      || (selection && !selection.isCollapsed && selection.containsNode(event.target, true))) return;
    openContextMenu(event);
  }

  function handleListBoardKeydown(event) {
    if (listSelection.isWritePending()) return;
    if (state.viewMode === "group" && event.key === " " && !event.defaultPrevented && !event.repeat
      && !event.isComposing && event.target.matches("[data-group-ticket]")) {
      if (handleModifiedSelection(event)) return;
    }
    if (!event.defaultPrevented && !event.isComposing && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey
      && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
      && event.target.matches(".list-ticket-link, .ticket-link, .flow-card-title, [data-list-ticket-id], [data-list-context-trigger]")) {
      if (state.viewMode === "flow" && event.target.matches(".flow-card-title")) {
        event.preventDefault();
        requestFlowMenu(event.target);
      } else openContextMenu(event, true);
      return;
    }
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || ["kanban", "flow"].includes(state.viewMode) || !listSelection.selectedIds().length || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    listSelection.clearSelection();
  }

  return {
    beforeBoardRender,
    closeContextMenu: () => contextMenu.close(true),
    isWritePending: listSelection.isWritePending,
    getOrderedTicketIds,
    focusTicket,
    revealTicket,
    captureAnchor: () => listWindow?.capture() ?? null,
    restoreAnchor: (anchor) => listWindow?.restore(anchor),
    handleListBoardChange,
    handleListBoardClick,
    handleAuxTicketClick,
    handleListBoardContextMenu,
    handleListBoardKeydown,
    handleListBoardScroll,
    paintVisibleListRows,
    renderListBoard,
    reset,
  };
}
