import { t as tr } from "./app-i18n.js";
import { requestTicketRestore } from "./app-ticket-restore.js";
export function createListSelectionModule(ctx) {
  const { state } = ctx;

  function matchedTickets() {
    return state.viewMode === "list" && state.boardNavigationReady && state.boardDetail?.board.id === state.activeBoardId
      ? state.boardDetail.tickets : [];
  }

  function selectionSnapshot() {
    const matches = new Set(matchedTickets().map(ticket => ticket.id));
    const selection = state.selectedListTicketIds;
    return {
      boardId: state.activeBoardId, selection, filters: JSON.stringify(state.filters),
      ticketIds: selection.filter(id => matches.has(id)),
    };
  }

  function isCurrentSelection(snapshot) {
    return state.activeBoardId === snapshot.boardId && state.viewMode === "list"
      && state.selectedListTicketIds === snapshot.selection && JSON.stringify(state.filters) === snapshot.filters;
  }

  function confirmSelection(snapshot) {
    const matches = new Set(matchedTickets().map(ticket => ticket.id));
    if (isCurrentSelection(snapshot) && snapshot.ticketIds.every(id => matches.has(id))) return true;
    ctx.showToast(tr("Selection or filters changed. Select the tickets again."), "error");
    return false;
  }

  async function refreshAfterSelection(snapshot) {
    if (isCurrentSelection(snapshot)) state.selectedListTicketIds = [];
    if (state.activeBoardId === snapshot.boardId) await ctx.refreshBoardDetail();
  }

  async function updateSelectedListArchive(isArchived) {
    const snapshot = selectionSnapshot();
    const { boardId } = snapshot;
    const eligibleIds = new Set(matchedTickets().filter(ticket => ticket.isArchived !== isArchived).map(ticket => ticket.id));
    const ticketIds = snapshot.ticketIds.filter(id => eligibleIds.has(id));
    if (ticketIds.length === 0) {
      return;
    }
    try {
      const path = `/api/boards/${boardId}/tickets/bulk-archive`;
      const request = { method: "POST", body: { ticketIds, isArchived } };
      const updated = isArchived ? await ctx.sendJson(path, request)
        : await requestTicketRestore(ctx, path, { ...request, isCurrent: () => isCurrentSelection(snapshot) });
      if (!updated) return;
      await refreshAfterSelection(snapshot);
    } catch (error) {
      ctx.showToast(error.message, "error");
    }
  }

  async function moveSelectedListTickets() {
    const snapshot = selectionSnapshot();
    const { ticketIds, boardId: sourceBoardId } = snapshot;
    if (ticketIds.length === 0) {
      return;
    }
    const targetBoards = state.boards;
    if (targetBoards.length === 0) {
      ctx.showToast(tr("Create another board or lane before moving tickets"), "error");
      return;
    }

    const selectedIds = new Set(ticketIds);
    const selectedTickets = matchedTickets().filter((ticket) => selectedIds.has(ticket.id));
    const selectedLaneIds = [...new Set(selectedTickets.map((ticket) => ticket.laneId))];
    const sourceLaneName = selectedLaneIds.length === 1
      ? state.boardDetail?.lanes?.find((lane) => lane.id === selectedLaneIds[0])?.name
      : undefined;
    const initialBoardId = targetBoards.find((board) => board.id === state.activeBoardId)?.id ?? targetBoards[0].id;
    const initialBoard = initialBoardId === state.activeBoardId
      ? state.boardDetail
      : await ctx.api(`/api/boards/${initialBoardId}`);
    if (!confirmSelection(snapshot)) return;
    const initialTargetLanes = getMoveTargetLanes(initialBoard.lanes, initialBoardId, selectedLaneIds);
    const initialLaneId = getDefaultTargetLaneId(initialTargetLanes, sourceLaneName);
    const dialogPromise = ctx.openFormDialog({
      title: tr(ticketIds.length === 1 ? "Move {count} ticket" : "Move {count} tickets", { count: ticketIds.length }),
      message: tr("Move selected tickets to another lane or board."),
      fields: renderMoveFields(targetBoards, initialBoardId, initialBoard.lanes, initialLaneId, selectedLaneIds),
      submitLabel: tr("Move"),
    });
    const boardSelect = ctx.elements.uxFields.querySelector("[data-bulk-move-board-select]");
    const laneSelect = ctx.elements.uxFields.querySelector("[data-bulk-move-lane-select]");
    let requestId = 0;
    let dialogOpen = true;
    const updateDestination = (boardId, lanes) => {
      laneSelect.innerHTML = renderLaneOptions(lanes, getDefaultTargetLaneId(lanes, sourceLaneName));
      laneSelect.disabled = lanes.length === 0;
      ctx.elements.uxSubmitButton.disabled = lanes.length === 0;
      ctx.elements.uxMessage.textContent = boardId === sourceBoardId
        ? tr("Move selected tickets to another lane or board.")
        : tr("Matching tag names will be kept. Group membership and parent, child, and blocker links outside the destination board will be cleared.");
    };
    updateDestination(initialBoardId, initialTargetLanes);
    boardSelect?.addEventListener("change", async () => {
      const currentRequest = ++requestId;
      const boardId = Number(boardSelect.value);
      laneSelect.disabled = true;
      laneSelect.innerHTML = `<option value="">${tr("Loading lanes...")}</option>`;
      ctx.elements.uxSubmitButton.disabled = true;
      try {
        const board = boardId === state.activeBoardId ? state.boardDetail : await ctx.api(`/api/boards/${boardId}`);
        if (!dialogOpen || currentRequest !== requestId) return;
        updateDestination(boardId, getMoveTargetLanes(board.lanes, boardId, selectedLaneIds));
      } catch (error) {
        if (!dialogOpen || currentRequest !== requestId) return;
        laneSelect.innerHTML = `<option value="">${tr("Could not load lanes")}</option>`;
        ctx.showToast(error.message, "error");
      }
    });

    const confirmed = await dialogPromise;
    dialogOpen = false;
    ctx.elements.uxSubmitButton.disabled = false;
    if (!confirmed) {
      return;
    }
    if (!confirmSelection(snapshot)) return;

    const boardId = Number(boardSelect?.value);
    const laneId = Number(laneSelect?.value);
    if (!Number.isInteger(boardId) || boardId <= 0 || !Number.isInteger(laneId) || laneId <= 0 || laneSelect.disabled) {
      ctx.showToast(tr("Choose a destination board and lane"), "error");
      return;
    }
    try {
      await ctx.sendJson(`/api/boards/${sourceBoardId}/tickets/bulk-move`, {
        method: "POST",
        body: { ticketIds, boardId, laneId },
      });
      await refreshAfterSelection(snapshot);
      ctx.showToast(tr(ticketIds.length === 1 ? "{count} ticket moved" : "{count} tickets moved", { count: ticketIds.length }));
    } catch (error) {
      ctx.showToast(error.message, "error");
    }
  }

  async function deleteSelectedListTickets() {
    const snapshot = selectionSnapshot();
    const { ticketIds } = snapshot;
    if (ticketIds.length === 0) {
      return;
    }
    await ctx.confirmAndRun({
      title: tr("Delete Tickets"),
      message: tr(ticketIds.length === 1 ? "Delete {count} selected ticket?" : "Delete {count} selected tickets?", { count: ticketIds.length }),
      details: [
        tr(ticketIds.length === 1 ? "{count} selected ticket" : "{count} selected tickets", { count: ticketIds.length }),
        tr("Comments and relations on the selected tickets"),
        tr("The selected tickets will disappear from Kanban and List views"),
      ],
      warning: tr("This action cannot be undone."),
      submitLabel: tr("Delete"),
      run: async () => {
        if (!confirmSelection(snapshot)) return;
        for (const ticketId of ticketIds) {
          await ctx.api(`/api/tickets/${ticketId}`, { method: "DELETE" });
        }
        await refreshAfterSelection(snapshot);
      },
    });
  }

  function handleListTicketSelection(target) {
    const ticketId = Number(target.dataset.listTicketId);
    if (!matchedTickets().some(ticket => ticket.id === ticketId)) {
      target.checked = state.selectedListTicketIds.includes(ticketId);
      return;
    }
    if (target.checked) {
      state.selectedListTicketIds = [...new Set([...state.selectedListTicketIds, ticketId])];
    } else {
      state.selectedListTicketIds = state.selectedListTicketIds.filter((id) => id !== ticketId);
    }
    ctx.renderBoardDetail();
  }

  function handleListSelectAll(target, visibleTicketIds) {
    const matches = new Set(matchedTickets().map(ticket => ticket.id));
    if (!matches.size) {
      target.checked = visibleTicketIds.every(id => state.selectedListTicketIds.includes(id));
      return;
    }
    visibleTicketIds = visibleTicketIds.filter(id => matches.has(id));
    if (target.checked) {
      state.selectedListTicketIds = [...new Set([...state.selectedListTicketIds, ...visibleTicketIds])];
    } else {
      const visibleSet = new Set(visibleTicketIds);
      state.selectedListTicketIds = state.selectedListTicketIds.filter((ticketId) => !visibleSet.has(ticketId));
    }
    ctx.renderBoardDetail();
  }

  function handleListFamilySelection(parentTicketId) {
    const matches = matchedTickets();
    if (!matches.some(ticket => ticket.id === parentTicketId)) return;
    const familyIds = matches
      .filter((ticket) => ticket.id === parentTicketId || ticket.parentTicketId === parentTicketId)
      .map((ticket) => ticket.id);
    if (familyIds.length === 0) {
      return;
    }
    const familySet = new Set(familyIds);
    const selectedIds = new Set(state.selectedListTicketIds);
    const isFullySelected = familyIds.every((ticketId) => selectedIds.has(ticketId));
    state.selectedListTicketIds = isFullySelected
      ? state.selectedListTicketIds.filter((ticketId) => !familySet.has(ticketId))
      : [...new Set([...state.selectedListTicketIds, ...familyIds])];
    ctx.renderBoardDetail();
  }

  function renderMoveFields(targetBoards, selectedBoardId, lanes, selectedLaneId, selectedLaneIds) {
    return `
      <label class="editor-field">
        <span class="editor-field-label">${tr("Board")}</span>
        <select data-bulk-move-board-select>
          ${targetBoards.map((board) => `<option value="${board.id}" ${board.id === selectedBoardId ? "selected" : ""}>${ctx.escapeHtml(board.name)}</option>`).join("")}
        </select>
      </label>
      <label class="editor-field">
        <span class="editor-field-label">${tr("Lane")}</span>
        <select data-bulk-move-lane-select>
          ${renderLaneOptions(getMoveTargetLanes(lanes, selectedBoardId, selectedLaneIds), selectedLaneId)}
        </select>
      </label>
    `;
  }

  function renderLaneOptions(lanes, selectedLaneId) {
    if (lanes.length === 0) return `<option value="">${tr("No other lanes — choose another board")}</option>`;
    return lanes
      .map((lane) => `<option value="${lane.id}" ${lane.id === selectedLaneId ? "selected" : ""}>${ctx.escapeHtml(lane.name)}</option>`)
      .join("");
  }

  function getDefaultTargetLaneId(lanes, sourceLaneName) {
    return lanes.find((lane) => lane.name === sourceLaneName)?.id ?? lanes[0]?.id ?? null;
  }

  function getMoveTargetLanes(lanes, boardId, selectedLaneIds) {
    if (boardId === state.activeBoardId && selectedLaneIds.length === 1) {
      return lanes.filter((lane) => lane.id !== selectedLaneIds[0]);
    }
    return lanes;
  }

  return {
    clearSelection() {
      state.selectedListTicketIds = [];
      ctx.renderBoardDetail();
    },
    deleteSelectedListTickets,
    handleListFamilySelection,
    handleListSelectAll,
    handleListTicketSelection,
    moveSelectedListTickets,
    updateSelectedListArchive,
  };
}
