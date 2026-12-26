import { createVisitHighlights, focusPreview } from "./app-ticket-visit-phrases.js";
import { getLocale, t } from "./app-i18n.js";
import { createVisitMarkdown } from "./app-ticket-visit-markdown.js";

function summarize(normal, task, rows) {
  const summary = document.createElement("span");
  summary.className = "visit-summary";
  const counts = { added: 0, edited: 0, status: 0, removed: 0 };
  for (const row of rows) {
    const kind = row.dataset.visitAction;
    if (kind === "changed") {
      // Count a simultaneous edit and completion once, with the edits.
      if (row.querySelector(".ticket-visit-pair")) counts.edited++;
      else counts.status++;
    } else counts[kind]++;
  }
  for (const [key, label] of [["added", t("Added")], ["edited", t("Edited")],
    ["status", t("Status only")], ["removed", t("Deletion")]]) {
    if (!counts[key]) continue;
    const value = document.createElement("span");
    value.className = "visit-total-" + key;
    value.textContent = label + " " + counts[key];
    summary.append(value);
  }
  normal.querySelector(task ? "#ticket-tasks-heading" : "#comment-compose-toggle").after(summary);
}

const paths = {
  changed: "M3 6h13l-3-3 M17 14H4l3 3",
  added: "M3 3h14v14H3Z M6 10h8 M10 6v8",
  removed: "M4 7V3h12v4 M4 13v4h12v-4 M2 10h16",
};

