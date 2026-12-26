import { t } from "./app-i18n.js";
import { icon } from "./icons.js";

// Compact activity previews contain at most 160 characters.
const excerptLimit = 160;

function textPreview(entry) {
  const kind = entry.action === "comment_added" ? "comment" :
    entry.action === "task_created" ? "task" : entry.action === "ticket_created" ? "creation" : null;
  if (!kind) return null;
  const recorded = entry.details?.bodyMarkdown;
  const text = typeof recorded === "string" ? recorded : null;
  const deferred = entry.details?.bodyDetailsDeferred === true;
  if (kind === "creation" && !deferred && text === null) return null;
  const source = text ?? entry.details?.bodyExcerpt;
  if (typeof source !== "string" || !source.trim()) return null;
  const chars = [...source];
  const excerptOnly = kind === "task" && !deferred && text === null;
  return {
    kind,
    text: excerptOnly ? source : text,
    excerptOnly,
    excerpt: chars.slice(0, excerptLimit).join("").replace(/\s+/gu, " ").trim(),
    expandable: deferred || text !== null || excerptOnly,
    // Only compact comment entries leave the exact limit ambiguous.
    shortened: entry.details?.bodyExcerptShortened === true || /[\r\n]/.test(source) ||
      chars.length > excerptLimit || (kind === "comment" && deferred && chars.length === excerptLimit),
  };
}

export function createActivityText({ api, panel, rows, escapeHtml: esc }) {
  const states = new Map();
  const toggleSelector = "[data-activity-text-toggle]";
  const textSelector = "[data-activity-text-body]";
  const previewSelector = "[data-activity-text-preview]";
  const previewBlock = id => rows.querySelector(`[data-activity-text-preview="${id}"]`);

  function toggleContent(open, preview) {
    return `${t(open ? "Close" : preview.excerptOnly ? "Show excerpt" : "Full text")}${icon("chevron-right")}`;
  }

  function displayedText(preview, state) {
    if (!state?.open) return preview.excerpt;
    if (state.failed) return t("Could not load recorded text. Close and reopen to retry.");
    return state.text ?? t("Loading recorded text...");
  }

  function render(entry, label) {
    const preview = textPreview(entry);
    if (!preview) return null;
    const state = states.get(entry.id);
    const open = Boolean(state?.open);
    const bodyId = `activity-text-body-${entry.id}`;
    const labelId = `activity-text-label-${entry.id}`;
    return `<div class="activity-feed-text-preview" data-activity-text-preview="${entry.id}" data-activity-${preview.kind}="${entry.id}" data-expanded="${open}"
      data-expandable="${preview.expandable}" data-shortened="${preview.shortened}">
      <div class="activity-feed-text-heading">
        <span id="${labelId}" class="activity-feed-description">${label}</span>
        <button type="button" class="ghost activity-feed-text-toggle" data-activity-text-toggle data-activity-${preview.kind}-toggle
          aria-expanded="${open}" aria-controls="${bodyId}" aria-describedby="${labelId}"${open || preview.shortened && preview.expandable ? "" : " hidden"}>
          ${toggleContent(open, preview)}
        </button>
      </div>
      <div id="${bodyId}" class="activity-feed-text-body" data-activity-text-body data-activity-${preview.kind}-text dir="auto">${esc(displayedText(preview, state))}</div>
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
    rows.querySelectorAll(previewSelector).forEach(updateControl);
  }

  const observer = new ResizeObserver(measure);
  observer.observe(rows);

  function paint(id, state) {
    const block = previewBlock(id);
    if (!block) return;
    block.dataset.expanded = String(state.open);
    const button = block.querySelector(toggleSelector);
    button.setAttribute("aria-expanded", String(state.open));
    button.innerHTML = toggleContent(state.open, state.preview);
    block.querySelector(textSelector).textContent = displayedText(state.preview, state);
    updateControl(block);
  }

  async function open(entry) {
    const preview = textPreview(entry);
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
      if (result.id !== entry.id || result.subjectTicketId !== entry.subjectTicketId || result.action !== entry.action ||
          typeof result.details?.bodyMarkdown !== "string") {
        throw new Error("Unexpected recorded activity text");
      }
      state.text = result.details.bodyMarkdown;
    } catch {
      if (states.get(entry.id) === state) state.failed = true;
    } finally {
      if (states.get(entry.id) === state) {
        state.request = null;
        // A restored preview above the active ticket can finish loading after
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
    const block = target.closest(previewSelector);
    const control = block.querySelector(toggleSelector);
    if (control.hidden || (text && block.dataset.expanded === "true")) return;
    const selection = document.getSelection();
    if (text && selection && !selection.isCollapsed && text.contains(selection.anchorNode)) return;
    const id = Number(block.dataset.activityTextPreview);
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
        ? Number(document.activeElement.closest(previewSelector)?.dataset.activityTextPreview) : null;
    },
    focus: id => previewBlock(id)?.querySelector(toggleSelector)?.focus({ preventScroll: true }),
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
