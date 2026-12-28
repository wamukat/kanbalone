import { subscribeGlobalEvents } from "./app-global-events.js";

export function createBoardAdditions({ state, api, render, openFirst }) {
  let pending = false;
  let timer;
  let request;
  let localChanges = 0;
  let retryDelay = 100;
  let firstBoardId;
  let unsubscribe;

  function schedule() {
    if (!pending || timer || request || localChanges) return;
    timer = setTimeout(reconcile, retryDelay);
  }

  function invalidate() {
    pending = true;
    schedule();
  }

  async function reconcile() {
    timer = null;
    if (localChanges) return;
    if (state.activeBoardDragId != null) return schedule();
    pending = false;
    const controller = new AbortController();
    request = controller;
    try {
      const { boards } = await api("/api/boards", { signal: controller.signal });
      if (controller.signal.aborted || state.activeBoardDragId != null) return invalidate();
      const known = new Map(state.boards.map(board => [board.id, board]));
      if (boards.some(board => !known.has(board.id))) {
        if (!known.size) firstBoardId = boards[0].id;
        // Preserve names observed locally while the list request was in flight.
        state.boards = boards.map(board => known.get(board.id) ?? board);
        render();
      }
      if (firstBoardId) {
        if (boards.some(board => board.id === firstBoardId)) await openFirst(firstBoardId);
        firstBoardId = null;
      }
      retryDelay = 100;
    } catch {
      if (!controller.signal.aborted) {
        retryDelay = Math.min(retryDelay * 2, 8000);
        pending = true;
      }
    } finally {
      request = null;
      schedule();
    }
  }

  // A write or explicit refresh owns the list until it finishes. Replay any
  // overlapping invalidation against the committed order, including on failure.
  async function localChange(action) {
    localChanges++;
    if (request) {
      pending = true;
      request.abort();
    }
    try {
      return await action();
    } finally {
      localChanges--;
      schedule();
    }
  }

  function useGlobalStream() {
    unsubscribe ??= subscribeGlobalEvents({
      // Also covers writes between the initial snapshot and subscription.
      open: invalidate,
      message(payload) {
        if (payload?.event === "board_updated" && Number.isSafeInteger(payload.boardId)
            && !state.boards.some(board => board.id === payload.boardId)) invalidate();
      },
    });
  }

  function useBoardStream() {
    unsubscribe?.();
    unsubscribe = null;
  }

  return { useGlobalStream, useBoardStream, invalidate, localChange };
}
