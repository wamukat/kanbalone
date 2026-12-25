import { t } from "./app-i18n.js";
export function createRouterModule(ctx, options) {
  const { state, elements, api } = ctx;

  function readRouteFromLocation() {
    const parts = window.location.pathname.split("/").filter(Boolean);
    const [kind, rawId, rawView] = parts;
    const id = Number(rawId);
    if (kind === "boards" && Number.isInteger(id) && id > 0) {
      return { kind: "board", id, viewMode: ["group", "list", "flow"].includes(rawView) ? rawView : "kanban" };
    }
    if (kind === "tickets" && Number.isInteger(id) && id > 0) {
      return { kind: "ticket", id };
    }
    if (kind === "groups") {
      return { kind: "group", id: /^[1-9]\d*$/.test(rawId) && Number.isSafeInteger(id) && !rawView ? id : null };
    }
    return { kind: "home" };
  }

  function dismissEditor() {
    options.invalidateEditorOpening();
    if (elements.editorDialog.open) {
      state.skipDialogCloseSync = true;
      elements.editorDialog.close();
    }
  }

  async function showGroup(group, { writeUrl = false } = {}) {
    dismissEditor();
    options.saveBoardFilters();
    options.saveBoardViewMode();
    state.activeBoardId = group.boardId;
    state.viewMode = "group";
    options.restoreBoardFilters(group.boardId);
    options.setGroupRoute(group);
    options.saveBoardViewMode(group.boardId, "group");
    if (writeUrl) syncBoardUrl();
    await options.refreshBoardDetail({ awaitGroupLoad: true });
  }

  async function applyRouteFromLocation({ replace = false, isCurrent = () => true } = {}) {
    const route = readRouteFromLocation();

    if (route.kind === "group") {
      let group;
      try {
        if (route.id !== null) group = await api(`/api/groups/${route.id}`);
      } catch (error) {
        if (!isCurrent()) return;
        if (error.status !== 404) throw error;
      }
      if (!isCurrent()) return;
      if (group && state.boards.some((board) => board.id === group.boardId)) {
        await showGroup(group);
        return;
      }
      options.showToast(t("Group not found"), "error");
      replace = true;
    }

    if (route.kind === "ticket") {
      try {
        const ticket = await api(`/api/tickets/${route.id}`);
        if (!isCurrent()) return;
        options.saveBoardFilters();
        options.saveBoardViewMode();
        state.activeBoardId = ticket.boardId;
        options.restoreBoardViewMode(ticket.boardId);
        options.restoreBoardFilters(ticket.boardId);
        await options.refreshBoardDetail();
        if (!isCurrent()) return;
        await options.openEditor(ticket.id, "view", null, null, isCurrent);
        if (!isCurrent()) return;
        options.persistUiPreferences();
        if (replace) {
          syncTicketUrl(ticket.id, { replace: true });
        }
        return;
      } catch {
        if (!isCurrent()) return;
        options.showToast(t("Ticket not found"), "error");
      }
    }

    if (route.kind === "board") {
      if (state.boards.some((board) => board.id === route.id)) {
        options.saveBoardFilters();
        options.saveBoardViewMode();
        state.activeBoardId = route.id;
        state.viewMode = route.viewMode;
        options.saveBoardViewMode(route.id, route.viewMode);
        options.restoreBoardFilters(route.id);
        options.setGroupRoute(route.viewMode === "group" && window.history.state?.ungrouped ? "ungrouped" : null);
        await options.refreshBoardDetail();
        if (!isCurrent()) return;
        options.persistUiPreferences();
        dismissEditor();
        if (replace) {
          syncBoardUrl(true);
        }
        return;
      }
      options.showToast(t("Board not found"), "error");
    }

    if (state.boards.length > 0) {
      options.saveBoardFilters();
      options.saveBoardViewMode();
      state.activeBoardId =
        state.activeBoardId && state.boards.some((board) => board.id === state.activeBoardId)
          ? state.activeBoardId
          : state.boards[0].id;
      options.restoreBoardViewMode(state.activeBoardId);
      options.restoreBoardFilters(state.activeBoardId);
      options.setGroupRoute(null);
      await options.refreshBoardDetail();
      if (!isCurrent()) return;
      options.persistUiPreferences();
      dismissEditor();
      syncBoardUrl(replace);
      return;
    }

    state.activeBoardId = null;
    state.viewMode = "kanban";
    dismissEditor();
    if (route.kind === "group") syncBoardUrl(true);
    options.persistUiPreferences();
    await options.refreshBoardDetail();
  }

  function setUrl(pathname, { replace = false, ungrouped = false } = {}) {
    if (window.location.pathname === pathname && Boolean(window.history.state?.ungrouped) === ungrouped) {
      return;
    }
    const method = replace ? "replaceState" : "pushState";
    window.history[method](ungrouped ? { ungrouped: true } : null, "", pathname);
  }

  function syncBoardUrl(replace = false) {
    options.saveBoardViewMode();
    const suffix = state.viewMode === "kanban" ? "" : `/${state.viewMode}`;
    const selection = options.linkedGroupSelection();
    const pathname = typeof selection === "number" ? `/groups/${selection}`
      : state.activeBoardId ? `/boards/${state.activeBoardId}${suffix}` : "/";
    setUrl(pathname, { replace, ungrouped: selection === "ungrouped" });
    options.persistUiPreferences();
  }

  function clearUnavailableGroupUrl(selection) {
    const current = selection === "ungrouped"
      ? window.location.pathname === `/boards/${state.activeBoardId}/group` && window.history.state?.ungrouped
      : window.location.pathname === `/groups/${selection}`;
    if (current) syncBoardUrl(true);
  }

  function syncTicketUrl(ticketId, { replace = false } = {}) {
    setUrl(`/tickets/${ticketId}`, { replace });
  }

  return {
    applyRouteFromLocation,
    showGroup,
    clearUnavailableGroupUrl,
    syncBoardUrl,
    syncTicketUrl,
  };
}
