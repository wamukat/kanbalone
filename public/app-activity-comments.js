import { t } from "./app-i18n.js";
import { icon } from "./icons.js";

// The compact activity feed includes the first 160 characters of recorded text.
const excerptLimit = 160;

function commentPreview(entry) {
  if (entry.action !== "comment_added") return null;
  const recorded = entry.details?.bodyMarkdown;
  const text = typeof recorded === "string" ? recorded : null;
  const deferred = entry.details?.bodyDetailsDeferred === true;
  const source = text ?? entry.details?.bodyExcerpt;
  if (typeof source !== "string" || !source.trim()) return null;
  const chars = [...source];
  return {
    text,
    excerpt: chars.slice(0, excerptLimit).join("").replace(/\s+/gu, " ").trim(),
    expandable: deferred || text !== null,
    // At the compact limit, the feed cannot distinguish a complete excerpt
    // from one with further text available at the detail endpoint.
    shortened: /[\r\n]/.test(source) || chars.length > excerptLimit || (deferred && chars.length === excerptLimit),
  };
}

export function createActivityComments({ api, panel, rows, escapeHtml: esc }) {
  const states = new Map();
  const toggleSelector = "[data-activity-comment-toggle]";
  const textSelector = "[data-activity-comment-text]";
  const commentSelector = "[data-activity-comment]";
  const commentBlock = id => rows.querySelector(`[data-activity-comment="${id}"]`);

  function toggleContent(open) {
    return `${t(open ? "Close" : "Full text")}${icon("chevron-right")}`;
  }

  function displayedText(preview, state) {
    if (!state?.open) return preview.excerpt;
    if (state.failed) return t("Could not load recorded text. Close and reopen to retry.");
    return state.text ?? t("Loading recorded text...");
  }

  function render(entry, label) {
    const preview = commentPreview(entry);
    if (!preview) return null;
    const state = states.get(entry.id);
    const open = Boolean(state?.open);
    const bodyId = `activity-comment-text-${entry.id}`;
    const labelId = `activity-comment-label-${entry.id}`;
    return `<div class="activity-feed-comment" data-activity-comment="${entry.id}" data-expanded="${open}"
      data-expandable="${preview.expandable}" data-shortened="${preview.shortened}">
      <div class="activity-feed-comment-heading">
        <span id="${labelId}" class="activity-feed-description">${label}</span>
        <button type="button" class="ghost activity-feed-comment-toggle" data-activity-comment-toggle
          aria-expanded="${open}" aria-controls="${bodyId}" aria-describedby="${labelId}"${open || preview.shortened && preview.expandable ? "" : " hidden"}>
          ${toggleContent(open)}
        </button>
      </div>
      <div id="${bodyId}" class="activity-feed-comment-text" data-activity-comment-text dir="auto">${esc(displayedText(preview, state))}</div>
    </div>`;
  }

  function updateControl(block) {
    const button = block.querySelector(toggleSelector);
    const text = block.querySelector(textSelector);
    const canExpand = block.dataset.expandable === "true";
    button.hidden = !canExpand || (block.dataset.expanded !== "true" &&
      block.dataset.shortened !== "true" && text.scrollWidth <= text.clientWidth);
  }

  function measure() {
    rows.querySelectorAll(commentSelector).forEach(updateControl);
  }

  const observer = new ResizeObserver(measure);
  observer.observe(rows);

  function paint(id, state) {
    const block = commentBlock(id);
    if (!block) return;
    block.dataset.expanded = String(state.open);
    const button = block.querySelector(toggleSelector);
    button.setAttribute("aria-expanded", String(state.open));
    button.innerHTML = toggleContent(state.open);
    block.querySelector(textSelector).textContent = displayedText(state.preview, state);
    updateControl(block);
  }

  async function open(entry) {
    const preview = commentPreview(entry);
    if (!preview?.expandable) return;
    let state = states.get(entry.id);
    if (!state) {
      state = { preview, open: false, text: preview.text, request: null, failed: false };
      states.set(entry.id, state);
    }
    state.open = true;
    state.failed = false;
    paint(entry.id, state);
    if (state.text !== null || state.request) return;

    const request = new AbortController();
    state.request = request;
    try {
      const result = await api(`/api/tickets/${entry.subjectTicketId}/activity/${entry.id}`, { signal: request.signal });
      if (states.get(entry.id) !== state) return;
      if (result.id !== entry.id || result.subjectTicketId !== entry.subjectTicketId || result.action !== "comment_added" ||
          typeof result.details?.bodyMarkdown !== "string") {
        throw new Error("Unexpected comment activity");
      }
      state.text = result.details.bodyMarkdown;
    } catch {
      if (states.get(entry.id) === state) state.failed = true;
    } finally {
      if (states.get(entry.id) === state) {
        state.request = null;
        // A restored comment above the active ticket can finish loading after
        // the editor has closed. Keep a visible link in place as the row grows.
        const link = rows.querySelector("[data-activity-ticket]:focus");
        const before = link?.getBoundingClientRect();
        paint(entry.id, state);
        if (before) {
          const view = panel.getBoundingClientRect();
          if (before.bottom > view.top && before.top < view.bottom) {
            panel.scrollTop += link.getBoundingClientRect().top - before.top;
          }
        }
      }
    }
  }

  function handleClick(event, entries) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest(toggleSelector);
    const text = target.closest(textSelector);
    if (!button && !text) return;
    const block = target.closest(commentSelector);
    const control = block.querySelector(toggleSelector);
    if (control.hidden || (text && block.dataset.expanded === "true")) return;
    const selection = document.getSelection();
    if (text && selection && !selection.isCollapsed && text.contains(selection.anchorNode)) return;
    const id = Number(block.dataset.activityComment);
    const state = states.get(id);
    if (state?.open) {
      state.open = false;
      paint(id, state);
      if (control.hidden && document.activeElement === control) {
        block.closest("[data-activity-operation]")?.focus({ preventScroll: true });
      }
    } else {
      const entry = entries.find(item => item.id === id);
      if (!entry) return;
      if (text) control.focus({ preventScroll: true });
      void open(entry);
    }
  }

  function reset() {
    for (const state of states.values()) state.request?.abort();
    states.clear();
  }

  return {
    render, handleClick, measure, reset,
    get focusedId() {
      return document.activeElement?.matches(toggleSelector)
        ? Number(document.activeElement.closest(commentSelector)?.dataset.activityComment) : null;
    },
    focus: id => commentBlock(id)?.querySelector(toggleSelector)?.focus({ preventScroll: true }),
    get expandedIds() {
      return [...states].filter(([, state]) => state.open).map(([id]) => id);
    },
    restore(ids, entries) {
      if (!Array.isArray(ids) || !ids.length) return;
      const expanded = new Set(ids);
      // Restoring the background feed must not delay opening the ticket.
      for (const entry of entries) {
        if (expanded.has(entry.id)) void open(entry);
      }
    },
  };
}
