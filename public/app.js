import { initializeShortcutHelp } from "./app-shortcut-help.js";
import { bindTicketLightbox } from "./app-ticket-lightbox.js";
import { bindSectionHelp } from "./app-section-help.js";
import { getLocale, initializeLanguage, saveLocale, t } from "./app-i18n.js";
import { findExactTicketSearchMatch, loadKanbanTicketCollections, loadListTicketCollection } from "./app-ticket-collections.js";
import { loadFlowSnapshot } from "./app-flow-snapshot.js";
import { readTicketPage, ticketPageUrl } from "./app-ticket-pages.js";
import { api, createSendJson } from "./app-api.js";
import { createBoardEventsModule } from "./app-board-events.js";
import { createBoardAdditions } from "./app-board-additions.js";
import { createTicketUpdateHighlights } from "./app-ticket-update-highlights.js";
import { createBoardModule } from "./app-board.js";
import { createActivity, isActivityPath, isPlainLinkClick } from "./app-activity.js";
import { createCustomViews } from "./app-custom-views.js";
import { createDialogModule, isDialogBackdrop } from "./app-dialogs.js";
import { getAppElements } from "./app-elements.js";
import { bindOperationUpdaterSettings } from "./app-operation-updater.js";
import { hasPendingInlineNameSave } from "./app-inline-text-form.js";
import { createEditorModule } from "./app-editor.js";
import { createFiltersModule } from "./app-filters.js";
import { createUiPreferencesController, readSidebarCollapsed, saveEditorDialogSize } from "./app-preferences.js";
import { createRouterModule } from "./app-router.js";
import { createAppState } from "./app-state.js";
import { createUxModule } from "./app-ux.js";

import { initializeCardTooltips } from "./app-card-tooltips.js";

initializeLanguage();
const state = createAppState();

const {
  persistUiPreferences,
  pruneUiPreferencesForBoards,
  saveBoardViewMode,
  restoreBoardViewMode,
} = createUiPreferencesController(state);

const elements = getAppElements();
initializeShortcutHelp();

const {
  fitEditorDialogToViewport,
  handleEditorDialogResizePointerDown,
  handleEditorDialogResizePointerMove,
  handleEditorDialogResizePointerUp,
  handleEditorHeaderPointerDown,
  handleEditorHeaderPointerMove,
  handleEditorHeaderPointerUp,
  handleUxHeaderPointerDown,
  handleUxHeaderPointerMove,
  handleUxHeaderPointerUp,
  prepareEditorDialogPosition,
  prepareUxDialogPosition,
  syncDialogScrollLock,
} = createDialogModule({ state, elements }, { saveEditorDialogSize });

async function main() {
  bindEvents();
  await loadAppMeta();
  syncSidebar();
  syncViewMode();
  syncActiveFilterStyles();
  // Resolve the requested route before loading its board, rather than loading
  // the remembered/default board and immediately fetching again in the router.
  await refreshBoards({ refreshDetail: false });
  void customViews.loadLinks().catch(error => showToast(error.message, "error"));
  await applyRouteFromLocation({ replace: true });
}

async function loadAppMeta() {
  try {
    const meta = await api("/api/meta");
    elements.footerAppLabel.textContent = `${meta.name} (v${meta.version})`;
    editorModule.setRemoteProviderAvailability?.(meta.remoteProviders ?? []);
  } catch (error) {
    console.warn("Failed to load app metadata", error);
  }
}

