import { t as tr } from "./app-i18n.js";
import { createInlineTextForm } from "./app-inline-text-form.js";
import { icon } from "./icons.js";
import { createTicketIcon, createTicketLabel } from "./app-board-actions.js";

export function createKanbanLane(ctx, lane, count, handlers) {
  const laneElement = document.createElement("section");
  laneElement.className = "lane";
  laneElement.dataset.laneId = String(lane.id);

  if (handlers.collapsed) {
    laneElement.classList.add("lane-collapsed");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lane-collapsed-button";
    button.dataset.laneToggle = "expand";
    button.dataset.laneId = String(lane.id);
    const ticketCount = tr(count === 1 ? "1 ticket" : "{count} tickets", { count });
    button.title = tr("Expand lane {name} ({count})", { name: lane.name, count: ticketCount });
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-expanded", "false");
    button.innerHTML = `${icon("maximize-2")}<span class="lane-collapsed-caption"><span class="lane-title">${ctx.escapeHtml(lane.name)}</span><span class="lane-count">${count}</span>${lane.isCompletionLane ? icon("check") : ""}</span>`;
    button.addEventListener("click", event => handlers.toggleLane(lane, true, event.detail === 0 && document.activeElement === button));
    handlers.bindDropZone(button, { front: true });
    laneElement.append(button);
    return { laneElement, list: null };
  }

  const header = document.createElement("div");
  header.className = "lane-header";
  header.innerHTML = `
    <div class="lane-title-row">
      <h3 class="lane-title" data-action="drag-lane" title="${tr("Drag to reorder")}">${ctx.escapeHtml(lane.name)}</h3>
      <span class="lane-count">${count}</span>
      ${lane.isCompletionLane ? `<span title="${tr("Tickets in this lane are resolved")}" aria-label="${tr("Completion lane")}">${icon("check")}</span>` : ""}
    </div>
    <div class="lane-actions">
      <button type="button" class="icon-button action-menu-toggle" data-action="toggle-lane-actions" title="${tr("Lane actions")}" aria-label="${tr("Lane actions")}" aria-expanded="false">${icon("ellipsis")}</button>
      <span class="inline-action-menu" hidden>
        <button type="button" class="icon-button" data-action="rename-lane" title="${tr("Rename lane")}" aria-label="${tr("Rename lane")}">${icon("pencil")}</button>
        <button type="button" class="icon-button danger" data-action="delete-lane" title="${tr("Delete lane")}" aria-label="${tr("Delete lane")}">${icon("trash-2")}</button>
      </span>
      <button type="button" class="icon-button lane-collapse-button" data-lane-toggle="collapse" aria-expanded="true" title="${ctx.escapeHtml(tr("Collapse lane {name}", { name: lane.name }))}" aria-label="${ctx.escapeHtml(tr("Collapse lane {name}", { name: lane.name }))}">${icon("minimize-2")}</button>
    </div>
  `;

  const list = document.createElement("div");
  list.className = "ticket-list";
  list.dataset.laneId = String(lane.id);
  handlers.bindDropZone(list);

  const addTicketButton = document.createElement("button");
  addTicketButton.type = "button";
  addTicketButton.className = "add-ticket-button icon-button";
  addTicketButton.innerHTML = icon(createTicketIcon);
  addTicketButton.title = createTicketLabel();
  if (handlers.showCreateLabel) {
    addTicketButton.classList.add("add-ticket-guided");
    addTicketButton.append(addTicketButton.title);
  }
  addTicketButton.setAttribute("aria-label", addTicketButton.title);
  addTicketButton.addEventListener("click", () => ctx.openEditor(null, "edit", lane.id));

  header.querySelector("[data-action='rename-lane']").addEventListener("click", () => {
    startLaneRename(ctx, header, lane, handlers);
  });
  header.querySelector("[data-action='delete-lane']").addEventListener("click", (event) => handlers.deleteLane(lane, event.currentTarget));
  header.querySelector("[data-action='toggle-lane-actions']").addEventListener("click", (event) => {
    toggleInlineActionMenu(event.currentTarget);
  });
  header.querySelector("[data-lane-toggle]").addEventListener("click", () => handlers.toggleLane(lane, false));
  handlers.bindLaneDrag(header.querySelector("[data-action='drag-lane']"), laneElement);
  const edit = handlers.nameEdits.get(lane.id);
  if (edit) mountNameEdit(header, edit);

  laneElement.append(header, list, addTicketButton);
  return { laneElement, list };
}

