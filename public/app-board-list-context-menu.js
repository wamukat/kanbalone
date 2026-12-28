import { t as tr } from "./app-i18n.js";
import { icon } from "./icons.js";
import { getPriorityLevel } from "./app-priority.js";
import { saveTicketMarkdown } from "./app-ticket-export.js";

export function createListContextMenu({ listSelection, ctx, restoreFocus }) {
  let active;

  function close(returnFocus = false) {
    if (!active) return;
    const { root, listeners, origin, trigger } = active;
    active = undefined;
    listeners.abort();
    root.remove();
    trigger?.setAttribute("aria-expanded", "false");
    if (returnFocus) restoreFocus(origin, trigger);
  }

  function open(context, { x, y, origin, trigger }) {
    close();
    const { snapshot, tickets, lanes, canMoveToAnotherBoard } = context;
    const root = document.createElement("div");
    const heading = tickets.length === 1 ? (tickets[0].shortRef ?? `#${tickets[0].id}`) : tr("{count} selected", { count: tickets.length });
    const menu = panel(heading);
    const title = document.createElement("div");
    title.className = "list-context-heading";
    title.textContent = heading;
    title.setAttribute("aria-hidden", "true");
    menu.append(title);
    root.append(menu);
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    active = { root, listeners, origin, trigger, context, reposition };
    trigger?.setAttribute("aria-expanded", "true");
    document.body.append(root);

    function run(action) {
      close(true);
      if (!listSelection.confirmSelection(snapshot)) return;
      Promise.resolve(action()).catch(error => ctx.showToast(error.message, "error")).finally(() => {
        if (!active && document.activeElement === document.body && !document.querySelector("dialog[open]")) restoreFocus(origin, trigger);
      });
    }

    if (tickets.length === 1) {
      const id = tickets[0].id;
      menu.append(
        item(tr("Edit"), () => run(() => ctx.openEditor(id, "edit"))),
        item(tr("Copy ticket link"), () => run(async () => {
          const url = new URL(`/tickets/${id}`, window.location.origin).href;
          try {
            await navigator.clipboard.writeText(url);
            ctx.showToast(tr("Ticket link copied"));
          } catch {
            const closed = ctx.openConfirmDialog({
              title: tr("Copy ticket link"),
              fields: `<input type="text" readonly aria-label="${ctx.escapeHtml(tr("Ticket link"))}" value="${ctx.escapeHtml(url)}">`,
            });
            const input = ctx.elements.uxFields.querySelector("input");
            input.focus();
            input.select();
            await closed;
          }
        })),
        item(tr("Save as Markdown"), () => run(() => saveTicketMarkdown(ctx, snapshot))),
      );
    }

    const submenus = new Map();
    let shown;
    let hoverTimer;
    const cancelHover = () => clearTimeout(hoverTimer);
    listeners.signal.addEventListener("abort", cancelHover, { once: true });
    const movePossible = canMoveToAnotherBoard || lanes.some(lane => tickets.some(ticket => ticket.laneId !== lane.id));
    if (movePossible && !tickets.some(ticket => ticket.isArchived)) {
      const laneMenu = appendSubmenu(tr("Change lane"));
      for (const lane of lanes) {
        const current = tickets.every(ticket => ticket.laneId === lane.id);
        const label = lane.isCompletionLane ? `${lane.name} (${tr("Completion lane")})` : lane.name;
        const button = item(label, () => run(() => listSelection.moveToListLane(context, lane)), current ? "check" : null);
        button.disabled = current;
        if (current) button.setAttribute("aria-label", `${label} (${tr("Current")})`);
        laneMenu.append(button);
      }
      if (canMoveToAnotherBoard) {
        laneMenu.append(item(tr("Move to another board…"), () => run(() => listSelection.moveSelectedListTickets(snapshot, { anotherBoard: true }))));
      }
    }

    const priorityMenu = appendSubmenu(tr("Change priority"));
    for (const priority of [1, 2, 3, 4]) {
      const { label } = getPriorityLevel(priority);
      const current = tickets.every(ticket => ticket.priority === priority);
      const button = item(label, () => run(() => listSelection.setListTicketPriority(context, priority)), current ? "check" : null);
      button.disabled = current;
      if (current) button.setAttribute("aria-label", `${label} (${tr("Current")})`);
      priorityMenu.append(button);
    }
    if (context.canAddToGroup) {
      menu.append(item(tr("Add to Group…"), () => run(() => listSelection.addSelectionToGroup(context))));
    } else if (context.canRemoveFromGroup) {
      menu.append(item(tr("Change Group…"), () => run(() => listSelection.updateGroup(context, "change"))));
      menu.append(item(tr("Remove from Group…"), () => run(() => listSelection.updateGroup(context, "remove"))));
    }

    if (["list", "group"].includes(snapshot.viewMode) && tickets.length > 1) {
      menu.append(item(tr("Save {count} tickets as ZIP", { count: tickets.length }),
        () => run(() => saveTicketMarkdown(ctx, snapshot))));
    }

    const archived = tickets.filter(ticket => ticket.isArchived).length;
    const openTickets = tickets.length - archived;
    if (openTickets) menu.append(item(tr(openTickets === 1 ? "Archive {count} ticket" : "Archive {count} tickets", { count: openTickets }),
      () => run(() => listSelection.updateSelectedListArchive(true, snapshot))));
    if (archived) menu.append(item(tr(archived === 1 ? "Restore {count} ticket" : "Restore {count} tickets", { count: archived }),
      () => run(() => listSelection.updateSelectedListArchive(false, snapshot))));

    place(menu, x, y);
    focusItem(menu);

    function appendSubmenu(label) {
      const child = panel(label);
      child.hidden = true;
      const button = item(label, () => showSubmenu(button, true), "chevron-right");
      button.addEventListener("pointerenter", event => {
        if (event.pointerType !== "mouse") return;
        cancelHover();
        if (shown && shown.button !== button) {
          // Leave time to cross the parent menu diagonally toward the open submenu.
          hoverTimer = setTimeout(() => showSubmenu(button, false), 180);
        } else showSubmenu(button, false);
      }, options);
      button.addEventListener("pointerleave", cancelHover, options);
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      menu.append(button);
      root.append(child);
      submenus.set(button, child);
      return child;
    }

    function reposition(left, top) {
      place(menu, left, top);
      if (shown) placeSubmenu(shown.button, shown.child, true);
    }

    function placeSubmenu(button, child, allowOverlap) {
      const source = menu.getBoundingClientRect();
      const left = source.right + child.offsetWidth <= window.innerWidth ? source.right : source.left - child.offsetWidth;
      // Only activation can overlap the first panel. Hover must leave the parent item clickable.
      if (left < 0 && !allowOverlap) return false;
      place(child, left < 0 ? source.left : left, button.getBoundingClientRect().top);
      return true;
    }

    function showSubmenu(button, focus) {
      cancelHover();
      const child = submenus.get(button);
      child.hidden = false;
      if (!placeSubmenu(button, child, focus)) {
        if (shown?.button !== button) child.hidden = true;
        return;
      }
      if (shown && shown.button !== button) hideSubmenu(shown.child.contains(document.activeElement));
      shown = { button, child };
      button.setAttribute("aria-expanded", "true");
      if (focus) focusItem(child);
    }

    function hideSubmenu(returnFocus) {
      const { button, child } = shown;
      if (returnFocus) button.focus({ preventScroll: true });
      child.hidden = true;
      button.setAttribute("aria-expanded", "false");
      shown = undefined;
    }

    root.addEventListener("keydown", event => {
      if (event.isComposing) return;
      const child = shown?.child.contains(event.target) ? shown.child : null;
      if (event.key === "Tab") {
        close(true);
        return;
      }
      if (event.key === "Escape") {
        close(true);
      } else if (child && event.key === "ArrowLeft") {
        hideSubmenu(true);
      } else if (event.key === "ArrowRight" && submenus.has(event.target)) {
        showSubmenu(event.target, true);
      } else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
        cancelHover();
        if (!child && shown) hideSubmenu(false);
        focusItem(child ?? menu, event.key, event.target);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }, options);
    root.addEventListener("focusout", event => {
      if (!root.contains(event.relatedTarget)) close();
    }, options);
    const closeFromOutside = event => {
      if (!root.contains(event.target)) close();
    };
    document.addEventListener("pointerdown", closeFromOutside, { ...options, capture: true });
    // A selection repaint can emit a scroll event as it restores the previous viewport.
    document.addEventListener("wheel", closeFromOutside, { ...options, capture: true, passive: true });
    document.addEventListener("contextmenu", event => {
      if (root.contains(event.target)) event.preventDefault();
      else close();
    }, { ...options, capture: true });
    window.addEventListener("resize", () => close(true), options);
  }

  function focusedFlowMenu() {
    if (active?.origin.flowKeyboard && active.root.contains(document.activeElement)) return active;
  }

  return { open, close, focusedFlowMenu };
}

function panel(label) {
  const menu = document.createElement("div");
  menu.className = "list-context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", label);
  return menu;
}

function item(label, run, iconName = null) {
  const button = document.createElement("button");
  const text = document.createElement("span");
  button.type = "button";
  button.tabIndex = -1;
  button.setAttribute("role", "menuitem");
  text.textContent = label;
  button.append(text);
  if (iconName) button.insertAdjacentHTML("beforeend", icon(iconName));
  button.addEventListener("click", run);
  return button;
}

function place(menu, x, y) {
  const inset = 4;
  menu.style.left = `${Math.max(inset, Math.min(x, window.innerWidth - menu.offsetWidth - inset))}px`;
  menu.style.top = `${Math.max(inset, Math.min(y, window.innerHeight - menu.offsetHeight - inset))}px`;
}

function focusItem(menu, key = "Home", current = null) {
  const buttons = [...menu.querySelectorAll("button:enabled")];
  const index = buttons.indexOf(current);
  const next = key === "Home" ? 0 : key === "End" ? buttons.length - 1
    : (index + (key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.focus();
}