function bindEvents() {
  initializeCardTooltips();
  bindSectionHelp();
  const hasUpdaterDraft = bindOperationUpdaterSettings();
  const languageSelect = document.querySelector("#language-select");
  languageSelect.value = getLocale();
  const nameSaveBlocksLanguageChange = () => {
    if (!hasPendingInlineNameSave()) return false;
    languageSelect.value = getLocale();
    showToast(t("Wait for the name to finish saving before changing language."), "error");
    return true;
  };
  languageSelect.addEventListener("change", async () => {
    const selected = languageSelect.value;
    if (selected === getLocale() || nameSaveBlocksLanguageChange()) return;
    languageSelect.focus();
    if (!await confirmDiscardChanges()) {
      languageSelect.value = getLocale();
      return;
    }
    // Inline board/Group forms are outside the ticket dialog. Reloading must not
    // silently lose these drafts (including selections without a text field).
    const inlineEditing = [...document.querySelectorAll(".sidebar form, .main form, .completion-options")]
      .some((element) => element.getClientRects().length > 0 && (element.id !== "operation-updater-form" || hasUpdaterDraft()));
    if (inlineEditing && !await openFormDialog({
      title: t("Change language?"),
      message: t("Changing language reloads the page. Unsaved edits will be discarded."),
      submitLabel: t("Change language"),
    })) {
      languageSelect.value = getLocale();
      return;
    }
    if (nameSaveBlocksLanguageChange()) return;
    if (!saveLocale(selected)) {
      languageSelect.value = getLocale();
      showToast(t("Language settings could not be saved. Allow browser storage and try again."), "error");
      return;
    }
    window.location.reload();
  });
  elements.sidebarToggleButton.addEventListener("click", toggleSidebar);
  elements.sidebarReopenButton.addEventListener("click", toggleSidebar);
  window.matchMedia("(max-width: 900px)").addEventListener("change", () => {
    if (!state.boards.length || elements.sidebar.contains(document.activeElement) || state.boardSettingsExpanded) return;
    const collapsed = readSidebarCollapsed();
    if (collapsed === state.sidebarCollapsed) return;
    const movingFocus = [elements.sidebarReopenButton, elements.sidebarToggleButton].includes(document.activeElement);
    state.sidebarCollapsed = collapsed;
    syncSidebar();
    if (movingFocus) (collapsed ? elements.sidebarReopenButton : elements.sidebarToggleButton).focus({ preventScroll: true });
  });
  for (const link of [document.querySelector("#activity-nav-link"), document.querySelector("#board-activity-link")]) {
    link.addEventListener("click", event => {
      if (!isPlainLinkClick(event)) return;
      event.preventDefault();
      void navigateToActivity(link.pathname + link.search, { focus: true });
    });
  }
  elements.newBoardButton.addEventListener("click", async () => {
    if (customViews.active && !await customViews.mayLeave()) return;
    if (customViews.active || activity.active) await returnToBoard();
    createBoard();
  });
  elements.newSidebarTagButton.addEventListener("click", createTag);
  elements.boardSettingsToggleButton.addEventListener("click", toggleBoardSettings);
  elements.deleteBoardButton.addEventListener("click", deleteBoard);
  elements.ticketTagToggle.addEventListener("click", handleTicketTagFieldClick);
  elements.ticketTagSearch.addEventListener("input", handleTicketTagSearchInput);
  elements.ticketTagSearch.addEventListener("keydown", handleTicketTagSearchKeydown);
  elements.ticketRelationAddButton.addEventListener("click", handleAddRelation);
  elements.ticketRelationAddOptions.addEventListener("click", handleAddRelationTypeClick);
  elements.ticketBlockerToggle.addEventListener("click", handleBlockerFieldClick);
  elements.ticketBlockerSearch.addEventListener("input", handleBlockerSearchInput);
  elements.ticketBlockerSearch.addEventListener("keydown", handleBlockerSearchKeydown);
  elements.ticketRelatedToggle.addEventListener("click", handleRelatedFieldClick);
  elements.ticketRelatedSearch.addEventListener("input", handleRelatedSearchInput);
  elements.ticketRelatedSearch.addEventListener("keydown", handleRelatedSearchKeydown);
  elements.ticketChildToggle.addEventListener("click", handleChildFieldClick);
  elements.ticketChildSearch.addEventListener("input", handleChildSearchInput);
  elements.ticketChildSearch.addEventListener("keydown", handleChildSearchKeydown);
  elements.ticketParentToggle.addEventListener("click", handleParentFieldClick);
  elements.ticketParentSearch.addEventListener("input", handleParentSearchInput);
  elements.ticketParentSearch.addEventListener("keydown", handleParentSearchKeydown);
  bindFilterEvents();
  elements.editorForm.addEventListener("submit", saveTicket);
  elements.commentForm.addEventListener("submit", addComment);
  elements.commentComposeToggle.addEventListener("click", toggleCommentComposer);
  elements.remoteImportCreateButton.addEventListener("click", openRemoteImportSheet);
  elements.editorRemoteProviderSwitch.addEventListener("click", handleRemoteImportProviderClick);
  elements.editorRemoteImportCloseButton.addEventListener("click", closeRemoteImportSheet);
  elements.editorRemoteImportCancelButton.addEventListener("click", closeRemoteImportSheet);
  elements.editorRemoteImportPreviewButton.addEventListener("click", previewRemoteImport);
  elements.editorRemoteUrl.addEventListener("input", handleRemoteImportInputChange);
  elements.editorRemoteLane.addEventListener("change", handleRemoteImportInputChange);
  elements.editorRemoteBacklinkComment.addEventListener("change", handleRemoteBacklinkToggle);
  elements.editorRemoteImportForm.addEventListener("submit", submitRemoteImport);
  elements.ticketComments.addEventListener("click", handleCommentAction);
  elements.editorHeader.addEventListener("click", handleDetailClick);
  elements.ticketView.addEventListener("click", handleDetailClick);
  bindTicketLightbox(elements.ticketView, elements.editorDialog);
  elements.editorHeader.addEventListener("change", handleDetailChange);
  elements.ticketView.addEventListener("change", handleDetailChange);
  elements.editorHeader.addEventListener("focusout", handleDetailFocusout);
  elements.editorHeader.addEventListener("keydown", handleDetailKeydown);
  elements.ticketView.addEventListener("keydown", handleDetailKeydown);
  elements.commentsTabButton.addEventListener("click", () => setDetailTab("comments"));
  elements.activityTabButton.addEventListener("click", () => setDetailTab("activity"));
  elements.implementationRecordsTabButton.addEventListener("click", () => setDetailTab("implementation-records"));
  elements.ticketEditLocalBodyTabButton.addEventListener("click", () => setEditBodyTab("local"));
  elements.ticketEditRemoteBodyTabButton.addEventListener("click", () => setEditBodyTab("remote"));
  elements.editorHeader.addEventListener("pointerdown", handleEditorHeaderPointerDown);
  elements.editorDialogResizeHandle.addEventListener("pointerdown", handleEditorDialogResizePointerDown);
  elements.uxHeader.addEventListener("pointerdown", handleUxHeaderPointerDown);
  elements.uxForm.addEventListener("submit", handleUxSubmit);
  elements.deleteTicketButton.addEventListener("click", deleteTicket);
  elements.archiveTicketButton.addEventListener("click", toggleTicketArchive);
  elements.moveTicketButton.addEventListener("click", moveTicketToBoard);
  elements.headerEditButton.addEventListener("click", async () => {
    if (!await confirmDiscardChanges()) return;
    setDialogMode("edit");
    elements.editorDialog.querySelector(".editor-scroll").scrollTop = 0;
    const field = elements.ticketTitle.disabled ? elements.ticketBody : elements.ticketTitle;
    field.focus({ preventScroll: true });
  });
  elements.cancelEditButton.addEventListener("click", cancelEditorEdit);
  elements.headerCloseTicketButton.addEventListener("pointerdown", (event) => {
    // Keep the field and its selection available if dismissal is cancelled.
    if (event.isPrimary && event.button === 0 && elements.editorDialog.contains(document.activeElement)) event.preventDefault();
  });
  elements.headerCloseTicketButton.addEventListener("click", requestCloseEditor);
  elements.editorDialog.addEventListener("close", () => {
    if (elements.editorDialog.open) return;
    state.editorDialogDrag = null;
    state.editorDialogResize = null;
    elements.editorDialog.classList.remove("dragging", "resizing");
    handleEditorDialogClose();
    syncDialogScrollLock();
  });
  bindEditorBackdrop();
  elements.uxCancelButton.addEventListener("click", () => finishUxDialog(null));
  elements.uxDismissButton.addEventListener("click", () => finishUxDialog(null));
  elements.uxDialog.addEventListener("close", () => {
    if (elements.uxDialog.open) return;
    state.uxDialogDrag = null;
    elements.uxDialog.classList.remove("dragging");
    finishUxDialog(null);
    syncDialogScrollLock();
  });
  elements.uxDialog.addEventListener("click", handleDialogBackdropClick);
  elements.exportBoardButton.addEventListener("click", exportBoard);
  elements.importBoardButton.addEventListener("click", () => elements.importBoardInput.click());
  elements.importBoardInput.addEventListener("change", importBoard);
  elements.laneBoard.addEventListener("dragover", handleLaneDragOver);
  window.addEventListener("beforeunload", (event) => {
    if (hasUnsavedChanges() || state.editorSaving || customViews.isDirty()) { event.preventDefault(); event.returnValue = ""; }
  });
  window.addEventListener("popstate", async () => {
    // A Markdown fragment within the displayed ticket only moves its scroll
    // position. It does not leave that visit or reset its selected view.
    if (elements.editorDialog.open && state.editingTicketId && state.dialogTicket?.boardId === state.activeBoardId &&
        location.pathname.replace(/\/$/, "") === `/tickets/${state.editingTicketId}`) return;
    const path = location.pathname + location.search;
    const generation = ++routeGeneration;
    const canLeave = await confirmDiscardChanges() && await customViews.mayLeave();
    if (generation !== routeGeneration || location.pathname + location.search !== path) return;
    if (!canLeave) {
      if (state.editingTicketId && activity.active && path === activity.path) history.forward();
      else if (state.editingTicketId) syncTicketUrl(state.editingTicketId, { replace: true });
      else syncBoardUrl(true);
      return;
    }
    applyRouteFromLocation().catch((error) => {
      console.error(error);
      showToast(error.message, "error");
    });
  });
  window.addEventListener("pointermove", handleEditorHeaderPointerMove);
  window.addEventListener("pointerup", handleEditorHeaderPointerUp);
  window.addEventListener("pointercancel", handleEditorHeaderPointerUp);
  window.addEventListener("pointermove", handleEditorDialogResizePointerMove);
  window.addEventListener("pointerup", handleEditorDialogResizePointerUp);
  window.addEventListener("pointercancel", handleEditorDialogResizePointerUp);
  window.addEventListener("resize", fitEditorDialogToViewport);
  window.addEventListener("pointermove", handleUxHeaderPointerMove);
  window.addEventListener("pointerup", handleUxHeaderPointerUp);
  document.addEventListener("click", handleDocumentClick);
}


