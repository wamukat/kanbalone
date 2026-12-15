import { t as tr, getLocale } from "./app-i18n.js";
import { readSidebarCollapsed } from "./app-preferences.js";
import { createInlineTextForm } from "./app-inline-text-form.js";
import { splitGraphemes } from "./app-tags.js";

export function setBoardButtonName(button, name) {
  button.title = name;
  button.setAttribute("aria-label", name);
  const parts = name.length > 8 ? splitGraphemes(name) : null;
  if (!parts || parts.length <= 8) {
    button.textContent = name;
  } else {
    // Let CSS truncate only the prefix, keeping the distinguishing suffix visible.
    const prefix = document.createElement("span");
    prefix.textContent = parts.slice(0, -4).join("");
    button.replaceChildren(prefix, parts.slice(-4).join(""));
  }
  if (button.getAttribute("aria-current") === "page") {
    const title = `${name} — Kanbalone`;
    if (document.title !== title) document.title = title;
  }
}

export function createSidebarBoardsModule(ctx, options) {
  const { state, elements } = ctx;

  function renderBoards() {
    const hasBoards = state.boards.length > 0;
    if (!hasBoards && state.sidebarCollapsed) {
      state.sidebarCollapsed = false;
      options.syncSidebar();
    }
    if (hasBoards && elements.shell.classList.contains("no-boards")) {
      state.sidebarCollapsed = readSidebarCollapsed();
      options.syncSidebar();
    }
    elements.shell.classList.toggle("no-boards", !hasBoards);
    elements.boardList.innerHTML = "";
    const activeId = elements.shell.classList.contains("custom-view-active") ? null : state.activeBoardId;
    if (!state.boards.some(board => board.id === activeId)) document.title = "Kanbalone";
    for (const board of state.boards) {
      const button = document.createElement("button");
      const active = board.id === activeId;
      button.className = "board-button";
      if (active) button.setAttribute("aria-current", "page");
      button.draggable = true;
      button.dataset.boardId = String(board.id);
      setBoardButtonName(button, board.name);
      button.addEventListener("click", async () => {
        cancelBoardCreate();
        options.cancelLaneCreate();
        await ctx.selectBoard(board.id);
      });
      bindBoardDrag(button);
      elements.boardList.append(button);
    }
    if (state.isCreatingBoard) {
      elements.boardList.append(createBoardInputRow());
    }
    elements.newBoardButton.hidden = state.isCreatingBoard;
    const shouldGuideBoardCreate = !hasBoards && !state.isCreatingBoard;
    elements.newBoardButton.classList.toggle("is-empty-target", shouldGuideBoardCreate);
    elements.newBoardButton.title = shouldGuideBoardCreate ? tr("Create your first board") : tr("New board");
    elements.newBoardButton.setAttribute(
      "aria-label",
      shouldGuideBoardCreate ? tr("Create your first board") : tr("New board"),
    );
  }

  function createBoardInputRow() {
    return createInlineTextForm({
      className: "board-create-row",
      html: `<input type="text" data-board-create-input aria-label="${tr("Board name")}" placeholder="${tr("Board name")}" autocomplete="off" />`,
      inputSelector: "[data-board-create-input]",
    requiredMessage: tr("Enter a name."),
      onSubmit: submitBoardCreate,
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
      await persistBoardOrder();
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

  async function createBoard() {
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
    if (hadFocus) elements.newBoardButton.focus({ preventScroll: true });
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
