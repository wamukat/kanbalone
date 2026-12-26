import { getLocale, t } from "./app-i18n.js";
import { activityLaneChange, activityMessage } from "./app-ticket-history.js";
import { icon } from "./icons.js";

export function activityPath(boardId, updater) {
  const params = new URLSearchParams();
  if (boardId) params.set("boardId", boardId);
  if (updater) params.set("updater", updater);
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

function operationIcon(action, laneChange) {
  if (laneChange || ["ticket_moved_board", "ticket_transitioned"].includes(action)) return "arrow-right";
  if (action.startsWith("comment_")) return "message-square";
  if (action.startsWith("task_")) return "list-checks";
  if (action === "ticket_created") return "plus";
  if (action === "ticket_archived") return "archive";
  if (action === "ticket_restored") return "rotate-ccw";
  if (action === "ticket_deleted") return "trash-2";
  return "pencil";
}

export function createActivity(ctx) {
  const { api, escapeHtml: esc, state } = ctx;
  const panel = document.querySelector("#activity-panel");
  const heading = panel.querySelector("#activity-heading");
  const boardSelect = panel.querySelector("#activity-board");
  const updaterSelect = panel.querySelector("#activity-updater");
  const rows = panel.querySelector("#activity-rows");
  const status = panel.querySelector("#activity-status");
  const more = panel.querySelector("#activity-more");
  const nav = document.querySelector("#activity-nav-link");
  const back = document.querySelector("#return-activity");
  let path = "";
  let boardId = "";
  let updater = "";
  let entries = [];
  let updaters = [];
  let nextCursor = null;
  let controller = null;
  let failed = false;
  let origin = null;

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
  }

  function renderRow(entry, date) {
    const laneChange = activityLaneChange(entry);
    const glyph = operationIcon(entry.action, laneChange);
    const description = laneChange
      ? `<span>${esc(laneChange[0])}</span>${icon("arrow-right")}<span class="visually-hidden"> → </span><span>${esc(laneChange[1])}</span>`
      : esc(activityMessage(entry));
    const ticket = `<span class="activity-ticket-id">#${entry.subjectTicketId}</span> <bdi>${esc(entry.ticketTitle ?? t("Deleted ticket"))}</bdi>`;
    return `<tr data-activity-entry="${entry.id}">
      <td><time datetime="${esc(entry.createdAt)}">${Number.isNaN(+date) ? "—" : timeFormat.format(date)}</time></td>
      <td><bdi class="record-updater">${esc(entry.updater ?? t("Unrecorded"))}</bdi></td>
      <td><div class="activity-feed-action">
        <span class="activity-glyph" data-glyph="${glyph}">${icon(glyph)}</span>
        <span class="activity-feed-description">${description}</span>
      </div></td>
      <td>${entry.ticketId ? `<a class="activity-ticket-link" href="/tickets/${entry.ticketId}" data-activity-ticket="${entry.ticketId}">${ticket}</a>` : `<span class="muted">${ticket}</span>`}</td>
      ${boardId ? "" : `<td><bdi>${esc(entry.boardName)}</bdi></td>`}
    </tr>`;
  }

  function renderRows() {
    if (!entries.length) {
      rows.replaceChildren();
      return;
    }
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    let lastDay = null;
    let body = "";
    for (const entry of entries) {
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
      body += renderRow(entry, date);
    }
    rows.innerHTML = `<div class="activity-feed-table-wrap"><table class="activity-feed-table" aria-labelledby="activity-heading">
      <colgroup><col class="activity-time-col"><col class="activity-operator-col"><col class="activity-action-col"><col>${boardId ? "" : '<col class="activity-board-col">'}</colgroup>
      <thead><tr>
        <th scope="col">${t("Time")}</th><th scope="col">${t("Operator")}</th>
        <th scope="col">${t("Action taken")}</th><th scope="col">${t("Ticket")}</th>
        ${boardId ? "" : `<th scope="col">${t("Board")}</th>`}
      </tr></thead>${body}</tbody></table></div>`;
  }

  function updateStatus() {
    status.textContent = controller ? t("Loading...") : failed ? t("Could not load activity.") :
      !entries.length ? t(boardId || updater ? "No activity matches these filters." : "No activity yet.") : "";
    more.hidden = Boolean(controller) || (!failed && !nextCursor);
    more.innerHTML = failed ? t("Try again") : icon("arrow-down") + t("Load earlier activity");
  }

  async function loadPage({ restoring = false } = {}) {
    if (controller || !path) return;
    const params = new URLSearchParams({ limit: "50" });
    if (boardId) params.set("boardId", boardId);
    if (updater) params.set("updater", updater);
    if (nextCursor) params.set("cursor", nextCursor);
    const request = new AbortController();
    controller = request;
    failed = false;
    updateStatus();
    try {
      const result = await api(`/api/activity?${params}`, { signal: request.signal });
      if (controller !== request) return;
      const firstAddedId = entries.length && result.activity[0]?.id;
      entries = entries.concat(result.activity);
      nextCursor = result.nextCursor;
      updaters = result.updaters;
      renderFilters();
      renderRows();
      if (!restoring && firstAddedId && (document.activeElement === document.body || document.activeElement === more) && !ctx.editorOpen()) {
        const first = rows.querySelector(`[data-activity-entry="${firstAddedId}"] a`);
        if (first) {
          first.focus({ preventScroll: true });
          first.scrollIntoView({ block: "nearest" });
        }
      }
    } catch (error) {
      if (controller === request) failed = true;
    } finally {
      if (controller === request) {
        controller = null;
        updateStatus();
      }
    }
  }

  async function enter(nextPath, { refresh = false } = {}) {
    if (path === nextPath && !refresh) return;
    if (!path) ctx.begin();
    path = nextPath;
    origin = null;
    const params = new URL(nextPath, location.origin).searchParams;
    const selectedBoard = params.get("boardId");
    boardId = /^[1-9]\d*$/.test(selectedBoard ?? "") && Number.isSafeInteger(Number(selectedBoard)) ? selectedBoard : "";
    updater = params.get("updater") ?? "";
    controller?.abort();
    controller = null;
    nextCursor = null;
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
    controller?.abort();
    controller = null;
    origin = null;
    entries = [];
    updaters = [];
    rows.replaceChildren();
    panel.hidden = true;
    back.hidden = true;
    nav.removeAttribute("aria-current");
    ctx.end();
  }

  function rememberTicket(link) {
    origin = {
      id: Number(link?.closest("[data-activity-entry]")?.dataset.activityEntry) || null,
      scroll: panel.scrollTop,
      top: link?.getBoundingClientRect().top,
    };
  }

  function focusReturn() {
    if (!origin) return;
    const { id, scroll } = origin;
    origin = null;
    panel.scrollTop = scroll;
    const link = id && rows.querySelector(`[data-activity-entry="${id}"] a`);
    (link || heading).focus({ preventScroll: true });
  }

  async function restoreOrigin(rowId, position, isCurrent) {
    // New events can push the original row beyond the last loaded page.
    // Stop at its ordering key even if the row has since been removed.
    function needsPage() {
      const last = entries.at(-1);
      return entries.length < position?.loaded || (last && position?.createdAt &&
        (last.createdAt > position.createdAt || (last.createdAt === position.createdAt && last.id > rowId)));
    }
    while (isCurrent() && !controller && !failed && nextCursor && needsPage()) {
      const before = entries.length;
      await loadPage({ restoring: true });
      if (entries.length <= before) break;
    }
    if (!isCurrent()) return;
    const link = rowId && rows.querySelector(`[data-activity-entry="${rowId}"] a`);
    if (link && Number.isFinite(position?.top)) panel.scrollTop += link.getBoundingClientRect().top - position.top;
    else if (Number.isFinite(position?.scroll)) panel.scrollTop = position.scroll;
    rememberTicket(link);
  }

  function markUnavailable(ticketId) {
    entries = entries.map(entry => entry.ticketId === ticketId ? { ...entry, ticketId: null } : entry);
    renderRows();
  }

  function filter() {
    ctx.navigate(activityPath(boardSelect.value, updaterSelect.value));
  }

  for (const select of [boardSelect, updaterSelect]) select.addEventListener("change", filter);
  panel.addEventListener("click", event => {
    const link = event.target.closest("[data-activity-ticket]");
    if (!link || !isPlainLinkClick(event)) return;
    event.preventDefault();
    rememberTicket(link);
    void ctx.openTicket(Number(link.dataset.activityTicket));
  });
  more.addEventListener("click", () => { void loadPage(); });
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
        createdAt: entries.find(entry => entry.id === origin?.id)?.createdAt };
    },
    restoreOrigin,
  };
}
