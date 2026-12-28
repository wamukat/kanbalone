import { t as tr, getLocale } from "./app-i18n.js";
import { readSidebarCollapsed } from "./app-preferences.js";
import { createInlineTextForm } from "./app-inline-text-form.js";
import { splitGraphemes } from "./app-tags.js";

export function syncBoardNames(boardList, boards) {
  const labels = new Map();
  const counts = new Map();
  for (const { id, name } of boards) {
    const parts = name.length > 8 ? splitGraphemes(name) : null;
    const suffix = parts && parts.length > 8 ? parts.slice(-4).join("") : "";
    labels.set(id, { name, suffix });
    counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
  }
  let title = "Kanbalone";
  for (const button of boardList.querySelectorAll(".board-button")) {
    const label = labels.get(Number(button.dataset.boardId));
    if (!label) continue;
    const { name, suffix } = label;
    button.title = name;
    button.setAttribute("aria-label", name);
    if (button.getAttribute("aria-current") === "page") title = `${name} — Kanbalone`;
    // Shared endings add no information. Leave the full width for the start.
    if (suffix && counts.get(suffix) === 1) {
      const prefix = document.createElement("span");
      prefix.textContent = name.slice(0, -suffix.length);
      button.replaceChildren(prefix, suffix);
    } else {
      button.textContent = name;
    }
  }
  if (document.title !== title && !document.querySelector("#activity-panel:not([hidden])")) document.title = title;
}

export function createSidebarBoardsModule(ctx, options) {
  const { state, elements } = ctx;

  function renderBoards() {
    const hasBoards = state.boards.length > 0;
    if (!hasBoards && state.sidebarCollapsed) {
      state.sidebarCollapsed = false;
      options.syncSidebar();
    }
    if (hasBoards && !state.isCreatingBoard && elements.shell.classList.contains("no-boards")) {
      state.sidebarCollapsed = readSidebarCollapsed();
      options.syncSidebar();
    }
    elements.shell.classList.toggle("no-boards", !hasBoards);
    // Keep the live input (including selection and IME state) and focused buttons mounted.
    const list = elements.boardList;
    const buttons = new Map([...list.querySelectorAll(".board-button")].map(button => [Number(button.dataset.boardId), button]));
    const activeId = elements.shell.classList.contains("custom-view-active") ? null : state.activeBoardId;
    for (const [index, board] of state.boards.entries()) {
      const button = buttons.get(board.id) ?? createBoardButton(board.id);
      buttons.delete(board.id);
      if (board.id === activeId) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
      const next = list.children[index] ?? null;
      if (next !== button) {
        if (button.isConnected && list.moveBefore) list.moveBefore(button, next);
        else list.insertBefore(button, next);
      }
    }
    for (const button of buttons.values()) button.remove();
    syncBoardNames(elements.boardList, state.boards);
    const row = list.querySelector(".board-create-row");
    if (!state.isCreatingBoard) row?.remove();
    else if (!row) list.append(createBoardInputRow());
    elements.newBoardButton.hidden = state.isCreatingBoard;
    for (const button of elements.shell.querySelectorAll("[data-create-first-board]")) {
      button.hidden = state.isCreatingBoard;
    }
  }

  function createBoardButton(id) {
    const button = document.createElement("button");
    button.className = "board-button";
    button.draggable = true;
    button.dataset.boardId = String(id);
    button.addEventListener("click", async () => {
      cancelBoardCreate();
      options.cancelLaneCreate();
      await ctx.selectBoard(id);
    });
    bindBoardDrag(button);
    return button;
  }

  function createBoardInputRow() {
    return createInlineTextForm({
      className: "board-create-row",
      html: `<input type="text" data-board-create-input aria-label="${tr("Board name")}" aria-describedby="board-create-hint" placeholder="${tr("Board name")}" autocomplete="off" />
        <span id="board-create-hint" class="muted">${tr("Enter to create")}</span>`,
      inputSelector: "[data-board-create-input]",
      requiredMessage: tr("Enter a name."),
      onSubmit: input => ctx.boardAdditions.localChange(() => submitBoardCreate(input)),
      onCancel: cancelBoardCreate,
    });
  }

  function bindBoardDrag(button) {
    button.addEventListener("dragstart", (event) => {
      state.activeBoardDragId = Number(button.dataset.boardId);
      button.classList.add("dragging-board");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", button.dataset.boardId);
    });
    button.addEventListener("dragend", async () => {
      if (state.activeBoardDragId == null) {
        return;
      }
      button.classList.remove("dragging-board");
      state.activeBoardDragId = null;
      await ctx.boardAdditions.localChange(persistBoardOrder);
    });
  }

  async function persistBoardOrder() {
    const boardIds = [...elements.boardList.querySelectorAll(".board-button")].map((button) => Number(button.dataset.boardId));
    if (boardIds.length !== state.boards.length || boardIds.every((boardId, index) => boardId === state.boards[index]?.id)) {
      return;
    }
    try {
      const data = await ctx.sendJson("/api/boards/reorder", {
        method: "POST",
        body: { boardIds },
      });
      state.boards = data.boards;
      renderBoards();
    } catch (error) {
      await ctx.refreshBoards();
      ctx.showToast(error.message, "error");
    }
  }

  let createTrigger = null;
  function createBoard(trigger = elements.newBoardButton) {
    createTrigger = trigger;
    state.isCreatingBoard = true;
    renderBoards();
    elements.boardList.querySelector("[data-board-create-input]")?.focus({ preventScroll: true });
  }

  async function submitBoardCreate(input) {
    const name = input?.value.trim() ?? "";
    if (!name) {
      cancelBoardCreate();
      return;
    }
    const created = await ctx.sendJson("/api/boards", {
      method: "POST",
      body: { name, defaultLaneLanguage: getLocale() },
    });
    ctx.saveBoardFilters?.();
    ctx.saveBoardViewMode?.();
    createTrigger = null;
    state.isCreatingBoard = false;
    state.activeBoardId = created.board.id;
    ctx.restoreBoardViewMode?.(created.board.id);
    ctx.restoreBoardFilters?.(created.board.id);
    await ctx.refreshBoards();
    ctx.syncBoardUrl();
  }

  function cancelBoardCreate() {
    if (!state.isCreatingBoard) {
      return;
    }
    const hadFocus = document.activeElement?.matches("[data-board-create-input]");
    state.isCreatingBoard = false;
    renderBoards();
    if (hadFocus) {
      const target = createTrigger?.getClientRects().length ? createTrigger : elements.newBoardButton;
      target.focus({ preventScroll: true });
    }
    createTrigger = null;
  }

  function handleBoardListDragOver(event) {
    const dragging =
      state.activeBoardDragId == null
        ? null
        : elements.boardList.querySelector(`.board-button[data-board-id="${state.activeBoardDragId}"]`);
    if (!dragging) {
      return;
    }
    event.preventDefault();
    const afterElement = getBoardAfterElement(elements.boardList, event.clientY);
    if (!afterElement) {
      elements.boardList.append(dragging);
      return;
    }
    elements.boardList.insertBefore(dragging, afterElement);
  }

  function getBoardAfterElement(container, y) {
    const boardButtons = [...container.querySelectorAll(".board-button:not(.dragging-board)")];
    return boardButtons.reduce(
      (closest, button) => {
        const box = button.getBoundingClientRect();
        const offset = y - box.top - box.height / 2;
        if (offset < 0 && offset > closest.offset) {
          return { offset, element: button };
        }
        return closest;
      },
      { offset: Number.NEGATIVE_INFINITY, element: null },
    ).element;
  }

  return { renderBoards, createBoard, handleBoardListDragOver };
}
