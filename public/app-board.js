import { createBoardKeyboardModule } from "./app-board-keyboard.js";
import { t as tr } from "./app-i18n.js";
import { activityPath } from "./app-activity.js";
import { renderTicketStatusIcons } from "./app-ticket-status.js";
import { createListBoardModule } from "./app-board-list.js";
import { createBoardSettingsModule } from "./app-board-settings.js";
import { createKanbanBoardModule } from "./app-kanban-board.js";
import { createSidebarBoardsModule } from "./app-sidebar-boards.js";
import { createSidebarTagsModule } from "./app-sidebar-tags.js";
import { createGroupBoardModule } from "./app-group-board.js";
import { createFlowBoard } from "./app-flow-board.js";
import { icon } from "./icons.js";
import { renderFilterRecovery } from "./app-board-actions.js";

export function createBoardModule(ctx) {
  const { state, elements } = ctx;
  const listModule = createListBoardModule(
    { ...ctx, renderBoardDetail, syncWritePending },
    { hasActiveTicketFilters: ctx.hasActiveTicketFilters, renderEmptyState, renderTicketStatusIcons, group: () => groupModule },
  );
  const keyboard = createBoardKeyboardModule(ctx, listModule, {
    onKanbanKeyboardScroll: (list) => kanbanModule.stopKeyboardScrollRestore(list),
    findKanbanTitle: (id, scroll) => kanbanModule.findKanbanTitle(id, scroll),
    firstKanbanTitle: () => kanbanModule.firstKanbanTitle(),
    kanbanNeighbor: (list, id, direction) => kanbanModule.kanbanNeighbor(list, id, direction),
    captureKanbanAnchor: (list) => kanbanModule.captureWindowAnchor(list),
    restoreKanbanAnchor: (list, anchor) => kanbanModule.restoreWindowAnchor(list, anchor),
    captureGroupAnchor: () => groupModule.captureTicketAnchor(),
    restoreGroupAnchor: (anchor) => groupModule.restoreTicketAnchor(anchor),
    groupScope: () => groupModule.renderedScope(),
    captureGroupTicketFocus: () => groupModule.captureEditorTicketFocus(),
    focusGroupEditorTicket: (origin) => groupModule.focusEditorTicket(origin),
  });
  const boardSettingsModule = createBoardSettingsModule(ctx);
  const kanbanModule = createKanbanBoardModule(ctx, { renderBoardDetail, afterRender: keyboard.afterRender });
  const sidebarBoardsModule = createSidebarBoardsModule(ctx, {
    syncSidebar: boardSettingsModule.syncSidebar,
    cancelLaneCreate: kanbanModule.cancelLaneCreate,
  });
  const sidebarTagsModule = createSidebarTagsModule(ctx);
  const groupModule = createGroupBoardModule({ ...ctx, closeTicketContextMenu: listModule.closeContextMenu,
    beforeGroupRender: keyboard.beforeRender, afterGroupRender: keyboard.afterRender });
  const flow = createFlowBoard(ctx);
  const kanbanEmpty = document.querySelector("#kanban-filter-empty");
  const recovery = kanbanEmpty.querySelector("[data-kanban-recovery]");
  let currentRecovery = "";
  recovery.addEventListener("click", event => {
    if (event.target.closest("[data-empty-clear-search]")) void ctx.clearBoardSearch();
    if (event.target.closest("[data-empty-reset-filters]")) elements.resetFiltersButton.click();
  });

  function renderEmptyState({ iconName, title, body, actions = "" }) {
    return `
      <div class="empty-state">
        <span class="empty-state-icon">${icon(iconName)}</span>
        <strong>${ctx.escapeHtml(title)}</strong>
        ${body ? `<p>${ctx.escapeHtml(body)}</p>` : ""}
        ${actions}
      </div>
    `;
  }

  // A List write can outlive the view. Keep the other ticket surfaces on
  // this board from starting a competing write, even after switching views.
  function syncWritePending() {
    const pending = listModule.isWritePending();
    for (const surface of [elements.listBoard, elements.laneBoard, elements.groupBoard, elements.flowBoard]) {
      surface.inert = pending;
      if (pending) surface.setAttribute("aria-busy", "true");
      else surface.removeAttribute("aria-busy");
    }
  }

  function renderBoardDetail({ reuseReadyKanbanLanes = false, preserveCompletionScrollFor, laneResize } = {}) {
    syncWritePending();
    const restoreFlowMenu = listModule.beforeBoardRender();
    keyboard.beforeRender();
    const detail = state.boardDetail;
    const activityLink = document.querySelector("#board-activity-link");
    activityLink.hidden = !detail;
    if (detail) activityLink.href = activityPath(detail.board.id);
    kanbanEmpty.hidden = state.viewMode !== "kanban" || !detail || detail.tickets.length > 0 || !ctx.hasActiveTicketFilters();
    if (!kanbanEmpty.hidden) {
      const hasSearchTerm = !!state.filters.q;
      const actions = renderFilterRecovery({
        hasSearchTerm,
        searchOnly: hasSearchTerm && !ctx.hasActiveTicketFilters({ ignoreSearch: true }),
      });
      if (currentRecovery !== actions) {
        recovery.innerHTML = actions;
        currentRecovery = actions;
      }
    }
    if (!detail || state.viewMode !== "group") {
      groupModule.leaveGroupNameEdit();
      groupModule.resetActionSelection();
    }
    if (!detail) {
      elements.boardTitle.textContent = tr("No board selected");
      elements.boardTitle.removeAttribute("title");
      elements.sidebarTagSection.hidden = true;
      elements.sidebarBoardSection.hidden = false;
      state.isCreatingLane = false;
      sidebarTagsModule.renderSidebarTags();
      boardSettingsModule.syncBoardSettingsPanel();
      elements.laneBoard.className = "lane-board empty";
      elements.groupBoard.innerHTML = "";
      elements.listBoard.className = "list-board empty";
      for (const board of [elements.laneBoard, elements.listBoard]) {
        board.innerHTML = renderEmptyState({
          iconName: "columns-3",
          title: tr("No boards yet"),
          actions: `<button type="button" class="empty-state-action action-with-icon" data-create-first-board${state.isCreatingBoard ? " hidden" : ""}>${icon("plus")}${tr("Create your first board")}</button>`,
        });
        board.querySelector("[data-create-first-board]").addEventListener("click", event => {
          sidebarBoardsModule.createBoard(event.currentTarget);
        });
      }
      state.selectedListTicketIds = [];
      kanbanModule.cancelPendingRender();
      listModule.reset();
      flow.clear();
      ctx.syncViewMode();
      return;
    }

    elements.boardTitle.textContent = detail.board.name;
    elements.boardTitle.title = detail.board.name;
    elements.sidebarTagSection.hidden = false;
    elements.sidebarBoardSection.hidden = false;
    boardSettingsModule.syncBoardSettingsPanel();
    sidebarTagsModule.renderSidebarTags();
    let groupLoad;
    if (state.viewMode === "kanban") {
      kanbanModule.renderKanbanBoard(detail, { reuseReadyLanes: reuseReadyKanbanLanes, preserveCompletionScrollFor, laneResize });
    } else if (state.viewMode === "group") {
      kanbanModule.cancelPendingRender();
      groupLoad = groupModule.renderGroupBoard();
    } else if (state.viewMode === "flow") {
      kanbanModule.cancelPendingRender();
      flow.load(detail);
    } else {
      kanbanModule.cancelPendingRender();
      listModule.renderListBoard(detail);
    }
    ctx.syncViewMode();
    keyboard.afterRender();
    restoreFlowMenu?.();
    return groupLoad;
  }

  elements.boardList.addEventListener("dragover", sidebarBoardsModule.handleBoardListDragOver);
  elements.listBoard.addEventListener("click", listModule.handleListBoardClick);
  elements.listBoard.addEventListener("contextmenu", listModule.handleListBoardContextMenu);
  elements.listBoard.addEventListener("keydown", listModule.handleListBoardKeydown);
  elements.listBoard.addEventListener("change", listModule.handleListBoardChange);
  elements.listBoard.addEventListener("scroll", listModule.handleListBoardScroll, true);
  for (const host of [elements.groupBoard, elements.laneBoard, elements.flowBoard]) {
    host.addEventListener("contextmenu", listModule.handleListBoardContextMenu);
    host.addEventListener("keydown", listModule.handleListBoardKeydown);
    if (host !== elements.flowBoard) host.addEventListener("click", listModule.handleAuxTicketClick, true);
  }
  elements.groupBoard.addEventListener("change", listModule.handleListBoardChange);

  return {
    flowLoading: flow.start,
    flowFailure: flow.fail,
    leaveFlow: flow.clear,
    captureEditorOrigin: keyboard.captureEditorOrigin,
    restoreEditorOrigin: keyboard.restoreEditorOrigin,
    focusRecoveredTicket: keyboard.focusRecoveredTicket,
    afterKeyboardRender: keyboard.afterRender,
    beginKanbanFilterRead: kanbanModule.beginFilterRead,
    setGroupRoute: groupModule.setGroupRoute,
    linkedGroupSelection: groupModule.linkedGroupSelection,
    selectedGroupScope: groupModule.selectedGroupScope,
    leaveGroupNameEdit: groupModule.leaveGroupNameEdit,
    isActiveGroup: groupModule.isActiveGroup,
    renderBoards: sidebarBoardsModule.renderBoards,
    renderBoardDetail,
    syncSidebarTagControls: sidebarTagsModule.syncControls,
    handleLaneDragOver: kanbanModule.handleLaneDragOver,
    createBoard: sidebarBoardsModule.createBoard,
    createLane: kanbanModule.createLane,
    onTicketCreated(boardId, ticket) {
      if (ticket && boardId === state.activeBoardId) {
        const hidden = state.viewMode === "group" ? groupModule.isFilteredOutTicket(ticket)
          : ["list", "kanban"].includes(state.viewMode) && state.boardNavigationReady && ctx.hasActiveTicketFilters()
            && !state.boardDetail?.tickets.some(entry => entry.id === ticket.id);
        if (hidden) ctx.showToast(tr("Ticket created. It is hidden by the current filters."), "info", {
          href: `/tickets/${ticket.id}`, label: `${tr("Open #{id}", { id: ticket.id })} · ${ticket.title}`,
          filterContext: JSON.stringify([boardId, state.viewMode, state.filters]),
          open: async () => {
            if (state.activeBoardId !== boardId || elements.editorDialog.open) return false;
            try {
              await ctx.openEditor(ticket.id, "view");
            } catch (error) {
              ctx.showToast(error.message, "error");
            }
            return true;
          },
        });
      }
      return boardSettingsModule.onTicketCreated(boardId);
    },
    deleteBoard: boardSettingsModule.deleteBoard,
    createTag: sidebarTagsModule.createTag,
    renameLane: kanbanModule.renameLane,
    deleteLane: kanbanModule.deleteLane,
    exportBoard: boardSettingsModule.exportBoard,
    importBoard: boardSettingsModule.importBoard,
    importRemoteIssue: boardSettingsModule.importRemoteIssue,
    toggleSidebar: boardSettingsModule.toggleSidebar,
    toggleBoardSettings: boardSettingsModule.toggleBoardSettings,
    syncSettingsVisibility: boardSettingsModule.syncSettingsVisibility,
    syncSidebar: boardSettingsModule.syncSidebar,
  };
}
