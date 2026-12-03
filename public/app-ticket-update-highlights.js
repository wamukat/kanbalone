import { t } from "./app-i18n.js";
import { readTicketPage, ticketPageUrl } from "./app-ticket-pages.js";

const duration = 3000;
const fadeDuration = 500;

// Virtual windows render overscan, and Kanban also clips cards inside lanes.
function isVisible(element) {
  if (!element?.getClientRects().length || getComputedStyle(element).visibility !== "visible") return false;
  const rect = element.getBoundingClientRect();
  let left = Math.max(rect.left, 0), top = Math.max(rect.top, 0);
  let right = Math.min(rect.right, document.documentElement.clientWidth);
  let bottom = Math.min(rect.bottom, document.documentElement.clientHeight);
  for (let parent = element.parentElement; parent && left < right && top < bottom; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.overflowX === "visible" && style.overflowY === "visible") continue;
    const bounds = parent.getBoundingClientRect();
    if (style.overflowX !== "visible") {
      const edge = bounds.left + parent.clientLeft;
      left = Math.max(left, edge);
      right = Math.min(right, edge + parent.clientWidth);
    }
    if (style.overflowY !== "visible") {
      const edge = bounds.top + parent.clientTop;
      top = Math.max(top, edge);
      bottom = Math.min(bottom, edge + parent.clientHeight);
    }
  }
  return left < right && top < bottom;
}

