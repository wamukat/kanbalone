import { t as tr } from "./app-i18n.js";

const DRAG_SCROLL_EDGE = 56;
const DRAG_SCROLL_MAX = 26;
const FIRST_POSITION = { position: 0, beforeTicketId: null, afterTicketId: null };

// Owns gesture lifetime, drop validation, preview/scroll feedback and writes.
// The board supplies current windows and plans; it retains rendering and caches.
export function createKanbanDragController(ctx, {
  laneWindows, plansByList, boardScope, invalidateLaneSnapshot, getKanbanLaneTicketGroups,
}) {
  const { state, elements } = ctx;
  let laneDragPreview = null;
  const pendingWrites = new Map();
  let cardDrag = null;
  let laneDrag = null;
  let deferredRender = false;
  let dragScroll = null;
  let dragScrollFrame = 0;

  function isWriting() {
    return (pendingWrites.get(state.activeBoardId) ?? 0) > 0;
  }

  function beginWrite() {
    const boardId = state.activeBoardId;
    pendingWrites.set(boardId, (pendingWrites.get(boardId) ?? 0) + 1);
    return () => {
      const remaining = (pendingWrites.get(boardId) ?? 1) - 1;
      if (remaining) pendingWrites.set(boardId, remaining);
      else pendingWrites.delete(boardId);
    };
  }

  function beginCardDrag(event) {
    const virtual = laneWindows.size > 0;
    if (!(event.target instanceof Element)) return;
    const card = event.target.closest(".ticket-card");
    const list = card?.closest(".ticket-list");
    if (!list || !elements.laneBoard.contains(list)) return;
    if (card.classList.contains("archived") || isWriting()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!virtual && !elements.laneBoard.querySelector(".lane-collapsed")) return;
    const ticketId = Number(card.dataset.ticketId);
    const sourceLaneId = Number(list.dataset.laneId);
    const tickets = state.boardDetail?.tickets;
    const source = tickets?.find(ticket => ticket.id === ticketId && ticket.laneId === sourceLaneId);
    if (!source) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    invalidateLaneSnapshot();
    cardDrag = { card, list, ticketId, sourceLaneId, sourcePosition: source.position, tickets, scope: boardScope(), virtual };
    laneWindows.get(list)?.pinDrag(ticketId);
  }

  function stopDragScroll() {
    if (dragScrollFrame) cancelAnimationFrame(dragScrollFrame);
    dragScrollFrame = 0;
    dragScroll = null;
  }

  function releaseCardDrag() {
    if (cardDrag) {
      laneWindows.get(cardDrag.list)?.pinDrag(null);
      cardDrag.card.classList.remove("dragging");
    }
    cardDrag = null;
    stopDragScroll();
  }

  async function refreshAfterCancelledDrag() {
    if (!deferredRender || isWriting() || cardDrag || laneDrag || state.viewMode !== "kanban") return;
    deferredRender = false;
    try {
      await ctx.refreshBoardDetail();
    } catch (error) {
      ctx.showToast(error.message, "error");
    }
  }

  function finishCardDrag(event) {
    if (!cardDrag || !(event.target instanceof Element) || event.target.closest(".ticket-card") !== cardDrag.card) return;
    releaseCardDrag();
    clearDropLaneFeedback();
    void refreshAfterCancelledDrag();
  }

  function showDropPosition(list, clientY) {
    clearTicketInsertionFeedback();
    const before = getTicketDropAnchor(list, clientY);
    if (before) before.classList.add("is-ticket-drop-before");
    else [...list.querySelectorAll(":scope > .ticket-card:not(.dragging)")].at(-1)?.classList.add("is-ticket-drop-after");
  }

  function requestDragScroll(list, clientY) {
    const laneWindow = laneWindows.get(list);
    if (!laneWindow || !cardDrag) {
      stopDragScroll();
      return;
    }
    dragScroll = { list, clientY, laneWindow };
    if (!dragScrollFrame) dragScrollFrame = requestAnimationFrame(advanceDragScroll);
  }

  function advanceDragScroll() {
    dragScrollFrame = 0;
    if (!dragScroll?.list.isConnected || !cardDrag) return;
    const { list, clientY, laneWindow } = dragScroll;
    const clip = list.getBoundingClientRect();
    if (clientY < clip.top || clientY > clip.bottom) return;
    const fromTop = clientY - clip.top;
    const fromBottom = clip.bottom - clientY;
    const direction = fromTop < DRAG_SCROLL_EDGE ? -1 : fromBottom < DRAG_SCROLL_EDGE ? 1 : 0;
    if (!direction) return;
    const distance = Math.min(fromTop, fromBottom);
    const amount = Math.max(2, Math.round(DRAG_SCROLL_MAX * (1 - distance / DRAG_SCROLL_EDGE)));
    const before = list.scrollTop;
    list.scrollTop += direction * amount;
    if (list.scrollTop === before) return;
    laneWindow.paint();
    showDropPosition(list, clientY);
    dragScrollFrame = requestAnimationFrame(advanceDragScroll);
  }

  function expandedInactiveIds(list) {
    return [...list.querySelectorAll(".inactive-ticket-summary-list:not([hidden]) > .ticket-card")]
      .map(card => Number(card.dataset.ticketId));
  }

  function logicalDrop(list, beforeCard, movingId, lane) {
    if (lane.isCompletionLane) return FIRST_POSITION;
    const plan = plansByList.get(list);
    if (!plan) return null;
    const ordinaryIds = plan.visibleTickets.map(ticket => ticket.id);
    const inactiveIds = expandedInactiveIds(list);
    const lastRendered = [...list.querySelectorAll(":scope > .ticket-card:not(.dragging)")].at(-1);
    const nextUnrendered = !laneWindows.has(list) && lastRendered
      ? ordinaryIds[ordinaryIds.indexOf(Number(lastRendered.dataset.ticketId)) + 1]
      : undefined;
    const sequence = [...ordinaryIds, ...inactiveIds].filter(id => id !== movingId);
    const next = beforeCard ? Number(beforeCard.dataset.ticketId) : nextUnrendered ?? inactiveIds.find(id => id !== movingId);
    const position = next == null ? sequence.length : sequence.indexOf(next);
    if (position < 0) return null;
    return { position, beforeTicketId: sequence[position] ?? null, afterTicketId: sequence[position - 1] ?? null };
  }

  function isCurrentSource(drag) {
    return drag.scope === boardScope() && drag.card.isConnected && !state.boardNavigationLoading
      && state.boardDetail?.tickets.some(ticket => ticket.id === drag.ticketId
        && ticket.laneId === drag.sourceLaneId && ticket.position === drag.sourcePosition);
  }

  function isCurrentDrop(list, drag, order, lane, front) {
    if (!order || !list.isConnected || !isCurrentSource(drag)) return false;
    if (front || lane.isCompletionLane) return true;
    const current = state.boardDetail.tickets.filter(ticket => ticket.laneId === lane.id).sort((a, b) => a.position - b.position);
    const { visibleTickets, hiddenInactiveTickets } = getKanbanLaneTicketGroups(current);
    const hiddenIds = new Set(hiddenInactiveTickets.map(ticket => ticket.id));
    const visibleIds = [...visibleTickets.map(ticket => ticket.id), ...expandedInactiveIds(list).filter(id => hiddenIds.has(id))];
    const beforeIndex = order.beforeTicketId == null ? visibleIds.length : visibleIds.indexOf(order.beforeTicketId);
    const afterIndex = order.afterTicketId == null ? -1 : visibleIds.indexOf(order.afterTicketId);
    return beforeIndex >= 0 && (order.afterTicketId == null || afterIndex >= 0) && afterIndex < beforeIndex;
  }

  function positionPrecondition(drag, order) {
    if (!order) return null;
    const expected = { expectedSourceLaneId: drag.sourceLaneId, expectedSourcePosition: drag.sourcePosition };
    if (order.beforeTicketId == null || order.afterTicketId == null) return expected;
    const before = drag.tickets.find(ticket => ticket.id === order.beforeTicketId);
    const after = drag.tickets.find(ticket => ticket.id === order.afterTicketId);
    if (!before || !after) return null;
    const comparison = Number(after.isArchived) - Number(before.isArchived) || after.position - before.position || after.id - before.id;
    return { ...expected, expectedAnchorOrder: comparison < 0 ? "after-before" : "before-after" };
  }

  async function refreshRejectedDrop(drag) {
    if (drag.scope !== boardScope()) return;
    deferredRender = true;
    await refreshAfterCancelledDrag();
  }

  async function dropGuardedCard(list, clientY, drag, front) {
    const lane = state.boardDetail?.lanes.find(item => item.id === Number(list.dataset.laneId));
    laneWindows.get(list)?.paint();
    const order = lane && (front ? FIRST_POSITION : logicalDrop(list, getTicketDropAnchor(list, clientY), drag.ticketId, lane));
    const expected = positionPrecondition(drag, order);
    const valid = lane && expected && isCurrentDrop(list, drag, order, lane, front);
    releaseCardDrag();
    clearDropLaneFeedback();
    invalidateLaneSnapshot();
    if (!valid) {
      await refreshRejectedDrop(drag);
      return;
    }
    const endWrite = beginWrite();
    try {
      await persistTicketPosition(drag.card, list, { ...order, ...expected });
    } finally {
      endWrite();
      await refreshAfterCancelledDrag();
    }
  }

  function bindDropZone(list, { front = false } = {}) {
    function markTicketDragTarget(event) {
      const dragging = cardDrag?.card ?? elements.laneBoard.querySelector(".ticket-card.dragging");
      if (!dragging || ((front || laneWindows.size) && !cardDrag)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      setActiveDropLane(list);
      if (front) {
        clearTicketInsertionFeedback();
        stopDragScroll();
        return;
      }
      laneWindows.get(list)?.paint();
      showDropPosition(list, event.clientY);
      requestDragScroll(list, event.clientY);
    }
    list.addEventListener("dragenter", markTicketDragTarget);
    list.addEventListener("dragover", markTicketDragTarget);

    list.addEventListener("drop", async (event) => {
      if (cardDrag && (front || cardDrag.virtual)) {
        event.preventDefault();
        await dropGuardedCard(list, event.clientY, cardDrag, front);
        return;
      }
      const dragging = elements.laneBoard.querySelector(".ticket-card.dragging");
      if (!dragging || front || laneWindows.size) return;
      event.preventDefault();
      const captured = cardDrag;
      if (captured && (!list.isConnected || !isCurrentSource(captured))) {
        releaseCardDrag();
        clearDropLaneFeedback();
        await refreshRejectedDrop(captured);
        return;
      }
      const afterElement = getTicketDropAnchor(list, event.clientY);
      const endControl = list.querySelector(".completion-ticket-summary, .inactive-ticket-summary");
      releaseCardDrag();
      invalidateLaneSnapshot();
      const endWrite = beginWrite();
      try {
        list.insertBefore(dragging, afterElement ?? endControl);
        clearDropLaneFeedback();
        await persistTicketPosition(dragging, list, null, captured);
      } finally {
        endWrite();
        await refreshAfterCancelledDrag();
      }
    });

    list.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && list.contains(event.relatedTarget)) return;
      if (dragScroll?.list === list) {
        // Recycling a card under the pointer can fire dragleave on its list.
        const clip = list.getBoundingClientRect();
        if (event.clientX >= clip.left && event.clientX < clip.right
            && event.clientY >= clip.top && event.clientY < clip.bottom) return;
        stopDragScroll();
      }
      list.closest(".lane")?.classList.remove("is-drag-over");
      clearTicketInsertionFeedback(list);
    });
  }

  function getTicketDropAnchor(list, y) {
    const lane = state.boardDetail?.lanes.find((item) => item.id === Number(list.dataset.laneId));
    return lane?.isCompletionLane
      ? list.querySelector(":scope > .ticket-card:not(.dragging)")
      : getDragAfterElement(list, y);
  }

  function clearTicketInsertionFeedback(container = elements.laneBoard) {
    for (const card of container.querySelectorAll(".is-ticket-drop-before, .is-ticket-drop-after")) {
      card.classList.remove("is-ticket-drop-before", "is-ticket-drop-after");
    }
  }

  function setActiveDropLane(list) {
    elements.laneBoard.classList.add("is-dragging-ticket");
    const activeLane = list.closest(".lane");
    for (const lane of elements.laneBoard.querySelectorAll(".lane.is-drag-over")) {
      if (lane !== activeLane) {
        lane.classList.remove("is-drag-over");
      }
    }
    activeLane?.classList.add("is-drag-over");
  }

  function clearDropLaneFeedback() {
    clearTicketInsertionFeedback();
    elements.laneBoard.classList.remove("is-dragging-ticket");
    for (const lane of elements.laneBoard.querySelectorAll(".lane.is-drag-over")) {
      lane.classList.remove("is-drag-over");
    }
  }

  function bindLaneDrag(handle, laneElement) {
    handle.draggable = true;
    handle.classList.add("lane-draggable");

    handle.addEventListener("dragstart", (event) => {
      if (isWriting()) {
        event.preventDefault();
        return;
      }
      if (laneWindows.size) {
        laneDrag = { scope: boardScope(), initialOrder: currentLaneOrder(), accepted: false };
      }
      invalidateLaneSnapshot();
      state.activeLaneDragId = Number(laneElement.dataset.laneId);
      elements.laneBoard.classList.add("is-dragging-lane");
      laneElement.classList.add("dragging-lane");
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", String(state.activeLaneDragId));
        laneDragPreview = createLaneDragPreview(laneElement);
        const box = laneElement.getBoundingClientRect();
        event.dataTransfer.setDragImage(
          laneDragPreview,
          Math.max(24, event.clientX - box.left),
          Math.max(18, event.clientY - box.top),
        );
      }
    });

    handle.addEventListener("dragend", async () => {
      if (!laneElement.classList.contains("dragging-lane")) {
        return;
      }
      const gesture = laneDrag;
      laneDrag = null;
      laneElement.classList.remove("dragging-lane");
      clearLaneDropFeedback();
      removeLaneDragPreview();
      state.activeLaneDragId = null;
      invalidateLaneSnapshot();
      if (gesture && (!gesture.accepted || gesture.scope !== boardScope() || state.boardNavigationLoading
          || gesture.initialOrder !== currentLaneOrder())) {
        deferredRender = true;
        await refreshAfterCancelledDrag();
        return;
      }
      const endWrite = beginWrite();
      try {
        await persistLaneOrder();
      } finally {
        endWrite();
        await refreshAfterCancelledDrag();
      }
    });
  }

  function currentLaneOrder() {
    return state.boardDetail?.lanes.slice().sort((a, b) => a.position - b.position).map(lane => lane.id).join(",");
  }

  function createLaneDragPreview(laneElement) {
    removeLaneDragPreview();
    const box = laneElement.getBoundingClientRect();
    const height = Math.min(box.height, 420);
    const preview = laneElement.cloneNode(false);
    let fillPreviewList = null;
    for (const child of laneElement.children) {
      if (child.matches(".ticket-list")) {
        const laneWindow = laneWindows.get(child);
        if (laneWindow) {
          const previewList = child.cloneNode(false);
          preview.append(previewList);
          fillPreviewList = () => laneWindow.preview(previewList);
          continue;
        }
        // The preview starts at the top, even when the source lane is scrolled.
        const firstItem = child.firstElementChild;
        const bottom = (firstItem?.getBoundingClientRect().top ?? box.top) + height;
        preview.append(clonePreviewList(child, bottom));
      } else {
        preview.append(child.cloneNode(true));
      }
    }
    preview.classList.remove("dragging-lane", "is-lane-drop-target");
    preview.classList.add("lane-drag-preview");
    preview.style.width = `${box.width}px`;
    preview.style.height = `${height}px`;
    preview.style.position = "fixed";
    preview.style.top = "-1000px";
    preview.style.left = "-1000px";
    preview.style.pointerEvents = "none";
    preview.setAttribute("aria-hidden", "true");
    document.body.append(preview);
    fillPreviewList?.();
    return preview;
  }

  function clonePreviewList(list, bottom) {
    const preview = list.cloneNode(false);
    for (let item = list.firstElementChild; item; item = item.nextElementSibling) {
      const top = item.getBoundingClientRect().top;
      if (top >= bottom) {
        // Keep the omitted items' extent so the preview retains its scrollbar.
        const lastBottom = list.lastElementChild.getBoundingClientRect().bottom;
        const spacer = document.createElement("div");
        spacer.style.height = `${Math.max(0, lastBottom - top)}px`;
        preview.append(spacer);
        break;
      }
      preview.append(clonePreviewItem(item, bottom));
    }
    return preview;
  }

  function clonePreviewItem(item, bottom) {
    if (!item.matches(".inactive-ticket-summary")) return item.cloneNode(true);
    const preview = item.cloneNode(false);
    for (const child of item.children) {
      preview.append(child.matches(".inactive-ticket-summary-list:not([hidden])")
        ? clonePreviewList(child, bottom)
        : child.cloneNode(true));
    }
    return preview;
  }

  function removeLaneDragPreview() {
    laneDragPreview?.remove();
    laneDragPreview = null;
  }

  function handleLaneDragOver(event) {
    if (!elements.laneBoard.classList.contains("is-dragging-lane")) {
      return;
    }
    const dragging =
      state.activeLaneDragId == null
        ? null
        : elements.laneBoard.querySelector(`.lane[data-lane-id="${state.activeLaneDragId}"]`);
    if (!dragging) {
      return;
    }
    if (event.target instanceof Element && event.target.closest(".ticket-list")) {
      return;
    }
    event.preventDefault();
    if (laneDrag && event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const afterElement = getLaneAfterElement(elements.laneBoard, event.clientX);
    setLaneDropTarget(afterElement);
    if (laneDrag && (dragging.nextElementSibling === afterElement || (!afterElement && !dragging.nextElementSibling))) return;
    const list = laneDrag && dragging.querySelector(".ticket-list");
    const scrollTop = list?.scrollTop;
    elements.laneBoard.insertBefore(dragging, afterElement);
    if (list && scrollTop) {
      list.scrollTop = scrollTop;
      laneWindows.get(list)?.paint();
    }
  }

  function setLaneDropTarget(afterElement) {
    for (const lane of elements.laneBoard.querySelectorAll(".lane.is-lane-drop-target")) {
      if (lane !== afterElement) {
        lane.classList.remove("is-lane-drop-target");
      }
    }
    afterElement?.classList.add("is-lane-drop-target");
  }

  function clearLaneDropFeedback() {
    elements.laneBoard.classList.remove("is-dragging-lane");
    for (const lane of elements.laneBoard.querySelectorAll(".lane.is-lane-drop-target")) {
      lane.classList.remove("is-lane-drop-target");
    }
  }

  function getDragAfterElement(container, y) {
    const draggableElements = [...container.querySelectorAll(":scope > .ticket-card:not(.dragging)")];
    return draggableElements.reduce(
      (closest, child) => {
        const box = child.getBoundingClientRect();
        const offset = y - box.top - box.height / 2;
        if (offset < 0 && offset > closest.offset) {
          return { offset, element: child };
        }
        return closest;
      },
      { offset: Number.NEGATIVE_INFINITY, element: null },
    ).element;
  }

  function getLaneAfterElement(container, x) {
    const lanes = [...container.querySelectorAll(".lane:not(.dragging-lane)")];
    return lanes.reduce(
      (closest, lane) => {
        const box = lane.getBoundingClientRect();
        const offset = x - box.left - box.width / 2;
        if (offset < 0 && offset > closest.offset) {
          return { offset, element: lane };
        }
        return closest;
      },
      { offset: Number.NEGATIVE_INFINITY, element: null },
    ).element;
  }

  async function persistTicketPosition(card, list, logicalPosition, captured) {
    if (!state.boardDetail) {
      return;
    }
    const ticketId = Number(card.dataset.ticketId);
    const boardId = state.activeBoardId;
    const isCurrentBoard = () => state.activeBoardId === boardId && !elements.laneBoard.closest(".custom-view-active");
    const laneId = Number(list.dataset.laneId);
    const targetLane = state.boardDetail.lanes.find((lane) => lane.id === laneId);
    const sourceTicket = state.boardDetail.tickets.find((ticket) => ticket.id === ticketId);
    if (targetLane?.isCompletionLane && sourceTicket?.laneId === laneId) {
      if (isCurrentBoard()) await ctx.refreshBoardDetail();
      if (isCurrentBoard()) ctx.showToast(tr("Completion lanes show the most recently completed tickets first."));
      return;
    }
    const cards = logicalPosition ? null : [...list.querySelectorAll(".ticket-card[data-ticket-id]")];
    const position = logicalPosition ? logicalPosition.position : cards.indexOf(card);
    const beforeTicketId = logicalPosition ? logicalPosition.beforeTicketId : Number(cards[position + 1]?.dataset.ticketId) || null;
    const afterTicketId = logicalPosition ? logicalPosition.afterTicketId : Number(cards[position - 1]?.dataset.ticketId) || null;
    // A folded lane makes the gesture retain its source across SSE updates even
    // if the user ultimately drops into an ordinary, non-windowed lane.
    const expected = captured && positionPrecondition(captured, { beforeTicketId, afterTicketId });
    try {
      if (captured && !expected) {
        if (isCurrentBoard()) await ctx.refreshBoardDetail();
        return;
      }
      await ctx.api(`/api/tickets/${ticketId}/position`, {
        method: "PATCH",
        body: JSON.stringify({
          ...logicalPosition,
          ...expected,
          laneId,
          position: targetLane?.isCompletionLane ? 0 : Math.max(0, position),
          beforeTicketId: targetLane?.isCompletionLane ? null : beforeTicketId,
          afterTicketId: targetLane?.isCompletionLane ? null : afterTicketId,
        }),
      });
      if (isCurrentBoard()) await ctx.refreshBoardDetail();
    } catch (error) {
      if (!isCurrentBoard()) return;
      try {
        await ctx.refreshBoardDetail();
      } catch (refreshError) {
        if (isCurrentBoard()) ctx.showToast(refreshError.message, "error");
      }
      if (isCurrentBoard()) ctx.showToast(error.message, "error");
    }
  }

  async function persistLaneOrder() {
    if (!state.boardDetail) {
      return;
    }
    const laneIds = [...elements.laneBoard.querySelectorAll(".lane")].map((lane) => Number(lane.dataset.laneId));
    try {
      await ctx.api(`/api/boards/${state.activeBoardId}/lanes/reorder`, {
        method: "POST",
        body: JSON.stringify({ laneIds }),
      });
      await ctx.refreshBoardDetail();
    } catch (error) {
      await ctx.refreshBoardDetail();
      ctx.showToast(error.message, "error");
    }
  }

  elements.laneBoard.addEventListener("dragstart", beginCardDrag, true);
  elements.laneBoard.addEventListener("dragend", finishCardDrag, true);
  elements.laneBoard.addEventListener("drop", event => {
    if (!laneDrag || (event.target instanceof Element && event.target.closest(".ticket-list"))) return;
    event.preventDefault();
    laneDrag.accepted = true;
  });

  return {
    bindDropZone, bindLaneDrag, handleLaneDragOver,
    get writing() { return isWriting(); },
    deferRender(scope) {
      if (cardDrag?.scope !== scope && laneDrag?.scope !== scope && !isWriting()) return false;
      deferredRender = true;
      return true;
    },
    prepareRender() {
      releaseCardDrag();
      if (laneDrag) {
        laneDrag = null;
        state.activeLaneDragId = null;
        removeLaneDragPreview();
      }
      deferredRender = false;
    },
    cancel() {
      releaseCardDrag();
      laneDrag = null;
      state.activeLaneDragId = null;
      removeLaneDragPreview();
      deferredRender = false;
    },
  };
}
