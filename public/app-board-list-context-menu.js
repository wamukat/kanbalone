import { t as tr } from "./app-i18n.js";
import { icon } from "./icons.js";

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
    const heading = tickets.length === 1 ? tickets[0].shortRef : tr("{count} selected", { count: tickets.length });
    const menu = panel(heading);
    const title = document.createElement("div");
    title.className = "list-context-heading";
    title.textContent = heading;
    title.setAttribute("aria-hidden", "true");
    menu.append(title);
    root.append(menu);
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    active = { root, listeners, origin, trigger };
    trigger?.setAttribute("aria-expanded", "true");
    document.body.append(root);

    function run(action) {
      close(true);
      if (!listSelection.confirmSelection(snapshot)) return;
      Promise.resolve(action()).catch(error => ctx.showToast(error.message, "error"));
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
      );
    }

    let laneMenu;
    let move;
    const movePossible = canMoveToAnotherBoard || lanes.some(lane => tickets.some(ticket => ticket.laneId !== lane.id));
    if (movePossible && !tickets.some(ticket => ticket.isArchived)) {
      const moveLabel = tr("Change lane");
      laneMenu = panel(moveLabel);
      laneMenu.hidden = true;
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
      move = item(moveLabel, () => showLanes(true), "chevron-right");
      move.addEventListener("pointerenter", event => {
        if (event.pointerType === "mouse") showLanes(false);
      }, options);
      move.setAttribute("aria-haspopup", "menu");
      move.setAttribute("aria-expanded", "false");
      menu.append(move);
      root.append(laneMenu);
    }

    const archived = tickets.filter(ticket => ticket.isArchived).length;
    const openTickets = tickets.length - archived;
    if (openTickets) menu.append(item(tr(openTickets === 1 ? "Archive {count} ticket" : "Archive {count} tickets", { count: openTickets }),
      () => run(() => listSelection.updateSelectedListArchive(true, snapshot))));
    if (archived) menu.append(item(tr(archived === 1 ? "Restore {count} ticket" : "Restore {count} tickets", { count: archived }),
      () => run(() => listSelection.updateSelectedListArchive(false, snapshot))));

    place(menu, x, y);
    focusItem(menu);

    function showLanes(focus) {
      if (!laneMenu) return;
      laneMenu.hidden = false;
      const source = menu.getBoundingClientRect();
      const left = source.right + laneMenu.offsetWidth <= window.innerWidth ? source.right : source.left - laneMenu.offsetWidth;
      // Only activation can overlap the first panel. Hover must leave the parent item clickable.
      if (left < 0 && !focus) {
        laneMenu.hidden = true;
        return;
      }
      move.setAttribute("aria-expanded", "true");
      place(laneMenu, left < 0 ? source.left : left, move.getBoundingClientRect().top);
      if (focus) focusItem(laneMenu);
    }

    function hideLanes() {
      laneMenu.hidden = true;
      move.setAttribute("aria-expanded", "false");
      move.focus({ preventScroll: true });
    }

    root.addEventListener("keydown", event => {
      if (event.isComposing) return;
      const inLanes = laneMenu?.contains(event.target);
      if (event.key === "Tab") {
        close(true);
        return;
      }
      if (event.key === "Escape") {
        close(true);
      } else if (inLanes && event.key === "ArrowLeft") {
        hideLanes();
      } else if (event.key === "ArrowRight" && event.target === move) {
        showLanes(true);
      } else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
        focusItem(inLanes ? laneMenu : menu, event.key, event.target);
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

  return { open, close };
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