export function createVisitGutter({ dialog, normal, displayedTicket, scroll, api }) {
  const headerRow = dialog.querySelector(".editor-dialog-heading-top");
  const rail = document.createElement("div");
  rail.className = "visit-rail";
  const popup = document.createElement("div");
  popup.id = "visit-preview";
  popup.hidden = true;
  popup.setAttribute("role", "region");
  popup.tabIndex = 0;
  dialog.append(popup);
  const markdown = createVisitMarkdown({ content: popup, scroll: popup, api, onRendered: () => {
    focusPreview(popup);
    if (popup.querySelector("[data-short-pair]")) position();
  } });
  const highlights = createVisitHighlights(api, scroll);
  const markers = [];
  let active;
  let frame;
  let visible = false;
  const sizes = new ResizeObserver(schedule);
  const mutations = new MutationObserver(schedule);

  function close(restore = false) {
    if (!active) return;
    markdown.reset();
    popup.hidden = true;
    popup.replaceChildren();
    active.button.setAttribute("aria-expanded", "false");
    active.target?.classList.remove("visit-selected");
    if (restore) active.button.focus({ preventScroll: true });
    active = undefined;
  }

  function position() {
    if (!active) return;
    const anchor = active.button.getBoundingClientRect();
    const bounds = dialog.getBoundingClientRect();
    const area = scroll.getBoundingClientRect();
    if (rail.contains(active.button) && (anchor.bottom <= area.top || anchor.top >= area.bottom)) return close();
    const target = active.target.getBoundingClientRect();
    const compact = target.height < 220;
    // Keep the entire gutter clickable, even when the dialog is resized.
    const left = Math.max(anchor.right + 4, bounds.left + 44);
    const start = compact && target.top > area.top ? target.top : anchor.top;
    const end = compact && target.bottom < area.bottom ? target.bottom : anchor.bottom;
    const above = start - bounds.top;
    const below = bounds.bottom - end;
    const up = below < 200 && above > below;
    popup.style.maxHeight = Math.min(360, Math.max(80, (up ? above : below) - 16)) + "px";
    popup.style.maxWidth = Math.max(100, bounds.right - left - 12) + "px";
    const pair = popup.querySelector("[data-short-pair]");
    if (pair) {
      pair.classList.add("visit-inline");
      if (pair.scrollWidth > pair.clientWidth) pair.classList.remove("visit-inline");
    }
    const side = besideText(active.target, left, bounds.right - 56);
    const inBody = rail.contains(active.button);
    if (side && !coversAction(active.target, side) && side.top >= (inBody ? area.top : bounds.top) &&
        side.top + popup.offsetHeight <= (inBody ? area.bottom : bounds.bottom)) {
      popup.style.left = side.left + "px";
      popup.style.top = side.top + "px";
      popup.style.bottom = "auto";
      return;
    }
    const compose = normal.querySelector("#comment-compose-toggle")?.getBoundingClientRect();
    const avoidCompose = up && compose?.width && compose.bottom > start - popup.offsetHeight - 3 &&
      compose.top < start && compose.right + 8 + popup.offsetWidth < bounds.right - 12;
    popup.style.left = (avoidCompose ? Math.max(left, compose.right + 8) : left) + "px";
    popup.style.top = up ? "auto" : end + 3 + "px";
    popup.style.bottom = up ? window.innerHeight - start + 3 + "px" : "auto";
  }

  function coversAction(row, side) {
    for (const control of row.querySelectorAll("button, input, a, textarea, select")) {
      const box = control.getBoundingClientRect();
      if (box.width && box.right + 4 > side.left && box.left < side.left + popup.offsetWidth + 4 &&
          box.bottom > side.top && box.top < side.top + popup.offsetHeight) return true;
    }
    return false;
  }

  // Use whitespace alongside short content, never the row's action buttons.
  function besideText(row, left, right) {
    if (popup.offsetHeight > 56 || row.scrollHeight > 320 || popup.querySelector(".ticket-visit-plain") ||
        row.querySelector("img, pre, table, textarea:not([hidden] *), video")) return;
    const edit = row.querySelector('[data-detail-edit="body"]')?.getBoundingClientRect();
    if (edit?.width && edit.right + 14 + popup.offsetWidth <= right && popup.querySelector(".visit-inline")) {
      return { left: edit.right + 14, top: edit.top + (edit.height - popup.offsetHeight) / 2 };
    }
    const range = document.createRange();
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let edge = left;
    let line;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.data.trim() || text.parentElement.closest("button, .visually-hidden")) continue;
      range.selectNodeContents(text);
      for (const rect of range.getClientRects()) {
        if (!rect.width) continue;
        edge = Math.max(edge, rect.right + 18);
        if (edge + popup.offsetWidth > right) return;
        line ??= rect;
      }
    }
    if (!line) return;
    const box = row.getBoundingClientRect();
    const center = box.height <= 96 ? (box.top + box.bottom) / 2 : line.bottom + 20;
    return { left: edge, top: center - popup.offsetHeight / 2 };
  }

  function schedule() {
    if (frame || !visible) return;
    frame = requestAnimationFrame(layout);
  }

  function layout() {
    frame = undefined;
    if (!visible) return;
    const top = normal.getBoundingClientRect().top;
    const tasks = new Map([...normal.querySelectorAll(".ticket-task-item[data-task-number]")].map(row => [row.dataset.taskNumber, row]));
    const comments = new Map([...normal.querySelectorAll(".comment-item[data-comment-id]")].map(row => [row.dataset.commentId, row]));
    // Measure before writing positions so a long list needs only one layout.
    const positions = markers.map(marker => {
      const target = marker.find(tasks, comments);
      return { marker, target, rect: target?.getClientRects()[0] };
    });
    for (const { marker, target, rect } of positions) {
      const { button } = marker;
      if (active === marker && !rect) close();
      // A background refresh can replace the row while keeping its stable ID.
      if (target !== marker.target) {
        marker.target?.classList.remove("visit-selected", "visit-pointed", "visit-status-changed");
        if (marker.statusChanged) target?.classList.add("visit-status-changed");
        if (active === marker) target.classList.add("visit-selected");
        if (button.matches(":hover, :focus-visible")) target?.classList.add("visit-pointed");
      }
      marker.target = target;
      if (button.hidden === Boolean(rect)) button.hidden = !rect;
      if (rect && rail.contains(button)) button.style.top = Math.max(0, rect.top - top + Math.min(5, (rect.height - 28) / 2)) + "px";
    }
    highlights.paint();
    position();
  }

  function prepare(view, content, texts) {
    const section = name => content.querySelector('[data-visit-section="' + name + '"]');
    function add(kind, label, find, sources, { header = false, badge = false } = {}) {
      const button = document.createElement("button");
      button.className = "ghost visit-marker";
      button.type = "button";
      button.hidden = true;
      button.dataset.visitKind = kind;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-controls", popup.id);
      button.setAttribute("aria-expanded", "false");
      button.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="' + paths[kind] + '"/></svg>';
      if (header) {
        headerRow.classList.add("visit-header-reserved");
        headerRow.prepend(button);
      } else rail.append(button);
      const marker = { button, find, statusChanged: Boolean(sources[0].querySelector("[data-visit-status]")) };
      if (badge) {
        const count = document.createElement("small");
        count.textContent = String(sources.length);
        button.append(count);
      }
      // Capture the sanitized placeholders before the full report starts rendering.
      const originals = sources.map(node => {
        const copy = node.cloneNode(true);
        for (const details of copy.querySelectorAll("details")) {
          if (kind === "removed") details.replaceWith(details.querySelector("[data-visit-markdown]"));
          else details.remove();
        }
        return copy;
      });
      const pair = originals[0].matches(".ticket-visit-pair") ? originals[0] : originals[0].querySelector(".ticket-visit-pair");
      const previous = pair?.querySelector("[data-visit-markdown]");
      if (previous) highlights.watch(marker, view, texts[Number(previous.dataset.visitMarkdown)]);
      markers.push(marker);
      const highlight = () => marker.target?.classList.toggle("visit-pointed", button.matches(":hover, :focus-visible"));
      for (const type of ["mouseenter", "mouseleave", "focus", "blur"]) button.addEventListener(type, highlight);
      button.onclick = () => {
        const same = active === marker;
        close();
        if (same || !marker.target) return;
        active = marker;
        button.setAttribute("aria-expanded", "true");
        marker.target.classList.add("visit-selected");
        popup.setAttribute("aria-label", label);
        for (const source of originals) popup.append(source.cloneNode(true));
        popup.hidden = false;
        popup.scrollTop = 0;
        position();
        markdown.observe(texts, view);
      };
    }

    const attrs = section("attributes");
    if (attrs) add("changed", t("Attributes and relationships"), () => headerRow, [attrs.querySelector("dl")], { header: true });
    const body = section("body");
    if (body) add("changed", t("Ticket body") + " · " + t("Edited"),
      () => normal.querySelector('#ticket-view-body:has([data-detail-edit="body"])'), [body.querySelector(".ticket-visit-pair")]);
    for (const key of ["tasks", "comments"]) {
      const task = key === "tasks";
      const rows = section(key)?.querySelectorAll("[data-visit-item]");
      if (!rows) continue;
      const bulk = Math.max(view.result.current.state[key].length, rows.length) >= 8;
      if (bulk) summarize(normal, task, rows);
      const dates = new Map(task ? [] : displayedTicket().comments.map(c => [String(c.id), c.createdAt]));
      const deleted = [];
      const first = rail.childElementCount;
      for (const row of rows) {
        const { visitAction: kind, visitItem: id } = row.dataset;
        if (kind === "removed") {
          deleted.push(row);
          continue;
        }
        const label = row.querySelector("strong").textContent + " · " + [...row.querySelectorAll(".ticket-visit-action")].map(node => node.textContent).join(" · ");
        const meta = row.querySelector(".ticket-visit-item-meta");
        const source = kind === "added" || !row.querySelector(".ticket-visit-pair") ? meta.cloneNode(true) : row;
        if (kind === "added") {
          const value = task ? view.result.before.seenAt : dates.get(id);
          const date = new Date(value);
          if (value != null && Number.isFinite(date.getTime())) {
            const time = document.createElement("time");
            time.className = "muted";
            time.dateTime = date.toISOString();
            const formatted = new Intl.DateTimeFormat(getLocale(), { dateStyle: "short", timeStyle: "short" }).format(date);
            time.textContent = task ? t("Since previous view ({time})", { time: formatted }) : formatted;
            source.append(time);
          }
        }
        add(kind, label, (tasks, comments) => (task ? tasks : comments).get(id), [source]);
      }
      if (deleted.length) {
        add("removed", t(task ? "Tasks" : "Comments") + " · " + t("Deletion") + " (" + deleted.length + ")",
          () => normal.querySelector(task ? "#ticket-tasks-heading:not([hidden]), #ticket-task-add" : "#comments-tab-button"), deleted, { badge: !bulk });
        rail.insertBefore(rail.lastElementChild, rail.children[first]);
      }
    }
    normal.prepend(rail);
    normal.classList.add("visit-marked");
  }

  function show(enabled) {
    visible = enabled && markers.length > 0;
    if (!visible) {
      close();
      mutations.disconnect();
      sizes.disconnect();
      for (const { button, target } of markers) {
        button.hidden = true;
        target?.classList.remove("visit-pointed");
      }
      return;
    }
    mutations.observe(normal, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    for (const element of [dialog, normal, ...normal.children]) sizes.observe(element);
    schedule();
  }

  function invalidate() {
    show(false);
    highlights.reset();
    for (const { button, target } of markers) {
      target?.classList.remove("visit-status-changed");
      button.remove();
    }
    normal.querySelectorAll(".visit-summary").forEach(summary => summary.remove());
    markers.length = 0;
  }

  function reset() {
    invalidate();
    headerRow.classList.remove("visit-header-reserved");
    rail.remove();
    normal.classList.remove("visit-marked");
  }

  scroll.addEventListener("scroll", position);
  window.addEventListener("resize", schedule);
  dialog.addEventListener("pointerdown", event => {
    if (!popup.contains(event.target) && !event.target.closest(".visit-marker")) close();
  }, true);
  dialog.addEventListener("keydown", event => {
    if (!active || event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab" && !event.shiftKey && event.target === active.button) {
      event.preventDefault();
      popup.focus({ preventScroll: true });
    } else if (event.key === "Tab" && event.shiftKey && event.target === popup) {
      event.preventDefault();
      active.button.focus({ preventScroll: true });
    }
  }, true);
  dialog.addEventListener("focusin", event => {
    if (active && !popup.contains(event.target) && !event.target.closest(".visit-marker")) close();
  });
  return { prepare, show, invalidate, reset };
}