function bindEditorBackdrop() {
  const dialog = elements.editorDialog;
  let backdropPointer = null;
  dialog.addEventListener("pointerdown", (event) => {
    backdropPointer = event.isPrimary && event.button === 0 && isDialogBackdrop(event, dialog) ? event.pointerId : null;
    // Preserve the current field and selection for the discard confirmation.
    if (backdropPointer !== null) event.preventDefault();
  });
  dialog.addEventListener("pointerup", (event) => {
    if (event.pointerId === backdropPointer && !isDialogBackdrop(event, dialog)) backdropPointer = null;
  });
  dialog.addEventListener("pointercancel", () => { backdropPointer = null; });
  dialog.addEventListener("close", () => { backdropPointer = null; });
  dialog.addEventListener("click", (event) => {
    const startedOutside = backdropPointer !== null;
    backdropPointer = null;
    if (!startedOutside || !event.detail || !isDialogBackdrop(event, dialog) || elements.uxDialog.open) return;
    if (state.editorRemoteImportOpen) closeRemoteImportSheet();
    else requestCloseEditor();
  });
}

function handleDialogBackdropClick(event) {
  if (isDialogBackdrop(event, elements.uxDialog)) finishUxDialog(null);
}

async function refreshBoards({ refreshDetail = true } = {}) {
  await boardAdditions.localChange(async () => {
    const data = await api("/api/boards");
    state.boards = data.boards;
  });
  pruneUiPreferencesForBoards();
  if (!state.activeBoardId && state.boards.length > 0) {
    state.activeBoardId = state.boards[0].id;
  } else if (state.activeBoardId && !state.boards.some((board) => board.id === state.activeBoardId)) {
    state.activeBoardId = state.boards[0]?.id ?? null;
  }
  restoreBoardViewMode(state.activeBoardId);
  restoreBoardFilters(state.activeBoardId);
  persistUiPreferences();
  renderBoards();
  if (refreshDetail) await refreshBoardDetail();
}

