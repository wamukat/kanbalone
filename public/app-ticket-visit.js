import { createVisitGutter } from "./app-ticket-visit-gutter.js";
import { t } from "./app-i18n.js";
import { createTicketVisitStore, compareVisitOrder, isTicketVisit } from "./app-ticket-visit-store.js";
import { createVisitMarkdown } from "./app-ticket-visit-markdown.js";
import { setSectionHelpExpanded } from "./app-section-help.js";
import { renderTicketVisit } from "./app-ticket-visit-renderer.js";

// The detail, Task list and comparison are independent reads. Never advance the
// saved observation to an endpoint that the current ticket did not display.
function matchesDetail(ticket, state) {
  if (!ticket || ticket.title !== state.title || ticket.bodyMarkdown !== state.bodyMarkdown ||
      ticket.priority !== state.priority || ticket.isArchived !== state.isArchived ||
      ticket.boardName !== state.board.label || ticket.laneName !== state.lane?.label ||
      ticket.group?.name !== state.group?.label || ticket.parent?.title !== state.parent?.label ||
      ticket.laneId !== (state.lane?.id ?? null) || ticket.parentTicketId !== (state.parent?.id ?? null) ||
      (ticket.groupId ?? null) !== (state.group?.id ?? null)) return false;
  return ["comments", "tags", "children", "blockers", "blockedBy", "related"].every(key => {
    const rows = new Map(ticket[key].map(row => [row.id, row]));
    return rows.size === state[key].length && state[key].every(item => {
      const row = rows.get(item.id);
      if (!row) return false;
      if (key === "comments") return row.bodyMarkdown === item.bodyMarkdown && row.updater === item.updater;
      if (key === "tags") return row.name === item.label && row.color === item.color;
      return row.title === item.label;
    });
  });
}

function matchesTasks(tasks, shown) {
  return tasks.length === shown.length && tasks.every((task, i) => {
    const item = shown[i];
    return task.number === item.number && task.bodyMarkdown === item.bodyMarkdown && task.done === item.done;
  });
}

