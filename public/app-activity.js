import { getLocale, t } from "./app-i18n.js";
import { createActivityText } from "./app-activity-text.js";
import { createActivityLive } from "./app-activity-live.js";
import { activityMessage, renderActivityChanges } from "./app-ticket-history.js";
import { icon } from "./icons.js";

export function activityPath(boardId, updater, kind) {
  const params = new URLSearchParams();
  if (boardId) params.set("boardId", boardId);
  if (updater) params.set("updater", updater);
  if (kind) params.set("kind", kind);
  return "/activity" + (params.size ? "?" + params : "");
}

export function isActivityPath(path) {
  return /^\/activity\/?(?:\?|$)/.test(path);
}

export function isPlainLinkClick(event) {
  return event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

const locale = getLocale();
const dateFormat = new Intl.DateTimeFormat(locale, {
  year: "numeric", month: "short", day: "numeric", weekday: "short",
});
const timeFormat = new Intl.DateTimeFormat(locale, {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const dayKey = date => date.toDateString();
const groupWindowMs = 60_000;
const activityKinds = new Map([["group", "Group"], ["task", "Task"], ["ticket", "Ticket"], ["comment", "Comment"]]);

function newestFirst(a, b) {
  return a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : b.id - a.id;
}

function groupEntries(entries) {
  const byTicket = new Map();
  const groups = [];
  // The server orders operations newest first. Keep the latest timestamp fixed
  // so an older operation cannot extend the window for its ticket and operator.
  for (const entry of entries) {
    let byUpdater = byTicket.get(entry.subjectTicketId);
    if (!byUpdater) {
      byUpdater = new Map();
      byTicket.set(entry.subjectTicketId, byUpdater);
    }
    const timestamp = Date.parse(entry.createdAt);
    let group = byUpdater.get(entry.updater);
    const elapsed = group?.timestamp - timestamp;
    if (!(elapsed >= 0 && elapsed <= groupWindowMs)) {
      group = { timestamp, operations: [] };
      byUpdater.set(entry.updater, group);
      groups.push(group);
    }
    group.operations.push(entry);
  }
  return groups;
}

function operationIcon({ action, details }) {
  if (action === "ticket_group_changed") return "folder-tree";
  if (action.endsWith("_deleted")) return "trash-2";
  if (action === "ticket_created") return "plus";
  if (action === "ticket_archived") return "archive";
  if (action === "ticket_restored") return "rotate-ccw";
  if (["ticket_moved_board", "ticket_transitioned"].includes(action) || details?.changes?.lane) return "arrow-right";
  if (action.startsWith("comment_") || action.startsWith("remote_comment_")) return "message-square";
  if (action === "task_updated" && details?.done === false && details.previousDone === true) return "rotate-ccw";
  if (action.startsWith("task_")) return "list-checks";
  if (details?.changes?.bodyMarkdown) return "file-diff";
  return "pencil";
}

export function createActivity(ctx) {
  const { api, escapeHtml: esc, state } = ctx;
  const panel = document.querySelector("#activity-panel");
  const heading = panel.querySelector("#activity-heading");
  const boardSelect = panel.querySelector("#activity-board");
  const updaterSelect = panel.querySelector("#activity-updater");
  const kindSelect = panel.querySelector("#activity-kind");
  const count = panel.querySelector("#activity-count");
  const rows = panel.querySelector("#activity-rows");
  const newButton = panel.querySelector("#activity-new");
  const newStatus = panel.querySelector("#activity-new-status");
  const status = panel.querySelector("#activity-status");
  const more = panel.querySelector("#activity-more");
  const nav = document.querySelector("#activity-nav-link");
  const back = document.querySelector("#return-activity");
  const activityText = createActivityText({ api, panel, rows, escapeHtml: esc });
  let path = "";
  let boardId = "";
  let updater = "";
  let kind = "";
  let entries = [];
  const pending = new Map();
  const unavailable = new Set();
  let historyThrough = null;
  let historyTail = null;
  const rowByOperation = new Map();
  let updaters = [];
  let nextCursor = null;
  let controller = null;
  let failed = false;
  let endReached = false;
  let origin = null;
  const live = createActivityLive({ api, params: activityParams, receive: receiveActivity });

  function activityParams() {
    const params = new URLSearchParams({ limit: "50", includeHtml: "true", snapshot: "true" });
    if (boardId) params.set("boardId", boardId);
    if (updater) params.set("updater", updater);
    if (kind) params.set("kind", kind);
    return params;
  }

  function updateNewStatus() {
    const label = pending.size === 1 ? t("1 new activity") :
      pending.size ? t("{count} new activities", { count: pending.size }) : "";
    newButton.textContent = label;
    newButton.hidden = !label;
    if (newStatus.textContent !== label) newStatus.textContent = label;
  }

  function applyPending({ jump = false } = {}) {
    if (!pending.size) return;
    // The latest returned entry carries the current title and availability,
    // including retained records for a deleted ticket.
    const ticketInfo = new Map();
    for (const entry of pending.values()) ticketInfo.set(entry.subjectTicketId, entry);
    entries = [...pending.values(), ...entries].map(entry => {
      const current = ticketInfo.get(entry.subjectTicketId);
      if (unavailable.has(entry.subjectTicketId)) return { ...entry, ticketId: null };
      return current ? { ...entry, ticketId: current.ticketId, ticketTitle: current.ticketTitle } : entry;
    }).sort(newestFirst);
    pending.clear();
    updateNewStatus();
    renderFilters();
    renderRows();
    updateStatus();
    if (jump) {
      panel.scrollTop = 0;
      heading.focus({ preventScroll: true });
    }
  }

  function readingActivity() {
    if (controller || origin || ctx.editorOpen() || panel.scrollTop > 1 || rows.contains(document.activeElement)) return true;
    const { top, bottom } = panel.getBoundingClientRect();
    return [...rows.querySelectorAll("[data-activity-text-preview][data-expanded=true]")].some(node => {
      const rect = node.getBoundingClientRect();
      return rect.bottom > top && rect.top < bottom;
    });
  }

  function receiveActivity(activity, operators) {
    if (!activity.length) return;
    updaters = operators;
    const alreadyQueued = pending.size > 0;
    const known = new Set(entries.map(entry => entry.id));
    for (const entry of activity) if (!known.has(entry.id)) pending.set(entry.id, entry);
    if (!alreadyQueued && !readingActivity()) applyPending();
    else updateNewStatus();
  }

  function renderFilters() {
    const boards = state.boards.map(board => [board.id, board.name]);
    if (boardId && !boards.some(([id]) => String(id) === boardId)) {
      boards.push([boardId, `#${boardId}`]);
    }
    const operators = [...updaters];
    if (updater && !operators.includes(updater)) operators.push(updater);
    const setOptions = (select, choices, value) => {
      select.replaceChildren(...choices.map(([value, label]) => new Option(label, String(value))));
      select.value = value;
    };
    setOptions(boardSelect, [["", t("All boards")], ...boards], boardId);
    setOptions(updaterSelect, [["", t("All operators")], ...operators.map(name => [name, name])], updater);
    setOptions(kindSelect, [["", t("All actions")], ...[...activityKinds].map(([value, label]) => [value, t(label)])], kind);
  }

  function renderOperation(entry, showBoard) {
    const glyph = operationIcon(entry);
    const created = entry.action === "ticket_created";
    const changes = created ? "" : renderActivityChanges(entry, esc);
    const boardLabel = showBoard ? ` <bdi class="muted">(${esc(entry.boardName)})</bdi>` : "";
    const message = !created && entry.details?.changes?.bodyMarkdown ? t("Body updated") : activityMessage(entry);
    const label = esc(message) + boardLabel;
    const inlineChange = activityText.renderInlineChange(entry, message);
    const preview = inlineChange ? null : activityText.render(entry, label);
    const summary = `<span class="activity-feed-description">${label}</span>`;
    const showTagAction = entry.action === "ticket_tag_reason_set" || entry.action === "ticket_tag_removed";
    const content = inlineChange || changes
      ? `${showTagAction ? summary : ""}${inlineChange ?? ""}${changes}${!preview && !showTagAction ? boardLabel : ""}${preview ?? ""}`
      : preview ?? summary;
    return `<li class="activity-feed-action" data-activity-operation="${entry.id}" tabindex="-1">
      <span class="activity-glyph" data-glyph="${glyph}">${icon(glyph)}</span>
      <div class="activity-feed-operation-content">${content}</div>
    </li>`;
  }

  function renderRow(operations, date) {
    const [entry] = operations;
    const ticket = `<span class="activity-ticket-id">#${entry.subjectTicketId}</span> <bdi>${esc(entry.ticketTitle ?? t("Deleted ticket"))}</bdi>`;
    // A ticket can move between boards inside one group. Preserve board names
    // as recorded by each operation, in the order they first appear in the row.
    const boardNames = [...new Set(operations.map(operation => operation.boardName))];
    const mixedBoards = !boardId && boardNames.length > 1;
    return `<tr data-activity-entry="${entry.id}">
      <td><time datetime="${esc(entry.createdAt)}">${Number.isNaN(+date) ? "—" : timeFormat.format(date)}</time></td>
      <td><bdi class="record-updater">${esc(entry.updater ?? t("Unrecorded"))}</bdi></td>
      <td><ul class="activity-feed-actions" role="list">${operations.map(op => renderOperation(op, mixedBoards)).join("")}</ul></td>
      <td>${entry.ticketId ? `<a class="activity-ticket-link" href="/tickets/${entry.ticketId}" data-activity-ticket="${entry.ticketId}">${ticket}</a>` : `<span class="muted">${ticket}</span>`}</td>
      ${boardId ? "" : `<td>${boardNames.map(name => `<div><bdi>${esc(name)}</bdi></div>`).join("")}</td>`}
    </tr>`;
  }

  function renderRows() {
    const focusedText = activityText.focusedId;
    rowByOperation.clear();
    if (!entries.length) {
      rows.replaceChildren();
      return;
    }
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    let lastDay = null;
    let body = "";
    for (const { operations } of groupEntries(entries)) {
      const [entry] = operations;
      for (const operation of operations) rowByOperation.set(operation.id, entry.id);
      const date = new Date(entry.createdAt);
      const key = dayKey(date);
      if (key !== lastDay) {
        if (lastDay !== null) body += "</tbody>";
        lastDay = key;
        const day = key === dayKey(today) ? t("Today") : key === dayKey(yesterday) ? t("Yesterday") : "";
        const label = Number.isNaN(+date) ? t("Unrecorded") : dateFormat.format(date);
        body += `<tbody><tr class="activity-feed-day"><th scope="rowgroup" colspan="${boardId ? 4 : 5}">
          ${day ? `<strong>${esc(day)}</strong> ` : ""}${esc(label)}
        </th></tr>`;
      }
      body += renderRow(operations, date);
    }
    rows.innerHTML = `<div class="activity-feed-table-wrap"><table class="activity-feed-table" aria-labelledby="activity-heading">
      <colgroup><col class="activity-time-col"><col class="activity-operator-col"><col class="activity-action-col"><col>${boardId ? "" : '<col class="activity-board-col">'}</colgroup>
      <thead><tr>
        <th scope="col">${t("Time")}</th><th scope="col">${t("Operator")}</th>
        <th scope="col">${t("Change details")}</th><th scope="col">${t("Ticket")}</th>
        ${boardId ? "" : `<th scope="col">${t("Board")}</th>`}
      </tr></thead>${body}</tbody></table></div>`;
    activityText.measure();
    if (focusedText) activityText.focus(focusedText);
  }

  function operationLink(id) {
    const rowId = rowByOperation.get(id);
    return rowId ? rows.querySelector(`[data-activity-entry="${rowId}"] [data-activity-ticket]`) : null;
  }

  function updateStatus() {
    count.textContent = entries.length === 1 ? t("1 operation shown") :
      entries.length ? t("{count} operations shown", { count: entries.length }) : "";
    status.textContent = controller ? t("Loading...") : failed ? t("Could not load activity.") :
      !entries.length ? t(boardId || updater || kind ? "No activity matches these filters." : "No activity yet.") :
      endReached ? t("No earlier activity.") : "";
    more.hidden = Boolean(controller) || (!failed && !nextCursor);
    more.innerHTML = failed ? t("Try again") : icon("arrow-down") + t("Load earlier activity");
  }

  async function loadPage({ restoring = false } = {}) {
    if (controller || !path) return;
    const params = activityParams();
    if (nextCursor) params.set("cursor", nextCursor);
    if (historyThrough !== null) params.set("throughId", historyThrough);
    const request = new AbortController();
    let footerFocus = false;
    controller = request;
    failed = false;
    updateStatus();
    try {
      const result = await api(`/api/activity?${params}`, { signal: request.signal });
      if (controller !== request) return;
      const adding = entries.length > 0;
      if (historyThrough === null) {
        historyThrough = result.activityThrough;
        live.seed(historyThrough);
      }
      entries = entries.concat(result.activity).sort(newestFirst);
      historyTail = result.activity.at(-1) ?? historyTail;
      nextCursor = result.nextCursor;
      endReached = adding && !nextCursor;
      updaters = result.updaters;
      renderFilters();
      renderRows();
      if (!restoring && adding && (document.activeElement === document.body || document.activeElement === more) && !ctx.editorOpen()) {
        const firstNewRow = result.activity.find(entry => rowByOperation.get(entry.id) === entry.id && entry.ticketId);
        const first = operationLink(firstNewRow?.id) ??
          rows.querySelector(`[data-activity-operation="${result.activity[0]?.id}"]`);
        if (first) {
          first.focus({ preventScroll: true });
          first.scrollIntoView({ block: "nearest" });
        } else footerFocus = true;
      }
    } catch (error) {
      if (controller === request) failed = true;
    } finally {
      if (controller === request) {
        controller = null;
        updateStatus();
        if (footerFocus) (nextCursor ? more : status).focus();
      }
    }
  }

  async function enter(nextPath, { refresh = false } = {}) {
    if (path === nextPath && !refresh) return;
    if (!path) ctx.begin();
    path = nextPath;
    live.reset();
    live.connect();
    unavailable.clear();
    pending.clear();
    updateNewStatus();
    historyThrough = null;
    historyTail = null;
    activityText.reset();
    origin = null;
    const params = new URL(nextPath, location.origin).searchParams;
    const selectedBoard = params.get("boardId");
    boardId = /^[1-9]\d*$/.test(selectedBoard ?? "") && Number.isSafeInteger(Number(selectedBoard)) ? selectedBoard : "";
    updater = params.get("updater") ?? "";
    const selectedKind = params.get("kind");
    kind = activityKinds.has(selectedKind) ? selectedKind : "";
    controller?.abort();
    controller = null;
    nextCursor = null;
    endReached = false;
    entries = [];
    // Keep operator choices available while a new filter is loading.
    panel.hidden = false;
    back.hidden = false;
    panel.scrollTop = 0;
    nav.setAttribute("aria-current", "page");
    document.title = `${t("Activity")} — Kanbalone`;
    renderRows();
    renderFilters();
    await loadPage();
  }

  function leave() {
    if (!path) return;
    path = "";
    live.reset();
    pending.clear();
    updateNewStatus();
    controller?.abort();
    controller = null;
    origin = null;
    entries = [];
    updaters = [];
    activityText.reset();
    rowByOperation.clear();
    rows.replaceChildren();
    panel.hidden = true;
    back.hidden = true;
    nav.removeAttribute("aria-current");
    ctx.end();
  }

  function rememberTicket(link, id = Number(link?.closest("[data-activity-entry]")?.dataset.activityEntry) || null) {
    origin = {
      id,
      scroll: panel.scrollTop,
      top: link?.getBoundingClientRect().top,
    };
  }

  function focusReturn() {
    if (!origin) return;
    const { id, scroll, top } = origin;
    origin = null;
    const link = operationLink(id);
    if (link && Number.isFinite(top)) panel.scrollTop += link.getBoundingClientRect().top - top;
    else panel.scrollTop = scroll;
    (link || heading).focus({ preventScroll: true });
  }

  async function restoreOrigin(rowId, position, isCurrent) {
    // New events can push the original row beyond the last loaded page.
    // Stop at its ordering key even if the row has since been removed.
    function needsPage() {
      const last = historyTail;
      return entries.length < position?.loaded || (last && position?.createdAt &&
        (last.createdAt > position.createdAt || (last.createdAt === position.createdAt && last.id > rowId)));
    }
    while (isCurrent() && !controller && !failed && nextCursor && needsPage()) {
      const before = entries.length;
      await loadPage({ restoring: true });
      if (entries.length <= before) break;
    }
    if (!isCurrent()) return;
    activityText.restore(position?.expandedText ?? position?.expandedComments, entries, position?.expandedSources);
    const link = operationLink(rowId);
    if (link && Number.isFinite(position?.top)) panel.scrollTop += link.getBoundingClientRect().top - position.top;
    else if (Number.isFinite(position?.scroll)) panel.scrollTop = position.scroll;
    rememberTicket(link, rowId);
  }

  function markUnavailable(ticketId) {
    unavailable.add(ticketId);
    entries = entries.map(entry => entry.ticketId === ticketId ? { ...entry, ticketId: null } : entry);
    renderRows();
  }

  function filter() {
    ctx.navigate(activityPath(boardSelect.value, updaterSelect.value, kindSelect.value));
  }

  for (const select of [boardSelect, updaterSelect, kindSelect]) select.addEventListener("change", filter);
  rows.addEventListener("click", event => activityText.handleClick(event, entries));
  panel.addEventListener("click", event => {
    const link = event.target.closest("a[href]");
    if (!link || !isPlainLinkClick(event) || link.target || link.hasAttribute("download")) return;
    const row = link.closest("[data-activity-entry]");
    const ticketId = Number(/^\/tickets\/([1-9]\d*)$/.exec(link.getAttribute("href"))?.[1]);
    if (!row || !Number.isSafeInteger(ticketId)) return;
    event.preventDefault();
    rememberTicket(row.querySelector("[data-activity-ticket]"), Number(row.dataset.activityEntry));
    void ctx.openTicket(ticketId);
  });
  more.addEventListener("click", () => { void loadPage(); });
  newButton.addEventListener("click", () => applyPending({ jump: true }));
  back.addEventListener("mousedown", event => event.preventDefault());
  back.addEventListener("click", () => { void ctx.requestCloseEditor(); });

  return {
    get active() { return Boolean(path); },
    get path() { return path; },
    get rowId() { return origin?.id ?? null; },
    enter, leave, markUnavailable, focusReturn,
    focusHeading: () => heading.focus({ preventScroll: true }),
    get position() {
      return { loaded: entries.length, scroll: origin?.scroll ?? panel.scrollTop, top: origin?.top,
        expandedText: activityText.expandedIds,
        expandedSources: activityText.expandedSourceIds,
        createdAt: entries.find(entry => entry.id === origin?.id)?.createdAt };
    },
    restoreOrigin,
  };
}
