import { t as tr } from "./app-i18n.js";
import { createCompletionSettingsModule } from "./app-completion-settings.js";
import { createInlineTextForm } from "./app-inline-text-form.js";
import { icon } from "./icons.js";
import { createBoardSettingsPopover } from "./app-board-settings-popover.js";
import { setBoardButtonName } from "./app-sidebar-boards.js";

export function createBoardSettingsModule(ctx) {
  const { state, elements } = ctx;
  const completionSettings = createCompletionSettingsModule(ctx, { beforeStart: () => progressSettings.cancel() });
  const progressSettings = createCompletionSettingsModule(ctx, { completion: false, beforeStart: () => completionSettings.cancel() });
  let hintBoardId = null;
  let deletionPreviewPending = false;
  let importPending = false;
  let importUncertain = false;
  const hintSeen = new Set();
  const nameEdits = new Map();
  let mountedNameEdit;
  const settingsPopover = createBoardSettingsPopover(ctx, toggleBoardSettings);

  function currentBoard() {
    const board = state.boardDetail?.board;
    return board?.id === state.activeBoardId ? board : null;
  }

  function renderBoardNameControl() {
    const host = elements.boardRenameInlineHost;
    if (!host) return;
    const board = currentBoard();
    if (mountedNameEdit && mountedNameEdit.boardId !== board?.id && !mountedNameEdit.keepOnDetach) {
      nameEdits.delete(mountedNameEdit.boardId);
    }
    mountedNameEdit = nameEdits.get(board?.id);
    if (!board) {
      host.replaceChildren();
      return;
    }
    if (mountedNameEdit) {
      if (host.firstElementChild !== mountedNameEdit.form) host.replaceChildren(mountedNameEdit.form);
      return;
    }

    elements.boardRenameInlineHost.innerHTML = `
      <div class="sidebar-board-name-display">
        <div class="sidebar-board-name-row">
          <span class="sidebar-board-name-text" title="${ctx.escapeHtml(board.name)}">${ctx.escapeHtml(board.name)}</span>
          <button type="button" class="ghost icon-button" data-board-rename-start title="${tr("Rename board")}" aria-label="${tr("Rename board")}">
            ${icon("pencil")}
          </button>
        </div>
      </div>
    `;
    elements.boardRenameInlineHost.querySelector("[data-board-rename-start]")?.addEventListener("click", startBoardRename);
  }

  function startBoardRename() {
    const board = state.boardDetail?.board;
    if (!board || board.id !== state.activeBoardId || nameEdits.has(board.id)) return;
    const edit = { boardId: board.id, keepOnDetach: false };
    const form = createInlineTextForm({
      className: "sidebar-board-name-form",
      html: `<input id="board-rename-input" data-board-rename-input type="text" value="${ctx.escapeHtml(board.name)}" aria-label="${tr("Board name")}" autocomplete="off" />`,
      inputSelector: "[data-board-rename-input]",
      requiredMessage: tr("Enter a name."),
      nameEdit: true,
      onSubmit: (input) => submitBoardRename(edit, board.name, input.value.trim()),
      onCancel: (reason) => finishBoardRename(edit, reason === "escape"),
    });
    form.dataset.boardRenameForm = "";
    edit.form = form;
    nameEdits.set(board.id, edit);
    renderBoardNameControl();
    requestAnimationFrame(() => {
      if (form.isConnected) form.querySelector("[data-board-rename-input]").select();
    });
  }

  function finishBoardRename(edit, restoreFocus = false) {
    if (nameEdits.get(edit.boardId) !== edit) return;
    nameEdits.delete(edit.boardId);
    if (state.activeBoardId === edit.boardId && edit.form.isConnected) {
      renderBoardNameControl();
      if (restoreFocus) elements.boardRenameInlineHost.querySelector("[data-board-rename-start]")?.focus({ preventScroll: true });
    }
  }

  async function submitBoardRename(edit, originalName, name) {
    const { boardId } = edit;
    if (state.activeBoardId !== boardId || nameEdits.get(boardId) !== edit) return;
    if (name === originalName) {
      finishBoardRename(edit, true);
      return;
    }
    // Keep this exact form available if navigation detaches it before the result.
    edit.keepOnDetach = true;
    await ctx.sendJson(`/api/boards/${boardId}`, {
      method: "PATCH",
      body: { name },
    });
    finishBoardRename(edit, edit.form.contains(document.activeElement));
    // A delayed write response may describe a name that has since been changed.
    // The save has succeeded even if a separate read of the latest name fails.
    void refreshSavedBoardName(boardId);
  }

  function observedBoardNames(boardId) {
    const board = currentBoard();
    return {
      listed: state.boards.find((entry) => entry.id === boardId),
      active: board?.id === boardId ? board : null,
    };
  }

  async function refreshSavedBoardName(boardId) {
    const before = observedBoardNames(boardId);
    let fetched;
    try {
      ({ board: fetched } = await ctx.api(`/api/boards/${boardId}`));
    } catch (error) {
      ctx.showToast(tr("The name was saved, but the display could not be refreshed: {reason}", { reason: error.message }), "error");
    }

    let latest = fetched;
    const after = observedBoardNames(boardId);
    for (const source of ["listed", "active"]) {
      const candidate = after[source];
      if (!candidate) continue;
      // Timestamps can match even if the name changed and changed back. Keep a
      // new board snapshot observed while this read was in flight.
      const observedDuringRead = candidate !== before[source];
      if (!latest || candidate.updatedAt > latest.updatedAt
        || (candidate.updatedAt === latest.updatedAt && (observedDuringRead || !fetched))) {
        latest = candidate;
      }
    }
    if (latest) displayBoardName(boardId, latest);
  }

  function displayBoardName(boardId, { name, updatedAt }) {
    const index = state.boards.findIndex((board) => board.id === boardId);
    if (index !== -1) state.boards[index] = { ...state.boards[index], name, updatedAt };
    const button = elements.boardList.querySelector(`[data-board-id="${boardId}"]`);
    if (button) setBoardButtonName(button, name);
    const board = currentBoard();
    if (board?.id === boardId) {
      state.boardDetail.board = { ...board, name, updatedAt };
      elements.boardTitle.textContent = name;
      elements.boardTitle.title = name;
      const display = elements.boardRenameInlineHost.querySelector(".sidebar-board-name-text");
      if (display) {
        display.textContent = name;
        display.title = name;
      }
    }
  }

  async function deleteBoard() {
    if (!state.boardDetail || deletionPreviewPending) {
      return;
    }
    const boardId = state.activeBoardId;
    let detail, count;
    deletionPreviewPending = true;
    try {
      [detail, count] = await Promise.all([
        ctx.api(`/api/boards/${boardId}`),
        ctx.api(`/api/boards/${boardId}/tickets?limit=1&archived=all`),
      ]);
    } catch (error) {
      ctx.showToast(error.message, "error");
      return;
    } finally {
      deletionPreviewPending = false;
    }
    if (state.activeBoardId !== boardId) return;
    const board = detail.board;
    const nextBoard = state.boards.find((entry) => entry.id !== board.id) ?? null;
    await ctx.openConfirmDialog({
      title: tr("Delete Board"),
      message: tr("Delete board \"{name}\"?", { name: board.name }),
      details: [
        tr("Board \"{name}\"", { name: board.name }),
        tr("Tickets including archived: {count}", { count: count.page.total }),
        tr("Lanes: {count}; tags: {tags}", { count: detail.lanes.length, tags: detail.tags.length }),
        tr("All tickets, comments, tags, and relations in this board"),
        tr("All Groups and board activity history"),
      ],
      warning: tr("This action cannot be undone."),
      submitLabel: tr("Delete"),
      fields: `<label for="confirm-board-name">${ctx.escapeHtml(tr("Type the board name to confirm"))}</label><input id="confirm-board-name" type="text" required autocomplete="off" spellcheck="false" />`,
      onSubmit: async () => {
        if (document.querySelector("#confirm-board-name").value !== board.name) {
          throw new Error(tr("The board name does not match."));
        }
        const current = await ctx.api(`/api/boards/${board.id}`);
        if (state.activeBoardId !== boardId || current.board.name !== board.name) {
          throw new Error(tr("The board changed. Close this dialog and review it again."));
        }
        await ctx.api(`/api/boards/${board.id}`, { method: "DELETE" });
        delete state.filtersByBoardId[String(board.id)];
        delete state.viewModeByBoardId[String(board.id)];
        state.activeBoardId = nextBoard?.id ?? null;
        ctx.restoreBoardViewMode?.(state.activeBoardId);
        ctx.restoreBoardFilters?.(state.activeBoardId);
        ctx.syncBoardUrl();
        try {
          await ctx.refreshBoards();
        } catch (error) {
          // Deletion already succeeded; close confirmation instead of offering it again.
          ctx.showToast(error.message, "error");
        }
      },
    });
  }

  async function exportBoard() {
    if (!state.activeBoardId) {
      return;
    }
    try {
      const payload = await ctx.api(`/api/boards/${state.activeBoardId}/export`);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${payload.board.name.replace(/\s+/g, "-").toLowerCase() || "board"}.json`;
      link.click();
      URL.revokeObjectURL(url);
      ctx.showToast(tr("Download started"));
    } catch (error) {
      const message = error?.status === 413
        ? tr("The board exceeds the export size limit with its images. Use a backup of the database and image files.")
        : tr("Could not export board. Please try again.");
      ctx.showToast(message, "error");
    }
  }

  async function importBoard(event) {
    const input = event.target;
    const file = input.files?.[0];
    input.value = "";
    if (!file || importPending || importUncertain) return;
    const feedback = document.querySelector("#board-import-feedback");
    const announce = (message, error = false) => {
      feedback.setAttribute("role", error ? "alert" : "status");
      feedback.hidden = false;
      feedback.textContent = message;
      if (!feedback.getClientRects().length) ctx.showToast(message, error ? "error" : "info");
    };
    const startingPath = location.pathname;
    const hadFocus = document.activeElement === elements.importBoardButton;
    importPending = true;
    elements.importBoardButton.disabled = true;
    feedback.hidden = true;
    try {
      let payload;
      try {
        payload = JSON.parse(await file.text());
      } catch {
        announce(tr("Could not read this file. Choose a Kanbalone board export in JSON format."), true);
        return;
      }
      let imported;
      try {
        imported = await ctx.api("/api/boards/import", { method: "POST", body: JSON.stringify(payload) });
      } catch (error) {
        if (error.status >= 400 && error.status < 500) {
          announce(tr("This file could not be imported. Choose a valid Kanbalone board export."), true);
        } else {
          importUncertain = true;
          announce(tr("Could not confirm the import. Reload and check the board list before trying again."), true);
        }
        return;
      }
      try {
        await ctx.refreshBoards();
        if (location.pathname === startingPath && !elements.editorDialog.open) {
          window.location.assign(`/boards/${imported.board.id}`);
        } else {
          ctx.showToast(tr("Board imported"), "info", { href: `/boards/${imported.board.id}`, label: tr("Open board") });
        }
      } catch {
        importUncertain = true;
        announce(tr("Board imported. Reload to see it in the board list."), true);
      }
    } finally {
      importPending = false;
      elements.importBoardButton.disabled = importUncertain;
      if (hadFocus && !importUncertain && document.activeElement === document.body) {
        elements.importBoardButton.focus({ preventScroll: true });
      }
    }
  }

  function toggleSidebar() {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    localStorage.setItem("kanbalone:sidebar-collapsed", String(state.sidebarCollapsed));
    syncSidebar();
    (state.sidebarCollapsed ? elements.sidebarReopenButton : elements.sidebarToggleButton).focus({ preventScroll: true });
  }

  function syncSidebar() {
    elements.shell.classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
    elements.sidebar.inert = state.sidebarCollapsed;
    elements.sidebarReopenButton.hidden = !state.sidebarCollapsed;
    elements.sidebarToggleButton.hidden = state.sidebarCollapsed;
    settingsPopover.sync();
  }

  async function onTicketCreated(boardId) {
    const key = `kanbalone:completion-hint:${boardId}`;
    if (state.activeBoardId !== boardId || state.boardDetail?.lanes.some((lane) => lane.isCompletionLane) || hintSeen.has(boardId)) return;
    try { if (localStorage.getItem(key)) return; } catch { /* Storage is optional. */ }
    try {
      const result = await ctx.api(`/api/boards/${boardId}/tickets?archived=all`);
      if (state.activeBoardId !== boardId || result.tickets.length !== 1 || state.boardDetail?.lanes.some((lane) => lane.isCompletionLane)) return;
      hintBoardId = boardId; hintSeen.add(boardId);
      try { localStorage.setItem(key, "shown"); } catch { /* Keep the session flag. */ }
      renderCompletionHint();
    } catch { /* A guidance failure must not turn a successful create into an error. */ }
  }

  function renderCompletionHint() {
    const hint = elements.completionHint;
    if (state.boardDetail?.lanes.some((lane) => lane.isCompletionLane) && hintBoardId === state.activeBoardId) hintBoardId = null;
    hint.hidden = !state.activeBoardId || hintBoardId !== state.activeBoardId;
    if (hint.hidden) return;
    hint.innerHTML = `<div><strong>${tr("Ticket created. No completion lane is configured.")}</strong><p>${tr("Choose which lanes should treat tickets as resolved. You can also set this up later in board settings.")}</p></div><div class="completion-hint-actions"><button type="button" class="primary-action" data-hint-setup>${tr("Set up")}</button><button type="button" class="ghost" data-hint-later>${tr("Later")}</button></div>`;
    hint.querySelector("[data-hint-later]").addEventListener("click", () => { hintBoardId = null; renderCompletionHint(); });
    hint.querySelector("[data-hint-setup]").addEventListener("click", () => {
      hintBoardId = null;
      state.sidebarCollapsed = false; syncSidebar();
      state.boardSettingsExpanded = true; syncBoardSettingsPanel();
      completionSettings.start();
      elements.sidebarLaneSettings.scrollIntoView({ block: "nearest" });
    });
  }

  function toggleBoardSettings() {
    state.boardSettingsExpanded = !state.boardSettingsExpanded;
    if (!state.boardSettingsExpanded) {
      completionSettings.cancel();
      progressSettings.cancel();
    }
    syncBoardSettingsPanel();
    if (state.boardSettingsExpanded) {
      elements.sidebarBoardSection.scrollIntoView({ block: "nearest", inline: "nearest" });
      settingsPopover.focus();
    }
  }

  function syncBoardSettingsPanel() {
    for (const section of elements.sidebarBoardActionsPanel.querySelectorAll("[data-board-setting]")) {
      section.hidden = !state.boardDetail;
    }
    elements.sidebarBoardSection.classList.toggle("expanded", state.boardSettingsExpanded);
    elements.boardSettingsToggleButton.setAttribute("aria-expanded", String(state.boardSettingsExpanded));
    elements.sidebarBoardActionsPanel.toggleAttribute("inert", !state.boardSettingsExpanded);
    elements.sidebarBoardActionsPanel.setAttribute("aria-hidden", String(!state.boardSettingsExpanded));
    renderBoardNameControl();
    completionSettings.render();
    progressSettings.render();
    renderCompletionHint();
    settingsPopover.sync();
  }

  return {
    onTicketCreated,
    deleteBoard,
    exportBoard,
    importBoard,
    toggleSidebar,
    syncSidebar,
    toggleBoardSettings,
    syncBoardSettingsPanel,
    syncSettingsVisibility: settingsPopover.sync,
  };
}