async function selectBoard(boardId) {
  if (customViews.active) {
    if (!await customViews.mayLeave()) return;
    customViews.leave();
  }
  activity.leave();
  ++routeGeneration;
  saveBoardFilters();
  saveBoardViewMode();
  state.activeBoardId = boardId;
  state.isCreatingSidebarTag = false;
  state.editingSidebarTagId = null;
  restoreBoardViewMode(boardId);
  restoreBoardFilters(boardId);
  await refreshBoardDetail();
  if (state.activeBoardId === boardId && !customViews.active) {
    syncBoardUrl();
    persistUiPreferences();
  }
}

let boardRefreshGeneration = 0;
let boardRefreshAbort = null;
let completionQueryKey = "";
let successfulBoardContext = null;
const boardRequestContext = () => JSON.stringify([state.activeBoardId, state.viewMode, state.filters]);
const completionRequested = new Map();

async function loadMoreCompletionTickets(laneId) {
  const detail = state.boardDetail;
  const current = detail?.completionPages?.[laneId];
  const generation = boardRefreshGeneration;
  if (!current || !current.nextCursor) return null;
  const cursor = current.nextCursor;
  const wanted = current.tickets.length + 50;
  try {
    const result = readTicketPage(await api(ticketPageUrl(current.url, 50, cursor)));
    if (state.boardDetail !== detail || generation !== boardRefreshGeneration || state.viewMode !== "kanban" || current.nextCursor !== cursor) return null;
    if (result.page.nextCursor === cursor) throw new Error(t("Repeated ticket page cursor"));
    const ids = new Set(state.boardTickets.map((ticket) => ticket.id));
    const tickets = result.tickets.filter((ticket) => !ids.has(ticket.id));
    current.tickets.push(...tickets);
    current.total = result.page.total;
    current.nextCursor = result.page.nextCursor;
    detail.tickets.push(...tickets);
    state.boardTickets.push(...tickets);
    completionRequested.set(laneId, current.tickets.length);
    return { ...result, tickets };
  } catch (error) {
    if (state.boardDetail !== detail || generation !== boardRefreshGeneration || state.viewMode !== "kanban") return null;
    if (error.status !== 409) throw error;
    const previous = completionRequested.get(laneId);
    completionRequested.set(laneId, wanted);
    try { await refreshBoardDetail(); }
    catch (retryError) {
      if (previous === undefined) completionRequested.delete(laneId);
      else completionRequested.set(laneId, previous);
      throw retryError;
    }
    return null;
  }
}

function collapseCompletionTickets(laneId, count = 5) {
  completionRequested.set(laneId, count);
  const current = state.boardDetail?.completionPages?.[laneId];
  if (current) current.visibleCount = count;
}

