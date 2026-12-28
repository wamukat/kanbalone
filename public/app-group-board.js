import { createGroupDraftSession } from "./app-group-drafts.js";
// @ts-check
import { t as tr, getLocale } from "./app-i18n.js";
import { createInlineTextForm } from "./app-inline-text-form.js";
import { createSaveShortcutGuard } from "./app-save-shortcut.js";
import { readTicketPage } from "./app-ticket-pages.js";
import { loadGroupTicketCollection } from "./app-ticket-collections.js";
import { captureGroupTicketAnchor, createGroupTicketWindow, groupTicketFocusSelector, findGroupFocusNeighbor, restoreGroupTicketAnchor } from "./app-group-ticket-window.js";
import { createGroupRowIconRenderer } from "./app-group-row-icons.js";
import { describeTicketFilters } from "./app-filter-summary.js";
import { setSectionHelpExpanded } from "./app-section-help.js";
/**
 * @typedef {import("./app-group-types.js").GroupView} GroupView
 * @typedef {import("./app-group-types.js").GroupSummary} GroupSummary
 * @typedef {import("./app-group-types.js").GroupSelection} GroupSelection
 * @typedef {import("./app-group-types.js").GroupTicket} GroupTicket
 * @typedef {import("./app-group-types.js").GroupPreview} GroupPreview
 * @typedef {{id: number, boardId: number, form: HTMLFormElement}} NameEdit
 */
import {
  relatedTickets,
  renderGroupOptions,
  renderGroupViewSections,
} from "./app-group-view.js";

/** @param {GroupView} group @param {GroupTicket[]} tickets */
function matchesGroupTotals(group, tickets) {
  if (group.totalTicketCount !== tickets.length) return false;
  let archived = 0;
  let resolved = 0;
  let open = 0;
  for (const ticket of tickets) {
    if (ticket.isArchived) archived += 1;
    if (ticket.isResolved) resolved += 1;
    else if (!ticket.isArchived) open += 1;
  }
  return group.archivedTicketCount === archived && group.resolvedTicketCount === resolved && group.openTicketCount === open;
}