export function createKanbanLaneInputColumn(onSubmit, onCancel) {
  return createInlineTextForm({
    className: "lane lane-create-column",
    html: `
      <label class="lane-create-label" for="lane-create-input">${tr("New lane")}</label>
      <input id="lane-create-input" type="text" data-lane-create-input aria-label="${tr("Lane name")}" placeholder="${tr("Lane name")}" autocomplete="off" />
    `,
    inputSelector: "[data-lane-create-input]",
    requiredMessage: tr("Enter a name."),
    onSubmit,
    onCancel,
  });
}

function startLaneRename(ctx, header, lane, handlers) {
  const existing = handlers.nameEdits.get(lane.id);
  if (existing) {
    existing.form.querySelector("[data-lane-rename-input]")?.focus();
    return;
  }

  collapseInlineActionMenu(header);

  function unmount() {
    const mountedHeader = form.closest(".lane-header");
    const title = mountedHeader?.querySelector(".lane-title");
    if (title) title.hidden = false;
    form.remove();
    return mountedHeader;
  }

  function finish(restoreFocus = false) {
    if (handlers.nameEdits.get(lane.id) !== edit) return;
    handlers.nameEdits.delete(lane.id);
    const mountedHeader = unmount();
    if (restoreFocus) {
      mountedHeader?.querySelector("[data-action='toggle-lane-actions']")?.focus({ preventScroll: true });
    }
  }

  const form = createInlineTextForm({
    className: "lane-title-edit-form",
    html: `
      <input class="lane-title-edit-input" type="text" data-lane-rename-input aria-label="${tr("Lane name")}" value="${ctx.escapeHtml(lane.name)}" autocomplete="off" />
    `,
    inputSelector: "[data-lane-rename-input]",
    requiredMessage: tr("Enter a name."),
    nameEdit: true,
    onSubmit: async (input) => {
      const name = input.value.trim();
      if (name === lane.name) {
        finish(true);
        return;
      }
      const saved = await handlers.renameLane(lane, name);
      finish();
      if (saved) handlers.refreshLaneName(lane);
    },
    onCancel: (reason) => finish(reason === "escape"),
  });

  const edit = { form, boardId: lane.boardId, unmount, finish, detachedDuringSave: false };
  handlers.nameEdits.set(lane.id, edit);
  form.addEventListener("click", (event) => event.stopPropagation());
  form.addEventListener("dragstart", (event) => event.preventDefault());
  mountNameEdit(header, edit);
  requestAnimationFrame(() => {
    const input = form.querySelector("[data-lane-rename-input]");
    if (form.isConnected) input?.select();
  });
}

function mountNameEdit(header, edit) {
  const title = header.querySelector(".lane-title");
  title.hidden = true;
  title.after(edit.form);
  edit.detachedDuringSave = false;
}

function toggleInlineActionMenu(toggleButton) {
  const menu = toggleButton.parentElement?.querySelector(".inline-action-menu");
  if (!menu) {
    return;
  }
  const isExpanded = toggleButton.getAttribute("aria-expanded") === "true";
  toggleButton.setAttribute("aria-expanded", String(!isExpanded));
  menu.hidden = false;
  menu.classList.toggle("expanded", !isExpanded);
  menu.toggleAttribute("inert", isExpanded);
  if (isExpanded) {
    window.setTimeout(() => {
      if (!menu.classList.contains("expanded")) {
        menu.hidden = true;
      }
    }, 180);
  }
}

function collapseInlineActionMenu(container) {
  const toggleButton = container.querySelector("[data-action='toggle-lane-actions']");
  const menu = container.querySelector(".inline-action-menu");
  if (!toggleButton || !menu) {
    return;
  }
  toggleButton.setAttribute("aria-expanded", "false");
  menu.classList.remove("expanded");
  menu.setAttribute("inert", "");
  window.setTimeout(() => {
    if (!menu.classList.contains("expanded")) {
      menu.hidden = true;
    }
  }, 180);
}
