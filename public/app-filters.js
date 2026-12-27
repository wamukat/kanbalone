import { createBoardFilterPickers } from "./app-board-filter-pickers.js";
import { t as tr } from "./app-i18n.js";
import { normalizeStoredFilters } from "./app-preferences.js";
import { renderTag } from "./app-tags.js";
import { getPriorityLevel } from "./app-priority.js";
import { icon } from "./icons.js";

export function createFiltersModule(ctx, options) {
  const { state, elements } = ctx;
  const priorities = [1, 2, 3, 4].map((id) => {
    const level = getPriorityLevel(id);
    return { id, key: level.key, name: level.label, icon: level.icon };
  });
  const priorityIds = new Map(priorities.map(({ key, id }) => [key, id]));

  let filterBoardId = null;
  let lanes = [];
  let tags = [];
  let groups = [];
  const { pickers: [lanePicker, priorityPicker, tagPicker, groupPicker], close: closeBoardFilterPickers, position: positionFilterPicker } = createBoardFilterPickers([
    {
      root: elements.laneFilter,
      label: "Lane: {value}",
      emptyLabel: tr("No lanes"),
      onChange: (ids) => updateSelection("laneIds", ids),
    },
    {
      root: elements.priorityFilter,
      label: "Priority: {value}",
      renderName: (priority) => `<span class="priority-filter-choice ticket-priority-${priority.key}">${icon(priority.icon)}<span>${ctx.escapeHtml(priority.name)}</span></span>`,
      onChange: (ids) => updateSelection("priority", priorities.filter(({ id }) => ids.includes(id)).map(({ key }) => key)),
    },
    {
      root: elements.tagFilter,
      label: "Tag: {value}",
      emptyLabel: tr("No tags yet."),
      renderName: (tag) => renderTag(tag, ctx.escapeHtml),
      onChange: (ids) => updateSelection("tagIds", ids),
    },
    {
      root: elements.groupFilter,
      label: "Group: {value}",
      onChange: (ids) => updateSelection("listGroupIds", ids),
    },
  ]);

  function updateSelection(key, ids) {
    state.filters[key] = key === "priority" ? ids : ids.sort((left, right) => left - right);
    saveBoardFilters();
    syncActiveFilterStyles();
    options.refreshBoardDetail().catch(error => options.showToast(error.message, "error"));
  }

  function toggleTagFilter(tagId) {
    const selected = state.filters.tagIds;
    updateSelection("tagIds", selected.includes(tagId)
      ? selected.filter(id => id !== tagId)
      : [...selected, tagId]);
  }

  function clearBoardFilterChoices() {
    closeBoardFilterPickers();
    filterBoardId = null;
    lanes = [];
    tags = [];
    groups = [];
  }

  const toolbar = elements.shell.querySelector(".toolbar");
  const main = elements.shell.querySelector(".main");
  let measuredMainWidth = -1;
  const toolbarResizeObserver = new ResizeObserver(() => {
    const width = main.getBoundingClientRect().width;
    if (width !== measuredMainWidth) {
      measuredMainWidth = width;
      syncSharedToolbarHeight();
    }
  });
  toolbarResizeObserver.observe(main);
  document.fonts.ready.then(syncSharedToolbarHeight);

  // Measure the existing controls in List mode, then restore them synchronously
  // before paint. All views share that footprint without moving their controls.
  function syncSharedToolbarHeight() {
    const viewClasses = ["view-kanban", "view-list", "view-group"];
    const savedClasses = viewClasses.filter((name) => elements.shell.classList.contains(name));
    const laneHidden = elements.laneFilter.hidden;
    const groupHidden = elements.groupFilter.hidden;
    const openOnlyHidden = elements.openOnlyButton.hidden;
    const minHeight = toolbar.style.minHeight;
    const filters = toolbar.querySelector(".toolbar-filters");
    const scrollLeft = filters.scrollLeft;
    let height;
    try {
      toolbar.style.minHeight = "0px";
      elements.shell.classList.remove(...viewClasses);
      elements.shell.classList.add("view-list");
      elements.laneFilter.hidden = false;
      elements.groupFilter.hidden = false;
      elements.openOnlyButton.hidden = false;
      height = toolbar.getBoundingClientRect().height;
    } finally {
      elements.shell.classList.remove(...viewClasses);
      elements.shell.classList.add(...savedClasses);
      elements.laneFilter.hidden = laneHidden;
      elements.groupFilter.hidden = groupHidden;
      elements.openOnlyButton.hidden = openOnlyHidden;
      toolbar.style.minHeight = minHeight;
      filters.scrollLeft = scrollLeft;
    }
    toolbar.style.setProperty("--shared-toolbar-height", `${height}px`);
    positionFilterPicker();
  }

  function syncViewMode() {
    if (state.viewMode !== "list" && state.selectedListTicketIds.length) {
      state.selectedListTicketIds = [];
      options.showToast(tr("List selection cleared when changing views."));
    }
    elements.viewModeButtons.forEach((button) => {
      const active = button.dataset.viewMode === state.viewMode;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    elements.shell.classList.toggle("view-kanban", state.viewMode === "kanban");
    elements.shell.classList.toggle("view-list", state.viewMode === "list");
    elements.shell.classList.toggle("view-group", state.viewMode === "group");
    elements.shell.classList.toggle("view-flow", state.viewMode === "flow");
    elements.flowBoard.hidden = state.viewMode !== "flow";
    elements.groupBoard.hidden = state.viewMode !== "group";
    elements.laneBoard.hidden = state.viewMode !== "kanban";
    elements.listBoard.hidden = state.viewMode !== "list";
    const shared = state.viewMode === "list" || state.viewMode === "group";
    elements.laneFilter.hidden = !shared;
    elements.groupFilter.hidden = state.viewMode !== "list";
    elements.openOnlyButton.hidden = !shared;
    syncSharedToolbarHeight();
  }

  function resetBoardFilters() {
    applyBoardFilters({
      openOnly: state.viewMode === "kanban" && state.filters.openOnly === true,
      listGroupIds: state.viewMode === "list" ? undefined : state.filters.listGroupIds,
    });
  }

  function saveBoardFilters(boardId = state.activeBoardId) {
    if (!boardId) {
      return;
    }
    state.filtersByBoardId[String(boardId)] = normalizeStoredFilters(state.filters);
    options.persistUiPreferences?.();
  }

  function restoreBoardFilters(boardId = state.activeBoardId) {
    closeBoardFilterPickers();
    if (boardId !== filterBoardId) clearBoardFilterChoices();
    let savedFilters = boardId ? state.filtersByBoardId[String(boardId)] : null;
    if (boardId && typeof savedFilters?.openOnly !== "boolean") {
      let openOnly = false;
      try { openOnly = localStorage.getItem(`kanbalone:group-open-only:${boardId}`) === "true"; } catch {}
      savedFilters = normalizeStoredFilters({ ...savedFilters, openOnly });
      state.filtersByBoardId[String(boardId)] = savedFilters;
      options.persistUiPreferences?.();
    }
    applyBoardFilters(savedFilters);
  }

  function normalizeBoardFiltersForDetail(detail) {
    filterBoardId = detail.board.id;
    lanes = detail.lanes;
    tags = detail.tags;
    const { laneIds, tagIds, legacyTagName, listGroupIds = [] } = state.filters;
    if (detail.groupChoices) groups = detail.groupChoices;
    const groupIds = new Set(groups.map(group => group.id));
    const nextGroups = detail.groupChoices ? listGroupIds.filter(id => groupIds.has(id)) : listGroupIds;
    const laneChoices = new Set(lanes.map(lane => lane.id));
    const tagChoices = new Set(tags.map(tag => tag.id));
    const migratedTag = legacyTagName && tags.find(tag => tag.name === legacyTagName);
    const nextLanes = laneIds.filter(id => laneChoices.has(id));
    const nextTags = tagIds.filter(id => tagChoices.has(id));
    if (migratedTag && !nextTags.includes(migratedTag.id)) nextTags.push(migratedTag.id);
    if (legacyTagName || nextGroups.length !== listGroupIds.length || nextLanes.length !== laneIds.length || nextTags.length !== tagIds.length) {
      const nextFilters = { ...state.filters, laneIds: nextLanes, tagIds: nextTags, listGroupIds: nextGroups };
      delete nextFilters.legacyTagName;
      state.filters = normalizeStoredFilters(nextFilters);
      saveBoardFilters();
    }
    syncActiveFilterStyles();
  }

  function applyBoardFilters(filters) {
    state.filters = normalizeStoredFilters(filters);
    syncFilterControls();
  }

  function syncFilterControls() {
    elements.searchInput.value = state.filters.q;
    syncSearchClearButton();
    syncActiveFilterStyles();
  }

  function buildTicketListUrl(groupSelection) {
    const { includeArchived, laneIds, tagIds, q, priority, openOnly } = state.filters;
    const params = new URLSearchParams();
    if (includeArchived) {
      params.set("archived", "all");
    }
    if (state.viewMode !== "kanban" && laneIds.length) {
      params.set("lane_ids", laneIds.join(","));
    }
    if (tagIds.length) {
      params.set("tag_ids", tagIds.join(","));
    }
    if (q) {
      params.set("q", q);
    }
    if (priority.length) {
      params.set("priority", priority.map((value) => priorityIds.get(value)).sort().join(","));
    }
    if (state.viewMode !== "kanban" && openOnly) params.set("resolved", "false");
    if (typeof groupSelection === "number") params.set("groupId", String(groupSelection));
    else if (groupSelection === "ungrouped") params.set("ungrouped", "true");
    const query = params.toString();
    return `/api/boards/${state.activeBoardId}/tickets${query ? `?${query}` : ""}`;
  }

  function hasActiveTicketFilters({ ignoreSearch = false } = {}) {
    return (!ignoreSearch && state.filters.q !== "")
      || (state.viewMode === "list" && Boolean(state.filters.listGroupIds?.length))
      || (state.viewMode !== "kanban" && (state.filters.laneIds.length > 0 || state.filters.openOnly === true))
      || state.filters.includeArchived
      || state.filters.priority.length > 0
      || state.filters.tagIds.length > 0;
  }

  function filterTicketsForDisplay(tickets) {
    return tickets
      .filter((ticket) => (state.filters.includeArchived || !ticket.isArchived) && matchesPriorityFilter(ticket));
  }

  async function clearBoardSearch() {
    elements.searchInput.value = "";
    elements.searchInput.focus({ preventScroll: true });
    if (!state.filters.q) return;
    state.filters.q = "";
    saveBoardFilters();
    syncSearchClearButton();
    syncActiveFilterStyles();
    try { await options.refreshBoardDetail(); }
    catch (error) { options.showToast(error.message, "error"); }
  }

  function bindFilterEvents() {
    elements.viewModeButtons.forEach((button) => {
      button.addEventListener("click", () => {
        closeBoardFilterPickers();
        state.viewMode = button.dataset.viewMode || "kanban";
        syncViewMode();
        syncActiveFilterStyles();
        options.refreshBoardDetail().catch((error) => {
          console.error(error);
          options.showToast(error.message, "error");
        });
        options.syncBoardUrl();
      });
    });
    let composingSearch = false;
    const updateSearch = async () => {
      const q = elements.searchInput.value.trim();
      if (q === state.filters.q) return;
      state.filters.q = q;
      saveBoardFilters();
      syncSearchClearButton();
      syncActiveFilterStyles();
      try { await options.refreshBoardDetail(); }
      catch (error) { options.showToast(error.message, "error"); }
    };
    elements.searchInput.addEventListener("compositionstart", () => { composingSearch = true; });
    elements.searchInput.addEventListener("compositionend", () => { composingSearch = false; void updateSearch(); });
    elements.searchInput.addEventListener("input", (event) => {
      if (!event.isComposing && !composingSearch) void updateSearch();
    });
    elements.searchClearButton.addEventListener("click", clearBoardSearch);
    elements.includeArchivedButton.addEventListener("click", () => {
      state.filters.includeArchived = !state.filters.includeArchived;
      saveBoardFilters();
      syncActiveFilterStyles();
      options.refreshBoardDetail().catch(error => options.showToast(error.message, "error"));
    });
    elements.openOnlyButton.addEventListener("click", () => {
      state.filters.openOnly = !state.filters.openOnly;
      saveBoardFilters();
      syncActiveFilterStyles();
      options.refreshBoardDetail().catch(error => options.showToast(error.message, "error"));
    });
    elements.resetFiltersButton.addEventListener("click", () => {
      closeBoardFilterPickers();
      resetBoardFilters();
      elements.searchInput.focus({ preventScroll: true });
      saveBoardFilters();
      options.refreshBoardDetail().catch(error => options.showToast(error.message, "error"));
    });
  }

  function syncSearchClearButton() {
    elements.searchClearButton.hidden = state.filters.q === "";
  }

  function syncActiveFilterStyles() {
    if (elements.toast.dataset.filterContext &&
        elements.toast.dataset.filterContext !== JSON.stringify([state.activeBoardId, state.viewMode, state.filters])) {
      elements.toast.hidden = true;
    }
    elements.searchInput.closest(".toolbar-search")?.classList.toggle("is-filter-active", state.filters.q !== "");
    lanePicker.update(lanes, state.filters.laneIds);
    groupPicker.update(groups, state.filters.listGroupIds ?? []);
    elements.includeArchivedButton.classList.toggle("active", state.filters.includeArchived);
    elements.includeArchivedButton.setAttribute("aria-pressed", String(state.filters.includeArchived));
    elements.openOnlyButton.classList.toggle("active", state.filters.openOnly === true);
    elements.openOnlyButton.setAttribute("aria-pressed", String(state.filters.openOnly === true));
    priorityPicker.update(priorities, state.filters.priority.map((key) => priorityIds.get(key)));
    tagPicker.update(tags, state.filters.tagIds);
    options.syncSidebarTagControls();
    elements.resetFiltersButton.disabled = !hasActiveTicketFilters();
    syncSharedToolbarHeight();
  }

  function matchesPriorityFilter(ticket) {
    if (state.filters.priority.length === 0) {
      return true;
    }
    return state.filters.priority.some((item) => priorityIds.get(item) === ticket.priority);
  }

  return {
    bindFilterEvents,
    buildTicketListUrl,
    clearBoardFilterChoices,
    clearBoardSearch,
    closeBoardFilterPickers,
    filterTicketsForDisplay,
    hasActiveTicketFilters,
    normalizeBoardFiltersForDetail,
    resetBoardFilters,
    restoreBoardFilters,
    saveBoardFilters,
    syncActiveFilterStyles,
    syncViewMode,
    toggleTagFilter,
  };
}
