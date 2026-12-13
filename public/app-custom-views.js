import { t } from "./app-i18n.js";
import { createViewSettings, definitionOf, emptyDefinition } from "./app-custom-view-settings.js";
import { displayChanged, readableExcerpt, renderCustomView } from "./app-custom-view-list.js";
import { readViewPage } from "./app-custom-view-pages.js";
import { createInbox, inboxPresentation, setInboxPresentation } from "./app-inbox.js";

export function createCustomViews(ctx) {
  const { api, sendJson, escapeHtml: esc, elements, state } = ctx;
  const panel = document.querySelector("#custom-view-panel");
  const links = document.querySelector("#custom-view-links");
  const newButton = document.querySelector("#new-custom-view-button");
  const backButton = document.querySelector("#return-custom-view");
  const base = "/api/custom-views";
  const query = body => sendJson(`${base}/query`, { method: "POST", body });
  const report = error => ctx.showToast(error.message, "error");
  const showError = error => {
    const node = panel.querySelector(".cv-error");
    if (!node) return report(error);
    node.hidden = false;
    node.textContent = error.status === 409 ? t("This view changed. Cancel and reopen it to use the latest settings.") : error.message;
  };

  let active = false;
  let id = null;
  let saved = null;
  let catalog = [];
  let page = null;
  let display = null;
  let displayVersion = null;
  let presentation;
  let requestedPresentation = null;
  let settings = null;
  let initialForm = "";
  let index = 0;
  let cursors = [null];
  let cursorDefinition;
  let pageSort;
  let opening = 0;
  let session = 0;
  let request = 0;
  let previewRequest = 0;
  let previewTimer;
  let saving = false;
  let origin = null;
  let source;
  let timer;
  let refreshing = false;
  let restoring = null;
  let reconcilingPage = null;
  let pageNavigation = null;
  let refreshAgain = false;
  let sidebarVersion = 0;
  let summaries = [];
  let lastLinks;

  const confirmDiscard = () => ctx.confirmAndRun({
    title: t("Discard changes?"), message: t("Your unsaved changes will be lost."),
    submitLabel: t("Discard changes"), run: async () => {},
  });
  const inbox = createInbox({
    panel, api, sendJson, esc, repaint: paint, schedule,
    refresh: () => refresh({ force: true }), goNext: nextInboxPage,
  });

  async function queryInbox(args) {
    const ids = inbox.trackedIds();
    const requests = [query({ ...args, ...(ids.length ? { trackedTicketIds: ids.slice(0, 1000) } : {}) })];
    for (let offset = 1000; offset < ids.length; offset += 1000) {
      requests.push(query({ definition: args.definition, limit: 1, trackedTicketIds: ids.slice(offset, offset + 1000) }));
    }
    if (requests.length === 1) return requests[0];
    const [first, ...rest] = await Promise.all(requests);
    if (rest.some(part => part.revision !== first.revision)) {
      throw Object.assign(new Error(t("The inbox changed while loading. Try again.")), { status: 409 });
    }
    return { ...first, trackedTickets: [first, ...rest].flatMap(part => part.trackedTickets ?? []) };
  }

  const appearanceOf = v => ({ showBody: v.showBody, showLatestComment: v.showLatestComment, sort: v.sort ?? "position_asc" });
  const currentPath = () => id ? `/views/${id}` : "/views/new";
  const isDirty = () => Boolean(inbox.dirty || (settings && JSON.stringify(settings.readDefinition()) !== initialForm));

  function setPath(path, replace = false, data = null) {
    if (location.pathname !== path) history[replace ? "replaceState" : "pushState"](data, "", path);
  }

  function updateLinks() {
    const markup = summaries.map(view => `<a class="cv-nav-link" data-custom-view-id="${view.id}" href="/views/${view.id}" ${active && view.id === id ? 'aria-current="page"' : ""}>${esc(view.name)}</a>`).join("");
    if (markup !== lastLinks) {
      lastLinks = markup;
      const focused = links.contains(document.activeElement) ? document.activeElement.dataset.customViewId : null;
      links.innerHTML = markup;
      if (focused) (links.querySelector(`[data-custom-view-id="${focused}"]`) ?? newButton).focus({ preventScroll: true });
    }
  }

  async function loadLinks() {
    const version = ++sidebarVersion;
    const result = await api(base);
    if (version !== sidebarVersion) return;
    summaries = result.views;
    updateLinks();
  }

  function focusKey() {
    const target = document.activeElement;
    if (!panel.contains(target)) return null;
    for (const attr of ["data-view-ticket", "data-view-action", "data-view-appearance", "data-view-expand",
      "data-inbox-slot", "data-inbox-mode", "data-inbox-preset", "data-inbox-request", "data-inbox-task"]) {
      if (target.hasAttribute(attr)) {
        const row = target.dataset.rowId;
        return `[${attr}="${CSS.escape(target.getAttribute(attr))}"]${row ? `[data-row-id="${row}"]` : ""}`;
      }
    }
    return target.id === "custom-view-heading" ? "#custom-view-heading" : null;
  }

  function paint() {
    if (!active || !saved || !page || settings || inbox.editing) return;
    const key = focusKey();
    const scroll = panel.scrollTop;
    if (presentation === "inbox") {
      const reading = document.activeElement?.closest(".inbox-reading");
      const selected = () => panel.querySelector('[data-inbox-slot][aria-pressed="true"]');
      const slot = selected()?.dataset.inboxSlot;
      inbox.render({ view: saved, page, catalog, index });
      if (reading && slot !== selected()?.dataset.inboxSlot) {
        (selected() ?? panel.querySelector("#custom-view-heading"))?.focus({ preventScroll: true });
      } else if (key && !panel.contains(document.activeElement)) panel.querySelector(key)?.focus({ preventScroll: true });
      panel.scrollTop = scroll;
      return;
    }
    const expanded = [...panel.querySelectorAll('[data-view-expand][aria-expanded="true"]')].map(button => ({
      field: button.dataset.viewExpand, ticketId: button.dataset.rowId, commentId: button.dataset.commentId,
    }));
    panel.innerHTML = renderCustomView({ view: saved, display, page, catalog, pageIndex: index, esc });
    if (key) (panel.querySelector(key) ?? panel.querySelector("#custom-view-heading")).focus({ preventScroll: true });
    panel.scrollTop = scroll;
    for (const { field, ticketId, commentId } of expanded) {
      const button = panel.querySelector(`[data-view-expand="${field}"][data-row-id="${ticketId}"][data-comment-id="${commentId}"]`);
      if (button) expand(button).catch(error => { if (button.isConnected) report(error); });
    }
  }

  async function refresh({ metadata = false, force = false, targetIndex = index } = {}) {
    if (!active || !id || settings || inbox.editing || (elements.editorDialog.open && !force)) return;
    const seq = ++request;
    const scope = session;
    const valid = () => active && session === scope && request === seq && !settings && !inbox.editing;
    let nextSaved = saved;
    let nextCatalog = catalog;
    if (metadata || !nextSaved) {
      [nextSaved, { boards: nextCatalog }] = await Promise.all([api(`${base}/${id}`), api(`${base}/catalog`)]);
      if (!valid()) return;
    }
    const nextDisplay = displayVersion == null ? appearanceOf(nextSaved) : display;
    const nextPresentation = requestedPresentation ?? presentation ?? inboxPresentation(nextSaved);
    const switching = requestedPresentation !== null;
    const isInbox = nextPresentation === "inbox";
    const def = isInbox ? { ...definitionOf(nextSaved), sort: "latest_comment_asc", showBody: false, showLatestComment: true }
      : { ...definitionOf(nextSaved), ...nextDisplay };
    const key = JSON.stringify(def);
    const orderChanged = page && pageSort !== def.sort;
    const selectedId = isInbox && metadata ? inbox.selectedTicketId : null;
    let result = await readViewPage(isInbox ? queryInbox : query, def, key === cursorDefinition ? cursors : [null], orderChanged || switching ? 0 : targetIndex, valid);
    if (!valid() || !result) return;
    if (selectedId && result.index && !result.page.tickets.some(row => row.id === selectedId)
        && result.page.trackedTickets?.some(row => row.id === selectedId)) {
      const first = await readViewPage(queryInbox, def, [null], 0, valid);
      if (!valid() || !first) return;
      if (first.page.tickets.some(row => row.id === selectedId)) result = first;
    }
    const changed = !page || !saved || nextSaved.version !== saved.version
      || (nextCatalog !== catalog && JSON.stringify(nextCatalog) !== JSON.stringify(catalog))
      || result.page.revision !== page.revision || result.index !== index || key !== cursorDefinition
      || !panel.querySelector("#custom-view-total");
    saved = nextSaved;
    catalog = nextCatalog;
    display = nextDisplay;
    presentation = nextPresentation;
    page = result.page;
    index = result.index;
    cursors = result.cursors;
    cursorDefinition = key;
    pageSort = def.sort;
    if (orderChanged) panel.scrollTop = 0;
    // Holds can change across tabs without a database revision. Inbox
    // rendering skips DOM replacement when markup is unchanged.
    if (changed || force || isInbox || switching) paint();
    // A live query can supersede the click's query. Only the refresh that
    // actually renders the requested layout commits the browser preference.
    if (switching) {
      requestedPresentation = null;
      setInboxPresentation(id, presentation);
      panel.querySelector("#custom-view-heading")?.focus({ preventScroll: true });
    }
    if (isInbox && metadata) inbox.refreshBoard();
    return true;
  }

  async function reconcile() {
    if (refreshing) { refreshAgain = true; return; }
    refreshing = true;
    const scope = session;
    try {
      await loadLinks();
      if (active && scope === session && !settings && !inbox.editing && !inbox.busy && !elements.editorDialog.open && !saving && !restoring) {
        if (pageNavigation) pageNavigation.reconcile = true;
        else {
          const loading = refresh({ metadata: true });
          reconcilingPage = { scope, request };
          await loading;
        }
      }
    } catch (error) {
      if (scope !== session || (reconcilingPage && reconcilingPage.request !== request)) return;
      if (error.status === 404 && active && !settings) unavailable();
      else report(error);
    } finally {
      reconcilingPage = null;
      refreshing = false;
      if (refreshAgain) { refreshAgain = false; schedule(); }
    }
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; void reconcile(); }, 100);
  }

  async function navigatePage(delta) {
    const navigation = { reconcile: reconcilingPage?.scope === session || pageNavigation?.reconcile === true };
    pageNavigation = navigation;
    try {
      const applied = await refresh({ targetIndex: index + delta, force: true });
      if (!applied || pageNavigation !== navigation) return;
      panel.scrollTop = 0;
      if (presentation === "inbox") inbox.positionOnPage();
      else panel.querySelector("[data-view-ticket]")?.focus({ preventScroll: true });
    } catch (error) {
      if (pageNavigation === navigation) throw error;
    } finally {
      if (pageNavigation === navigation) {
        pageNavigation = null;
        if (navigation.reconcile) schedule();
      }
    }
  }

  async function nextInboxPage() {
    const scope = session;
    const initial = index;
    while (session === scope && !inbox.hasSelection() && page.nextCursor) {
      const previous = index;
      if (!await refresh({ targetIndex: index + 1, force: true }) || index <= previous) break;
    }
    for (let earlier = 0; session === scope && !inbox.hasSelection() && earlier < initial; earlier++) {
      if (!await refresh({ targetIndex: earlier, force: true })) break;
    }
  }

  function connect() {
    if (source || !globalThis.EventSource) return;
    source = new EventSource(`${base}/events`);
    source.onmessage = () => {
      if (active && elements.editorDialog.open) ctx.checkTicketVisitUpdate?.();
      schedule();
    };
    source.onopen = schedule;
  }

  function clearSession() {
    ++session;
    ++request;
    ++opening;
    ++previewRequest;
    clearTimeout(previewTimer);
    settings = null;
    origin = null;
    restoring = null;
    pageNavigation = null;
    saved = null;
    page = null;
    displayVersion = null;
    display = null;
    presentation = null;
    requestedPresentation = null;
    inbox.reset(null);
    index = 0;
    cursors = [null];
  }

  function leave() {
    if (!active) return;
    clearSession();
    active = false;
    id = null;
    clearTimeout(timer);
    timer = null;
    source?.close();
    source = null;
    panel.hidden = true;
    panel.replaceChildren();
    backButton.hidden = true;
    ctx.endBoardOverride();
    updateLinks();
  }

  function unavailable() {
    ++request;
    saved = null;
    page = null;
    panel.innerHTML = `<header class="cv-header"><h2 tabindex="-1" id="custom-view-heading">${t("View unavailable")}</h2></header><p>${t("This view may have been deleted. Select another view or board.")}</p>`;
  }

  async function enter(viewId, { writeUrl = true, edit = false } = {}) {
    if (!active) ctx.beginBoardOverride();
    if (elements.toast.dataset.filterContext) elements.toast.hidden = true;
    clearSession();
    active = true;
    id = viewId;
    inbox.reset(viewId);
    const scope = session;
    if (writeUrl) setPath(currentPath());
    panel.hidden = false;
    backButton.hidden = false;
    panel.scrollTop = 0;
    panel.innerHTML = `<p role="status">${t("Loading...")}</p>`;
    updateLinks();
    connect();
    try {
      if (viewId) await refresh({ metadata: true });
      else {
        const result = await api(`${base}/catalog`);
        if (scope !== session) return;
        catalog = result.boards;
      }
      if (scope !== session) return;
      if (!viewId || edit) editSettings();
      else panel.querySelector("#custom-view-heading")?.focus({ preventScroll: true });
    } catch (error) {
      if (scope === session) {
        unavailable();
        if (error.status !== 404) report(error);
      }
    }
  }

  async function mayLeave() {
    if (saving || inbox.busy) return false;
    if (!isDirty()) return true;
    return confirmDiscard();
  }

  function editSettings() {
    ++opening;
    ++request;
    const def = saved ? { ...definitionOf(saved), ...display } : emptyDefinition();
    settings = createViewSettings(panel, def, catalog, {
      escapeHtml: esc, editing: Boolean(id), inboxMode: !id || presentation === "inbox", onChange: preview, onSave: save,
    });
    initialForm = JSON.stringify(settings.readDefinition());
    preview(def);
  }

  function preview(def) {
    const seq = ++previewRequest;
    clearTimeout(previewTimer);
    const target = panel.querySelector(".cv-preview");
    const summary = panel.querySelector(".cv-scope-summary");
    const boards = catalog.filter(board => def.scope === "all" || def.boardIds.includes(board.id));
    const rules = new Map(def.rules.map(rule => [rule.boardId, rule]));
    let configured = 0;
    let needsTags = false;
    let needsLanes = false;
    for (const board of boards) {
      const rule = rules.get(board.id);
      if (!rule || rule.mode === "unset") continue;
      const matchesTags = rule.mode === "all" || board.tags.some(tag => rule.tagIds.includes(tag.id));
      const matchesLanes = rule.laneMode !== "selected" || board.lanes.some(lane => rule.laneIds.includes(lane.id));
      if (matchesTags && matchesLanes) configured++;
      if (!matchesTags) needsTags = true;
      if (!matchesLanes) needsLanes = true;
    }
    summary.textContent = t("{configured} of {total} boards included", { configured, total: def.scope === "selected" ? def.boardIds.length : boards.length });
    const matchLabel = total => total === 1 ? t("1 matching ticket · archived tickets excluded")
      : t("{count} matching tickets · archived tickets excluded", { count: total });
    target.textContent = "";
    const boardCounts = [...panel.querySelectorAll("[data-cv-board-count]")];
    boardCounts.forEach(node => { node.textContent = t("Loading..."); });
    if (!configured) {
      let hint = boards.length ? "Choose the tag rule for a board to include it." : "Select a board to include it.";
      if (def.scope === "selected" && def.boardIds.length && !boards.length) hint = "Select an available board.";
      else if (needsTags && needsLanes) hint = "Select available tags and lanes for a board.";
      else if (needsTags) hint = "Select an available tag for a board.";
      else if (needsLanes) hint = "Select an available lane for a board.";
      summary.textContent += " · " + t(hint);
    }
    if (def.scope === "selected" && !def.boardIds.length) {
      target.textContent = matchLabel(0);
      return;
    }
    previewTimer = setTimeout(async () => {
      try {
        const result = await query({ definition: { ...def, name: def.name || t("New inbox"), showBody: false, showLatestComment: false }, limit: 1 });
        if (seq === previewRequest && target.isConnected) {
          const counts = new Map(result.boardCounts.map(board => [board.boardId, board.count]));
          for (const node of boardCounts) {
            const count = counts.get(Number(node.dataset.cvBoardCount)) ?? 0;
            node.textContent = count === 1 ? t("1 match") : t("{count} matches", { count });
          }
          target.textContent = matchLabel(result.total);
          if (result.total === 0 && configured) target.textContent += " · " + t("Check the tag, lane and completion filters.");
        }
      } catch (error) {
        if (seq === previewRequest && target.isConnected) {
          target.textContent = error.message;
          boardCounts.forEach(node => { node.textContent = ""; });
        }
      }
    }, 180);
  }

  async function save(def, version = saved?.version) {
    if (saving) return;
    if (!def.name || (def.scope === "selected" && !def.boardIds.length)) {
      showError(new Error(t("Enter a name and select at least one target board.")));
      return;
    }
    const scope = session;
    saving = true;
    panel.inert = true;
    try {
      const updated = await sendJson(id ? `${base}/${id}` : base, { method: id ? "PUT" : "POST", body: id ? { ...def, expectedVersion: version } : def });
      if (session !== scope) return;
      const wasNew = !id;
      if (wasNew) setPath(`/views/${updated.id}`, true);
      panel.inert = false;
      await enter(updated.id);
      await loadLinks();
      ctx.showToast(t("View saved"));
    } catch (error) {
      if (scope === session) showError(error.status === 409 && !settings ? new Error(t("This view changed. Revert the display settings before saving again.")) : error);
    } finally {
      saving = false;
      panel.inert = false;
    }
  }

  async function cancelSettings() {
    if (!id) return ctx.returnToBoard();
    settings = null;
    ++previewRequest;
    await refresh({ metadata: true, force: true });
    panel.querySelector('[data-view-action="edit"]')?.focus();
  }

  async function remove() {
    const viewId = id;
    const version = saved.version;
    await ctx.confirmAndRun({
      title: t(presentation === "inbox" ? "Delete inbox" : "Delete view"),
      message: t(presentation === "inbox" ? "Delete the saved inbox “{name}”? Its tickets will stay on their boards."
        : "Delete the saved view “{name}”? Its tickets will stay on their boards.", { name: saved.name }),
      submitLabel: t("Delete"),
      run: async () => {
        await api(`${base}/${viewId}?expectedVersion=${version}`, { method: "DELETE" });
        if (id !== viewId) return;
        await loadLinks();
        if (summaries.length) await enter(summaries[0].id);
        else await ctx.returnToBoard();
      },
    });
  }

  async function expand(button) {
    const field = button.dataset.viewExpand;
    const ticketId = Number(button.dataset.rowId);
    const row = page.tickets.find(row => row.id === ticketId);
    const part = field === "body" ? row.body : row.latestComment;
    const paragraph = button.parentElement.querySelector("p");
    if (button.getAttribute("aria-expanded") === "true") {
      paragraph.textContent = readableExcerpt(part.excerpt) + "…";
      button.textContent = t("Show full text");
      button.setAttribute("aria-expanded", "false");
      return;
    }
    const args = new URLSearchParams({ field });
    if (field === "comment") args.set("commentId", part.id);
    if (button.getAttribute("aria-busy") === "true") return;
    button.setAttribute("aria-busy", "true");
    let full;
    try { full = await api(`${base}/tickets/${ticketId}/text?${args}`); }
    finally { button.removeAttribute("aria-busy"); }
    if (!button.isConnected) return;
    paragraph.textContent = full.bodyMarkdown;
    button.textContent = t("Show excerpt");
    button.setAttribute("aria-expanded", "true");
  }

  async function openTicket(ticketId, owner) {
    if (!active || !saved || settings) return;
    const seq = ++opening;
    const scope = session;
    const valid = () => active && seq === opening && scope === session;
    const rows = page?.tickets ?? [];
    const position = rows.findIndex(row => row.id === ticketId);
    const linked = elements.editorDialog.open && origin;
    const nextOrigin = linked || { viewId: id, session, ticketId, position, ids: rows.map(row => row.id), index, scroll: panel.scrollTop };
    const previousBoard = { activeBoardId: state.activeBoardId, boardDetail: state.boardDetail };
    if (linked) elements.editorDialog.inert = true;
    try {
      if (!owner) owner = (await api(`/api/tickets/${ticketId}`)).boardId;
      if (!valid() || (linked && !elements.editorDialog.open)) return;
      const board = await api(`/api/boards/${owner}`);
      if (!valid() || (linked && !elements.editorDialog.open)) return;
      state.activeBoardId = owner;
      state.boardDetail = { ...board, tickets: [] };
      state.boardTickets = [];
      origin = nextOrigin;
      await ctx.openEditor(ticketId, valid);
    } catch (error) {
      if (valid()) {
        Object.assign(state, previousBoard);
        origin = linked || null;
        report(error);
        schedule();
      }
    } finally {
      if (linked) elements.editorDialog.inert = false;
    }
  }

  async function returned() {
    const target = origin;
    if (!active || !target || target.session !== session || elements.editorDialog.open) return;
    origin = null;
    restoring = target;
    const focusBefore = document.activeElement;
    try {
      await refresh({ metadata: true, force: true, targetIndex: target.index });
    } catch (error) { if (target.session === session) { if (error.status === 404) unavailable(); else report(error); } }
    if (restoring === target) restoring = null;
    if (target.session !== session || elements.editorDialog.open || origin) return;
    if (document.activeElement !== focusBefore && document.activeElement !== document.body && !panel.contains(document.activeElement)) return;
    const replacement = index === target.index && target.position >= 0 ? page?.tickets[target.position]?.id : null;
    const candidates = [target.ticketId, ...target.ids.slice(target.position + 1), replacement, ...target.ids.slice(0, target.position).reverse()];
    if (index < target.index) candidates.push(page?.tickets.at(-1)?.id);
    const selector = presentation === "inbox" ? "data-inbox-select" : "data-view-ticket";
    const button = candidates.filter(Boolean).map(id => panel.querySelector(`[${selector}="${id}"]`)).find(Boolean) ?? panel.querySelector("#custom-view-heading");
    panel.scrollTop = target.scroll;
    button?.focus({ preventScroll: true });
    if (button && button !== panel.querySelector("#custom-view-heading")) button.scrollIntoView({ block: "nearest" });
  }

  function plainClick(event) { return !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0; }
  links.addEventListener("click", event => {
    const link = event.target.closest("[data-custom-view-id]");
    if (!link || !plainClick(event)) return;
    event.preventDefault();
    mayLeave().then(ok => ok && enter(Number(link.dataset.customViewId))).catch(report);
  });
  newButton.addEventListener("click", () => mayLeave().then(ok => ok && enter(null)).catch(report));
  backButton.addEventListener("mousedown", event => event.preventDefault());
  backButton.addEventListener("click", () => ctx.requestCloseEditor());
  elements.editorDialog.addEventListener("click", async event => {
    if (!active || !plainClick(event)) return;
    const link = event.target.closest("a[href]");
    if (!link || link.target || link.origin !== location.origin) return;
    const match = /^\/tickets\/([1-9]\d*)$/.exec(link.pathname);
    if (!match) return;
    event.preventDefault();
    const detail = state.dialogTicket;
    if (await ctx.confirmDiscardChanges() && elements.editorDialog.open && detail === state.dialogTicket) {
      await openTicket(Number(match[1]));
    }
  });
  panel.addEventListener("input", event => {
    if (presentation === "inbox" && !settings && (event.target.matches("textarea") || event.target.dataset.inboxField === "name")) inbox.fieldChange(event.target);
  });
  panel.addEventListener("toggle", event => {
    if (presentation === "inbox" && !settings) inbox.disclosure(event.target);
  }, true);
  panel.addEventListener("focusin", event => {
    if (presentation === "inbox" && !settings) inbox.fieldFocus(event.target);
  });
  panel.addEventListener("change", async event => {
    if (presentation === "inbox" && !settings) inbox.fieldChange(event.target);
    const property = event.target.dataset.viewAppearance;
    if (!property) return;
    displayVersion ??= saved.version;
    display = { ...display, [property]: property === "sort" ? event.target.value : event.target.checked };
    if (!displayChanged(display, saved)) displayVersion = null;
    try { await refresh({ force: true }); } catch (error) { report(error); }
  });
  panel.addEventListener("click", async event => {
    const button = event.target.closest("button,a");
    if (!button) return;
    try {
      if (presentation === "inbox" && !settings && !button.dataset.viewAction && !button.dataset.viewTicket) {
        inbox.handleClick(button);
        return;
      }
      if (button.dataset.viewTicket) {
        if (!plainClick(event)) return;
        event.preventDefault();
        await openTicket(Number(button.dataset.viewTicket), Number(button.dataset.owner));
      } else if (button.dataset.viewExpand) await expand(button);
      else switch (button.dataset.viewAction) {
        case "show-inbox": case "show-classic": {
          if (inbox.busy) break;
          requestedPresentation = button.dataset.viewAction === "show-inbox" ? "inbox" : "classic";
          const pending = refresh({ force: true, targetIndex: 0 });
          const seq = request;
          try {
            await pending;
          } catch (error) {
            if (seq !== request) break;
            requestedPresentation = null;
            throw error;
          }
          break;
        }
        case "edit": if (!inbox.busy) editSettings(); break;
        case "cancel": await cancelSettings(); break;
        case "delete": await remove(); break;
        case "save-display": await save({ ...definitionOf(saved), ...display }, displayVersion); break;
        case "revert-display":
          displayVersion = null;
          await refresh({ metadata: true, force: true });
          panel.querySelector("[data-view-appearance]")?.focus();
          break;
        case "next": case "previous":
          await navigatePage(button.dataset.viewAction === "next" ? 1 : -1);
          break;
      }
    } catch (error) { report(error); }
  });
  const onVisible = () => { if (!document.hidden) schedule(); };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("pageshow", onVisible);
  window.addEventListener("focus", onVisible);
  return { enter, leave, refresh, mayLeave, isDirty, openTicket, returned, loadLinks, schedule, currentPath, setPath,
    get active() { return active; }, get id() { return id; }, get origin() { return origin; } };
}