export function createTicketUpdateHighlights({ state, elements, scopeKey, api }) {
  let scope;
  let kanbanRendered;
  let animationFrame;
  let timer;
  let olderLookup;
  const pending = new Set();
  const pendingOlder = new Map();
  const active = new Map();
  const overlays = new Map();

  function removeOverlay(node, overlay) {
    overlay.remove();
    node.removeAttribute("data-external-ticket-update");
  }

  function clear() {
    pending.clear();
    pendingOlder.clear();
    olderLookup?.controller.abort();
    olderLookup = undefined;
    active.clear();
    for (const [node, overlay] of overlays) removeOverlay(node, overlay);
    overlays.clear();
    clearTimeout(timer);
  }

  function captureScope() {
    const key = document.hidden ? null : scopeKey();
    if (scope?.key !== key) {
      clear();
      scope = { key };
    }
    return key ? scope : null;
  }

  function schedule() {
    if (animationFrame !== undefined || (!pending.size && !pendingOlder.size && !active.size && !overlays.size)) return;
    animationFrame = requestAnimationFrame(() => {
      animationFrame = undefined;
      reconcile();
    });
  }

  const observer = new MutationObserver(schedule);
  for (const host of [elements.laneBoard, elements.listBoard, elements.groupBoard]) {
    observer.observe(host, { childList: true, subtree: true });
  }
  window.addEventListener("scroll", schedule, { capture: true, passive: true });
  window.addEventListener("resize", schedule);
  document.addEventListener("visibilitychange", captureScope);

  function collapsedLane(laneId) {
    return elements.laneBoard.querySelector(`.lane-collapsed-button[data-lane-id="${laneId}"]`);
  }

  function findTarget(id, laneId) {
    if (state.viewMode === "list") {
      return elements.listBoard.querySelector(`[data-list-row-ticket-id="${id}"]:not([data-reference-parent])`);
    }
    if (state.viewMode === "group") {
      return elements.groupBoard.querySelector(`[data-group-row-id="${id}"]:not(.group-ticket-context)`);
    }
    if (!laneId) return null;
    return collapsedLane(laneId)
      ?? elements.laneBoard.querySelector(`.lane[data-lane-id="${laneId}"] .ticket-card[data-ticket-id="${id}"]`);
  }

  function show(id, olderCompletion) {
    const previous = active.get(id);
    active.set(id, { until: performance.now() + duration, olderCompletion, shown: previous?.shown ?? false });
  }

  async function scanCompletion(laneId, detail, remaining, signal, current, found) {
    const initial = detail.completionPages?.[laneId];
    let cursor = initial?.nextCursor;
    if (!cursor) return true;
    if (!initial.ticketRevision) return false;
    const seen = new Set();
    try {
      while (cursor && remaining.size && current() && !seen.has(cursor)) {
        seen.add(cursor);
        const page = readTicketPage(await api(ticketPageUrl(initial.url, 200, cursor), { signal }));
        if (!current() || page.ticketRevision !== initial.ticketRevision) return false;
        cursor = page.page.nextCursor;
        for (const ticket of page.tickets) {
          if (remaining.delete(ticket.id)) found(ticket.id);
        }
      }
      return !cursor || !remaining.size;
    } catch {
      // A superseded cursor or read failure leaves the board's saved render intact.
      return false;
    }
  }

  // Completion's first page is a preview. A folded completion lane still
  // represents the full filtered lane, so consult its matching pages only
  // when a visible strip may contain an otherwise missing affected ticket.
  async function discoverOlderCompletion(owner, detail, now) {
    if (olderLookup && olderLookup.detail !== detail) {
      olderLookup.controller.abort();
      olderLookup = undefined;
    }
    if (olderLookup) return;
    const candidates = new Map();
    let deadline = now;
    for (const [id, candidate] of pendingOlder) {
      if (candidate.attempt === detail) continue;
      candidate.attempt = detail;
      candidates.set(id, candidate);
      deadline = Math.max(deadline, candidate.until);
    }
    if (!candidates.size) return;
    const request = { detail, controller: new AbortController() };
    olderLookup = request;
    const remaining = new Set(candidates.keys());
    const signal = AbortSignal.any([request.controller.signal, AbortSignal.timeout(Math.ceil(deadline - now))]);
    const ownsDetail = () => olderLookup === request && state.boardDetail === detail && captureScope() === owner;
    const current = () => ownsDetail() && !signal.aborted && !elements.editorDialog.open && !elements.uxDialog.open;
    const results = await Promise.all(Object.keys(detail.completionPages ?? {}).map(async (key) => {
      const laneId = Number(key);
      if (!isVisible(collapsedLane(laneId))) return true;
      return scanCompletion(laneId, detail, remaining, signal, current, (id) => {
        const candidate = candidates.get(id);
        if (pendingOlder.get(id) !== candidate || candidate.until <= performance.now()) return;
        pendingOlder.delete(id);
        if (isVisible(collapsedLane(laneId))) {
          show(id, { laneId, verifiedDetails: new WeakSet([detail]) });
          schedule();
        }
      });
    }));
    if (olderLookup !== request) return;
    if (current() && results.every(Boolean)) {
      for (const [id, candidate] of candidates) {
        if (pendingOlder.get(id) === candidate) pendingOlder.delete(id);
      }
    }
    if (olderLookup === request) olderLookup = undefined;
    schedule();
  }

  // Revalidate only already-lit older matches against the upcoming detail.
  // The accepted detail stays visible during the bounded read.
  function verifyOlderCompletion(nextDetail, refreshSignal) {
    const owner = captureScope();
    const previousDetail = state.boardDetail;
    const candidates = new Map();
    const now = performance.now();
    let deadline = now;
    for (const [id, record] of active) {
      const older = record.olderCompletion;
      if (!older?.verifiedDetails.has(previousDetail) || record.until <= now
          || !nextDetail.completionPages?.[older.laneId]?.nextCursor) continue;
      if (!candidates.has(older.laneId)) candidates.set(older.laneId, new Map());
      candidates.get(older.laneId).set(id, record);
      deadline = Math.max(deadline, record.until);
    }
    if (!candidates.size || !owner) return;
    const loaded = new Set(nextDetail.tickets.map(ticket => ticket.id));
    const signal = AbortSignal.any([refreshSignal, AbortSignal.timeout(Math.ceil(deadline - now))]);
    const current = () => !signal.aborted && captureScope() === owner && state.boardDetail === previousDetail;
    return Promise.all([...candidates].map(([laneId, records]) => {
      const remaining = new Set([...records.keys()].filter(id => !loaded.has(id)));
      if (!isVisible(collapsedLane(laneId))) return;
      return scanCompletion(laneId, nextDetail, remaining, signal, current, (id) => {
        const record = records.get(id);
        if (active.get(id) === record && record.until > performance.now()) {
          record.olderCompletion.verifiedDetails.add(nextDetail);
        }
      });
    }));
  }

  function reconcile() {
    clearTimeout(timer);
    const owner = captureScope();
    if (!owner) return;
    const kanban = state.viewMode === "kanban";
    const waitingForKanban = kanban && kanbanRendered !== state.boardDetail;
    const detail = waitingForKanban ? kanbanRendered : state.boardDetail;
    const lanes = kanban ? new Map((detail?.tickets ?? []).map(ticket => [ticket.id, ticket.laneId])) : new Map();
    const now = performance.now();
    let next = Infinity;
    const unobstructed = !elements.editorDialog.open && !elements.uxDialog.open;
    if (pending.size && !waitingForKanban) {
      for (const id of pending) {
        if (!unobstructed) break;
        const laneId = lanes.get(id);
        const previous = active.get(id)?.olderCompletion;
        const proven = previous?.verifiedDetails.has(detail) ? previous : undefined;
        if (isVisible(findTarget(id, laneId ?? proven?.laneId))) {
          pendingOlder.delete(id);
          show(id, laneId ? undefined : proven);
        } else if (kanban && !lanes.has(id) && !pendingOlder.has(id)) {
          pendingOlder.set(id, { until: now + duration, attempt: undefined });
        }
      }
      pending.clear();
    }
    for (const [id, candidate] of pendingOlder) {
      if (candidate.until <= now) pendingOlder.delete(id);
      else if (!waitingForKanban && lanes.has(id)) {
        pendingOlder.delete(id);
        if (unobstructed && isVisible(findTarget(id, lanes.get(id)))) show(id);
      } else next = Math.min(next, candidate.until - now);
    }
    if (!waitingForKanban && detail && unobstructed) void discoverOlderCompletion(owner, detail, now);
    const targets = new Map();
    for (const [id, record] of active) {
      const remaining = record.until - now;
      if (remaining <= 0) {
        active.delete(id);
        continue;
      }
      const older = record.olderCompletion;
      const olderLane = older?.verifiedDetails.has(detail) ? older.laneId : undefined;
      const node = findTarget(id, lanes.get(id) ?? olderLane);
      if (node && (!olderLane || !waitingForKanban || older.verifiedDetails.has(state.boardDetail) || overlays.has(node))) {
        if (!targets.has(node)) targets.set(node, []);
        targets.get(node).push(record);
      }
      next = Math.min(next, remaining > fadeDuration ? remaining - fadeDuration : remaining);
    }
    for (const [node, overlay] of overlays) {
      if (targets.has(node)) continue;
      removeOverlay(node, overlay);
      overlays.delete(node);
    }
    for (const [node, records] of targets) {
      const fading = records.every(record => record.until - now <= fadeDuration);
      if (!overlays.has(node)) {
        const overlay = document.createElement("span");
        overlay.className = "external-ticket-update-layer";
        if (!records.some(record => record.shown) && !fading) overlay.classList.add("entering");
        const label = document.createElement("span");
        label.className = "external-ticket-update-label";
        label.textContent = t("Updated");
        overlay.append(label);
        node.append(overlay);
        overlays.set(node, overlay);
      }
      for (const record of records) record.shown = true;
      node.dataset.externalTicketUpdate = fading ? "fading" : "active";
    }
    if (Number.isFinite(next)) timer = setTimeout(schedule, Math.max(1, next));
  }

  return {
    captureScope,
    verifyOlderCompletion,
    hasPending(id) {
      return Boolean(captureScope()) && pending.has(id);
    },
    clear() {
      clear();
      scope = undefined;
    },
    enqueue(updates) {
      const owner = captureScope();
      for (const [id, received] of updates) {
        if (owner && received.scope === owner) pending.add(id);
      }
      schedule();
    },
    kanbanDidRender(detail) {
      kanbanRendered = detail;
      schedule();
    },
  };
}
