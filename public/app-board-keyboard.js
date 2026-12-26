import { createCharacterShortcutGuard } from "./app-shortcut-policy.js";
import { changeFocusedTicketLane } from "./app-board-lane-move.js";
import { t } from "./app-i18n.js";

// Navigate the existing title buttons, independently of List bulk selection.
export function createBoardKeyboardModule(ctx, listModule, {
  onKanbanKeyboardScroll, findKanbanTitle, firstKanbanTitle, kanbanNeighbor,
  captureKanbanAnchor, restoreKanbanAnchor,
  captureGroupAnchor, restoreGroupAnchor, groupScope, captureGroupTicketFocus, focusGroupEditorTicket,
} = {}) {
  const { state, elements } = ctx;
  const allowsCharacterShortcut = createCharacterShortcutGuard();
  let creationOpening = false;
  let pendingCreation = null;
  let laneMoveOpening = false;
  let laneMoveFocus = null;
  let returnTarget = null;
  let originVersion = 0;
  let repaintTarget = null;
  let editorReturnPending = false;
  let searchPending = false;
  const selector = ".list-ticket-link[data-open-ticket-id], .ticket-card .ticket-link";
  const visible = (element) => element instanceof HTMLElement && !element.closest("[hidden], [inert]") && element.getClientRects().length > 0;
  const isBoardTitle = (element) => element instanceof HTMLElement && element.matches(selector)
    && (elements.listBoard.contains(element) || elements.laneBoard.contains(element));
  const identity = (element) => Number(element.dataset.openTicketId || element.closest(".ticket-card")?.dataset.ticketId);
  const selectedGroup = () => elements.groupBoard.querySelector('[data-select-group][aria-current="true"]');
  const context = () => ({ boardId: state.activeBoardId, view: state.viewMode,
    groupId: state.viewMode === "group" ? groupScope?.() : null });
  const sameContext = (target) => target?.boardId === state.activeBoardId && target.view === state.viewMode
    && (target.view !== "group" || target.groupId === groupScope?.());

  function describeOrigin(element) {
    if (!(element instanceof HTMLElement) || !visible(element)) return null;
    if (isBoardTitle(element)) return { id: identity(element) };
    if (element === elements.exactTicketSearchButton) return { element };
    if (elements.flowBoard.contains(element) && element.matches("[data-flow-open]")) {
      return { query: `#${CSS.escape(element.id)}`, flowTicketId: Number(element.dataset.flowOpen) };
    }
    if (elements.listBoard.contains(element) && element.matches(".list-relation-ticket-link[data-open-ticket-id]")) {
      const rowId = Number(element.closest(".list-row")?.dataset.listRowTicketId);
      const blockerId = identity(element);
      return { listRowId: rowId, query: `.list-relation-ticket-link[data-open-ticket-id="${blockerId}"]` };
    }
    if (elements.groupBoard.contains(element)) {
      if (element.matches('[data-group-ticket]')) return { groupTicketId: Number(element.dataset.groupTicket), query: `[data-group-ticket="${Number(element.dataset.groupTicket)}"]` };
      if (element.matches('[data-select-group][aria-current="true"]')) return { query: `[data-select-group="${CSS.escape(element.dataset.selectGroup)}"]` };
      if (element.matches('[data-group-action="new-ticket"]')) return { query: '[data-group-action="new-ticket"]' };
    }
    if (elements.laneBoard.contains(element) && element.matches('.add-ticket-button')) {
      return { query: `.lane[data-lane-id="${Number(element.closest('.lane')?.dataset.laneId)}"] .add-ticket-button` };
    }
    if (elements.listBoard.contains(element) && element.matches('[data-empty-create-ticket]')) return { query: '[data-empty-create-ticket]' };
    if (elements.listBoard.contains(element) && element.matches("#list-create-ticket")) return { query: "#list-create-ticket" };
    return null;
  }

  function describeListRepaintFocus(element) {
    if (state.viewMode !== "list" || !elements.listBoard.contains(element)) return null;
    if (element.matches("#list-select-all")) return { query: "#list-select-all" };
    if (element.matches("#list-wide-titles")) return { query: "#list-wide-titles" };
    if (element.matches(".list-action-button[id]")) return { query: `#${element.id}`, fallbackQuery: "#list-select-all" };
    if (element.matches("[data-list-sort-key]")) return { query: `[data-list-sort-key="${element.dataset.listSortKey}"]` };
    const row = element.closest(".list-row");
    if (!row) return null;
    const listRowId = Number(row.dataset.listRowTicketId);
    if (element.matches("[data-list-ticket-id]")) return { listRowId, query: "[data-list-ticket-id]" };
    if (element.matches("[data-list-context-trigger]")) return { listRowId, query: "[data-list-context-trigger]" };
    if (element.matches("[data-select-family-ticket-id]")) return { listRowId, query: "[data-select-family-ticket-id]" };
    if (element.matches(".list-ticket-remote-ref, .list-ticket-external-ref")) {
      return { listRowId, query: `a[href="${CSS.escape(element.getAttribute("href"))}"]` };
    }
    return null;
  }

  function focusOrigin(target) {
    if (target.element === document.body) {
      document.activeElement?.blur?.();
      return true;
    }
    if (target.element instanceof HTMLElement && target.element.isConnected && visible(target.element)) {
      target.element.focus({ preventScroll: true });
      return true;
    }
    if (target.view === "group" && target.groupTicketId != null && focusGroupEditorTicket?.(target.scroll.groupFocus)) return true;
    if (target.id != null) return focusTitle(target.id, false);
    const host = target.listRowId != null ? listModule.revealTicket(target.listRowId) : ({
      group: elements.groupBoard, list: elements.listBoard, flow: elements.flowBoard, kanban: elements.laneBoard,
    })[target.view];
    const element = host?.querySelector(target.query)
      ?? (target.fallbackQuery ? host?.querySelector(target.fallbackQuery) : null)
      ?? (target.flowTicketId != null ? host?.querySelector(`#flow-open-ticket-${target.flowTicketId}`) : null);
    if (!visible(element)) return false;
    element.focus({ preventScroll: true });
    return true;
  }

  function focusFallback() {
    const target = state.viewMode === "flow" ? elements.flowBoard.querySelector("#flow-unfinished")
      : state.viewMode === 'group' ? elements.groupBoard.querySelector('[data-group-action="new-ticket"]') || selectedGroup()
        : elements.searchInput;
    if (visible(target)) target.focus({ preventScroll: true });
  }

  function hasCreationContext() {
    // A background refresh does not invalidate the already displayed board.
    // A board switch must not reuse the previous board's lanes or Group.
    return state.boardDetail?.board.id === state.activeBoardId && state.boardDetail?.lanes.length
      && !elements.shell.classList.contains('custom-view-active');
  }

  function resumePendingCreation() {
    if (!pendingCreation) return;
    if (!sameContext(pendingCreation) || !hasCreationContext() || document.querySelector('dialog[open]')) {
      pendingCreation = null;
      return;
    }
    if (state.editorSaving || !state.boardNavigationReady) return;
    const pending = pendingCreation;
    pendingCreation = null;
    const active = document.activeElement;
    if (!allowsCharacterShortcut({ target: active })) return;
    void createFromOrigin(active, pending.laneId);
  }

  function creationLane(element) {
    const lane = element instanceof Element && elements.laneBoard.contains(element) ? element.closest('.lane') : null;
    return state.viewMode === 'kanban' && lane ? Number(lane.dataset.laneId) : null;
  }

  async function createFromOrigin(element, preferredLaneId = creationLane(element)) {
    if (creationOpening || !hasCreationContext()) return;
    const laneId = state.boardDetail.lanes.some(lane => lane.id === preferredLaneId) ? preferredLaneId : null;
    const group = state.viewMode === 'group' ? selectedGroup() : null;
    const groupSelection = group?.dataset.selectGroup;
    const groupContext = groupSelection && groupSelection !== "ungrouped"
      ? { id: Number(groupSelection), name: group.querySelector(".group-choice-name")?.textContent ?? "" }
      : null;
    creationOpening = true;
    try {
      await ctx.openEditor(null, 'edit', laneId, groupContext);
    } catch (error) { ctx.showToast(error.message, 'error'); }
    finally { creationOpening = false; }
  }

  function scrollSnapshot() {
    return {
      windowX: window.scrollX, windowY: window.scrollY,
      groupLeft: elements.groupBoard.scrollLeft, groupTop: elements.groupBoard.scrollTop,
      groupAnchor: state.viewMode === "group" ? captureGroupAnchor?.() : null,
      groupFocus: state.viewMode === "group" ? captureGroupTicketFocus?.() : null,
      boardLeft: elements.laneBoard.scrollLeft,
      boardTop: elements.laneBoard.scrollTop,
      listLeft: elements.listBoard.scrollLeft,
      listTop: elements.listBoard.querySelector(".list-viewport")?.scrollTop ?? 0,
      listAnchor: state.viewMode === "list" ? listModule.captureAnchor() : null,
      lanes: [...elements.laneBoard.querySelectorAll(".ticket-list[data-lane-id]")]
        .map((list) => [list.dataset.laneId, list.scrollTop, captureKanbanAnchor?.(list)]),
    };
  }

  function restoreScroll(scroll) {
    window.scrollTo(scroll.windowX, scroll.windowY);
    elements.groupBoard.scrollLeft = scroll.groupLeft;
    if (state.viewMode === "group" && scroll.groupAnchor && restoreGroupAnchor) restoreGroupAnchor(scroll.groupAnchor);
    else elements.groupBoard.scrollTop = scroll.groupTop;
    elements.laneBoard.scrollLeft = scroll.boardLeft;
    elements.laneBoard.scrollTop = scroll.boardTop;
    elements.listBoard.scrollLeft = scroll.listLeft;
    const viewport = elements.listBoard.querySelector(".list-viewport");
    if (scroll.listAnchor && state.viewMode === "list") listModule.restoreAnchor(scroll.listAnchor);
    else if (viewport) viewport.scrollTop = scroll.listTop;
    for (const [id, top, anchor] of scroll.lanes) {
      const list = elements.laneBoard.querySelector(`.ticket-list[data-lane-id="${id}"]`);
      if (list && !restoreKanbanAnchor?.(list, anchor)) list.scrollTop = top;
    }
  }

  function kanbanButtons(container) {
    return [...container.querySelectorAll(".ticket-card .ticket-link")].filter(visible);
  }

  function focusTitle(id, scroll = true) {
    if (state.viewMode === "list") return listModule.focusTicket(id, { scroll });
    const title = findKanbanTitle?.(id, scroll) ?? elements.laneBoard.querySelector(`.ticket-card[data-ticket-id="${id}"] .ticket-link`);
    return visible(title) && focusKanbanTitle(title, scroll);
  }

  function focusKanbanTitle(title, scroll = true) {
    title.focus({ preventScroll: true });
    if (scroll) {
      const card = title.closest(".ticket-card");
      const list = card.closest(".ticket-list");
      onKanbanKeyboardScroll?.(list);
      const rect = card.getBoundingClientRect();
      const viewport = list.getBoundingClientRect();
      if (rect.top < viewport.top + 4) list.scrollTop -= viewport.top + 4 - rect.top;
      else if (rect.bottom > viewport.bottom - 4) list.scrollTop += rect.bottom - viewport.bottom + 4;
      const lane = card.closest(".lane").getBoundingClientRect();
      const board = elements.laneBoard.getBoundingClientRect();
      if (lane.left < board.left) elements.laneBoard.scrollLeft -= board.left - lane.left;
      else if (lane.right > board.right) elements.laneBoard.scrollLeft += lane.right - board.right;
    }
    return true;
  }

  function captureEditorOrigin() {
    // Relation links inside a detail keep the original board return location.
    if (elements.editorDialog.open) return originVersion;
    originVersion += 1;
    const active = document.activeElement;
    const origin = describeOrigin(active) || (creationOpening ? { element: active } : null);
    returnTarget = origin
      ? { ...context(), ...origin, scroll: scrollSnapshot() }
      : null;
    return originVersion;
  }

  function restoreEditorOrigin(version) {
    queueMicrotask(resumePendingCreation);
    if (version !== originVersion || !returnTarget || !sameContext(returnTarget)) return false;
    editorReturnPending = true;
    restorePendingOrigin();
    // The target may still be in a pending Kanban render batch. Do not replace
    // its deferred restoration with the generic editor-action fallback.
    return true;
  }

  function restorePendingOrigin() {
    // A newer detail may have opened while the previous close awaited a refresh.
    if (elements.editorDialog.open || elements.uxDialog.open) {
      editorReturnPending = false;
      return;
    }
    if (!returnTarget || !sameContext(returnTarget)) {
      returnTarget = null;
      editorReturnPending = false;
      return;
    }
    const target = returnTarget;
    // A user who already moved elsewhere while a refresh was pending keeps control.
    const active = document.activeElement;
    const current = active === document.body && sameContext(repaintTarget) ? repaintTarget : describeOrigin(active);
    const moved = current && (current.id !== target.id || current.query !== target.query || current.listRowId !== target.listRowId);
    if (moved || (!current && active !== document.body && visible(active))) {
      returnTarget = null;
      editorReturnPending = false;
      return;
    }
    restoreScroll(target.scroll);
    if (focusOrigin(target)) {
      restoreScroll(target.scroll);
      returnTarget = null;
      editorReturnPending = false;
    } else if (!state.boardKeyboardRenderPending) {
      focusFallback();
      returnTarget = null;
      editorReturnPending = false;
    }
  }

  function beforeRender() {
    const active = document.activeElement;
    const origin = describeOrigin(active) ?? describeListRepaintFocus(active);
    if (origin && !elements.editorDialog.open) {
      repaintTarget = { ...context(), ...origin, scroll: scrollSnapshot() };
    }
  }

  function restoreLaneMoveFocus() {
    if (!laneMoveFocus) return;
    if (!sameContext(laneMoveFocus)) { laneMoveFocus = null; return; }
    if (elements.editorDialog.open || elements.uxDialog.open || state.boardNavigationLoading) return;
    const active = document.activeElement;
    if (active !== document.body && visible(active) && !(isBoardTitle(active) && identity(active) === laneMoveFocus.id)) {
      laneMoveFocus = null;
      return;
    }
    if (focusTitle(laneMoveFocus.id) || !state.boardKeyboardRenderPending) {
      if (!isBoardTitle(document.activeElement)) focusFallback();
      laneMoveFocus = null;
    }
  }

  async function moveFromOrigin(element) {
    if (laneMoveOpening || !state.boardNavigationReady || state.boardNavigationLoading || listModule.isWritePending()) return;
    laneMoveOpening = true;
    const target = { ...context(), id: identity(element) };
    try {
      await changeFocusedTicketLane(ctx, target.id, () => sameContext(target), id => {
        laneMoveFocus = { ...target, id };
        restoreLaneMoveFocus();
      });
    } catch (error) { ctx.showToast(error.message, "error"); }
    finally { laneMoveOpening = false; }
  }

  function afterRender() {
    queueMicrotask(resumePendingCreation);
    const exactId = state.boardNavigationReady && ["list", "kanban"].includes(state.viewMode)
      ? state.boardDetail?.exactTicketSearchId : null;
    const exact = elements.exactTicketSearchButton;
    exact.hidden = !exactId;
    if (exactId) exact.textContent = t("Open #{id}", { id: exactId });
    const help = state.viewMode === "kanban"
      ? t("Down: select a ticket. Up/Down: within a lane. Left/Right: between lanes. Enter: open. M: change lane. Escape: return.")
      : t("Down: select a ticket. Up/Down: previous or next ticket. Enter: open. M: change lane. Escape: return.");
    if (state.viewMode === "group") {
      elements.searchInput.removeAttribute("title");
      elements.searchInput.removeAttribute("aria-description");
    } else {
      elements.searchInput.title = help;
      elements.searchInput.setAttribute("aria-description", help);
    }
    if (elements.editorDialog.open || elements.uxDialog.open) return;
    restoreLaneMoveFocus();
    if (!state.boardNavigationLoading && !state.boardNavigationReady) searchPending = false;
    if (editorReturnPending) restorePendingOrigin();
    if (searchPending && document.activeElement === elements.searchInput && !state.boardNavigationLoading) {
      if (focusFirst() || !state.boardKeyboardRenderPending) searchPending = false;
    }
    if (!repaintTarget) return;
    if (!sameContext(repaintTarget) || (document.activeElement !== document.body && visible(document.activeElement))) {
      repaintTarget = null;
      return;
    }
    if (focusOrigin(repaintTarget)) {
      restoreScroll(repaintTarget.scroll);
      repaintTarget = null;
    }
    else if (!state.boardKeyboardRenderPending) {
      repaintTarget = null;
      focusFallback();
    }
  }

  function focusFirst() {
    const exactId = state.boardDetail?.exactTicketSearchId;
    if (exactId) {
      if (focusTitle(exactId)) return true;
      if (state.boardKeyboardRenderPending) return false;
      const exact = elements.exactTicketSearchButton;
      if (visible(exact)) {
        exact.focus({ preventScroll: true });
        return true;
      }
    }
    if (state.viewMode === "list") {
      const id = listModule.getOrderedTicketIds()[0];
      return id != null && Number.isFinite(id) && focusTitle(id);
    }
    const first = firstKanbanTitle?.();
    if (visible(first)) return focusKanbanTitle(first);
    const titles = elements.laneBoard.getElementsByClassName("ticket-link");
    // Index the live collection without reading its length before finding the first title.
    for (let index = 0; ; index += 1) {
      const title = titles.item(index);
      if (!title) return false;
      if (title.closest(".ticket-card") && visible(title)) return focusKanbanTitle(title);
    }
  }

  function focusSearch(event) {
    if (event.repeat || !state.activeBoardId) return;
    const source = event.target;
    if (source instanceof Element && (source.closest("input, textarea, select, [role='textbox'], [role='searchbox']")
        || (source instanceof HTMLElement && source.isContentEditable))) return;
    const search = elements.searchInput;
    if (!(search instanceof HTMLInputElement) || search.disabled || !visible(search)) return;
    event.preventDefault();
    search.focus();
  }

  function handleKeydown(event) {
    if (event.key.toLowerCase() !== 'n') pendingCreation = null;
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey
        || elements.editorDialog.open || elements.uxDialog.open) return;
    if (event.shiftKey) {
      if (event.key.toLowerCase() !== "m" || event.repeat || state.viewMode !== "list"
          || !state.boardNavigationReady || state.boardNavigationLoading || document.querySelector("dialog[open]")
          || !elements.listBoard.contains(event.target)
          || !event.target.matches(".list-ticket-link, [data-list-ticket-id], #list-select-all, [data-select-family-ticket-id]")) return;
      const move = elements.listBoard.querySelector("#list-bulk-move:enabled");
      if (visible(move)) {
        event.preventDefault();
        move.focus();
      }
      return;
    }
    if (event.key === "/" && allowsCharacterShortcut(event) && state.viewMode !== "flow"
      && !elements.shell.classList.contains("custom-view-active")) {
      focusSearch(event);
      return;
    }
    if (event.key.toLowerCase() === 'n' && allowsCharacterShortcut(event)
        && hasCreationContext()) {
      event.preventDefault();
      if (state.editorSaving || !state.boardNavigationReady) pendingCreation = { ...context(), laneId: creationLane(event.target) };
      else void createFromOrigin(event.target);
      return;
    }
    if (!["list", "kanban"].includes(state.viewMode)) return;
    if (event.target === elements.searchInput && event.key === "ArrowDown") {
      event.preventDefault();
      if (state.boardNavigationLoading) searchPending = true;
      else if (state.boardNavigationReady && !focusFirst() && state.boardKeyboardRenderPending) searchPending = true;
      return;
    }
    if (!isBoardTitle(event.target)) return;
    if (!state.boardNavigationReady && event.key !== "Escape") {
      if (["Enter", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) event.preventDefault();
      return;
    }
    if (event.key.toLowerCase() === "m") {
      event.preventDefault();
      if (!event.repeat) void moveFromOrigin(event.target);
      return;
    }
    if (event.key === "Enter" && event.repeat) {
      event.preventDefault();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      elements.searchInput.focus({ preventScroll: true });
      return;
    }
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    if (state.viewMode === "list" && !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const title = event.target;
    if (state.viewMode === "list") {
      const ids = listModule.getOrderedTicketIds();
      const index = ids.indexOf(identity(title));
      const next = index + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0) elements.searchInput.focus({ preventScroll: true });
      else if (next < ids.length) focusTitle(ids[next]);
      return;
    }
    const list = title.closest(".ticket-list");
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const logicalNeighbor = kanbanNeighbor?.(list, identity(title), direction);
      if (logicalNeighbor != null) {
        focusTitle(logicalNeighbor);
        return;
      }
      if (logicalNeighbor === null && direction < 0) {
        elements.searchInput.focus({ preventScroll: true });
        return;
      }
      const titles = kanbanButtons(list);
      const next = titles.indexOf(title) + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0) elements.searchInput.focus({ preventScroll: true });
      else if (next < titles.length) focusKanbanTitle(titles[next]);
      return;
    }
    const lists = [...elements.laneBoard.querySelectorAll(".ticket-list[data-lane-id]")];
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const rect = title.closest(".ticket-card").getBoundingClientRect();
    const center = rect.top + rect.height / 2;
    for (let index = lists.indexOf(list) + direction; index >= 0 && index < lists.length; index += direction) {
      const titles = kanbanButtons(lists[index]);
      if (!titles.length) continue;
      const viewport = lists[index].getBoundingClientRect();
      const onscreen = titles.filter((button) => {
        const box = button.closest(".ticket-card").getBoundingClientRect();
        return box.bottom > viewport.top && box.top < viewport.bottom;
      });
      const candidates = onscreen.length ? onscreen : titles;
      const distance = (button) => {
        const box = button.closest(".ticket-card").getBoundingClientRect();
        return Math.abs(box.top + box.height / 2 - center);
      };
      const next = candidates.reduce((best, button) => distance(button) < distance(best) ? button : best);
      focusKanbanTitle(next);
      return;
    }
  }

  elements.searchInput.addEventListener("input", () => { searchPending = false; });
  elements.exactTicketSearchButton.addEventListener("click", () => {
    if (!state.boardNavigationReady || state.boardNavigationLoading || !visible(elements.exactTicketSearchButton)) return;
    const id = state.boardDetail?.exactTicketSearchId;
    if (id) void ctx.openEditor(id, "view").catch(error => ctx.showToast(error.message, "error"));
  });
  function describeCreationShortcut(element) {
    if (state.viewMode === "flow" || !describeOrigin(element)) return;
    const move = isBoardTitle(element);
    element.setAttribute('aria-keyshortcuts', move ? 'n m' : 'n');
    const description = t(move ? 'N: create a ticket. M: change lane.' : 'N: create a ticket.');
    element.setAttribute('aria-description', description);
    element.title = description;
  }
  document.addEventListener("focusin", (event) => {
    if (event.target !== elements.searchInput) searchPending = false;
    describeCreationShortcut(event.target);
  });
  document.addEventListener('mouseover', (event) => {
    describeCreationShortcut(event.target instanceof Element ? event.target.closest('button') : null);
  });
  document.addEventListener("pointerdown", () => { pendingCreation = null; });
  document.addEventListener("keydown", handleKeydown);
  function focusRecoveredTicket(id) {
    if (state.viewMode === "group") {
      if (!focusGroupEditorTicket?.({ id, index: 0, order: [id], remove: false })) focusFallback();
      return;
    }
    // Use the same virtual-window-aware reveal and deferred render path as M.
    document.activeElement?.blur?.();
    laneMoveFocus = { ...context(), id };
    restoreLaneMoveFocus();
  }
  return { beforeRender, afterRender, captureEditorOrigin, restoreEditorOrigin, focusRecoveredTicket };
}
