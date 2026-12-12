import { createVisitHighlights, focusPreview } from "./app-ticket-visit-phrases.js";
import { t } from "./app-i18n.js";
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
  added: "M8 2Q9 9 15 10Q9 11 8 18Q7 11 1 10Q7 9 8 2Z M15 1v6M12 4h6",
  removed: "M4 7V3h12v4 M4 13v4h12v-4 M2 10h16",
};

export function createVisitGutter({ dialog, normal, controls, scroll, api }) {
  const rail = document.createElement("div");
  rail.className = "visit-rail";
  const popup = document.createElement("div");
  popup.id = "visit-preview";
  popup.hidden = true;
  popup.setAttribute("role", "region");
  popup.tabIndex = 0;
  dialog.append(popup);
  const markdown = createVisitMarkdown({ content: popup, scroll: popup, api, onRendered: () => focusPreview(popup) });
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
    const compact = popup.firstElementChild?.classList.contains("ticket-visit-item-meta");
    // Keep short summaries outside their row and clear of the left-hand labels.
    const start = compact && target.top > area.top ? target.top : anchor.top;
    const end = compact && target.bottom < area.bottom ? target.bottom : anchor.bottom;
    const above = start - bounds.top;
    const below = bounds.bottom - end;
    const up = below < (compact ? 96 : 220) && above > below;
    popup.style.maxHeight = Math.min(360, Math.max(80, (up ? above : below) - 16)) + "px";
    popup.style.maxWidth = Math.max(100, bounds.width - 56) + "px";
    popup.style.right = window.innerWidth - bounds.right + 12 + "px";
    popup.style.top = up ? "auto" : end + 3 + "px";
    popup.style.bottom = up ? window.innerHeight - start + 3 + "px" : "auto";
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
      if (header) controls.prepend(button);
      else rail.append(button);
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
    if (attrs) add("changed", t("Attributes and relationships"), () => dialog.querySelector(".editor-dialog-heading"), [attrs.querySelector("dl")], { header: true });
    const body = section("body");
    if (body) add("changed", t("Ticket body") + " · " + t("Edited"),
      () => normal.querySelector('#ticket-view-body:has([data-detail-edit="body"])'), [body.querySelector(".ticket-visit-pair")]);
    for (const key of ["tasks", "comments"]) {
      const task = key === "tasks";
      const rows = section(key)?.querySelectorAll("[data-visit-item]");
      if (!rows) continue;
      const bulk = Math.max(view.result.current.state[key].length, rows.length) >= 8;
      if (bulk) summarize(normal, task, rows);
      const deleted = [];
      const first = rail.childElementCount;
      for (const row of rows) {
        const { visitAction: kind, visitItem: id } = row.dataset;
        if (kind === "removed") {
          deleted.push(row);
          continue;
        }
        const label = row.querySelector("strong").textContent + " · " + [...row.querySelectorAll(".ticket-visit-action")].map(node => node.textContent).join(" · ");
        add(kind, label, (tasks, comments) => (task ? tasks : comments).get(id),
          [kind === "added" || !row.querySelector(".ticket-visit-pair") ? row.querySelector(".ticket-visit-item-meta") : row]);
      }
      if (deleted.length) {
        add("removed", t(task ? "Tasks" : "Comments") + " · " + t("Deletion") + " (" + deleted.length + ")",
          () => normal.querySelector(task ? "#ticket-tasks-heading" : "#comments-tab-button"), deleted, { badge: !bulk });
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
