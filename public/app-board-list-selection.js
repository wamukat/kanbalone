import { t as tr } from "./app-i18n.js";
import { requestTicketRestore } from "./app-ticket-restore.js";
import { chooseTicketGroup } from "./app-ticket-group-membership.js";

export function canAddTicketsToGroup(tickets) {
  return tickets.length > 0 && tickets.every(ticket => !ticket.isArchived && ticket.groupId == null);
}

export function createListSelectionModule(ctx, onWritePendingChange, group) {
  const { state } = ctx;
  let rangeAnchor = null;
  const pendingWriteBoards = new Set();
  let choosingGroup = false;

  function isWritePending() {
    return pendingWriteBoards.has(state.activeBoardId);
  }

  async function runPendingWrite(boardId, message, write) {
    pendingWriteBoards.add(boardId);
    try {
      onWritePendingChange(boardId, message);
      return await write();
    } finally {
      pendingWriteBoards.delete(boardId);
      onWritePendingChange(boardId);
    }
  }

  function matchedTickets() {
    if (!state.boardNavigationReady || state.boardDetail?.board.id !== state.activeBoardId) return [];
    if (state.viewMode === "group") return group().actionTickets();
    return ["list", "kanban", "flow"].includes(state.viewMode) ? state.boardDetail.tickets : [];
  }

  function selectedIds() {
    if (state.viewMode === "group") return group().actionSelection();
    return state.selectedListTicketIds;
  }

  function setSelection(ids) {
    if (state.viewMode === "group") group().setActionSelection(ids);
    else state.selectedListTicketIds = ids;
  }

  function renderSelection() {
    if (state.viewMode === "group") group().renderActionSelection();
    else ctx.renderBoardDetail();
  }

  function selectionScope() {
    return state.viewMode === "group" ? group().selectedGroupScope() : null;
  }

  function selectionSnapshot(singleTicketId) {
    const matches = new Set(matchedTickets().map(ticket => ticket.id));
    const selection = singleTicketId === undefined ? selectedIds() : null;
    return {
      boardId: state.activeBoardId, viewMode: state.viewMode, scope: selectionScope(),
      selection, filters: JSON.stringify(state.filters),
      ticketIds: (selection ?? [singleTicketId]).filter(id => matches.has(id)),
    };
  }

  function isCurrentSelection(snapshot) {
    return state.activeBoardId === snapshot.boardId && state.viewMode === snapshot.viewMode
      && selectionScope() === snapshot.scope && (snapshot.selection === null || selectedIds() === snapshot.selection)
      && JSON.stringify(state.filters) === snapshot.filters;
  }

  function confirmSelection(snapshot) {
    const matches = new Set(matchedTickets().map(ticket => ticket.id));
    if (isCurrentSelection(snapshot) && snapshot.ticketIds.every(id => matches.has(id))) return true;
    ctx.showToast(tr("Selection or filters changed. Select the tickets again."), "error");
    return false;
  }

  async function refreshAfterSelection(snapshot) {
    if (snapshot.selection !== null && isCurrentSelection(snapshot)) setSelection([]);
    if (state.activeBoardId === snapshot.boardId) await ctx.refreshBoardDetail({ awaitGroupLoad: true });
  }

  async function updateSelectedListArchive(isArchived, snapshot = selectionSnapshot()) {
    if (isWritePending()) return;
    if (!confirmSelection(snapshot)) return;
    const { boardId } = snapshot;
    const eligibleIds = new Set(matchedTickets().filter(ticket => ticket.isArchived !== isArchived).map(ticket => ticket.id));
    const ticketIds = snapshot.ticketIds.filter(id => eligibleIds.has(id));
    if (ticketIds.length === 0) {
      return;
    }
    const message = isArchived ? tr("Archiving tickets…") : tr("Restoring tickets…");
    await runPendingWrite(boardId, message, () => commitArchive(isArchived, snapshot, ticketIds));
  }

  async function commitArchive(isArchived, snapshot, ticketIds) {
    const { boardId } = snapshot;
    let updated;
    try {
      const path = `/api/boards/${boardId}/tickets/bulk-archive`;
      const request = { method: "POST", body: { ticketIds, isArchived } };
      updated = isArchived ? await ctx.sendJson(path, request)
        : await requestTicketRestore(ctx, path, { ...request, isCurrent: () => isCurrentSelection(snapshot) });
    } catch (error) {
      ctx.showToast(error.message, "error");
      return;
    }
    if (!updated) return;
    let refreshed = true;
    try {
      await refreshAfterSelection(snapshot);
    } catch {
      refreshed = false;
    }
    if (isArchived) {
      const count = updated.tickets.length;
      const summary = tr(count === 1 ? "{count} ticket archived" : "{count} tickets archived", { count });
      const archivedIds = new Set(updated.tickets.map(ticket => ticket.id));
      const message = refreshed ? summary : `${summary}. ${tr("Reload to refresh the list.")}`;
      ctx.showToast(message, refreshed ? "info" : "error", {
        label: tr("Review tickets"),
        run: isCurrent => reviewArchivedTickets(boardId, archivedIds, isCurrent),
      });
    } else if (!refreshed) {
      ctx.showToast(tr("Tickets restored. Reload to refresh the list."), "error");
    }
  }

  async function reviewArchivedTickets(boardId, archivedIds, isCurrent) {
    const pathname = window.location.pathname;
    const canOpen = () => isCurrent() && pathname === window.location.pathname && !document.querySelector("dialog[open]");
    if (!canOpen()) return false;
    const title = tr("Review archived tickets");
    // The action only reads from the board used for the archive request.
    // Restoration remains an explicit action on the current ticket.
    let tickets;
    try {
      ({ tickets } = await ctx.api(`/api/boards/${boardId}/tickets?archived=true`));
    } catch {
      if (!canOpen()) return false;
      await ctx.openConfirmDialog({ title, message: tr("Could not load the archived tickets. Close this window and try again.") });
      return canOpen();
    }
    if (!canOpen()) return false;
    const matches = tickets.filter(ticket => archivedIds.has(ticket.id));
    const missing = archivedIds.size - matches.length;
    const details = missing ? [tr("Tickets no longer archived on the original board: {count}", { count: missing })] : [];
    const fields = matches.length ? `<ul class="ux-confirm-detail-list archive-review-list">${matches.map(ticket => (
      `<li><a href="/tickets/${ticket.id}">${ctx.escapeHtml(`${ticket.shortRef} ${ticket.title}`)}</a></li>`
    )).join("")}</ul>` : "";
    const closed = ctx.openConfirmDialog({
      title, message: matches.length ? tr("Open a ticket to review it or restore it.") : tr("These tickets are no longer archived on the original board."),
      help: matches.length ? details : [], fields,
    });
    let openingTicket = false;
    ctx.elements.uxFields.querySelectorAll(".archive-review-list a").forEach((link, index) => {
      link.addEventListener("click", event => {
        if (state.activeBoardId !== boardId || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openingTicket = true;
        ctx.finishUxDialog(null);
        void ctx.openEditor(matches[index].id, "view").catch(error => ctx.showToast(error.message, "error"));
      });
    });
    await closed;
    return !openingTicket && canOpen();
  }

  async function moveSelectedListTickets(snapshot = selectionSnapshot(), { anotherBoard = false } = {}) {
    if (isWritePending()) return;
    const { ticketIds, boardId: sourceBoardId } = snapshot;
    if (ticketIds.length === 0) {
      return;
    }
    const targetBoards = state.boards.filter(board => !anotherBoard || board.id !== sourceBoardId);
    if (targetBoards.length === 0) {
      ctx.showToast(tr("Create another board or lane before moving tickets"), "error");
      return;
    }

    const selectedIds = new Set(ticketIds);
    const selectedTickets = matchedTickets().filter((ticket) => selectedIds.has(ticket.id));
    const selectedLaneIds = [...new Set(selectedTickets.map((ticket) => ticket.laneId))];
    const sourceLanes = new Map(selectedTickets.map(ticket => [ticket.id, ticket.laneId]));
    if (!confirmSelection(snapshot)) return;
    const initialTargetLanes = anotherBoard ? [] : getMoveTargetLanes(state.boardDetail.lanes, sourceBoardId, selectedLaneIds);
    let moved = false;
    let retry = false;
    const dialogPromise = ctx.openFormDialog({
      title: tr(ticketIds.length === 1 ? "Move {count} ticket" : "Move {count} tickets", { count: ticketIds.length }),
      message: tr("Move selected tickets to another lane or board."),
      fields: renderMoveFields(targetBoards, sourceBoardId),
      submitLabel: tr("Move"),
      onSubmit: submitMove,
    });
    const boardSelect = ctx.elements.uxFields.querySelector("[data-bulk-move-board-select]");
    const laneSelect = ctx.elements.uxFields.querySelector("[data-bulk-move-lane-select]");
    let requestId = 0;
    let dialogOpen = true;
    let offeredLanes = [];
    const updateDestination = (boardId, lanes) => {
      offeredLanes = lanes;
      laneSelect.innerHTML = renderLaneOptions(lanes, boardId === sourceBoardId ? lanes[0]?.id : null);
      laneSelect.disabled = lanes.length === 0;
      ctx.elements.uxSubmitButton.disabled = !laneSelect.value;
      ctx.elements.uxMessage.textContent = boardId === sourceBoardId
        ? tr("Move selected tickets to another lane or board.")
        : tr("Matching tag names will be kept. Group membership and parent, child, and blocker links outside the destination board will be cleared.");
    };
    if (anotherBoard) void loadTargetLanes();
    else updateDestination(sourceBoardId, initialTargetLanes);
    laneSelect.addEventListener("change", () => {
      ctx.elements.uxError.hidden = true;
      ctx.elements.uxSubmitButton.disabled = !laneSelect.value;
    });
    boardSelect.addEventListener("change", loadTargetLanes);
    async function loadTargetLanes() {
      ctx.elements.uxError.hidden = true;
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
    }

    async function submitMove() {
      if (!confirmSelection(snapshot)) return;
      const boardId = Number(boardSelect.value);
      const laneId = Number(laneSelect.value);
      if (!boardId || !laneId || laneSelect.disabled) throw new Error(tr("Choose a destination board and lane"));
      boardSelect.disabled = laneSelect.disabled = true;
      try {
        // A rejected request may have left an outdated selection or destination.
        if (retry) await ctx.refreshBoardDetail();
        const destinationChanged = { title: tr("Move failed"), message: tr("The destination changed. Close this dialog and select the destination again.") };
        let target = state.boardDetail;
        if (boardId !== sourceBoardId) {
          try {
            target = await ctx.api(`/api/boards/${boardId}`);
          } catch (error) {
            if (error.status === 404) return destinationChanged;
            throw error;
          }
        }
        if (!confirmMoveSources(snapshot, sourceLanes)) return;
        const board = targetBoards.find(item => item.id === boardId);
        const offered = offeredLanes.find(item => item.id === laneId);
        const lane = target.lanes.find(item => item.id === laneId);
        if (!board || target.board.id !== boardId || target.board.name !== board.name
          || !sameLane(lane, offered)) {
          return destinationChanged;
        }
        try {
          moved = await requestBulkMove(snapshot, boardId, laneId);
        } catch (error) {
          retry = true;
          throw error;
        }
        if (!moved) {
          return {
            title: tr("Move result unknown"),
            message: tr("Reload and check where these tickets are before trying again."),
            detailsLabel: tr("Destination: {board} / {lane}", { board: board.name, lane: lane.name }),
            details: selectedTickets.map(ticket => `${ticket.shortRef} ${ticket.title}`),
          };
        }
      } catch (error) {
        boardSelect.disabled = laneSelect.disabled = false;
        laneSelect.focus({ preventScroll: true });
        throw error;
      }
    }

    await dialogPromise;
    dialogOpen = false;
    if (!moved) return;
    await reportMoved(snapshot);
  }

  function confirmMoveSources(snapshot, sourceLanes) {
    if (!confirmSelection(snapshot)) return false;
    if (!matchedTickets().some(ticket => sourceLanes.has(ticket.id)
      && (ticket.isArchived || sourceLanes.get(ticket.id) !== ticket.laneId))) return true;
    ctx.showToast(tr("Selection or filters changed. Select the tickets again."), "error");
    return false;
  }

  function sameLane(lane, offered) {
    return !!lane && !!offered && lane.id === offered.id && lane.name === offered.name && lane.isCompletionLane === offered.isCompletionLane;
  }

  async function requestBulkMove(snapshot, boardId, laneId) {
    try {
      await ctx.sendJson(`/api/boards/${snapshot.boardId}/tickets/bulk-move`, {
        method: "POST",
        body: { ticketIds: snapshot.ticketIds, boardId, laneId },
      });
      return true;
    } catch (error) {
      if ([400, 404, 409].includes(error.status)) throw error;
      // The transaction may already have committed. Never offer a blind retry.
      await refreshAfterSelection(snapshot).catch(() => {});
      return false;
    }
  }

  async function reportMoved(snapshot) {
    const count = snapshot.ticketIds.length;
    try {
      await refreshAfterSelection(snapshot);
      ctx.showToast(tr(count === 1 ? "{count} ticket moved" : "{count} tickets moved", { count }));
    } catch {
      ctx.showToast(tr("Tickets moved. Reload to refresh the list."), "error");
    }
  }

  async function moveToListLane(context, offered) {
    const { snapshot, tickets } = context;
    const sources = new Map(tickets.map(ticket => [ticket.id, ticket.laneId]));
    if (isWritePending() || !confirmMoveSources(snapshot, sources)) return;
    const lane = state.boardDetail.lanes.find(lane => lane.id === offered.id);
    if (!sameLane(lane, offered) || tickets.every(ticket => ticket.laneId === lane.id)) {
      ctx.showToast(tr("The destination changed. Close this dialog and select the destination again."), "error");
      return;
    }
    await runPendingWrite(snapshot.boardId, tr("Moving tickets…"), async () => {
      try {
        if (await requestBulkMove(snapshot, snapshot.boardId, lane.id)) await reportMoved(snapshot);
        else ctx.showToast(`${tr("Move result unknown")}. ${tr("Reload and check where these tickets are before trying again.")}`, "error");
      } catch (error) {
        ctx.showToast(error.message, "error");
      }
    });
  }

  async function setListTicketPriority({ snapshot, tickets }, priority) {
    if (isWritePending() || !confirmSelection(snapshot) || tickets.every(ticket => ticket.priority === priority)) return;
    const { boardId } = snapshot;
    await runPendingWrite(boardId, tr("Changing priority…"), async () => {
      let result;
      try {
        result = await ctx.sendJson(`/api/boards/${boardId}/tickets/bulk-priority`, {
          method: "POST",
          body: { tickets: tickets.map(({ id, priority }) => ({ id, expectedPriority: priority })), priority },
        });
      } catch (error) {
        if (error.status >= 400 && error.status < 500) {
          if (error.code === "STALE_BULK_PRIORITY" && state.activeBoardId === boardId) {
            await ctx.refreshBoardDetail().catch(() => {});
          }
          ctx.showToast(error.message, "error");
        } else {
          // The write may have committed even if its response did not arrive.
          await refreshAfterSelection(snapshot).catch(() => {});
          ctx.showToast(tr("Priority change result unknown. Reload and check the priorities before trying again."), "error");
        }
        return;
      }
      try {
        await refreshAfterSelection(snapshot);
        const count = result.changedTicketIds.length;
        ctx.showToast(tr(count === 1 ? "Priority changed for {count} ticket" : "Priority changed for {count} tickets", { count }));
      } catch {
        ctx.showToast(tr("Priorities saved. Reload to refresh the list."), "error");
      }
    });
  }

  function contextForTicket(ticketId) {
    if (isWritePending() || !matchedTickets().some(ticket => ticket.id === ticketId)) return null;
    if (["kanban", "flow"].includes(state.viewMode)) return contextForSingleTicket(ticketId);
    if (!selectedIds().includes(ticketId)) {
      setSelection([ticketId]);
      rememberRangeAnchor(ticketId);
      renderSelection();
    }
    return actionContext(selectionSnapshot());
  }

  function contextForSingleTicket(ticketId) {
    if (isWritePending()) return null;
    const snapshot = selectionSnapshot(ticketId);
    return snapshot.ticketIds.length ? actionContext(snapshot) : null;
  }

  function actionContext(snapshot = selectionSnapshot()) {
    const ids = new Set(snapshot.ticketIds);
    const tickets = matchedTickets().filter(ticket => ids.has(ticket.id));
    return {
      snapshot, tickets, canAddToGroup: canAddTicketsToGroup(tickets),
      canRemoveFromGroup: tickets.length > 0 && tickets.every(ticket => !ticket.isArchived && ticket.groupId != null),
      lanes: state.boardDetail.lanes,
      canMoveToAnotherBoard: state.boards.some(board => board.id !== snapshot.boardId),
    };
  }

  async function updateGroup(context = actionContext(), mode = "add") {
    const { snapshot, tickets } = context;
    const adding = mode === "add";
    const eligible = value => adding ? value.canAddToGroup : value.canRemoveFromGroup;
    if (choosingGroup || isWritePending() || document.querySelector("dialog[open]") || !eligible(context)
      || !confirmSelection(snapshot)) return;
    if (snapshot.ticketIds.length > 100) {
      ctx.showToast(tr("Select up to 100 tickets at once."), "error");
      return;
    }
    choosingGroup = true;
    let stored = false;
    const { boardId, ticketIds } = snapshot;
    const sources = new Map(tickets.map(ticket => [ticket.id, ticket.groupId ?? null]));
    const isCurrentAction = () => {
      if (!isCurrentSelection(snapshot)) return false;
      const current = actionContext(snapshot);
      return eligible(current) && current.tickets.length === ticketIds.length
        && current.tickets.every(ticket => sources.get(ticket.id) === (ticket.groupId ?? null));
    };
    try {
      await chooseTicketGroup(ctx, {
        boardId, ticketIds, isCurrentAction, showImpact: true, mode, sources,
        async save(path, body) {
          return runPendingWrite(boardId, tr("Updating Group membership…"), async () => {
            if (adding && snapshot.viewMode === "group") group().retainUngrouped();
            try {
              await ctx.sendJson(path, { method: "PATCH", body });
              stored = true;
            } catch (error) {
              if (error.status >= 400 && error.status < 500) throw error;
              // A failed response does not establish whether the selection was saved.
              if (state.activeBoardId === boardId) await ctx.refreshBoardDetail({ awaitGroupLoad: true }).catch(() => {});
              return {
                title: adding ? tr("Group addition result unknown") : tr("Group membership result unknown"),
                message: tr("Reload and check Group membership before trying again."),
              };
            }
            try {
              await refreshAfterSelection(snapshot);
              ctx.showToast(adding ? tr("Tickets added to Group") : tr("Group membership saved"));
            } catch {
              ctx.showToast(tr("Group membership saved. Reload to refresh the list."), "error");
            }
          });
        },
      });
    } finally {
      choosingGroup = false;
    }
    return stored;
  }

  async function deleteSelectedListTickets() {
    if (isWritePending()) return;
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
      target.checked = selectedIds().includes(ticketId);
      return;
    }
    updateTicketSelection(ticketId, target.checked);
  }

  function updateTicketSelection(ticketId, checked) {
    setSelection(checked
      ? [...new Set([...selectedIds(), ticketId])]
      : selectedIds().filter(id => id !== ticketId));
    rememberRangeAnchor(ticketId);
    renderSelection();
  }

  function rememberRangeAnchor(ticketId) {
    rangeAnchor = { ...selectionSnapshot(), ticketId };
  }

  function selectWithModifiers(ticketId, orderedIds, { range, additive }) {
    const matches = new Set(matchedTickets().map(ticket => ticket.id));
    if (!matches.has(ticketId)) return;
    if (!range) {
      updateTicketSelection(ticketId, !selectedIds().includes(ticketId));
      return;
    }
    const activeIds = orderedIds.filter(id => matches.has(id));
    const end = activeIds.indexOf(ticketId);
    if (end < 0) return;
    const previous = rangeAnchor && isCurrentSelection(rangeAnchor) ? activeIds.indexOf(rangeAnchor.ticketId) : -1;
    const start = previous < 0 ? end : previous;
    const rangeIds = activeIds.slice(Math.min(start, end), Math.max(start, end) + 1);
    setSelection(additive ? [...new Set([...selectedIds(), ...rangeIds])] : rangeIds);
    rememberRangeAnchor(activeIds[start]);
    renderSelection();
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

  function renderMoveFields(targetBoards, selectedBoardId) {
    return `
      <label class="editor-field">
        <span class="editor-field-label">${tr("Board")}</span>
        <select data-bulk-move-board-select>
          ${targetBoards.map((board) => `<option value="${board.id}" ${board.id === selectedBoardId ? "selected" : ""}>${ctx.escapeHtml(board.name)}</option>`).join("")}
        </select>
      </label>
      <label class="editor-field">
        <span class="editor-field-label">${tr("Lane")}</span>
        <select data-bulk-move-lane-select required></select>
      </label>
    `;
  }

  function renderLaneOptions(lanes, selectedLaneId) {
    if (lanes.length === 0) return `<option value="">${tr("No other lanes — choose another board")}</option>`;
    const placeholder = selectedLaneId === null ? `<option value="">${tr("Choose a lane")}</option>` : "";
    return placeholder + lanes
      .map((lane) => `<option value="${lane.id}" ${lane.id === selectedLaneId ? "selected" : ""}>${ctx.escapeHtml(lane.name)}</option>`)
      .join("");
  }

  function getMoveTargetLanes(lanes, boardId, selectedLaneIds) {
    if (boardId === state.activeBoardId && selectedLaneIds.length === 1) {
      return lanes.filter((lane) => lane.id !== selectedLaneIds[0]);
    }
    return lanes;
  }

  return {
    clearSelection() {
      setSelection([]);
      renderSelection();
    },
    actionContext,
    addSelectionToGroup: updateGroup,
    updateGroup,
    selectedIds,
    confirmSelection,
    contextForTicket,
    contextForSingleTicket,
    deleteSelectedListTickets,
    handleListFamilySelection,
    handleListSelectAll,
    handleListTicketSelection,
    isWritePending,
    moveSelectedListTickets,
    moveToListLane,
    selectWithModifiers,
    setListTicketPriority,
    updateSelectedListArchive,
  };
}
