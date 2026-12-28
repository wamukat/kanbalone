import { apiMutationOrigin } from "./app-api.js";

export function createBoardEventsModule(ctx, options) {
  const { state, elements, boardAdditions } = ctx;
  let reconnectTimer;
  let reconnectDelay = 1000;
  let ticketCreationRefresh;
  let flowCatchupSource = null;
  const externalUpdates = new Map();

  function deferBoardUpdatesDuringCreationRefresh(boardId) {
    if (state.activeBoardId !== boardId) return;
    const refresh = { boardId, queued: externalUpdates.size > 0 };
    ticketCreationRefresh = refresh;
    // The save's explicit refresh covers events deferred before the dialog closed.
    state.boardRefreshPendingAfterDialog = false;
    return () => {
      if (ticketCreationRefresh !== refresh) return;
      ticketCreationRefresh = undefined;
      if (refresh.queued && state.activeBoardId === boardId) {
        handleBoardUpdatedEvent().catch((error) => console.error(error));
      }
    };
  }

  function closeBoardEvents() {
    clearTimeout(reconnectTimer);
    if (state.boardEvents) {
      state.boardEvents.close();
    }
    state.boardEvents = null;
    state.boardEventsBoardId = null;
    flowCatchupSource = null;
    externalUpdates.clear();
    options.clearExternalUpdates();
  }

  function syncBoardEvents() {
    if (!state.activeBoardId) {
      closeBoardEvents();
      return;
    }
    if (state.boardEvents && state.boardEventsBoardId === state.activeBoardId) {
      return;
    }
    closeBoardEvents();
    const boardId = state.activeBoardId;
    // Share the board connection so three desktop tabs leave HTTP/1.1
    // connections available for normal requests.
    boardAdditions.useBoardStream();
    const source = new EventSource(`/api/boards/${boardId}/events?additions=true`);
    const receive = (event) => {
      if (state.boardEvents !== source || state.activeBoardId !== boardId) return;
      let payload;
      try { payload = JSON.parse(event.data); }
      catch { /* Legacy or missing event metadata still refreshes the board. */ }
      if (payload?.event === "board_created" && payload.boardId !== boardId) {
        boardAdditions.invalidate();
        return;
      }
      if (payload?.event === "board_updated" || event.type === "board_updated") {
        const scope = options.captureUpdateScope();
        if (scope && payload?.boardId === boardId && Array.isArray(payload.affectedTicketIds)
            && !(apiMutationOrigin && payload.origin === apiMutationOrigin)) {
          const receivedAt = performance.now();
          for (const [id, received] of externalUpdates) {
            if (received.scope !== scope || received.expiresAt <= receivedAt) externalUpdates.delete(id);
          }
          const expiresAt = elements.editorDialog.open ? receivedAt + 3000 : Infinity;
          for (const id of payload.affectedTicketIds) {
            if (Number.isSafeInteger(id) && id > 0) externalUpdates.set(id, { scope, expiresAt });
          }
        }
      }
      handleBoardUpdatedEvent().catch((error) => {
        console.error(error);
      });
    };
    source.onmessage = receive;
    source.addEventListener("board_updated", receive);
    source.addEventListener("board_imported", receive);
    source.addEventListener("board_created", receive);
    source.onopen = () => {
      if (state.boardEvents !== source) return;
      reconnectDelay = 1000;
      boardAdditions.invalidate();
      if (!options.isFlowActive?.()) return;
      // A board write may have landed between the snapshot and subscription.
      // Keep the current navigation read alive and catch up after it renders.
      flowCatchupSource = source;
      flushFlowCatchup();
    };
    source.onerror = () => {
      if (state.boardEvents !== source) return;
      options.flowNeedsRefresh?.();
      if (source.readyState === EventSource.CLOSED) {
        closeBoardEvents();
        reconnectTimer = setTimeout(syncBoardEvents, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 8000);
      }
    };
    state.boardEvents = source;
    state.boardEventsBoardId = state.activeBoardId;
  }

  function flushFlowCatchup() {
    if (!flowCatchupSource || flowCatchupSource !== state.boardEvents || state.boardNavigationLoading) return;
    flowCatchupSource = null;
    if (options.isFlowActive?.()) void handleBoardUpdatedEvent().catch(console.error);
  }

  function beginExternalUpdateRefresh() {
    const scope = options.captureUpdateScope();
    if (!scope || elements.editorDialog.open) return;
    const updates = new Map();
    for (const [id, received] of externalUpdates) {
      if (received.scope !== scope || received.expiresAt <= performance.now()) externalUpdates.delete(id);
      else updates.set(id, received);
    }
    return {
      hasUpdates: updates.size > 0,
      accept() {
        if (!updates.size || scope !== options.captureUpdateScope()) return;
        if (elements.editorDialog.open) {
          state.boardRefreshPendingAfterDialog = true;
          return;
        }
        for (const [id, received] of updates) {
          if (externalUpdates.get(id) !== received) updates.delete(id);
          else externalUpdates.delete(id);
        }
        if (updates.size) options.showExternalUpdates(updates);
      },
    };
  }

  function preserveCompletionScrollFor(id) {
    const received = externalUpdates.get(id);
    return received && received.scope === options.captureUpdateScope();
  }

  async function handleBoardUpdatedEvent() {
    if (!state.activeBoardId) {
      return;
    }
    if (ticketCreationRefresh?.boardId === state.activeBoardId) {
      ticketCreationRefresh.queued = true;
      return;
    }
    if (elements.editorDialog.open) {
      state.boardRefreshPendingAfterDialog = true;
      options.checkTicketVisitUpdate?.();
      await options.refreshTicketTasks?.();
      return;
    }
    if (state.boardRefreshInFlight) {
      state.boardRefreshQueued = true;
      return;
    }
    state.boardRefreshInFlight = true;
    try {
      await options.refreshBoardDetail({ reuseReadyKanbanLanes: true });
    } catch (error) {
      console.error(error);
    } finally {
      state.boardRefreshInFlight = false;
      if (state.boardRefreshQueued) {
        state.boardRefreshQueued = false;
        queueMicrotask(() => {
          handleBoardUpdatedEvent().catch((error) => {
            console.error(error);
          });
        });
      }
    }
  }

  async function flushPendingBoardRefreshAfterDialogClose() {
    if (!state.boardRefreshPendingAfterDialog || !state.activeBoardId) {
      return;
    }
    state.boardRefreshPendingAfterDialog = false;
    await handleBoardUpdatedEvent();
  }

  return {
    beginExternalUpdateRefresh,
    preserveCompletionScrollFor,
    closeBoardEvents,
    deferBoardUpdatesDuringCreationRefresh,
    flushPendingBoardRefreshAfterDialogClose,
    flushFlowCatchup,
    syncBoardEvents,
  };
}