async function refreshBoardDetail({ awaitGroupLoad = false, reuseReadyKanbanLanes = false } = {}) {
  ticketUpdateHighlights.captureScope();
  if (customViews.active || activity.active) {
    const owner = state.activeBoardId;
    if (elements.editorDialog.open && owner) {
      const marker = customViews.active ? customViews.origin : activity.path;
      const board = await api(`/api/boards/${owner}`);
      const sameView = customViews.active ? customViews.origin === marker : activity.path === marker;
      if (sameView && owner === state.activeBoardId && elements.editorDialog.open) {
        state.boardDetail = { ...board, tickets: [] };
      }
    }
    return;
  }
  const generation = ++boardRefreshGeneration;
  boardRefreshAbort?.abort();
  boardRefreshAbort = new AbortController();
  const signal = boardRefreshAbort.signal;
  if (state.viewMode === "flow") {
    syncViewMode();
    boardModule.flowLoading(state.activeBoardId);
  } else boardModule.leaveFlow();
  state.boardNavigationLoading = true;
  state.boardNavigationReady = false;
  boardModule.beginKanbanFilterRead();
  if (successfulBoardContext !== boardRequestContext()) elements.exactTicketSearchButton.hidden = true;
  let groupLoad;
  let externalUpdateRefresh;
  try {
    if (!state.activeBoardId) {
      closeBoardEvents();
      boardAdditions.useGlobalStream();
      state.boardDetail = null;
      state.boardTickets = [];
      clearBoardFilterChoices();
      syncActiveFilterStyles();
      renderBoardDetail();
      return;
    }
    const boardId = state.activeBoardId;
    const viewMode = state.viewMode;
    syncBoardEvents();
    // Keep unaccepted update metadata available if another read supersedes this one.
    externalUpdateRefresh = beginExternalUpdateRefresh();
    const [detail, groupList] = await Promise.all([
      api(`/api/boards/${boardId}`, { signal }),
      viewMode === "list" ? api(`/api/boards/${boardId}/groups?status=all&sort=name&order=asc`, { signal }) : null,
    ]);
    if (generation !== boardRefreshGeneration || boardId !== state.activeBoardId || viewMode !== state.viewMode) return;
    if (groupList) {
      const unassigned = t("No Group");
      detail.groupChoices = [
        { id: 0, name: unassigned },
        ...groupList.groups.map(({ id, name }) => ({ id, name: name === unassigned ? `${name} (#${id})` : name })),
      ];
    }
    normalizeBoardFiltersForDetail(detail);
    const isCurrent = () => generation === boardRefreshGeneration && boardId === state.activeBoardId && viewMode === state.viewMode;
    const flow = viewMode === "flow" ? await loadFlowSnapshot(api, detail, { isCurrent, signal }) : null;
    if (!isCurrent()) return;
    const url = buildTicketListUrl();
    // Keep cache cleanup tied to the request that produced this board detail.
    const hasDefaultKanbanTickets = viewMode === "kanban" && !url.includes("?");
    if (url !== completionQueryKey) {
      completionRequested.clear();
      completionQueryKey = url;
    }
    const allTickets = flow ?? (viewMode === "group"
      ? { tickets: [], completionPages: {} }
      : viewMode === "kanban"
        ? await loadKanbanTicketCollections(api, detail.lanes, url, { limits: completionRequested, isCurrent, signal })
        : await loadListTicketCollection(api, url, { isCurrent, signal, groupIds: state.filters.listGroupIds }));
    if (generation !== boardRefreshGeneration || boardId !== state.activeBoardId || viewMode !== state.viewMode) return;
    const exactTicketSearchId = viewMode === "kanban" || viewMode === "list"
      ? await findExactTicketSearchMatch(api, url, allTickets, { isCurrent, signal }) : null;
    if (!isCurrent()) return;
    const nextDetail = flow ?? {
      board: detail.board,
      lanes: detail.lanes,
      tags: detail.tags,
      groupChoices: detail.groupChoices,
      tickets: filterTicketsForDisplay(allTickets.tickets),
      contextTickets: allTickets.contextTickets ?? [],
      completionPages: allTickets.completionPages,
      hasDefaultKanbanTickets,
      exactTicketSearchId,
    };
    const verification = viewMode === "kanban" && ticketUpdateHighlights.verifyOlderCompletion(nextDetail, signal);
    if (verification) await verification;
    if (!isCurrent()) return;
    state.boardTickets = allTickets.referenceTickets ?? allTickets.tickets;
    state.boardDetail = nextDetail;
    state.boardNavigationReady = true;
    successfulBoardContext = boardRequestContext();
    syncBoardEvents();
    renderBoards();
    groupLoad = renderBoardDetail({ reuseReadyKanbanLanes, preserveCompletionScrollFor });
    syncActiveFilterStyles();
  } catch (error) {
    if (generation === boardRefreshGeneration) {
      state.boardNavigationReady = successfulBoardContext === boardRequestContext();
      if (state.viewMode === "flow") boardModule.flowFailure(error.message);
      throw error;
    }
  } finally {
    if (generation === boardRefreshGeneration) {
      state.boardNavigationLoading = false;
      boardModule.afterKeyboardRender();
      flushFlowCatchup();
    }
  }
  const accepted = (!(awaitGroupLoad || externalUpdateRefresh?.hasUpdates) || !groupLoad || await groupLoad)
    && generation === boardRefreshGeneration;
  if (accepted) externalUpdateRefresh?.accept();
  return accepted;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const sendJson = createSendJson(api);

const uxModule = createUxModule({
  state,
  elements,
  syncDialogScrollLock,
  prepareUxDialogPosition,
  escapeHtml,
});

const { confirmAndRun, finishUxDialog, handleUxSubmit, openFormDialog, openConfirmDialog, showToast } = uxModule;

let routerModule;

let routeGeneration = 0;
let boardBeforeView;
let returningInHistory = false;

function captureBoardNavigation() {
  const path = location.pathname;
  const generation = routeGeneration;
  return () => generation === routeGeneration && location.pathname === path;
}

function beginBoardOverride() {
  activity.leave();
  boardModule.leaveGroupNameEdit();
  closeBoardFilterPickers();
  editorModule.invalidateOpening();
  ++routeGeneration;
  ++boardRefreshGeneration;
  boardRefreshAbort?.abort();
  closeBoardEvents();
  boardAdditions.useGlobalStream();
  state.boardRefreshPendingAfterDialog = false;
  boardBeforeView = { activeBoardId: state.activeBoardId, boardDetail: state.boardDetail, boardTickets: state.boardTickets };
  state.boardDetail = null;
  state.boardTickets = [];
  elements.shell.classList.add("custom-view-active");
  boardModule.syncSettingsVisibility();
  renderBoards();
}

function endBoardOverride() {
  editorModule.invalidateOpening();
  ++routeGeneration;
  Object.assign(state, boardBeforeView);
  boardBeforeView = null;
  elements.shell.classList.remove("custom-view-active");
  boardModule.syncSettingsVisibility();
  renderBoards();
}

async function returnToBoard() {
  customViews.leave();
  activity.leave();
  await refreshBoards();
  syncBoardUrl(true);
  document.querySelector('.board-button[aria-current="page"], #new-board-button')?.focus();
}

async function applyRouteFromLocation(options) {
  closeBoardFilterPickers();
  returningInHistory = false;
  const path = location.pathname;
  const viewRoute = /^\/inbox\/(new|[1-9]\d*)\/?$/.exec(path);
  const ticketRoute = /^\/tickets\/([1-9]\d*)\/?$/.exec(path);
  const historyActivity = ticketRoute && history.state?.activityFrom;
  const activityRoute = isActivityPath(path) ? path + location.search
    : typeof historyActivity === "string" && isActivityPath(historyActivity) ? historyActivity : "";
  if (activityRoute) {
    const href = path + location.search;
    const rowId = history.state?.activityRow;
    const position = history.state?.activityPosition;
    closeEditorForActivity();
    customViews.leave();
    const entering = !activity.active;
    const entered = activity.enter(activityRoute);
    const isCurrent = captureBoardNavigation();
    await entered;
    if (!isCurrent() || location.pathname + location.search !== href) return;
    if (ticketRoute) {
      await activity.restoreOrigin(rowId, position, isCurrent);
      if (!isCurrent()) return;
      await openActivityTicket(Number(ticketRoute[1]), { fromHistory: true });
    } else if (entering) {
      activity.focusHeading();
    } else {
      activity.focusReturn();
    }
    return;
  }
  if (activity.active) {
    closeEditorForActivity();
    activity.leave();
  }
  const historyView = ticketRoute && history.state?.customViewId;
  if (viewRoute || historyView) {
    const viewId = viewRoute ? (viewRoute[1] === "new" ? null : Number(viewRoute[1])) : Number(historyView);
    if (elements.editorDialog.open) {
      state.skipDialogCloseSync = true;
      elements.editorDialog.close();
    }
    if (!customViews.active || customViews.id !== viewId) await customViews.enter(viewId, { writeUrl: false });
    if (location.pathname !== path || !customViews.active || customViews.id !== viewId) return;
    if (historyView) {
      const ticket = await api(`/api/tickets/${Number(ticketRoute[1])}`);
      if (location.pathname === path && customViews.active && customViews.id === viewId) await customViews.openTicket(ticket.id, ticket.boardId);
    }
    return;
  }
  customViews.leave();
  const generation = ++routeGeneration;
  return routerModule.applyRouteFromLocation({ ...options, isCurrent: () => generation === routeGeneration && location.pathname === path });
}

function closeEditorForActivity() {
  editorModule.invalidateOpening();
  if (elements.editorDialog.open) {
    state.skipDialogCloseSync = true;
    elements.editorDialog.close();
  }
}

async function navigateToActivity(path, { focus = false } = {}) {
  ++routeGeneration;
  const isCurrent = captureBoardNavigation();
  if (!await confirmDiscardChanges() || !await customViews.mayLeave() || !isCurrent()) return;
  closeBoardFilterPickers();
  closeEditorForActivity();
  customViews.leave();
  const sameUrl = location.pathname + location.search === path;
  if (!sameUrl) history.pushState(null, "", path);
  returningInHistory = false;
  const entered = activity.enter(path, { refresh: focus && sameUrl });
  const enteredCurrent = captureBoardNavigation();
  await entered;
  if (focus && enteredCurrent()) activity.focusHeading();
}

async function openActivityTicket(ticketId, { fromHistory = false } = {}) {
  if (!activity.active) return;
  const feed = activity.path;
  const href = location.pathname + location.search;
  ++routeGeneration;
  const ownsNavigation = captureBoardNavigation();
  const isCurrent = () => ownsNavigation() && activity.path === feed && location.pathname + location.search === href;
  const previous = { activeBoardId: state.activeBoardId, boardDetail: state.boardDetail };
  try {
    const ticket = await api(`/api/tickets/${ticketId}`);
    if (!isCurrent()) return;
    const board = await api(`/api/boards/${ticket.boardId}`);
    if (!isCurrent()) return;
    state.activeBoardId = ticket.boardId;
    state.boardDetail = { ...board, tickets: [] };
    await openEditor(ticketId, "view", null, null, isCurrent);
  } catch (error) {
    if (!isCurrent()) return;
    Object.assign(state, previous);
    if (error.status === 404) activity.markUnavailable(ticketId);
    if (fromHistory) history.replaceState(null, "", feed);
    activity.focusReturn();
    showToast(error.message, "error");
  }
}

function syncBoardUrl(replace = false) {
  if (activity.active) {
    if (!location.pathname.startsWith("/tickets/") || returningInHistory) return;
    if (!replace && history.state?.returnToActivity) {
      returningInHistory = true;
      history.back();
    } else {
      history.replaceState(null, "", activity.path);
      activity.focusReturn();
    }
    return;
  }
  if (customViews.active) {
    if (!replace && !returningInHistory && history.state?.returnToCustomView && location.pathname.startsWith("/tickets/")) {
      returningInHistory = true;
      history.back();
    } else if (!returningInHistory) customViews.setPath(customViews.currentPath(), true);
    return;
  }
  return routerModule.syncBoardUrl(replace);
}

function syncTicketUrl(ticketId, options) {
  if (activity.active) {
    const path = `/tickets/${ticketId}`;
    if (location.pathname === path && history.state?.activityFrom === activity.path) return;
    const linked = history.state?.activityFrom === activity.path && location.pathname.startsWith("/tickets/");
    const replace = options?.replace || linked;
    history[replace ? "replaceState" : "pushState"]({
      activityFrom: activity.path,
      activityRow: activity.rowId,
      activityPosition: activity.position,
      returnToActivity: linked ? history.state.returnToActivity : !replace,
    }, "", path);
    return;
  }
  if (customViews.active) {
    const linked = location.pathname.startsWith("/tickets/") && history.state?.customViewId === customViews.id;
    return customViews.setPath(`/tickets/${ticketId}`, options?.replace || linked, {
      customViewId: customViews.id,
      returnToCustomView: !options?.replace && (location.pathname === customViews.currentPath() || linked && history.state?.returnToCustomView),
    });
  }
  return routerModule.syncTicketUrl(ticketId, options);
}

const filtersModule = createFiltersModule(
  { state, elements, escapeHtml },
  {
    persistUiPreferences,
    refreshBoardDetail,
    showToast,
    syncBoardUrl,
    syncSidebarTagControls: () => boardModule.syncSidebarTagControls(),
  },
);

const {
  bindFilterEvents,
  clearBoardSearch,
  buildTicketListUrl,
  clearBoardFilterChoices,
  closeBoardFilterPickers,
  filterTicketsForDisplay,
  hasActiveTicketFilters,
  normalizeBoardFiltersForDetail,
  restoreBoardFilters,
  saveBoardFilters,
  syncActiveFilterStyles,
  syncViewMode,
} = filtersModule;

const boardAdditions = createBoardAdditions({
  state, api,
  render: () => renderBoards(),
  openFirst: id => {
    if (customViews.active || activity.active || state.boardDetail) return;
    if (!state.activeBoardId || state.activeBoardId === id) return selectBoard(id);
  },
});

const {
  beginExternalUpdateRefresh,
  preserveCompletionScrollFor,
  closeBoardEvents,
  deferBoardUpdatesDuringCreationRefresh,
  flushPendingBoardRefreshAfterDialogClose,
  flushFlowCatchup,
  syncBoardEvents,
} = createBoardEventsModule(
  { state, elements, boardAdditions },
  {
    refreshBoardDetail,
    captureUpdateScope: () => ticketUpdateHighlights.captureScope(),
    showExternalUpdates: (updates) => ticketUpdateHighlights.enqueue(updates),
    clearExternalUpdates: () => ticketUpdateHighlights.clear(),
    refreshTicketTasks: () => editorModule.refreshTicketTasks(),
    checkTicketVisitUpdate: () => editorModule.checkTicketVisitUpdate(),
    flowNeedsRefresh: () => {
      if (state.viewMode === "flow" && !customViews.active && !activity.active) boardModule.flowLoading(state.activeBoardId);
    },
    isFlowActive: () => state.viewMode === "flow" && !customViews.active && !activity.active,
  },
);

const ticketUpdateHighlights = createTicketUpdateHighlights({
  state, elements, api,
  scopeKey: () => state.activeBoardId && !customViews.active && !activity.active
    ? JSON.stringify([state.activeBoardId, state.viewMode, buildTicketListUrl(),
      state.viewMode === "group" ? boardModule.selectedGroupScope() : state.viewMode === "list" ? state.filters.listGroupIds : null])
    : null,
});

const editorModule = createEditorModule({
  focusRecoveredTicket: (id) => customViews.active ? elements.searchInput.focus() : boardModule.focusRecoveredTicket(id),
  isActiveGroup: (groupId) => boardModule.isActiveGroup(groupId),
  isCustomView: () => customViews.active || activity.active,
  captureEditorOrigin: () => activity.active ? null : customViews.active ? customViews.origin : boardModule.captureEditorOrigin(),
  restoreEditorOrigin: (version) => activity.active || (customViews.active ? Boolean(version?.viewId) : boardModule.restoreEditorOrigin(version)),
  onTicketCreated: (boardId, ticket) => boardModule.onTicketCreated(boardId, ticket),
  deferBoardUpdatesDuringCreationRefresh,
  openGroup: async (groupId) => {
    ++routeGeneration;
    const isCurrent = captureBoardNavigation();
    let group;
    try {
      group = await api(`/api/groups/${groupId}`);
    } catch (error) {
      if (isCurrent()) throw error;
      return;
    }
    // The editor remains interactive during the Group lookup.
    if (!isCurrent()) return;
    if (elements.editorDialog.open && !await confirmDiscardChanges()) return;
    if (!isCurrent()) return;
    if (!await customViews.mayLeave() || !isCurrent()) return;
    customViews.leave();
    activity.leave();
    await routerModule.showGroup(group, { writeUrl: true });
  },
  state,
  elements,
  api,
  confirmAndRun,
  escapeHtml,
  openFormDialog,
  openConfirmDialog,
  prepareEditorDialogPosition,
  refreshBoardDetail,
  flushPendingBoardRefreshAfterDialogClose: () => activity.active ? undefined
    : customViews.active ? customViews.returned() : flushPendingBoardRefreshAfterDialogClose(),
  sendJson,
  showToast,
  syncBoardUrl,
  syncDialogScrollLock,
  syncTicketUrl,
});

const {
  hasUnsavedChanges,
  confirmDiscardChanges,
  requestCloseEditor,
  cancelEditorEdit,
  addComment,
  handleCommentAction,
  toggleCommentComposer,
  closeEditor,
  deleteTicket,
  moveTicketToBoard,
  handleBlockerFieldClick,
  handleBlockerSearchInput,
  handleBlockerSearchKeydown,
  handleChildFieldClick,
  handleChildSearchInput,
  handleChildSearchKeydown,
  handleDocumentClick,
  handleDetailChange,
  handleDetailClick,
  handleDetailFocusout,
  handleDetailKeydown,
  handleEditorDialogClose,
  handleAddRelation,
  handleAddRelationTypeClick,
  handleParentChange,
  handleParentFieldClick,
  handleParentSearchInput,
  handleParentSearchKeydown,
  handleRelatedFieldClick,
  handleRelatedSearchInput,
  handleRelatedSearchKeydown,
  handleRemoteBacklinkToggle,
  handleRemoteImportInputChange,
  handleRemoteImportProviderClick,
  handleTicketTagSearchInput,
  handleTicketTagSearchKeydown,
  handleTicketTagFieldClick,
  openBlockerOptions,
  openChildOptions,
  openEditor,
  openParentOptions,
  openRelatedOptions,
  openTicketTagOptions,
  previewRemoteImport,
  saveTicket,
  submitRemoteImport,
  setEditBodyTab,
  setDetailTab,
  setDialogMode,
  openRemoteImportSheet,
  closeRemoteImportSheet,
  syncTicketTagOptions,
  toggleTicketArchive,
} = editorModule;

routerModule = createRouterModule(
  { state, elements, api },
  {
    invalidateEditorOpening: editorModule.invalidateOpening,
    linkedGroupSelection: () => boardModule.linkedGroupSelection(),
    openEditor,
    persistUiPreferences,
    refreshBoardDetail,
    restoreBoardFilters,
    restoreBoardViewMode,
    saveBoardFilters,
    saveBoardViewMode,
    setGroupRoute: (group) => boardModule.setGroupRoute(group),
    showToast,
  },
);

const boardModule = createBoardModule({
  boardAdditions,
  buildTicketListUrl,
  captureBoardNavigation,
  clearUnavailableGroupUrl: routerModule.clearUnavailableGroupUrl,
  clearBoardSearch,
  syncExternalUpdateScope: () => ticketUpdateHighlights.captureScope(),
  kanbanDidRender: (detail) => ticketUpdateHighlights.kanbanDidRender(detail),
  hasPendingExternalUpdate: (id) => ticketUpdateHighlights.hasPending(id),
  deferBoardUpdatesDuringCreationRefresh,
  hasActiveTicketFilters,
  loadMoreCompletionTickets,
  collapseCompletionTickets,
  state,
  elements,
  api,
  confirmAndRun,
  escapeHtml,
  openFormDialog,
  openConfirmDialog,
  finishUxDialog,
  openEditor,
  closeEditor,
  refreshBoardDetail,
  refreshBoards,
  restoreBoardFilters,
  restoreBoardViewMode,
  saveBoardFilters,
  saveBoardViewMode,
  selectBoard,
  sendJson,
  showToast,
  syncBoardUrl,
  syncTicketTagOptions,
  syncViewMode,
  toggleTagFilter: filtersModule.toggleTagFilter,
});

const {
  renderBoards,
  renderBoardDetail,
  handleLaneDragOver,
  createBoard,
  createLane,
  deleteBoard,
  createTag,
  renameLane,
  deleteLane,
  exportBoard,
  importBoard,
  toggleSidebar,
  toggleBoardSettings,
  syncSidebar,
} = boardModule;

const customViews = createCustomViews({
  checkTicketVisitUpdate: () => editorModule.checkTicketVisitUpdate(),
  api, sendJson, escapeHtml, elements, state, showToast, confirmAndRun,
  beginBoardOverride, endBoardOverride, returnToBoard, requestCloseEditor, confirmDiscardChanges,
  openEditor: (ticketId, isCurrent) => openEditor(ticketId, "view", null, null, isCurrent),
});

const activity = createActivity({
  api, escapeHtml, state,
  begin: beginBoardOverride,
  end: endBoardOverride,
  navigate: navigateToActivity,
  openTicket: openActivityTicket,
  requestCloseEditor,
  editorOpen: () => elements.editorDialog.open,
});

main().catch((error) => {
  console.error(error);
  showToast(error.message, "error");
});