// Keep the board sidebar intact: group selection and ticket families share the content area.
// Existing surface, accent and spacing tokens keep this occasional grouping task quiet.
/** @param {import("./app-group-types.js").GroupContext} ctx */
export function createGroupBoardModule(ctx) {
  const { state, elements } = ctx;
  const host = elements.groupBoard;
  const saveShortcut = createSaveShortcutGuard(host);
  const getRowIcon = createGroupRowIconRenderer(host);
  const esc = ctx.escapeHtml;
  /** @type {number | null} */ let boardId = null;
  /** @type {GroupSummary[]} */ let groups = [];
  /** @type {GroupSelection} */ let selectedId = null;
  /** @type {GroupSelection} */ let linkedSelection = null;
  /** @type {GroupSelection} */ let loadedSelection = null;
  /** @type {GroupView | null} */ let selected = null;
  /** @type {GroupTicket[]} */ let tickets = [];
  let ungroupedTicketCount = 0;
  let retainEmptyUngrouped = false;
  let all = false, sort = "createdAt:asc";
  /** @type {Set<number>} */ let matchingIds = new Set();
  /** @type {number[]} */ let actionSelection = [];
  /** @type {number[]} */ let actionOrder = [];
  let matchKey = "";
  let loadedFilterUrl = "";
  let ticketLoadError = "";
  let ticketLoadPending = false;
  let boardIdDigits = 1;
  let referenceCount = 0;
  /** @type {AbortController | null} */ let groupLoadAbort = null;
  let createName = "", creating = false, expanded = false;
  const drafts = createGroupDraftSession(ctx.sendJson);
  /** @type {Map<number, NameEdit>} */ const nameEdits = new Map();
  /** @type {NameEdit | null} */ let mountedNameEdit = null;
  /** @type {{boardId: number, groupId: number} | null} */ let pendingNameRefresh = null;

  /** @type {number | null} */ let addGroupId = null;
  let adding = false,
    query = "",
    activeOption = 0;
  /** @type {GroupTicket[]} */ let candidates = [];
  /** @type {number[]} */ let chosen = [];
  let ticketRevision = 0;
  let renderedTicketKey = "";
  let renderedBusy = false;
  let renderedViewScope = "";
  /** @type {ReturnType<typeof createGroupTicketWindow> | null} */ let ticketWindow = null;
  /** @type {Record<string, HTMLElement> | null} */
  let sections = null;
  /** @type {Record<string, string>} */
  let sectionHtml = {};

  // Compare the fields used by Group rows/order/counts only when a collection
  // arrives. Form edits must not rescan or serialize the ticket collection.
  /** @param {GroupTicket[]} next */
  function receiveTickets(next) {
    const same = tickets.length === next.length && tickets.every((previous, index) => {
      const current = next[index];
      return previous.id === current.id && previous.title === current.title
        && previous.laneId === current.laneId && previous.parentTicketId === current.parentTicketId
        && previous.hasChildren === current.hasChildren && previous.priority === current.priority
        && previous.isResolved === current.isResolved && previous.isArchived === current.isArchived
        && previous.taskCount === current.taskCount && previous.doneTaskCount === current.doneTaskCount
        && JSON.stringify([previous.blockerIds, previous.blockerReferences, previous.remote, previous.externalReferences]) === JSON.stringify([current.blockerIds, current.blockerReferences, current.remote, current.externalReferences])
        && previous.tags.length === current.tags.length && previous.tags.every((tag, tagIndex) => {
          const currentTag = current.tags[tagIndex];
          return tag.id === currentTag.id && tag.name === currentTag.name && tag.color === currentTag.color;
        });
    });
    if (!same) ticketRevision += 1;
    tickets = next;
  }

  function syncTicketBusy() {
    if (!sections || renderedBusy === busy) return;
    for (const button of sections.tickets.querySelectorAll("[data-group-remove]")) {
      if (button instanceof HTMLButtonElement) button.disabled = busy;
    }
    ticketWindow?.setBusy(busy);
    renderedBusy = busy;
  }

  let busy = false,
    error = "",
    generation = 0;

  /** @param {string} selector */
  function focus(selector) {
    const element = host.querySelector(selector);
    if (element instanceof HTMLElement) element.focus();
  }
  /** @param {number} id */
  function nameBoardIsCurrent(id) {
    return !!state.boardDetail && state.activeBoardId === id && state.viewMode === "group";
  }

  function currentNameGroup() {
    return selected && selected.id === selectedId && nameBoardIsCurrent(selected.boardId) ? selected : null;
  }

  /** @param {NameEdit} edit */
  function unmountNameEdit(edit) {
    const title = edit.form.parentElement?.querySelector(".group-name");
    if (title instanceof HTMLElement) title.hidden = false;
    edit.form.remove();
    if (mountedNameEdit === edit) mountedNameEdit = null;
  }

  function leaveGroupNameEdit() {
    pendingNameRefresh = null;
    const edit = mountedNameEdit;
    if (!edit) return;
    if (edit.form.getAttribute("aria-busy") !== "true") nameEdits.delete(edit.id);
    unmountNameEdit(edit);
  }

  /** @param {NameEdit} edit @param {boolean} [restoreFocus] */
  function finishNameEdit(edit, restoreFocus = false) {
    if (nameEdits.get(edit.id) !== edit) return;
    nameEdits.delete(edit.id);
    unmountNameEdit(edit);
    if (restoreFocus && currentNameGroup()?.id === edit.id) focus('[data-group-action="rename-title"]');
  }

  /** @param {NameEdit} edit */
  function discardRemovedNameEdit(edit) {
    if (nameEdits.get(edit.id) !== edit) return;
    finishNameEdit(edit);
    ctx.showToast(tr("The Group was removed while you were editing its name."), "error");
  }

  function startNameEdit() {
    const group = currentNameGroup();
    if (!group || drafts.view.descriptionEditing || nameEdits.has(group.id)) return;
    const { id, boardId: originBoard, name, revision } = group;
    const form = createInlineTextForm({
      className: "group-name-edit",
      html: `<input id="group-rename-input" name="name" type="text" value="${esc(name)}" maxlength="100" autocomplete="off" aria-label="${tr("Group name")}">`,
      inputSelector: "#group-rename-input",
      requiredMessage: tr("Enter a name."),
      nameEdit: true,
      onCancel: (reason) => finishNameEdit(edit, reason === "escape"),
      onSubmit: async (input) => {
        if (currentNameGroup()?.id !== id || nameEdits.get(id) !== edit) return;
        const next = input.value.trim();
        if (next === name) return finishNameEdit(edit, true);
        try {
          await ctx.sendJson(`/api/groups/${id}`, {
            method: "PATCH",
            body: { name: next, expectedRevision: revision },
          });
        } catch (error) {
          if (!(error instanceof Error) || !("status" in error) || error.status !== 404) throw error;
          discardRemovedNameEdit(edit);
          if (nameBoardIsCurrent(originBoard)) void load();
          return;
        }
        finishNameEdit(edit, form.contains(document.activeElement));
        if (nameBoardIsCurrent(originBoard)) void load({ nameSaved: id });
      },
    });
    form.dataset.groupForm = "rename";
    const edit = { id, boardId: originBoard, form };
    nameEdits.set(id, edit);
    render();
    requestAnimationFrame(() => {
      if (form.isConnected) form.querySelector("input")?.select();
    });
  }

  /** @param {HTMLElement} header */
  function mountSelectedNameEdit(header) {
    const group = currentNameGroup();
    const edit = group ? nameEdits.get(group.id) : null;
    if (mountedNameEdit && mountedNameEdit !== edit) leaveGroupNameEdit();
    const slot = header.querySelector("[data-group-name-slot]");
    if (!edit || !slot) return;
    const title = slot.querySelector(".group-name");
    if (title instanceof HTMLElement) title.hidden = true;
    if (edit.form.parentElement !== slot) slot.append(edit.form);
    mountedNameEdit = edit;
  }
  /** @param {number | null} targetBoardId @param {number | null} targetGroupId */
  function focusMembershipAction(targetBoardId, targetGroupId) {
    if (state.viewMode === "group" && state.activeBoardId === targetBoardId && selectedId === targetGroupId) {
      focus('[data-group-action="add"]');
    }
  }
  /** @param {HTMLInputElement} input */
  function renderOptions(input) {
    const options = host.querySelector("#group-ticket-options");
    if (options) options.innerHTML = renderGroupOptions({ candidates, chosen, query, activeOption }, esc);
    input.setAttribute("aria-expanded", String(!!query.trim()));
    input.removeAttribute("aria-activedescendant");
  }

  const sortKey = () => `kanbalone:group-sort:${state.activeBoardId}`;
  /** @param {number | null} nextBoardId */
  function reset(nextBoardId) {
    leaveGroupNameEdit();
    boardId = nextBoardId;
    groups = [];
    selectedId = null;
    linkedSelection = null;
    loadedSelection = null;
    loadedFilterUrl = "";
    ticketLoadError = "";
    ticketLoadPending = false;
    matchingIds = new Set();
    actionSelection = [];
    actionOrder = [];
    matchKey = "";
    selected = null;
    ungroupedTicketCount = 0;
    retainEmptyUngrouped = false;
    receiveTickets([]);
    all = false;
    creating = false;
    drafts.hide();
    adding = false;
    expanded = false;
    error = "";
    try {
      sort = localStorage.getItem(sortKey()) || "createdAt:asc";
    } catch {
      sort = "createdAt:asc";
    }
    if (
      !["createdAt:asc", "createdAt:desc", "name:asc", "name:desc"].includes(
        sort,
      )
    )
      sort = "createdAt:asc";
  }
  /** @param {{nameSaved?: number, renderPending?: boolean}} [options] */
  async function load({ nameSaved, renderPending = false } = {}) {
    if (!state.activeBoardId || state.viewMode !== "group") return;
    if (boardId !== state.activeBoardId) reset(state.activeBoardId);
    ctx.syncExternalUpdateScope?.();
    if (nameSaved === selectedId) pendingNameRefresh = { boardId: state.activeBoardId, groupId: nameSaved };
    if (pendingNameRefresh && (pendingNameRefresh.boardId !== state.activeBoardId || pendingNameRefresh.groupId !== selectedId)) {
      pendingNameRefresh = null;
    }
    const currentBoardId = boardId,
      request = ++generation;
    groupLoadAbort?.abort();
    groupLoadAbort = new AbortController();
    const signal = groupLoadAbort.signal;
    const filterUrl = ctx.buildTicketListUrl();
    ticketLoadPending = !isCurrentTicketScope() || !!ticketLoadError;
    ticketLoadError = "";
    if (renderPending || ticketLoadPending) render();
    const [key, order] = sort.split(":");
    const isCurrent = () => request === generation && currentBoardId === state.activeBoardId
      && state.viewMode === "group" && filterUrl === ctx.buildTicketListUrl();
    const loadTickets = (/** @type {number | "ungrouped"} */ scope) =>
      loadGroupTicketCollection(ctx.api, ctx.buildTicketListUrl(scope), { isCurrent, signal });
    async function readSnapshot() {
      // The initial ticket revision brackets both the group list and detail
      // with the later ticket projection, so sibling counts stay consistent too.
      const ungrouped = readTicketPage(await ctx.api(
        `/api/boards/${currentBoardId}/tickets?ungrouped=true&limit=1`, { signal },
      ));
      if (!isCurrent()) return;
      const list = await ctx.api(`/api/boards/${currentBoardId}/groups?status=all&sort=${key}&order=${order}`, { signal });
      if (!isCurrent()) return;
      const nextGroups = /** @type {{groups: GroupSummary[]}} */ (list).groups;
      let nextUngroupedCount = ungrouped.page.total;
      const firstGroupId = nextGroups.find((group) => all || group.isActive)?.id ?? null;
      let nextSelectedId = selectedId;
      const selectionExists = nextSelectedId === "ungrouped"
        ? nextUngroupedCount > 0 || retainEmptyUngrouped
        : nextGroups.some((group) => group.id === nextSelectedId);
      if (
        !selectionExists &&
        (linkedSelection !== null || (!drafts.view.descriptionEditing && !adding))
      )
        nextSelectedId = firstGroupId ?? (nextUngroupedCount ? "ungrouped" : null);
      /** @type {GroupTicket[]} */ let nextTickets = [];
      /** @type {GroupView | null} */ let nextSelected = null;
      /** @type {Awaited<ReturnType<typeof loadTickets>> | null} */ let result = null;
      if (nextSelectedId === "ungrouped") {
        result = await loadTickets("ungrouped");
        if (!isCurrent()) return;
        nextUngroupedCount = result.scope.tickets.filter(ticket => !ticket.isArchived).length;
        if (!nextUngroupedCount && !retainEmptyUngrouped) nextSelectedId = firstGroupId;
      }
      if (typeof nextSelectedId === "number") {
        // Group detail has no ticket revision. Read it between the two
        // revisioned reads so all counts describe the same board state.
        const detail = await ctx.api(`/api/groups/${nextSelectedId}`, { signal });
        if (!isCurrent()) return;
        result = await loadTickets(nextSelectedId);
        if (!isCurrent()) return;
        nextSelected = /** @type {GroupView} */ (detail);
      }
      if (result && nextSelectedId !== null) {
        nextTickets = /** @type {GroupTicket[]} */ (/** @type {unknown} */ (result.scope.tickets));
      }
      const revisions = [ungrouped.ticketRevision, result?.scope.ticketRevision, result?.matchingRevision].filter(Boolean);
      const consistent = revisions.every(revision => revision === revisions[0])
        && (!nextSelected || matchesGroupTotals(nextSelected, nextTickets));
      return { nextGroups, nextUngroupedCount, nextSelectedId, nextSelected, nextTickets, result, consistent };
    }
    try {
      let snapshot = await readSnapshot();
      if (!snapshot || !isCurrent()) return;
      if (!snapshot.consistent) {
        ticketLoadPending = true;
        render();
        snapshot = await readSnapshot();
        if (!snapshot || !isCurrent()) return;
        if (!snapshot.consistent) throw new Error(tr("Group data changed while loading. Try again."));
      }
      const { nextGroups, nextUngroupedCount, nextSelectedId, nextSelected, nextTickets, result } = snapshot;
      for (const edit of nameEdits.values()) {
        if (edit.boardId === currentBoardId && !nextGroups.some(group => group.id === edit.id)) {
          discardRemovedNameEdit(edit);
        }
      }
      const nextMatches = new Set(result?.matchingIds ?? []);
      matchingIds = new Set(nextTickets.filter(ticket => nextMatches.has(ticket.id)).map(ticket => ticket.id));
      const retained = actionSelection.filter(id => matchingIds.has(id));
      if (retained.length !== actionSelection.length) actionSelection = retained;
      matchKey = JSON.stringify([...matchingIds]);
      const scopeIds = new Set(nextTickets.map(ticket => ticket.id));
      referenceCount = new Set(nextTickets.filter(ticket => matchingIds.has(ticket.id) && ticket.parentTicketId !== null
        && scopeIds.has(ticket.parentTicketId) && !matchingIds.has(ticket.parentTicketId)).map(ticket => ticket.parentTicketId)).size;
      boardIdDigits = result?.boardIdDigits ?? 1;
      loadedFilterUrl = filterUrl;
      ticketLoadPending = false;
      groups = nextSelected ? nextGroups.map(group => group.id === nextSelected.id ? nextSelected : group) : nextGroups;
      ungroupedTicketCount = nextUngroupedCount;
      selectedId = loadedSelection = nextSelectedId;
      if (linkedSelection !== null && linkedSelection !== nextSelectedId) {
        const unavailable = linkedSelection;
        linkedSelection = null;
        ctx.clearUnavailableGroupUrl(unavailable);
      }
      selected = nextSelected;
      drafts.restore(nextSelectedId);
      receiveTickets(nextTickets);
      pendingNameRefresh = null;
      ctx.syncExternalUpdateScope?.();
      render();
      return true;
    } catch (e) {
      if (!isCurrent()) return;
      const reason = e instanceof Error ? e.message : String(e);
      ticketLoadPending = false;
      ticketLoadError = reason;
      const saved = pendingNameRefresh?.boardId === currentBoardId && pendingNameRefresh?.groupId === selectedId;
      pendingNameRefresh = null;
      if (saved) {
        ctx.showToast(tr("The name was saved, but the display could not be refreshed: {reason}", { reason }), "error");
      }
      render();
    }
  }
  function renderGroupBoard() {
    if (boardId !== state.activeBoardId) reset(state.activeBoardId);
    return load({ renderPending: true });
  }
  function isCurrentTicketScope() {
    return state.viewMode === "group" && boardId === state.activeBoardId && loadedSelection === selectedId
      && loadedFilterUrl === ctx.buildTicketListUrl();
  }
  /** @param {{id: number, groupId: number | null}} ticket */
  function isFilteredOutTicket(ticket) {
    return isCurrentTicketScope() && selectedId === (ticket.groupId ?? "ungrouped")
      && ctx.hasActiveTicketFilters() && !matchingIds.has(ticket.id);
  }
  /** @param {GroupSelection} id */
  function selectGroup(id) {
    if (selectedId !== id) {
      leaveGroupNameEdit();
      actionSelection = [];
      retainEmptyUngrouped = false;
    }
    selectedId = linkedSelection = id;
    adding = false;
    drafts.hide();
    expanded = false;
  }

  /** @param {Pick<GroupView, "id" | "isActive"> | "ungrouped" | null} group */
  function setGroupRoute(group) {
    ++generation;
    groupLoadAbort?.abort();
    if (boardId !== state.activeBoardId) reset(state.activeBoardId);
    selectGroup(group === "ungrouped" ? group : group?.id ?? null);
    all = group !== null && group !== "ungrouped" && (!group.isActive || all);
    creating = false;
  }
  /** @param {number} id @param {GroupTicket[]} [source] */
  const related = (id, source = tickets) => relatedTickets(id, source);
  function captureTicketAnchor() {
    return ticketWindow?.capture() ?? null;
  }

  /** @param {import("./app-group-types.js").GroupTicketAnchor} anchor */
  function restoreTicketAnchor(anchor) {
    if (ticketWindow) ticketWindow.restore(anchor);
    else if (sections) restoreGroupTicketAnchor(host, sections.tickets, anchor);
  }

  /** @param {Element | null} active */
  function captureTicketFocus(active) {
    if (ticketWindow) return ticketWindow.captureFocus(active);
    if (!sections || !(active instanceof HTMLElement) || !sections.tickets.contains(active)) return null;
    const row = active.closest("[data-group-row-id]");
    if (!row) return null;
    const id = Number(row.getAttribute("data-group-row-id"));
    const order = Array.from(sections.tickets.querySelectorAll("[data-group-row-id]"), element => Number(element.getAttribute("data-group-row-id")));
    return { id, index: order.indexOf(id), order, remove: active.hasAttribute("data-group-remove"), selector: groupTicketFocusSelector(active) };
  }

  /** @param {import("./app-group-types.js").GroupTicketFocus} origin @param {boolean} [reveal] */
  function restoreTicketFocus(origin, reveal = false) {
    if (ticketWindow) return ticketWindow.focus(origin, reveal);
    if (!sections) return false;
    const attribute = origin.remove ? "data-group-remove" : "data-group-ticket";
    const section = sections.tickets;
    const originalRow = section.querySelector(`[data-group-row-id="${origin.id}"]`);
    const existing = origin.selector ? originalRow?.querySelector(`${origin.selector}:not(:disabled)`) ?? originalRow?.querySelector("[data-group-ticket]:not(:disabled)") : section.querySelector(`[${attribute}="${origin.id}"]:not(:disabled)`);
    if (existing instanceof HTMLElement) {
      existing.focus({ preventScroll: true });
      return true;
    }
    const rows = Array.from(section.querySelectorAll("[data-group-row-id]"));
    const indices = new Map(rows.map((row, index) => [Number(row.getAttribute("data-group-row-id")), index]));
    const index = findGroupFocusNeighbor(origin, indices, i => !!rows[i].querySelector("[data-group-ticket]:not(:disabled)"));
    const candidate = rows[index]?.querySelector("[data-group-ticket]:not(:disabled)");
    if (!(candidate instanceof HTMLElement)) return false;
    candidate.focus();
    return true;
  }

  // The scroll anchor can be many rows above the selected title. Keep its
  // logical row index separately for restoration when the title is filtered.
  function captureEditorTicketFocus(active = document.activeElement) {
    return captureTicketFocus(active);
  }
  /** @param {import("./app-group-types.js").GroupTicketFocus | null} origin */
  function focusEditorTicket(origin) {
    if (!origin) return false;
    if (restoreTicketFocus(origin, true)) return true;
    const search = ctx.hasActiveTicketFilters() && document.querySelector("#search-input");
    if (!(search instanceof HTMLInputElement)) return false;
    search.focus();
    return true;
  }

  function render() {
    ctx.closeTicketContextMenu?.();
    ctx.beforeGroupRender?.();
    // Live board events must not interrupt a draft or move the caret while typing.
    const active = document.activeElement;
    const focused =
      host.contains(active) &&
      (active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLButtonElement)
        ? active
        : null;
    const focusedForm = focused?.closest("form")?.dataset.groupForm;
    const action = focused?.dataset.groupAction;
    const focusedRemovedUngrouped = !ungroupedTicketCount && loadedSelection !== "ungrouped" && focused && (
      focused.dataset.selectGroup === "ungrouped" ||
      (!!host.querySelector('[data-select-group="ungrouped"][aria-current="true"]') &&
        focused.closest(".group-content-panel"))
    );
    /** @type {Record<string, string>} */
    const returnActions = {
      "cancel-create": "create",
      "cancel-description": "edit-description",
      "cancel-add": "add",
    };
    const returningAction = returnActions[action || ""];
    const submittedForm = focused?.type === "submit" ? focusedForm : null;
    /** @type {Record<string, string>} */
    const submitActions = {
      create: "rename-title",
      description: "edit-description",
      members: "add",
    };
    const finishedDescription = focusedForm === "description" && !drafts.view.descriptionEditing
      && renderedViewScope === JSON.stringify([boardId, loadedSelection]);
    const afterSubmitAction = submitActions[submittedForm || (finishedDescription ? "description" : "")];
    const focusSelector = focused?.dataset.selectGroup
      ? `[data-select-group="${CSS.escape(focused.dataset.selectGroup)}"]`
      : focused?.id
      ? `#${focused.id}`
      : focused?.name && focusedForm
        ? `[data-group-form="${focusedForm}"] [name="${focused.name}"]`
        : action
          ? `[data-group-action="${returningAction || action}"]`
          : submittedForm
            ? `[data-group-form="${submittedForm}"] button[type="submit"]`
            : null;
    const restoreProgressHelp = focused?.matches(".group-progress-summary [data-section-help][aria-expanded=true]");
    /** @type {[number | null, number | null, "forward" | "backward" | "none" | undefined] | null} */
    const selection =
      focused instanceof HTMLInputElement ||
      focused instanceof HTMLTextAreaElement
        ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection ?? undefined]
        : null;
    if (!boardId) {
      ticketWindow?.dispose();
      ticketWindow = null;
      renderedViewScope = "";
      host.innerHTML = "";
      sections = null;
      sectionHtml = {};
      renderedTicketKey = "";
      return;
    }
    if (!sections || !host.contains(sections.tickets)) {
      ticketWindow?.dispose();
      ticketWindow = null;
      renderedViewScope = "";
      host.innerHTML = '<div class="group-render-section" data-group-section="list"></div><div class="group-content-panel"><div class="group-render-section" data-group-section="header"></div><div class="group-ticket-table" role="table"><div class="group-render-section" data-group-section="columns"></div><div class="group-render-section" role="rowgroup" data-group-section="tickets"></div></div><div class="group-render-section" data-group-section="footer"></div></div>';
      sections = {};
      for (const name of ["list", "header", "columns", "tickets", "footer"]) {
        sections[name] = /** @type {HTMLElement} */ (host.querySelector(`[data-group-section="${name}"]`));
      }
      sectionHtml = {};
      renderedTicketKey = "";
    }
    const lanes = state.boardDetail?.lanes ?? [];
    const filterStatus = ticketLoadError ? "error" : ticketLoadPending || !isCurrentTicketScope() ? "loading" : "ready";
    // Populated rows keep showing the accepted matches during a refresh.
    const emptyStateStatus = matchingIds.size === 0 ? filterStatus : null;
    const ticketKey = JSON.stringify([
      boardId, loadedSelection, ticketRevision, matchKey, loadedFilterUrl, emptyStateStatus, boardIdDigits, getLocale(), !!groups.length, actionSelection,
      lanes.map((lane) => [lane.id, lane.name, lane.isProgressExcludedLane]),
    ]);
    const updateTickets = ticketKey !== renderedTicketKey;
    const viewScope = JSON.stringify([boardId, loadedSelection]);
    const sameView = renderedViewScope === viewScope;
    const html = renderGroupViewSections(
      {
        groups,
        selectedId: loadedSelection,
        selected,
        ungroupedTicketCount,
        tickets,
        all,
        sort,
        showArchived: !!state.filters.includeArchived,
        openOnly: !!state.filters.openOnly,
        matchingIds,
        actionSelection,
        boardIdDigits,
        referenceCount,
        hasFilters: ctx.hasActiveTicketFilters(),
        filterStatus,
        ticketLoadError,
        filterDescription: filterStatus === "ready" && matchingIds.size === 0
          ? describeTicketFilters(state.filters, lanes, state.boardDetail?.tags ?? []) : "",
        hasSearchTerm: filterStatus === "ready" && !!state.filters.q,
        searchOnly: !!state.filters.q && !ctx.hasActiveTicketFilters({ ignoreSearch: true }),
        creating,
        createName,
        ...drafts.view,
        expanded,
        adding,
        busy,
        error,
        candidates,
        chosen,
        query,
        activeOption,
      },
      { escapeHtml: esc, lanes, rowIcon: (name) => getRowIcon()(name) },
      updateTickets ? "auto" : false,
    );
    const table = sections.tickets.closest(".group-ticket-table");
    if (table instanceof HTMLElement) {
      table.hidden = !html.columns;
      table.setAttribute("aria-label", tr("Ticket list"));
    }
    const handoffFocus = updateTickets && sameView
      ? captureTicketFocus(active) : null;
    const anchor = updateTickets && sameView
      ? ticketWindow?.capture() ?? captureGroupTicketAnchor(host, sections.tickets)
      : null;
    for (const name of ["list", "header", "columns", "footer"]) {
      const value = html[/** @type {"list" | "header" | "columns" | "footer"} */ (name)];
      if (sectionHtml[name] === value) continue;
      sections[name].innerHTML = value;
      sectionHtml[name] = value;
    }
    mountSelectedNameEdit(sections.header);
    if (updateTickets) {
      actionOrder = html.actionOrder;
      const hadWindow = !!ticketWindow;
      if (html.ticketWindow) {
        if (ticketWindow && sameView) {
          ticketWindow.update(html.ticketWindow, anchor);
        } else {
          ticketWindow?.dispose();
          ticketWindow = createGroupTicketWindow(host, sections.tickets, html.ticketWindow);
          if (!sameView) host.scrollTop = 0;
          ticketWindow.restore(anchor);
        }
        ticketWindow.setBusy(busy);
      } else {
        ticketWindow?.dispose();
        ticketWindow = null;
        sections.tickets.innerHTML = html.tickets ?? "";
        if (anchor) restoreGroupTicketAnchor(host, sections.tickets, anchor);
        else if (hadWindow && !sameView) host.scrollTop = 0;
      }
      renderedViewScope = viewScope;
      renderedTicketKey = ticketKey;
      renderedBusy = busy;
    } else {
      syncTicketBusy();
    }
    if (handoffFocus && document.activeElement === document.body && !restoreTicketFocus(handoffFocus) && ctx.hasActiveTicketFilters()) {
      const search = document.querySelector("#search-input");
      if (search instanceof HTMLElement) search.focus({ preventScroll: true });
    }
    if (focusSelector || focusedRemovedUngrouped) {
      const next = focusedRemovedUngrouped
        ? host.querySelector('[data-select-group][aria-current="true"]') || host.querySelector('[data-group-action="create"]')
        : (focusSelector && host.querySelector(focusSelector)) ||
        (afterSubmitAction
          ? host.querySelector(`[data-group-action="${afterSubmitAction}"]`)
          : null);
      if (next instanceof HTMLElement) {
        next.focus({ preventScroll: true });
        if (restoreProgressHelp && next.getAttribute("aria-expanded") === "false") setSectionHelpExpanded(next, true);
      }
      if (
        selection &&
        (next instanceof HTMLInputElement ||
          next instanceof HTMLTextAreaElement)
      )
        next.setSelectionRange(...selection);
    }
    ctx.afterGroupRender?.();
  }
  /** @param {number} id */
  async function remove(id) {
    const group = selected;
    if (!group || !isCurrentTicketScope() || !matchingIds.has(id)) return;
    const targetBoardId = boardId;
    const routeIsCurrent = ctx.captureBoardNavigation();
    const filterUrl = loadedFilterUrl;
    const sameScope = () => routeIsCurrent() && state.activeBoardId === targetBoardId && selectedId === group.id
      && loadedFilterUrl === filterUrl && isCurrentTicketScope();
    const stillCurrent = () => sameScope() && matchingIds.has(id);
    const request = { ticketIds: [id], groupId: null };
    const origin = captureTicketFocus(document.activeElement);
    const restoreOrigin = () => {
      if (origin && stillCurrent() && document.activeElement === document.body) {
        restoreTicketFocus(origin, true);
      }
    };
    try {
      const preview = /** @type {GroupPreview} */ (
        await ctx.sendJson(`/api/boards/${targetBoardId}/group-memberships/preview`, {
          method: "POST",
          body: request,
        })
      );
      if (!stillCurrent()) return;
      if (!preview.tickets.some(ticket => ticket.id === id)
        || preview.tickets.some(ticket => ticket.isArchived || ticket.groupId !== group.id)) {
        throw new Error(tr("Ticket relationships or Group membership changed. Cancel and review again."));
      }
      const confirmed = await ctx.openFormDialog({
        title: tr("Remove from Group?"),
        message: tr("Remove {count} ticket(s) from “{name}”? Parent/child relationships and ticket status stay unchanged.", { count: preview.tickets.length, name: group.name }),
        fields: `<ul class="group-impact-list">${preview.tickets.map((t) => `<li>#${t.id} ${esc(t.title)}${t.isArchived ? ` <span class="muted">${tr("Archived")}</span>` : ""}</li>`).join("")}</ul>`,
        submitLabel: tr("Remove from Group"),
      });
      if (!confirmed) {
        restoreOrigin();
        return;
      }
      if (!stillCurrent()) {
        ctx.showToast(tr("The ticket is no longer in the current results"), "error");
        return;
      }
      try {
        await ctx.sendJson(`/api/boards/${targetBoardId}/group-memberships`, {
          method: "PATCH",
          body: { ...request, expectedToken: preview.expectedToken },
        });
      } catch (error) {
        const status = error instanceof Error && "status" in error ? Number(error.status) : 0;
        if (status >= 400 && status < 500) throw error;
        if (!sameScope()) return;
        const refreshed = await ctx.refreshBoardDetail({ awaitGroupLoad: true }).catch(() => false);
        if (!sameScope()) return;
        ctx.showToast(tr("Reload and check Group membership before trying again."), "error");
        // A lost response may follow a committed removal. Only report the
        // write error on a row still present in the refreshed Group.
        if (refreshed && matchingIds.has(id)) throw error;
        return;
      }
      if (state.activeBoardId !== targetBoardId) return;
      await ctx.refreshBoardDetail().catch(() => {
        ctx.showToast(tr("Group membership saved. Reload to refresh the list."), "error");
      });
      focusMembershipAction(targetBoardId, group.id);
    } catch (error) {
      if (!sameScope()) return;
      restoreOrigin();
      throw error;
    }
  }
  /** @param {HTMLButtonElement} button */
  async function act(button) {
    if (busy) return;
    error = "";
    if (button.dataset.groupSortKey) {
      const key = button.dataset.groupSortKey;
      const value = sort;
      const [current, direction] = value.split(":");
      const next = `${key}:${current === key && direction === "asc" ? "desc" : "asc"}`;
      sort = next;
      try {
        localStorage.setItem(sortKey(), sort);
      } catch {}
      await load();
      return;
    }
    if (button.dataset.selectGroup) {
      selectGroup(button.dataset.selectGroup === "ungrouped" ? "ungrouped" : Number(button.dataset.selectGroup));
      ctx.syncBoardUrl();
      await load();
      return;
    }
    if (button.dataset.openTicketId) {
      await ctx.openEditor(Number(button.dataset.openTicketId), "view");
      return;
    }
    if (button.dataset.groupTicket) {
      if (!isCurrentTicketScope() || !matchingIds.has(Number(button.dataset.groupTicket))) return;
      await ctx.openEditor(Number(button.dataset.groupTicket), "view");
      return;
    }
    if (button.dataset.groupRemove) {
      await remove(Number(button.dataset.groupRemove));
      return;
    }
    if (button.dataset.groupPick) {
      const id = related(Number(button.dataset.groupPick), candidates)[0]?.id;
      if (id && !chosen.includes(id)) chosen.push(id);
      query = "";
      render();
      focus("#group-ticket-search");
      return;
    }
    if (button.dataset.groupUnpick) {
      chosen = chosen.filter((id) => id !== Number(button.dataset.groupUnpick));
      render();
      focus("#group-ticket-search");
      return;
    }
    switch (button.dataset.groupAction) {
      case "active":
        all = false;
        if (selectedId !== "ungrouped" && !groups.find((g) => g.id === selectedId)?.isActive) {
          selectGroup(null);
          ctx.syncBoardUrl();
        }
        await load();
        return;
      case "all":
        all = true;
        await load();
        return;
      case "create":
        creating = true;
        createName = "";
        render();
        focus('[data-group-form="create"] input');
        return;
      case "cancel-create":
        creating = false;
        break;
      case "rename-title":
        startNameEdit();
        return;
      case "edit-description":
        if (!selected || mountedNameEdit?.form.getAttribute("aria-busy") === "true") return;
        leaveGroupNameEdit();
        drafts.begin(selected);
        render();
        focus("textarea");
        return;
      case "cancel-description":
        drafts.cancel();
        break;
      case "preview-description": {
        const result = /** @type {{bodyHtml: string}} */ (
          await ctx.sendJson("/api/markdown/preview", {
            method: "POST",
            body: { bodyMarkdown: drafts.view.descriptionDraft },
          })
        );
        drafts.view.descriptionPreview = result.bodyHtml;
        break;
      }
      case "expand-description":
        expanded = !expanded;
        break;
      case "reset-filters":
        /** @type {HTMLButtonElement | null} */ (document.querySelector("#reset-filters-button"))?.click();
        return;
      case "clear-search":
        void ctx.clearBoardSearch();
        return;
      case "include-archived": {
        const button = /** @type {HTMLButtonElement | null} */ (document.querySelector("#include-archived-filter"));
        button?.focus();
        button?.click();
        return;
      }
      case "add": {
        if (!selected) return;
        if (adding) {
          focus("#group-ticket-search");
          return;
        }
        const targetGroupId = selected.id;
        const targetBoardId = boardId;
        const isCurrent = () => state.viewMode === "group" && state.activeBoardId === targetBoardId
          && selectedId === targetGroupId && loadedSelection === targetGroupId;
        /** @type {{tickets: GroupTicket[]}} */ let rows;
        try {
          rows = /** @type {{tickets: GroupTicket[]}} */ (await ctx.api(
            `/api/boards/${targetBoardId}/tickets?ungrouped=true`,
          ));
        } catch (error) {
          if (isCurrent()) throw error;
          return;
        }
        if (!isCurrent()) return;
        addGroupId = targetGroupId;
        candidates = rows.tickets;
        chosen = [];
        query = "";
        adding = true;
        render();
        focus("#group-ticket-search");
        return;
      }
      case "cancel-add":
        adding = false;
        break;
      case "new-ticket":
        if (!isCurrentTicketScope()) return;
        if (selected) {
          await ctx.openEditor(null, "edit", null, { id: selected.id, name: selected.name });
        } else if (loadedSelection === "ungrouped") {
          await ctx.openEditor(null, "edit", null);
        }
        return;
      case "delete":
        if (!selected) return;
        {
          const deleting = { ...selected };
          await ctx.confirmAndRun({
            title: tr("Delete Group"),
            message: tr("Delete Group “{name}”?", { name: deleting.name }),
            details: deleting.archivedTicketCount ? [tr("{count} archived tickets will be kept and restored without a Group.", { count: deleting.archivedTicketCount })] : [],
            warning: tr("This action cannot be undone."),
            submitLabel: tr("Delete"),
            run: async () => {
              await ctx.api(`/api/groups/${deleting.id}?expectedArchivedTicketCount=${deleting.archivedTicketCount}`, {
                method: "DELETE",
                headers: { "If-Match": `"${deleting.revision}"` },
              });
              drafts.forget(deleting.id);
              if (deleting.boardId === state.activeBoardId && state.viewMode === "group") {
                if (selectedId === deleting.id) {
                  selectedId = null;
                  drafts.hide();
                }
                await load();
              }
            },
          });
          return;
        }
      default:
        return;
    }
    render();
  }
  host.addEventListener("click", (e) => {
    if (!(e.target instanceof Element)) return;
    const button = e.target.closest("button");
    if (button && !button.hasAttribute("data-section-help") && !(button.type === "submit" && button.closest("form")))
      void act(button).catch((e) => {
        error = e instanceof Error ? e.message : String(e);
        render();
      });
  });
  host.addEventListener("submit", async (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement) || form.dataset.groupForm === "rename") return;
    e.preventDefault();
    if (busy) return;
    const data = new FormData(form),
      kind = form.dataset.groupForm;
    const targetBoardId = boardId;
    const targetGroupId = addGroupId;
    let createRouteIsCurrent = kind === "create" ? ctx.captureBoardNavigation() : null;
    const createHadFocus = kind === "create" && form.contains(document.activeElement);
    /** @type {number | null} */ let createdGroupId = null;
    let releaseUpdates;
    let membershipSaved = false;
    /** @type {number[]} */ let addedIds = [];
    busy = true;
    // Submission temporarily changes the DOM outside the render cache. Ensure
    // success/failure restores the form's computed submit-button state.
    delete sectionHtml[kind === "create" ? "list" : "header"];
    syncTicketBusy();
    error = "";
    form.querySelectorAll('button[type="submit"]').forEach((b) => {
      if (b instanceof HTMLButtonElement) b.disabled = true;
    });
    const descriptionInput = form.querySelector('textarea[name="description"]');
    if (descriptionInput instanceof HTMLTextAreaElement) descriptionInput.readOnly = true;
    try {
      if (kind === "create") {
        const submittedName = String(data.get("name"));
        const group = /** @type {GroupView} */ (
          await ctx.sendJson(`/api/boards/${boardId}/groups`, {
            method: "POST",
            body: { name: submittedName.trim() },
          })
        );
        if (!createRouteIsCurrent?.()) {
          if (boardId === targetBoardId && createName === submittedName) creating = false;
          return;
        }
        // An SSE refresh must not supersede the read that restores title focus.
        releaseUpdates = ctx.deferBoardUpdatesDuringCreationRefresh(group.boardId);
        if (creating && targetBoardId === state.activeBoardId && state.viewMode === "group") {
          selectGroup(group.id);
          createdGroupId = group.id;
          creating = false;
          ctx.syncBoardUrl();
          createRouteIsCurrent = ctx.captureBoardNavigation();
        }
      } else if (kind === "description") {
        if (!await drafts.save()) return;
      } else if (kind === "members") {
        const request = { ticketIds: [...chosen], groupId: targetGroupId };
        const expectedIds = request.ticketIds.flatMap(id => related(id, candidates)).map(ticket => ticket.id).sort((a, b) => a - b);
        const isCurrent = () => state.viewMode === "group" && state.activeBoardId === targetBoardId
          && selectedId === targetGroupId && loadedSelection === targetGroupId;
        if (!isCurrent()) return;
        const preview = /** @type {GroupPreview} */ (
          await ctx.sendJson(
            `/api/boards/${targetBoardId}/group-memberships/preview`,
            { method: "POST", body: request },
          )
        );
        if (!isCurrent()) return;
        if (
          preview.tickets.some(ticket => ticket.groupId !== null && ticket.groupId !== targetGroupId) ||
          JSON.stringify([...new Set(expectedIds)]) !==
          JSON.stringify(preview.tickets.map((t) => t.id).sort((a, b) => a - b))
        )
          throw new Error(
            tr("Ticket relationships or Group membership changed. Cancel and search again before adding."),
          );
        await ctx.sendJson(`/api/boards/${targetBoardId}/group-memberships`, {
          method: "PATCH",
          body: { ...request, expectedToken: preview.expectedToken },
        });
        if (isCurrent()) adding = false;
        membershipSaved = true;
        addedIds = expectedIds;
      }
      await ctx.refreshBoardDetail({ awaitGroupLoad: true });
      if (membershipSaved && targetBoardId === state.activeBoardId && targetGroupId === selectedId
        && isCurrentTicketScope() && ctx.hasActiveTicketFilters() && addedIds.some(id => !matchingIds.has(id))) {
        ctx.showToast(tr("Tickets added. Some are hidden by the current filters."));
      }
    } catch (e) {
      if (!createRouteIsCurrent || createRouteIsCurrent()) error = e instanceof Error ? e.message : String(e);
    } finally {
      releaseUpdates?.();
      busy = false;
      render();
      if (membershipSaved) focusMembershipAction(targetBoardId, targetGroupId);
      if (createHadFocus && createRouteIsCurrent?.() && createdGroupId !== null && targetBoardId === state.activeBoardId
        && currentNameGroup()?.id === createdGroupId
        && (document.activeElement === document.body || form.contains(document.activeElement))) {
        focus('[data-group-action="rename-title"]');
      }
    }
  });
  host.addEventListener("input", (e) => {
    if (
      !(
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
    )
      return;
    if (e.target.name === "description") {
      drafts.update(e.target.value);
    }
    if (e.target.name === "name") {
      if (e.target.closest('[data-group-form="create"]'))
        createName = e.target.value;
    }
    if (e.target instanceof HTMLInputElement && e.target.id === "group-ticket-search") {
      query = e.target.value;
      activeOption = 0;
      renderOptions(e.target);
    }
  });
  host.addEventListener("keydown", (e) => {
    const form = e.target instanceof Element ? e.target.closest('[data-group-form="description"]') : null;
    if (form instanceof HTMLFormElement && saveShortcut.matches(e)) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && !busy) form.requestSubmit();
      return;
    }
    if (
      !(e.target instanceof HTMLInputElement) ||
      e.target.id !== "group-ticket-search"
    )
      return;
    if (e.key === "Escape") {
      activeOption = 0;
      query = "";
      e.target.value = "";
      renderOptions(e.target);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
    e.preventDefault();
    // The rendered options already reflect the current query and chosen families.
    const options = host.querySelector("#group-ticket-options");
    if (!(options?.firstElementChild instanceof HTMLButtonElement)) return;
    const buttons = options.children;
    if (e.key === "Enter") {
      const option = buttons[activeOption];
      if (option instanceof HTMLButtonElement) option.click();
      return;
    }
    const previous = buttons[activeOption];
    const direction = e.key === "ArrowDown" ? 1 : -1;
    activeOption = (activeOption + direction + buttons.length) % buttons.length;
    const next = buttons[activeOption];
    if (previous !== next) {
      previous?.setAttribute("aria-selected", "false");
      next.setAttribute("aria-selected", "true");
    }
    e.target.setAttribute("aria-activedescendant", next.id);
  });
  /** @param {number} id */
  const isActiveGroup = (id) => state.viewMode === "group" && boardId === state.activeBoardId && selectedId === id;
  return { renderGroupBoard, setGroupRoute, isActiveGroup, captureTicketAnchor, restoreTicketAnchor, leaveGroupNameEdit, isFilteredOutTicket,
    linkedGroupSelection: () => state.viewMode === "group" && boardId === state.activeBoardId ? linkedSelection : null,
    renderedScope: () => renderedViewScope, selectedGroupScope: () => selectedId, captureEditorTicketFocus, focusEditorTicket,
    actionTickets: () => !ticketLoadPending && !ticketLoadError && isCurrentTicketScope()
      ? tickets.filter(ticket => matchingIds.has(ticket.id))
        .map(ticket => ({ ...ticket, groupId: typeof selectedId === "number" ? selectedId : null })) : [],
    actionOrder: () => actionOrder,
    actionSelection: () => actionSelection,
    setActionSelection: (/** @type {number[]} */ ids) => { actionSelection = ids; },
    renderActionSelection: render,
    retainUngrouped: () => { if (selectedId === "ungrouped") retainEmptyUngrouped = true; },
    resetActionSelection: () => { if (actionSelection.length) actionSelection = []; },
  };
}
