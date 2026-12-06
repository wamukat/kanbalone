import { createArchiveRecovery } from "./app-archive-recovery.js";
import { requestTicketRestore } from "./app-ticket-restore.js";
import { t } from "./app-i18n.js";
import { chooseGroupResolution } from "./app-group-conflict.js";
import { icon } from "./icons.js";

export function createTicketActionsModule(ctx, options) {
  const { state, elements } = ctx;
  let saveStateTimer = null;
  let archiveRecovery;

  function clearSaveState() {
    if (saveStateTimer) {
      window.clearTimeout(saveStateTimer);
      saveStateTimer = null;
    }
    elements.editorSaveState.hidden = true;
    elements.editorSaveState.textContent = "";
    elements.editorSaveState.dataset.kind = "";
  }

  function setSaveState(kind, message) {
    if (saveStateTimer) {
      window.clearTimeout(saveStateTimer);
      saveStateTimer = null;
    }
    elements.editorSaveState.hidden = false;
    elements.editorSaveState.dataset.kind = kind;
    elements.editorSaveState.textContent = message;
    if (kind === "saved") {
      saveStateTimer = window.setTimeout(() => {
        if (elements.editorSaveState.dataset.kind === "saved") {
          clearSaveState();
        }
      }, 1400);
    }
  }

  async function saveTicket(event) {
    event.preventDefault();
    if (!state.activeBoardId || state.editorSaving || !options.canSaveBody()) {
      return;
    }
    const tagIds = [...state.editorTagIds];
    const originalTags = state.editorOriginalTags;
    const ticketBoardId = state.dialogTicket?.boardId;
    const hasForeignTags = originalTags.some(tag => tag.boardId !== ticketBoardId);
    const preserveForeignTags = hasForeignTags && !state.editorRemoveForeignTags;
    if (preserveForeignTags) {
      const originalIds = new Set(originalTags.filter(tag => tag.boardId === ticketBoardId).map(tag => tag.id));
      if (state.editorTagDraftNames.length || tagIds.length !== originalIds.size || tagIds.some(id => !originalIds.has(id))) {
        ctx.showToast(t("To change tags, choose to remove the tags from other boards first."), "error");
        elements.ticketTagRepairButton.focus();
        return;
      }
    }
    const blockerIds = [...state.editorBlockerIds];
    const relatedIds = [...state.editorRelatedIds];
    const nextParentTicketId = elements.ticketParent.value ? Number(elements.ticketParent.value) : null;
    const payload = {
      title: state.editingTicketId && state.dialogTicket?.remote ? undefined : elements.ticketTitle.value.trim(),
      laneId: Number(elements.ticketLane.value),
      parentTicketId: nextParentTicketId,
      priority: Number(elements.ticketPriority.value || 0),
      bodyMarkdown: elements.ticketBody.value,
      ...(!preserveForeignTags ? { tagIds } : {}),
      ...(state.editorTagDraftNames.length ? { newTagNames: [...state.editorTagDraftNames] } : {}),
      blockerIds,
      relatedIds,
    };
    const endpoint = state.editingTicketId
      ? `/api/tickets/${state.editingTicketId}`
      : `/api/boards/${state.activeBoardId}/tickets`;
    const method = state.editingTicketId ? "PATCH" : "POST";
    const editingTicketId = state.editingTicketId;
    const editorETag = state.editorETag;
    let scope = options.captureDialogScope();
    const creationGroup = state.editorCreateGroup;
    if (editingTicketId) {
      const pausedChildren = new Set(state.dialogTicket?.children.filter(child => child.isArchived).map(child => child.id) ?? []);
      const currentParent = state.dialogTicket?.parent;
      const hasActiveParent = nextParentTicketId != null && !(currentParent?.id === nextParentTicketId && currentParent?.isArchived);
      payload.childTicketIds = state.editorChildIds.filter(id => !hasActiveParent || pausedChildren.has(id));
      payload.expectedSelectedParents = payload.childTicketIds.filter(id => !state.editorOriginalChildIds.includes(id)).map(id => ({ ticketId: id, parentTicketId: state.editorSelectedParents?.[id] ?? null }));
    } else if (creationGroup) {
      payload.groupId = creationGroup.id;
    }
    if (state.dialogTicket?.isArchived) {
      delete payload.laneId;
      delete payload.parentTicketId;
      delete payload.childTicketIds;
      delete payload.expectedSelectedParents;
      delete payload.blockerIds;
      delete payload.relatedIds;
    }
    state.editorSaving = true;
    const wasInert = elements.editorForm.inert;
    elements.editorForm.inert = true;
    let savedTicket = null;
    let resumeBoardUpdates;
    try {
      setSaveState("saving", t("Saving..."));
      const write = () => ctx.api(endpoint, {
        method,
        headers: editorETag ? { "If-Match": editorETag } : undefined,
        body: JSON.stringify(payload),
      });
      try {
        savedTicket = await write();
      } catch (error) {
        if (error.code !== "GROUP_CONFLICT") throw error;
        if (!scope()) return null;
        const resolution = await chooseGroupResolution(ctx, error.details);
        if (!scope()) return null;
        if (resolution === null) { clearSaveState(); return null; }
        payload.groupResolution = resolution;
        payload.expectedToken = error.details.expectedToken;
        savedTicket = await write();
      }
      if (editingTicketId) {
        if (!scope()) return savedTicket;
        await options.refreshDialogTicket(editingTicketId, savedTicket);
        if (!scope()) return savedTicket;
        options.setDialogMode("view");
        scope = options.captureDialogScope();
        setSaveState("saved", t("Saved"));
      } else {
        resumeBoardUpdates = ctx.deferBoardUpdatesDuringCreationRefresh(savedTicket.boardId);
        options.closeEditor();
        ctx.showToast(t("Ticket created"));
      }
      await ctx.refreshBoardDetail({ awaitGroupLoad: !editingTicketId });
      if (!editingTicketId && creationGroup && savedTicket.groupId != null && savedTicket.groupId !== creationGroup.id) await ctx.openGroup?.(savedTicket.groupId);
      if (!editingTicketId) await ctx.onTicketCreated?.(savedTicket.boardId, savedTicket);
      return savedTicket;
    } catch (error) {
      if (editingTicketId && !scope()) return savedTicket;
      if (savedTicket) {
        if (elements.editorDialog.open && state.dialogMode === "edit") options.closeEditor();
        ctx.showToast(t("Ticket saved, but the view could not refresh. Reload to continue."), "error");
        return savedTicket;
      }
      setSaveState("error", t("Save failed"));
      ctx.showToast(error.message, "error");
      return null;
    } finally {
      elements.editorForm.inert = wasInert;
      state.editorSaving = false;
      resumeBoardUpdates?.();
      if (!editingTicketId || scope()) options.restoreActionFocus?.(elements.editorForm.querySelector("button[type=submit]"));
    }
  }

  async function toggleTicketArchive() {
    if (!state.editingTicketId || state.editorSaving || !state.dialogTicket) return;
    const ticketId = state.editingTicketId;
    const scope = options.captureDialogScope();
    const intendedArchive = !state.dialogTicket.isArchived;
    const expectedArchiveVersion = state.dialogTicket.archiveVersion;
    const boardId = state.dialogTicket.boardId;
    if (!await options.confirmDiscardChanges() || !scope() || state.editorSaving) return;
    state.editorSaving = true;
    const wasInert = elements.editorForm.inert;
    elements.editorForm.inert = true;
    const release = ctx.deferBoardUpdatesDuringCreationRefresh?.(boardId);
    let saved = false;
    let savedTicket;
    try {
      setSaveState("saving", intendedArchive ? t("Archiving...") : t("Restoring..."));
      const url = `/api/tickets/${ticketId}/archive`;
      const request = {
        method: "PATCH", body: { isArchived: intendedArchive, expectedArchiveVersion, expectedBoardId: boardId },
      };
      savedTicket = intendedArchive ? await ctx.sendJson(url, request) : await requestTicketRestore(ctx, url, {
        ...request, isCurrent: scope, onSaving: saving => saving ? setSaveState("saving", t("Restoring...")) : clearSaveState(),
      });
      if (!savedTicket) { clearSaveState(); return; }
      saved = true;
      if (intendedArchive) {
        archiveRecovery ??= (options.createArchiveRecovery ?? createArchiveRecovery)(ctx, {
          review: options.reviewTicket, refresh: options.refreshRecoveredTicket, reconcile: options.reconcileRecoveredTicket,
        });
        archiveRecovery.offer(savedTicket);
      }
      if (!scope()) return;
      await ctx.refreshBoardDetail();
      if (!scope()) return;
      if (intendedArchive && (ctx.isCustomView?.() || !state.filters.includeArchived)) {
        options.closeEditor();
        return;
      }
      await options.refreshDialogTicket(ticketId);
      if (!scope()) return;
      options.setDialogMode("view");
      setSaveState("saved", intendedArchive ? t("Archived") : t("Restored"));
    } catch (error) {
      if (!scope()) return;
      if (saved) {
        options.closeEditor();
        ctx.showToast(t(intendedArchive
          ? "Ticket archived, but the view could not refresh. Reload to continue."
          : "Ticket restored, but the view could not refresh. Reload to continue."), "error");
      } else {
        setSaveState("error", t("Save failed"));
        ctx.showToast(error.message, "error");
      }
    } finally {
      elements.editorForm.inert = wasInert;
      state.editorSaving = false;
      options.restoreActionFocus?.(elements.archiveTicketButton);
      release?.();
    }
  }

  async function deleteTicket() {
    if (!state.editingTicketId) {
      return;
    }
    const ticketId = state.editingTicketId;
    const ticketTitle = state.dialogTicket?.title ?? `#${ticketId}`;
    await ctx.confirmAndRun({
      title: t("Delete Ticket"),
      message: t('Delete ticket "{title}"?', { title: ticketTitle }),
      details: [
        t("Ticket #{id}", { id: ticketId }),
        t("Comments and relations on this ticket"),
        t("The ticket will disappear from Kanban and List views"),
      ],
      warning: t("This action cannot be undone."),
      submitLabel: t("Delete"),
      run: async () => {
        await ctx.api(`/api/tickets/${ticketId}`, { method: "DELETE" });
        options.closeEditor();
        await ctx.refreshBoardDetail();
      },
    });
  }

  async function moveTicketToBoard() {
    if (!state.editingTicketId || !state.dialogTicket || state.editorSaving) return;
    const ticketId = state.editingTicketId;
    const { boardId: sourceBoardId, laneId: sourceLaneId, boardName: sourceBoardName } = state.dialogTicket;
    const sourceBoard = state.boards.find(board => board.id === sourceBoardId) ?? { id: sourceBoardId, name: sourceBoardName };
    const sourceLane = state.boardDetail?.lanes.find(lane => lane.id === sourceLaneId) ?? { id: sourceLaneId, name: `#${sourceLaneId}` };
    const isCurrentEditor = options.captureDialogScope();
    if (!isCurrentEditor()) return;
    const targetBoards = state.boards.filter(board => board.id !== sourceBoardId);
    if (!targetBoards.length) {
      ctx.showToast(t("Create another board before moving tickets"), "error");
      return;
    }
    if (!await options.confirmDiscardChanges() || !isCurrentEditor() || state.editorSaving || elements.uxDialog.open) return;

    const wasInert = elements.editorForm.inert;
    let moving = false;
    let moved = null;
    let laneRequest = null;
    let loadedBoardId = null;
    let loadedLanes = [];
    let dialogOpen = true;
    const dialogPromise = ctx.openFormDialog({
      title: t("Move to another board"),
      fields: renderMoveFields(sourceBoard, sourceLane, targetBoards),
      submitLabel: t("Move"),
      onSubmit: async () => {
        if (!canMove()) return false;
        const boardId = Number(boardSelect.value);
        const laneId = Number(laneSelect.value);
        moving = state.editorSaving = true;
        elements.editorForm.inert = true;
        boardSelect.disabled = laneSelect.disabled = true;
        setSaveState("saving", t("Moving..."));
        try {
          moved = await ctx.sendJson(`/api/tickets/${ticketId}/move`, { method: "POST", body: { boardId, laneId } });
        } catch (error) {
          moving = state.editorSaving = false;
          elements.editorForm.inert = wasInert;
          boardSelect.disabled = laneSelect.disabled = false;
          setSaveState("error", t("Move failed"));
          throw error;
        }
      },
    });
    const boardSelect = elements.uxFields.querySelector("[data-move-board]");
    const laneSelect = elements.uxFields.querySelector("[data-move-lane]");
    const hint = elements.uxFields.querySelector("[data-move-hint]");
    const activePicker = () => dialogOpen && elements.uxDialog.open && isCurrentEditor();
    const canMove = () => activePicker() && !state.editorSaving && !laneSelect.disabled
      && Number(boardSelect.value) === loadedBoardId && loadedLanes.some(lane => lane.id === Number(laneSelect.value));
    const setHint = (message) => { hint.textContent = message; };
    const updateSubmit = () => { elements.uxSubmitButton.disabled = !canMove(); };
    updateSubmit();
    boardSelect.focus({ preventScroll: true });

    boardSelect.addEventListener("change", async () => {
      if (!activePicker() || moving) return;
      laneRequest?.abort();
      loadedBoardId = null;
      loadedLanes = [];
      laneSelect.disabled = true;
      elements.uxError.hidden = true;
      updateSubmit();
      const boardId = Number(boardSelect.value);
      if (boardId === sourceBoardId) {
        laneSelect.innerHTML = renderLaneOptions([sourceLane], sourceLaneId);
        setHint(t("Choose another board."));
        return;
      }

      const controller = new AbortController();
      laneRequest = controller;
      const isCurrentRequest = () => activePicker() && !controller.signal.aborted && Number(boardSelect.value) === boardId;
      laneSelect.innerHTML = renderMovePlaceholder(t("Loading lanes..."));
      setHint(t("Loading lanes..."));
      try {
        const destination = await ctx.api(`/api/boards/${boardId}`, { signal: controller.signal });
        if (!isCurrentRequest()) return;
        loadedBoardId = boardId;
        loadedLanes = destination.lanes;
        const hintText = loadedLanes.length ? t("Choose a destination lane.") : t("No lanes — choose another board");
        laneSelect.innerHTML = renderMovePlaceholder(hintText) + (loadedLanes.length ? renderLaneOptions(loadedLanes) : "");
        laneSelect.disabled = !loadedLanes.length;
        setHint(hintText);
      } catch {
        if (!isCurrentRequest()) return;
        laneSelect.innerHTML = renderMovePlaceholder(t("Could not load lanes"));
        setHint(t("Could not load lanes"));
      }
    });
    laneSelect.addEventListener("change", () => {
      if (!activePicker() || moving) return;
      elements.uxError.hidden = true;
      setHint(canMove() ? "" : t("Choose a destination lane."));
      updateSubmit();
    });

    await dialogPromise;
    dialogOpen = false;
    laneRequest?.abort();
    try {
      if (!moved || !isCurrentEditor()) return;
      state.activeBoardId = moved.boardId;
      const isDestinationEditor = options.captureDialogScope();
      await ctx.refreshBoardDetail();
      if (!isDestinationEditor()) return;
      elements.ticketLane.innerHTML = renderLaneOptions(state.boardDetail.lanes, moved.laneId);
      await options.refreshDialogTicket(moved.id);
      if (!isDestinationEditor()) return;
      ctx.syncTicketUrl(moved.id);
      setSaveState("saved", t("Moved"));
      ctx.showToast(t("Ticket moved"));
    } catch {
      if (state.editingTicketId === ticketId) options.closeEditor();
      ctx.showToast(t("Ticket moved, but the view could not refresh. Reload to continue."), "error");
    } finally {
      if (moving) {
        elements.editorForm.inert = wasInert;
        state.editorSaving = false;
      }
      options.restoreActionFocus?.(elements.moveTicketButton);
    }
  }

  function renderMoveFields(currentBoard, currentLane, targetBoards) {
    return `
      <dl class="ticket-move-origin">
        <dt>${t("Move from")}</dt>
        <dd data-move-source><span>${ctx.escapeHtml(currentBoard.name)}</span>${icon("chevron-right")}<span>${ctx.escapeHtml(currentLane.name)}</span></dd>
      </dl>
      <fieldset class="ticket-move-destination">
        <legend>${t("Move to")}</legend>
        <div class="ticket-move-fields">
          <label class="editor-field">
            <span class="editor-field-label">${t("Board")}</span>
            <select data-move-board aria-describedby="ticket-move-hint">
              <option value="${currentBoard.id}" selected>${ctx.escapeHtml(currentBoard.name)}</option>
              ${targetBoards.map(board => `<option value="${board.id}">${ctx.escapeHtml(board.name)}</option>`).join("")}
            </select>
          </label>
          <label class="editor-field">
            <span class="editor-field-label">${t("Lane")}</span>
            <select data-move-lane aria-describedby="ticket-move-hint" disabled>${renderLaneOptions([currentLane], currentLane.id)}</select>
          </label>
        </div>
      </fieldset>
      <p id="ticket-move-hint" data-move-hint class="muted" role="status">${t("Choose another board.")}</p>
      <p class="muted ticket-move-impact">${t("Tags with matching names on the destination board are kept. Group membership and links to parents, children, blockers, and related tickets are cleared.")}</p>
    `;
  }

  function renderMovePlaceholder(message) {
    return `<option value="" selected>${ctx.escapeHtml(message)}</option>`;
  }

  function renderLaneOptions(lanes, selectedLaneId) {
    if (lanes.length === 0) return `<option value="">${t("No lanes — choose another board")}</option>`;
    return lanes
      .map((lane) => `<option value="${lane.id}" ${lane.id === selectedLaneId ? "selected" : ""}>${ctx.escapeHtml(lane.name)}</option>`)
      .join("");
  }

  return {
    clearSaveState,
    deleteTicket,
    moveTicketToBoard,
    saveTicket,
    setSaveState,
    toggleTicketArchive,
  };
}