export function createTicketVisitModule({ dialog, normal, api, escapeHtml, showActivity, refreshNormal, displayedTicket, displayedTasks }) {
  const controls = dialog.querySelector("#ticket-visit-controls");
  const toggle = dialog.querySelector("#ticket-visit-toggle");
  const bodyLink = controls.querySelector('[data-ticket-jump="body"]');
  const relationLink = controls.querySelector('[data-ticket-jump="relations"]');
  const taskLink = controls.querySelector('[data-ticket-jump="tasks"]');
  const taskProgress = taskLink.querySelector("#ticket-task-progress");
  const changes = dialog.querySelector("#ticket-visit-changes");
  const content = dialog.querySelector("#ticket-visit-content");
  const updateNotice = dialog.querySelector("#ticket-visit-update");
  const unavailableNotice = updateNotice.querySelector("[data-visit-unavailable]");
  const comparisonNotice = updateNotice.querySelector("[data-visit-comparison-range]");
  const currentNotice = updateNotice.querySelector("[data-visit-current-update]");
  const unverifiedNotice = updateNotice.querySelector("[data-visit-unverified]");
  const storageNotice = dialog.querySelector("#ticket-visit-storage");
  const scroll = dialog.querySelector(".editor-scroll");
  const gutter = createVisitGutter({ dialog, normal, displayedTicket, scroll, api });
  const store = createTicketVisitStore();
  let viewing = false;
  let mode = "loading";
  let hasBaseline = false;
  let session;
  let fullText = [];
  const markdown = createVisitMarkdown({ content, scroll, api });
  let scrollTops = { normal: 0, changes: 0 };

  function syncUpdateNotice() {
    const available = !session?.unavailable;
    if (session?.normalStale || session?.awaitingTasks) {
      const tasks = displayedTasks({ requireCurrent: false });
      session.awaitingTasks = tasks == null;
      session.normalStale = !matchesDetail(displayedTicket(), session.latest.state)
        || (tasks != null && !matchesTasks(tasks, session.latest.state.tasks));
    }
    unavailableNotice.hidden = available;
    comparisonNotice.hidden = !(available && mode === "changes" && session?.didUpdate);
    const normalView = available && mode === "normal";
    unverifiedNotice.hidden = !(normalView && session?.unverified);
    currentNotice.hidden = !(normalView && session?.normalStale && !session.unverified);
    updateNotice.hidden = unavailableNotice.hidden && comparisonNotice.hidden && currentNotice.hidden && unverifiedNotice.hidden;
  }

  function applyMode() {
    normal.hidden = !viewing || mode !== "normal";
    changes.hidden = !viewing || mode === "normal";
    controls.hidden = !viewing || mode === "loading";
    toggle.hidden = !hasBaseline;
    toggle.setAttribute("aria-expanded", String(mode === "changes"));
    if (session?.result) {
      const showComparison = mode === "changes";
      const notices = showComparison ? content.querySelector("[data-visit-notices]") ?? changes : normal;
      notices.prepend(updateNotice);
      notices.append(storageNotice);
    }
    syncUpdateNotice();
    gutter.show(viewing && mode === "normal");
  }

  function switchMode(next) {
    if (next === mode || (next === "changes" && !hasBaseline)) return;
    scrollTops[mode] = scroll.scrollTop;
    mode = next;
    applyMode();
    scroll.scrollTop = scrollTops[mode];
    if (mode === "normal" && session?.normalStale) void refreshCurrentView(session);
  }

  function reveal(target, section = target) {
    if (!target || !section || !target.getClientRects().length) return;
    scroll.scrollTop += section.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    target.focus({ preventScroll: true });
  }

  dialog.addEventListener("click", event => {
    const link = event.target.closest("a[data-ticket-jump]");
    if (!link) return;
    event.preventDefault();
    if (controls.hidden || link.hidden) return;
    switchMode("normal");
    const section = normal.querySelector(link.getAttribute("href"));
    if (!section) return;
    switch (link.dataset.ticketJump) {
      case "body": {
        const bodyTabs = normal.querySelector("#ticket-body-tabs");
        const input = section.querySelector("[data-detail-body-input]");
        if (!bodyTabs.hidden) reveal(input ?? bodyTabs.querySelector('[aria-selected="true"]'), bodyTabs);
        else reveal(input ?? section, section);
        break;
      }
      case "tasks":
        reveal(section.querySelector("#ticket-tasks-heading:not([hidden]), #ticket-task-add"), section);
        break;
      case "records":
        reveal(section.querySelector('[aria-selected="true"]'), section);
        break;
      default:
        reveal(section);
        break;
    }
  });

  function syncTaskProgress(summary) {
    if (session?.result?.current && summary) {
      const view = session;
      queueMicrotask(() => {
        if (!view.isCurrent()) return;
        writeOutcome(view);
        syncUpdateNotice();
      });
    }
    taskProgress.textContent = summary?.total ? `${summary.done}/${summary.total}` : "";
    taskProgress.hidden = !summary?.total;
    taskLink.setAttribute("aria-label", summary?.total ? t("Tasks completed: {done} of {total}", summary) : t("Tasks"));
  }

  function syncRelationLink(available) {
    if (!available && document.activeElement === relationLink) bodyLink.focus({ preventScroll: true });
    relationLink.hidden = !available;
  }

  function writeOutcome(view) {
    if (!viewing || !view.isCurrent() || !view.result?.current || view.result.saveError || view.saving) return;
    const tasks = displayedTasks();
    if (!tasks || view.didUpdate) return;
    const shown = view.result.current.state;
    if (!matchesTasks(tasks, shown.tasks) || !matchesDetail(displayedTicket(), shown)) {
      view.didUpdate = true;
      view.latest = view.result.current;
      view.normalStale = true;
      gutter.invalidate();
      syncUpdateNotice();
      return;
    }
    view.saving = true;
    // This endpoint has already been rendered. Closing now keeps the saved
    // observation, while an endpoint that arrived after close never reaches here.
    store.save(view.ticketId, view.stored, view.result.current, view.allowRollback).catch(() => {
      if (!view.isCurrent()) return;
      view.result.saveError = true;
      storageNotice.hidden = false;
      const button = content.querySelector('[aria-controls="ticket-visit-guidance"]');
      if (button) {
        setSectionHelpExpanded(button, false);
        button.hidden = true;
        if (document.activeElement === button) content.querySelector("[data-visit-history]")?.focus();
      }
    });
  }

  function setViewing(visible) {
    viewing = visible;
    applyMode();
    if (session) writeOutcome(session);
  }

  function reset() {
    if (session) {
      clearTimeout(session.checkTimer);
      session.controller.abort();
    }
    gutter.reset();
    session = undefined;
    mode = "loading";
    hasBaseline = false;
    scrollTops = { normal: 0, changes: 0 };
    render({ kind: "loading" });
    storageNotice.hidden = true;
    applyMode();
  }

  function render(result) {
    markdown.reset();
    fullText = [];
    const markdownTexts = [];
    let hasChanges = false;
    content.innerHTML = renderTicketVisit(result, escapeHtml, values => fullText.push(values) - 1, value => { hasChanges = value; }, text => markdownTexts.push(text) - 1);
    if (session) markdown.observe(markdownTexts, session);
    storageNotice.hidden = !result.saveError;
    toggle.classList.toggle("has-changes", hasChanges);
    if (hasChanges) gutter.prepare(session, content, markdownTexts);
  }

  async function refreshCurrentView(view) {
    if (view.unavailable || view.normalRefreshed === view.latest || view.refreshingNormal) return;
    const snapshot = view.latest;
    view.refreshingNormal = true;
    try {
      if (await refreshNormal()) view.normalRefreshed = snapshot;
    } finally {
      view.refreshingNormal = false;
      if (view.isCurrent()) syncUpdateNotice();
    }
  }

  async function open(ticketId, boardId, isDialogCurrent) {
    if (session || !viewing) return;
    const controller = new AbortController();
    const view = { ticketId, controller, isCurrent };
    function isCurrent() {
      return session === view && !controller.signal.aborted && isDialogCurrent();
    }
    session = view;
    const url = "/api/tickets/" + ticketId + "/change-snapshot";
    view.url = url;
    let saveError = false;
    const stored = await store.read(ticketId).catch(() => { saveError = true; });
    if (!isCurrent()) return;
    try {
      const snapshot = await api(url, { signal: controller.signal });
      if (!isCurrent()) return;
      const visitId = crypto.getRandomValues(new Uint32Array(3)).join("-");
      const current = { ...snapshot, seenAt: Date.now(), visitId };
      if (current.ticketId !== ticketId || current.state?.board?.id !== boardId || typeof current.fingerprint !== "string") {
        throw new Error("Snapshot does not match the displayed ticket");
      }
      if (!matchesDetail(displayedTicket(), current.state)) {
        await refreshNormal();
        if (!isCurrent()) return;
        if (!matchesDetail(displayedTicket(), current.state)) throw new Error("Ticket changed during comparison");
      }
      const valid = isTicketVisit(stored, ticketId);
      const order = valid ? compareVisitOrder(current, stored) : 0;
      const matches = order > 0 || (order === 0 && stored?.stateFingerprint === current.stateFingerprint);
      const before = valid && stored.series === current.series && matches ? stored : undefined;
      view.stored = stored;
      view.allowRollback = valid && stored.series === current.series && order < 0;
      view.result = { before, current, kind: stored && !before ? "expired" : "ready", saveError };
      hasBaseline = Boolean(before);
      render(view.result);
      mode = "normal";
      applyMode();
      writeOutcome(view);
      if (view.checkQueued) scheduleUpdateCheck();
    } catch {
      if (!isCurrent()) return;
      const before = isTicketVisit(stored, ticketId) ? stored : undefined;
      view.result = { before, kind: "error" };
      hasBaseline = Boolean(before);
      mode = hasBaseline ? "changes" : "normal";
      render(view.result);
      applyMode();
    }
  }

  function scheduleUpdateCheck() {
    const view = session;
    if (!view || !view.isCurrent() || view.unavailable) return;
    view.checkQueued = true;
    if (!view.result?.current || view.checking || view.checkTimer) return;
    view.checkTimer = setTimeout(async () => {
      view.checkTimer = undefined;
      if (!view.isCurrent()) return;
      view.checking = true;
      view.checkQueued = false;
      let needsSnapshot = false;
      try {
        const options = { signal: view.controller.signal };
        const metadata = await api(view.url + "?metadataOnly=true", options);
        const checked = view.latest ?? view.result.current;
        if (!view.isCurrent() || metadata.series !== checked.series) return;
        if (metadata.fingerprint === checked.fingerprint) {
          view.retryingSnapshot = false;
          view.unverified = false;
          syncUpdateNotice();
          return;
        }
        // The comparison already has a fixed endpoint. Only the normal
        // view needs the full state to tell whether it is up to date.
        view.didUpdate = true;
        gutter.invalidate();
        syncUpdateNotice();
        needsSnapshot = true;
        const latest = await api(view.url, options);
        if (!view.isCurrent() || latest.ticketId !== view.ticketId
          || latest.series !== checked.series || compareVisitOrder(latest, checked) < 0
          || latest.fingerprint === checked.fingerprint) return;
        view.retryingSnapshot = false;
        view.unverified = false;
        view.latest = latest;
        // The opening Task read can finish after this snapshot. Recheck
        // those rows when they arrive, even if the queued refresh fails.
        view.awaitingTasks = true;
        syncUpdateNotice();
        if (viewing && mode === "normal" && view.normalStale) void refreshCurrentView(view);
      } catch (error) {
        if (!view.isCurrent()) return;
        if (error.status === 404) {
          view.unavailable = true;
          gutter.invalidate();
          syncUpdateNotice();
        } else if (view.retryingSnapshot) {
          view.retryingSnapshot = false;
          view.unverified = true;
          syncUpdateNotice();
        } else if (needsSnapshot) {
          view.retryingSnapshot = true;
          view.checkQueued = true;
        }
      } finally {
        view.checking = false;
        if (view.checkQueued && view.isCurrent()) scheduleUpdateCheck();
      }
    }, 150);
  }

  toggle.addEventListener("click", () => switchMode(mode === "normal" ? "changes" : "normal"));

  changes.addEventListener("click", event => {
    if (!event.target.closest("[data-visit-history]")) return;
    switchMode("normal");
    void showActivity(session?.result);
    const activityTab = normal.querySelector("#activity-tab-button");
    activityTab.focus({ preventScroll: true });
    scroll.scrollTop += activityTab.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
  });
  changes.addEventListener("toggle", event => {
    const details = event.target;
    if (!(details instanceof HTMLDetailsElement) || !details.hasAttribute("data-visit-full-text")) return;
    const panel = details.querySelector("[data-visit-full-text-content]");
    const values = fullText[Number(details.dataset.visitFullText)];
    if (!details.open || !values) {
      panel.replaceChildren();
      return;
    }
    panel.replaceChildren(...values.map((value, index) => {
      const container = document.createElement("div");
      if (values.length === 2) {
        const label = document.createElement("strong");
        label.textContent = t(index === 0 ? "Before" : "After");
        container.append(label);
      }
      const text = document.createElement("p");
      text.textContent = value;
      container.append(text);
      return container;
    }));
  }, true);

  return { open, reset, setViewing, scheduleUpdateCheck, syncTaskProgress, syncRelationLink, syncUpdateNotice };
}
