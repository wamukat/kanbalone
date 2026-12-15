import { t } from "./app-i18n.js";
import { actionDefinitionsPath, createInboxActionEditor, inboxRequestId } from "./app-inbox-editor.js";
import { hasManualChange, inboxDraft, renderInbox } from "./app-inbox-render.js";

function read(storage, key, fallback) {
  try { return JSON.parse(globalThis[storage].getItem(key)) ?? fallback; }
  catch { return fallback; }
}

function write(storage, key, value) {
  try { globalThis[storage].setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

const local = "localStorage";
const session = "sessionStorage";
const endpoint = ticketId => `/api/tickets/${ticketId}/inbox-actions`;
const draftKey = actionId => `action:${actionId}`;
const byOldestComment = (a, b) => (Date.parse(a.latestComment?.createdAt) || 0) - (Date.parse(b.latestComment?.createdAt) || 0) || a.id - b.id;

function renderInboxCommentImages(html) {
  const markup = document.createElement("template");
  markup.innerHTML = html;
  // Selecting a request automatically should only load Kanbalone attachments.
  for (const image of markup.content.querySelectorAll("img")) {
    if (!/^\/api\/attachments\/[a-f0-9]{64}$/.test(image.getAttribute("src") ?? "")) image.replaceWith(image.alt);
  }
  return markup.innerHTML;
}

export function createInbox({ panel, api, sendJson, esc, refresh, goNext, repaint, schedule }) {
  let live;
  let editor;
  let data;
  let focusedRow;
  let savedMarkup;
  const memorySessions = new Map();
  const memoryHolds = new Map();

  function reset(id) {
    const key = `kanbalone:inbox:${id}`;
    live = {
      key, held: new Set(id ? memoryHolds.get(key) ?? read(local, `${key}:held`, []) : []),
      session: (id && (memorySessions.get(key) ?? read(session, key, null))) || { drafts: {}, history: [], pending: null },
      mode: "target", selection: {}, supplement: null, manual: new Map(), body: new Set(), originalComments: new Set(),
      texts: new Map(), boards: new Map(), loadingBoards: new Set(), errors: new Map(), failure: "", notice: null, busy: false,
      storageWarning: memoryHolds.has(key) || memorySessions.has(key),
    };
    editor = null;
    data = null;
    focusedRow = null;
    savedMarkup = null;
  }

  function saveSession(scope = live) {
    if (write(session, scope.key, scope.session)) memorySessions.delete(scope.key);
    else {
      memorySessions.set(scope.key, scope.session);
      if (!scope.storageWarning) {
        scope.storageWarning = true;
        if (scope === live) repaint();
      }
    }
  }

  function setHeld(scope, id, held) {
    const key = `${scope.key}:held`;
    scope.held = new Set(memoryHolds.get(scope.key) ?? read(local, key, [...scope.held]));
    if (held) scope.held.add(id);
    else scope.held.delete(id);
    if (write(local, key, [...scope.held])) memoryHolds.delete(scope.key);
    else {
      memoryHolds.set(scope.key, scope.held);
      scope.storageWarning = true;
    }
  }

  function selectedId() {
    return live?.mode === "target" ? Number(live.selection.target) || null : null;
  }

  function trackedIds() {
    return [...new Set([selectedId(), live.notice?.undoneId, ...live.held, ...live.session.history.map(entry => entry.ticketId)].filter(Boolean))];
  }

  function currentTicket(id) {
    return data.page.tickets.find(row => row.id === id) ?? data.page.trackedTickets?.find(row => row.id === id);
  }

  function hasDraft(id) {
    const entry = live.session.drafts[id];
    return Boolean(entry && ((entry.manual && hasManualChange(entry.manual)) || Object.values(entry.supplements ?? {}).some(text => text.trim())));
  }

  function model() {
    const { view, page, catalog, index } = data;
    const { mode, held, session: { history, drafts, pending } } = live;
    const tracked = new Map([...(page.trackedTickets ?? []), ...page.tickets].map(row => [row.id, row]));
    const heldRows = [...tracked.values()].filter(row => held.has(row.id))
      .sort((a, b) => Number(!a.latestComment) - Number(!b.latestComment) || byOldestComment(a, b));
    const answered = new Set(history.filter(entry => {
      const row = tracked.get(entry.ticketId);
      return row && row.actionToken === entry.actionToken;
    }).map(entry => entry.ticketId));
    const heldCount = heldRows.length;
    const targetCount = Math.max(0, page.total - heldCount - [...answered].filter(id => !held.has(id)).length);
    const outside = mode === "target" && !live.advance && tracked.get(selectedId());
    const targetRows = page.tickets.filter(row => !held.has(row.id));
    const pinned = outside && !held.has(outside.id) && !targetRows.some(row => row.id === outside.id) ? outside : null;
    const rows = mode === "held" ? heldRows : mode === "history" ? history : pinned ? [pinned, ...targetRows] : targetRows;
    const unaddressed = mode === "target" ? rows.filter(row => !answered.has(row.id)) : rows;
    const slot = row => String(row.requestId ?? row.id);
    const next = live.advance?.map(id => unaddressed.find(row => row.id === id)).find(Boolean);
    const activeRow = live.advance
      ? next ?? unaddressed[0] ?? null
      : rows.find(row => slot(row) === live.selection[mode]) ?? unaddressed[0] ?? null;
    live.selection[mode] = activeRow ? slot(activeRow) : null;
    const ticket = activeRow?.ticket ?? activeRow;
    const presets = live.boards.get(ticket?.boardId);
    return {
      view, page, catalog, mode, rows, activeRow, targetCount, heldCount, answered, history, rowDraft: hasDraft, drafts,
      details: ticket && !activeRow.ticket ? detailsFor(ticket) : {},
      manualOpen: live.manual.get(ticket?.id) ?? presets?.actions.length === 0,
      presetBoard: ticket?.boardId, presets, boardError: live.errors.get(ticket?.boardId),
      supplementId: live.supplement?.ticketId === ticket?.id ? live.supplement?.actionId : null,
      notice: live.notice, failure: live.failure, pending, busy: live.busy, disabled: Boolean(live.busy || pending), index,
      undoneOutside: live.notice?.checked && !currentTicket(live.notice.undoneId),
      pinnedId: pinned?.id, storageWarning: live.storageWarning,
    };
  }

  function detailsFor(row) {
    const comment = row.latestComment;
    const bodyKey = textKey(row, "body");
    const commentKey = textKey(row, "comment");
    const commentText = live.texts.get(commentKey);
    return {
      body: live.body.has(row.id) ? live.texts.get(bodyKey) ?? {} : null,
      comment: comment && (commentText?.text === undefined && !commentText?.error && !comment.truncated
        ? { text: comment.excerpt } : commentText),
      originalCommentOpen: live.originalComments.has(commentKey),
    };
  }

  function textKey(row, field) {
    return `${row.id}:${field}:${row.actionToken}:${row.latestComment?.id ?? ""}`;
  }

  async function loadText(row, field, scope = live) {
    const key = textKey(row, field);
    if (scope.texts.has(key)) return;
    const repaintIfSelected = () => {
      if (live === scope && focusedRow && textKey(focusedRow, field) === key) repaint();
    };
    scope.texts.set(key, {});
    try {
      let text;
      if (field === "comment" && !row.latestComment.truncated) text = row.latestComment.excerpt;
      else {
        const args = new URLSearchParams({ field });
        if (field === "comment") args.set("commentId", row.latestComment.id);
        text = (await api(`/api/custom-views/tickets/${row.id}/text?${args}`)).bodyMarkdown;
      }
      const result = { text };
      if (field === "comment" && text) {
        if (text.length > 100_000) result.previewLimit = true;
        else {
          if (row.latestComment.truncated) {
            // Reading the full text need not wait for the optional preview.
            scope.texts.set(key, { text });
            repaintIfSelected();
          }
          try {
            // Use the same server-side renderer and sanitizer as ticket details.
            const preview = await sendJson("/api/markdown/preview", {
              method: "POST", body: { bodyMarkdown: text },
            });
            result.html = renderInboxCommentImages(preview.bodyHtml);
          } catch { result.previewFailed = true; }
        }
      }
      scope.texts.set(key, result);
    } catch (error) {
      scope.texts.set(key, { error: error.message });
    }
    repaintIfSelected();
  }

  async function loadBoard(boardId, scope = live) {
    if (scope.loadingBoards.has(boardId)) return;
    scope.loadingBoards.add(boardId);
    try {
      scope.boards.set(boardId, await api(actionDefinitionsPath(boardId)));
      scope.errors.delete(boardId);
    } catch (error) {
      scope.errors.set(boardId, error.message);
    } finally {
      scope.loadingBoards.delete(boardId);
    }
    if (live === scope && focusedRow?.boardId === boardId) repaint();
  }

  function render(next) {
    const previous = focusedRow;
    const selected = live.selection[live.mode];
    data = next;
    const state = model();
    focusedRow = state.mode === "history" ? null : state.activeRow;
    const sameTicket = previous?.id === focusedRow?.id;
    if (previous && !sameTicket && selected === String(previous.id) && !live.advance &&
        !live.busy && hasDraft(previous.id) && !state.rows.some(item => item.id === previous.id)) {
      live.notice = state.notice = { message: t("Ticket #{id} left this list. Its draft was kept.", { id: previous.id }) };
    }
    if (focusedRow) {
      state.manualStale = needsReview(focusedRow);
      state.supplementStale = state.supplementId && needsReview(focusedRow, state.supplementId);
    }
    const markup = renderInbox(state, esc);
    if (markup !== savedMarkup || !panel.querySelector(".inbox")) {
      const focus = document.activeElement;
      const scrolls = [".inbox-rows", ".inbox-reading-scroll"].map(selector => panel.querySelector(selector)?.scrollTop ?? 0);
      const selection = focus instanceof HTMLTextAreaElement ? [focus.selectionStart, focus.selectionEnd] : null;
      const key = sameTicket && panel.contains(focus) && focus.id ? `#${CSS.escape(focus.id)}` : null;
      const oldReading = key && focus.closest(".inbox-compose")?.closest(".inbox-reading-scroll");
      let fieldOffset;
      if (oldReading) {
        const bounds = oldReading.getBoundingClientRect();
        const field = focus.getBoundingClientRect();
        if (field.bottom > bounds.top && field.top < bounds.bottom) fieldOffset = field.top - bounds.top;
      }
      if (!sameTicket) scrolls[1] = 0;
      panel.innerHTML = markup;
      savedMarkup = markup;
      [".inbox-rows", ".inbox-reading-scroll"].forEach((selector, i) => { panel.querySelector(selector).scrollTop = scrolls[i]; });
      if (key) {
        const field = panel.querySelector(key);
        field?.focus({ preventScroll: true });
        if (selection && field instanceof HTMLTextAreaElement) field.setSelectionRange(...selection);
        const reading = field?.closest(".inbox-reading-scroll");
        if (reading && fieldOffset !== undefined && document.activeElement === field) {
          reading.scrollTop += field.getBoundingClientRect().top - reading.getBoundingClientRect().top - fieldOffset;
        }
      }
    }
    const row = focusedRow;
    if (!row) return;
    if (!live.boards.has(row.boardId) && !live.errors.has(row.boardId)) void loadBoard(row.boardId);
    if (row.latestComment) void loadText(row, "comment");
    if (live.body.has(row.id)) void loadText(row, "body");
  }

  function ensureRowVisible() {
    const reading = panel.querySelector(".inbox-reading-scroll");
    if (reading) reading.scrollTop = 0;
    const selected = panel.querySelector('[data-inbox-select][aria-pressed="true"]');
    if (!selected) return;
    selected.scrollIntoView({ block: "nearest" });
    selected.focus({ preventScroll: true });
  }

  function select(mode, slot) {
    live.mode = mode;
    if (slot) live.selection[mode] = slot;
    live.supplement = null;
    live.advance = null;
    live.notice = null;
    if (!live.session.pending) live.failure = "";
    repaint();
    ensureRowVisible();
  }

  async function advance(row, scope = live) {
    const rows = live.mode === "target" ? data.page.tickets : model().rows;
    const position = rows.findIndex(item => item.id === row.id);
    scope.advance = rows.slice(position + 1).map(item => item.id);
    scope.selection.target = null;
    scope.supplement = null;
    try {
      await refresh();
      if (live === scope && live.mode === "target" && !focusedRow && model().targetCount) await goNext();
    } catch (error) {
      if (live === scope) {
        scope.failure = t("The list could not be refreshed. {error}", { error: error.message });
        schedule();
      }
    } finally {
      scope.advance = null;
      if (live === scope) {
        repaint();
        ensureRowVisible();
      }
    }
  }

  async function hold(row, shouldHold) {
    if (!row) return;
    setHeld(live, row.id, shouldHold);
    if (shouldHold) await advance(row);
    else {
      live.selection.held = null;
      repaint();
      ensureRowVisible();
    }
  }

  function draftFor(id) {
    return live.session.drafts[id] ??= {};
  }

  // Bind each composition to the request and preset the user saw. A live
  // refresh must not implicitly approve a newer version of either.
  function reviewKey(actionId) {
    return actionId ? draftKey(actionId) : "manual";
  }

  function reviewedState(row, actionId) {
    return actionId ? [row.actionToken, live.boards.get(row.boardId)?.version] : [row.actionToken];
  }

  function beginReview(row, actionId) {
    const reviews = draftFor(row.id).reviews ??= {};
    reviews[reviewKey(actionId)] ??= reviewedState(row, actionId);
  }

  function needsReview(row, actionId) {
    const prior = live.session.drafts[row.id]?.reviews?.[reviewKey(actionId)];
    return prior && reviewedState(row, actionId).some((value, i) => value !== prior[i]);
  }

  function isManualField(field) {
    return field.matches("#inbox-manual-comment, #inbox-manual-lane, [data-inbox-manual-tag]");
  }

  function fieldFocus(field) {
    if (focusedRow && !editor && !live.busy && !live.session.pending && isManualField(field)) beginReview(focusedRow);
  }

  function updateDraft(field) {
    const row = focusedRow;
    if (!row || live.busy || live.session.pending) return;
    if (field.id === "inbox-supplement" && live.supplement) {
      beginReview(row, live.supplement.actionId);
      const draft = draftFor(row.id);
      (draft.supplements ??= {})[draftKey(live.supplement.actionId)] = field.value;
      panel.querySelector('[data-inbox-task="submit-supplement"]').disabled = !field.value.trim() || Boolean(needsReview(row, live.supplement.actionId));
    } else if (isManualField(field)) {
      const draft = draftFor(row.id);
      beginReview(row);
      const manual = draft.manual ??= structuredClone(inboxDraft({}, row.id));
      if (field.id === "inbox-manual-comment") manual.commentMarkdown = field.value;
      if (field.id === "inbox-manual-lane") manual.laneId = Number(field.value) || null;
      if (field.dataset.inboxManualTag) manual.removeTagIds = [...panel.querySelectorAll("[data-inbox-manual-tag]:checked")].map(input => Number(input.dataset.inboxManualTag));
      panel.querySelector('[data-inbox-task="manual-submit"]').disabled = !hasManualChange(manual) || Boolean(needsReview(row));
    } else return;
    saveSession();
    const marker = panel.querySelector('[data-inbox-select][aria-pressed="true"] [data-inbox-draft-marker]');
    if (marker) marker.hidden = !hasDraft(row.id);
  }

  function disclosure(node) {
    if (!node.isConnected || !focusedRow || !node.dataset.inboxDisclosure) return;
    const row = focusedRow;
    if (node.dataset.inboxDisclosure === "manual") {
      const wasOpen = live.manual.get(row.id) ?? live.boards.get(row.boardId)?.actions.length === 0;
      if (node.open === wasOpen) return;
      live.manual.set(row.id, node.open);
      if (node.open) beginReview(row);
    } else if (node.dataset.inboxDisclosure === "original-comment") {
      const key = textKey(row, "comment");
      if (node.open) live.originalComments.add(key);
      else live.originalComments.delete(key);
    } else if (node.open) {
      live.body.add(row.id);
      void loadText(row, "body");
    } else live.body.delete(row.id);
  }

  function openEditor(boardId) {
    if (!data.catalog.length || editor || live.busy) return;
    const scope = live;
    const opened = createInboxActionEditor({
      panel, catalog: data.catalog, boardId, api, sendJson, esc,
      closed: () => live !== scope || editor !== opened,
      onSave: (id, value) => scope.boards.set(id, value),
      onClose: () => {
        editor = null;
        repaint();
        panel.querySelector('[data-inbox-task="actions"]')?.focus();
        schedule();
      },
    });
    editor = opened;
  }

  function prepare(row, action) {
    if (!row?.actionToken || live.busy || live.session.pending) return null;
    if ((!action || action.requiresSupplement) && needsReview(row, action?.id)) return null;
    const payload = { requestId: inboxRequestId(), expectedActionToken: row.actionToken };
    if (action) {
      const value = live.session.drafts[row.id]?.supplements?.[draftKey(action.id)];
      if (action.requiresSupplement && !value?.trim()) return null;
      payload.actionId = action.id;
      payload.expectedActionsVersion = live.boards.get(row.boardId).version;
      if (action.requiresSupplement) payload.supplement = value;
    } else {
      const draft = inboxDraft(live.session.drafts, row.id);
      if (!hasManualChange(draft)) return null;
      if (draft.commentMarkdown.trim()) payload.commentMarkdown = draft.commentMarkdown;
      if (draft.laneId) payload.laneId = draft.laneId;
      if (draft.removeTagIds.length) payload.removeTagIds = [...draft.removeTagIds];
    }
    return { row, boardName: data.catalog.find(board => board.id === row.boardId)?.name, payload };
  }

  async function execute(pending) {
    if (!pending || live.busy) return;
    const scope = live;
    const { row, payload, boardName } = pending;
    const board = data.catalog.find(board => board.id === row.boardId);
    scope.busy = true;
    scope.failure = "";
    scope.session.pending = pending;
    saveSession();
    repaint();
    let result;
    try {
      result = await sendJson(endpoint(row.id), { method: "POST", body: payload });
    } catch (error) {
      const rejected = error.status >= 400 && error.status < 500;
      if (rejected) {
        scope.session.pending = null;
        saveSession(scope);
      }
      if (live === scope) {
        scope.failure = error.status === 409
          ? t("The ticket or its actions changed. Review the latest request. Your draft was kept.")
          : rejected ? error.message : t("The action result is unknown. Check and retry to recover it without posting twice.");
        if (rejected) {
          void loadBoard(row.boardId);
          try { await refresh(); } catch { schedule(); }
        }
      }
    } finally {
      scope.busy = false;
      if (!result && live === scope) repaint();
    }
    if (!result) return;
    const entry = {
      ...result, executedAt: new Date().toISOString(),
      ticket: { id: row.id, boardId: row.boardId, boardName, title: row.title, laneName: row.laneName },
      laneNames: Object.fromEntries((board?.lanes ?? [{ id: row.laneId, name: row.laneName }])
        .filter(lane => lane.id === result.before.laneId || lane.id === result.after.laneId).map(lane => [lane.id, lane.name])),
      tagNames: Object.fromEntries((board?.tags ?? row.tags)
        .filter(tag => result.before.tagIds.includes(tag.id) || result.after.tagIds.includes(tag.id)).map(tag => [tag.id, tag.name])),
    };
    const draft = scope.session.drafts[row.id];
    if (draft?.reviews) delete draft.reviews[reviewKey(payload.actionId)];
    if (payload.actionId) {
      if (draft?.supplements) delete draft.supplements[draftKey(payload.actionId)];
    } else if (draft) delete draft.manual;
    scope.session.history = [entry, ...scope.session.history.filter(item => item.requestId !== entry.requestId)];
    scope.session.pending = null;
    setHeld(scope, row.id, false);
    saveSession(scope);
    if (live !== scope) return;
    scope.notice = { message: t("Answered #{id}.", { id: row.id }), entry };
    scope.busy = true;
    try {
      await advance(focusedRow?.id === row.id ? focusedRow : row, scope);
    } finally {
      scope.busy = false;
      if (live === scope) repaint();
    }
  }

  async function undo(entry) {
    if (!entry || live.busy || live.session.pending) return;
    const scope = live;
    let undone = false;
    scope.busy = true;
    scope.failure = "";
    repaint();
    try {
      await sendJson(`${endpoint(entry.ticketId)}/${encodeURIComponent(entry.requestId)}/undo`, { method: "POST", body: {} });
      undone = true;
      scope.session.history = scope.session.history.filter(item => item.requestId !== entry.requestId);
      saveSession(scope);
      if (live !== scope) return;
      scope.notice = { message: t("Undid the answer for #{id}.", { id: entry.ticketId }), undoneId: entry.ticketId };
      try { scope.notice.checked = await refresh({ metadata: true }); } catch (error) {
        scope.failure = t("The list could not be refreshed. {error}", { error: error.message });
        schedule();
      }
    } catch (error) {
      if (live === scope) scope.failure = error.status === 409 ? t("This answer cannot be undone because the ticket changed after it was sent.") : error.message;
    } finally {
      scope.busy = false;
      if (live === scope) {
        repaint();
        focusUndoFollowup(undone ? undefined : entry.requestId);
      }
    }
  }

  function focusUndoFollowup(failedRequestId) {
    if (document.activeElement === document.body || panel.contains(document.activeElement)) {
      const selector = failedRequestId
        ? `[data-inbox-request="${CSS.escape(failedRequestId)}"]`
        : "[data-inbox-undo-followup]";
      panel.querySelector(selector)?.focus();
    }
  }

  async function returnToUndoneTicket() {
    const scope = live;
    const notice = scope.notice;
    if (!notice?.undoneId || scope.session.pending) return;
    scope.busy = true;
    scope.failure = "";
    repaint();
    try {
      if (!await refresh({ metadata: true }) || live !== scope || scope.notice !== notice) return;
      notice.checked = true;
      if (currentTicket(notice.undoneId)) {
        select(scope.held.has(notice.undoneId) ? "held" : "target", String(notice.undoneId));
      }
    } catch (error) {
      if (live === scope) {
        scope.failure = t("The list could not be refreshed. {error}", { error: error.message });
        schedule();
      }
    } finally {
      scope.busy = false;
      if (live === scope) {
        repaint();
        focusUndoFollowup();
      }
    }
  }

  function handleClick(button) {
    if (editor) { editor.click(button); return; }
    const { inboxMode, inboxSlot, inboxPreset, inboxTask, inboxRequest, inboxBoard, inboxText } = button.dataset;
    if (!data || live.busy) return;
    const row = focusedRow;
    if (inboxMode) select(inboxMode);
    else if (inboxSlot) select(live.mode, inboxSlot);
    else if (inboxPreset && row) {
      const action = live.boards.get(row.boardId)?.actions.find(action => action.id === inboxPreset);
      if (!action) return;
      if (action.requiresSupplement) {
        beginReview(row, action.id);
        live.supplement = { ticketId: row.id, actionId: action.id };
        repaint();
        panel.querySelector("#inbox-supplement")?.focus();
      } else void execute(prepare(row, action));
    } else switch (inboxTask) {
      case "review-manual": case "review-supplement": {
        if (!row) break;
        const id = inboxTask === "review-manual" ? null : live.supplement?.actionId;
        draftFor(row.id).reviews[reviewKey(id)] = reviewedState(row, id);
        live.failure = "";
        saveSession();
        repaint();
        panel.querySelector(id ? "#inbox-supplement" : "#inbox-manual-comment")?.focus();
        break;
      }
      case "actions": openEditor(Number(inboxBoard) || row?.boardId); break;
      case "jump-to-reply": {
        if (!row) break;
        if (live.boards.get(row.boardId)?.actions.length === 0) {
          live.manual.set(row.id, true);
          beginReview(row);
          repaint();
          panel.querySelector("#inbox-manual-comment")?.focus();
        } else panel.querySelector("#inbox-actions-heading")?.focus();
        break;
      }
      case "hold": void hold(row, true); break;
      case "restore": void hold(row, false); break;
      case "reload-actions": if (row) void loadBoard(row.boardId); break;
      case "reload-text":
        if (row) {
          live.texts.delete(textKey(row, inboxText));
          void loadText(row, inboxText);
        }
        break;
      case "close-supplement": {
        const preset = live.supplement?.actionId;
        live.supplement = null;
        repaint();
        if (preset) panel.querySelector(`[data-inbox-preset="${CSS.escape(preset)}"]`)?.focus();
        break;
      }
      case "submit-supplement": {
        const action = live.boards.get(row.boardId)?.actions.find(action => action.id === live.supplement?.actionId);
        if (action) void execute(prepare(row, action));
        break;
      }
      case "manual-submit": void execute(prepare(row)); break;
      case "retry": void execute(live.session.pending); break;
      case "undo": void undo(live.session.history.find(item => item.requestId === inboxRequest)); break;
      case "return-undone": void returnToUndoneTicket(); break;
    }
  }

  function positionOnPage() {
    live.selection.target = null;
    select("target");
  }

  window.addEventListener("storage", event => {
    if (!live || event.key !== `${live.key}:held` || memoryHolds.has(live.key)) return;
    live.held = new Set(read(local, event.key, []));
    schedule();
  });

  return {
    reset, trackedIds, render, disclosure, handleClick, positionOnPage, fieldFocus,
    fieldChange(field) { if (editor) editor.fieldChange(field); else updateDraft(field); },
    refreshBoard() { if (focusedRow && !live.busy) void loadBoard(focusedRow.boardId); },
    get selectedTicketId() { return selectedId(); },
    get editing() { return Boolean(editor); },
    get busy() { return Boolean(live?.busy || editor?.busy); },
    get dirty() { return Boolean(editor?.isDirty()); },
    get hasSelection() { return Boolean(focusedRow); },
  };
}
