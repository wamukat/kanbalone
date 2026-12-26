import { t } from "./app-i18n.js";
import { icon } from "./icons.js";
import { readRecordedText, renderRecordedText, valueChange } from "./app-ticket-history.js";

// Compact activity previews contain at most 160 characters.
const excerptLimit = 160;

const previewKinds = {
  comment_added: "comment", comment_imported: "comment", comment_updated: "comment", comment_deleted: "comment",
  task_created: "task", task_updated: "task", task_deleted: "task", ticket_created: "creation",
};

function textPreview(entry) {
  const details = entry.details ?? {};
  const kind = previewKinds[entry.action] ?? "change";
  const text = readRecordedText(entry);
  const deferred = details.bodyDetailsDeferred === true;
  const deleted = entry.action === "comment_deleted" || entry.action === "task_deleted";
  const mode = deleted ? "deleted" :
    entry.action === "comment_updated" || entry.action === "task_updated" || details.changes?.bodyMarkdown ? "change" : "recorded";
  if ((kind === "creation" || kind === "change") && !deferred && !text) return null;
  const recorded = text?.recorded ?? text?.deleted ?? text?.after ?? details.bodyExcerpt;
  const source = typeof recorded === "string" ? recorded : "";
  if (!deferred && !text && !source.trim()) return null;
  const chars = [...source];
  const excerptOnly = !deferred && !text;
  return {
    kind,
    text: excerptOnly ? { recorded: source } : text,
    excerptOnly,
    toggle: excerptOnly ? "Show excerpt" : mode === "change" ? "Show diff" : deleted ? "Show deleted text" : "Full text",
    excerpt: chars.slice(0, excerptLimit).join("").replace(/\s+/gu, " ").trim(),
    excerptHtml: entry.textHtml?.excerpt,
    inline: kind === "task" && (mode !== "change" || excerptOnly),
    structured: !excerptOnly && mode !== "recorded",
    // Only compact comment entries leave the exact limit ambiguous.
    shortened: (!excerptOnly && mode !== "recorded") || entry.textHtml?.excerptExpandable === true || details.bodyExcerptShortened === true ||
      /[\r\n]/.test(source) || chars.length > excerptLimit || (kind === "comment" && deferred && chars.length === excerptLimit),
  };
}

function inlineTaskChange(entry) {
  const change = entry.action === "task_updated" ? entry.details?.taskTextChange : null;
  const shortLine = value => typeof value === "string" && value.trim() && value === value.replace(/\s+/gu, " ").trim() &&
    [...value].length <= 40;
  if (!shortLine(change?.before) || !shortLine(change?.after) || change.before === change.after) return null;
  // A syntax-only edit can render identically. Keep the comparison and its
  // Markdown source available in that case.
  const visibleText = html => html?.replace(/<[^>]+>/g, "").trim();
  if (entry.textHtml?.before !== undefined && visibleText(entry.textHtml.before) === visibleText(entry.textHtml.after)) return null;
  return change;
}

export function createActivityText({ api, panel, rows, escapeHtml: esc }) {
  const states = new Map();
  const toggleSelector = "[data-activity-text-toggle]";
  const textSelector = "[data-activity-text-body]";
  const previewSelector = "[data-activity-text-preview]";
  const previewBlock = id => rows.querySelector(`[data-activity-text-preview="${id}"]`);

  function toggleContent(open, preview) {
    return `${t(open ? "Close" : preview.toggle)}${icon("chevron-right")}`;
  }

  function displayedText(preview, state) {
    if (!state?.open) return preview.excerptHtml || esc(preview.excerpt);
    if (state.failed) return esc(t("Could not load recorded text. Close and reopen to retry."));
    if (!state.text) return esc(t("Loading recorded text..."));
    const { text, html } = state;
    const body = (rendered, raw) => `<div class="markdown">${rendered || esc(raw || t("Empty text"))}</div>`;
    const panel = (label, rendered, raw) => `<section class="activity-text-panel">
      <div class="activity-text-label muted">${t(label)}</div>${body(rendered, raw)}</section>`;
    if ("before" in text) {
      if (!html) return renderRecordedText(text, esc);
      return `<div class="activity-text-comparison activity-feed-rendered-diff">
        ${panel("Before", html.before, text.before)}${panel("After", html.after, text.after)}
      </div><details class="activity-text-details"${state.sourceOpen ? " open" : ""}><summary>${t("Show Markdown changes")}</summary>
        ${renderRecordedText(text, esc)}</details>`;
    }
    if ("deleted" in text) return panel("Text at deletion", html?.deleted, text.deleted);
    if (preview.excerptOnly) return body(preview.excerptHtml, text.recorded);
    return body(html?.recorded, text.recorded);
  }

  function render(entry, label) {
    const preview = textPreview(entry);
    if (!preview) return null;
    const state = states.get(entry.id);
    const open = Boolean(state?.open);
    const bodyId = `activity-text-body-${entry.id}`;
    const labelId = `activity-text-label-${entry.id}`;
    return `<div class="activity-feed-text-preview" data-activity-text-preview="${entry.id}" data-activity-${preview.kind}="${entry.id}" data-expanded="${open}"
      data-inline-text="${preview.inline}" data-structured="${preview.structured}" data-shortened="${preview.shortened}">
      <div class="activity-feed-text-heading">
        <span id="${labelId}" class="activity-feed-description">${label}</span>
        <button type="button" class="ghost activity-feed-text-toggle" data-activity-text-toggle data-activity-${preview.kind}-toggle
          aria-expanded="${open}" aria-controls="${bodyId}" aria-describedby="${labelId}"${open || preview.shortened ? "" : " hidden"}>
          ${toggleContent(open, preview)}
        </button>
      </div>
      <div id="${bodyId}" class="activity-feed-text-body" data-activity-text-body data-activity-${preview.kind}-text dir="auto">${displayedText(preview, state)}</div>
    </div>`;
  }

  function updateControl(block) {
    const button = block.querySelector(toggleSelector);
    const text = block.querySelector(textSelector);
    button.hidden = block.dataset.expanded !== "true" &&
      block.dataset.shortened !== "true" && text.scrollWidth <= text.clientWidth;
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
    block.querySelector(textSelector).innerHTML = displayedText(state.preview, state);
    updateControl(block);
  }

  rows.addEventListener("toggle", event => {
    if (!(event.target instanceof HTMLDetailsElement)) return;
    const block = event.target.closest(previewSelector);
    const state = states.get(Number(block?.dataset.activityTextPreview));
    if (state) state.sourceOpen = event.target.open;
  }, true);

  async function open(entry, sourceOpen = false) {
    const preview = textPreview(entry);
    if (!preview) return;
    let state = states.get(entry.id);
    if (!state) {
      state = { preview, open: false, sourceOpen, text: preview.text, request: null, failed: false };
      states.set(entry.id, state);
    }
    state.open = true;
    state.failed = false;
    paint(entry.id, state);
    if (state.text !== null || state.request) return;

    const request = new AbortController();
    state.request = request;
    try {
      const result = await api(`/api/tickets/${entry.subjectTicketId}/activity/${entry.id}?includeHtml=true`, { signal: request.signal });
      if (states.get(entry.id) !== state) return;
      const text = readRecordedText(result);
      if (result.id !== entry.id || result.subjectTicketId !== entry.subjectTicketId || result.action !== entry.action ||
          !text || (!preview.structured && typeof text.recorded !== "string")) {
        throw new Error("Unexpected recorded activity text");
      }
      state.text = text;
      state.html = result.textHtml;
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
    if (!(target instanceof Element) || target.closest("a")) return;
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
    renderInlineChange(entry, label) {
      const change = inlineTaskChange(entry);
      return change ? valueChange(label, change.before, change.after, esc, entry.textHtml) : null;
    },
    get focusedId() {
      return document.activeElement?.matches(toggleSelector)
        ? Number(document.activeElement.closest(previewSelector)?.dataset.activityTextPreview) : null;
    },
    focus: id => previewBlock(id)?.querySelector(toggleSelector)?.focus({ preventScroll: true }),
    get expandedIds() {
      return [...states].filter(([, state]) => state.open).map(([id]) => id);
    },
    get expandedSourceIds() {
      return [...states].filter(([, state]) => state.open && state.sourceOpen).map(([id]) => id);
    },
    restore(ids, entries, sourceIds) {
      if (!Array.isArray(ids) || !ids.length) return;
      const expanded = new Set(ids);
      const sources = new Set(Array.isArray(sourceIds) ? sourceIds : []);
      // Restoring the background feed must not delay opening the ticket.
      for (const entry of entries) {
        if (expanded.has(entry.id)) void open(entry, sources.has(entry.id));
      }
    },
  };
}
