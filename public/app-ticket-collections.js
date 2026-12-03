// @ts-check
import { collectTicketPages } from "./app-ticket-pages.js";
import { t } from "./app-i18n.js";

/** @typedef {import("./app-ticket-pages.js").FetchPage} FetchPage */
/** @typedef {{isCurrent: () => boolean, signal?: AbortSignal}} LoadOptions */
function changed() {
  return Object.assign(new Error(t("ticket list changed; restart pagination")), { status: 409 });
}

/**
 * Keep independently queried lanes on the same board revision before rendering.
 * @param {FetchPage} api
 * @param {Array<{id: number, isCompletionLane?: boolean}>} lanes
 * @param {string} url
 * @param {LoadOptions & {limits: Map<number, number>}} options
 */
export async function loadKanbanTicketCollections(api, lanes, url, options) {
  for (let attempt = 0; ; attempt += 1) {
    const collections = await Promise.all(lanes.map(async (lane) => {
      const parsed = new URL(url, "http://kanbalone.invalid");
      parsed.searchParams.set("lane_id", String(lane.id));
      if (lane.isCompletionLane) parsed.searchParams.set("order", "completed_desc");
      const laneUrl = parsed.pathname + parsed.search;
      const result = await collectTicketPages(api, laneUrl, {
        limit: lane.isCompletionLane ? options.limits.get(lane.id) ?? 5 : Infinity,
        isCurrent: options.isCurrent, init: { signal: options.signal },
      });
      return { lane, url: laneUrl, ...result, ticketRevision: result.ticketRevision };
    }));
    if (new Set(collections.map((item) => item.ticketRevision)).size > 1) {
      if (attempt < 2 && options.isCurrent()) continue;
      throw changed();
    }
    return {
      tickets: collections.flatMap((item) => item.tickets),
      completionPages: Object.fromEntries(collections.filter((item) => item.lane.isCompletionLane)
        .map((item) => [item.lane.id, { url: item.url, ...item.page, tickets: item.tickets, ticketRevision: item.ticketRevision }])),
    };
  }
}

/** @param {string} pathname */
const boardReferences = pathname => pathname.replace(/\/tickets$/, "/list-ticket-references") + "?archived=all";

/** Matched rows and reference parents have separate purposes and share one board revision.
 * @param {FetchPage} api @param {string} url @param {LoadOptions} options */
export async function loadListTicketCollection(api, url, options) {
  const displayUrl = new URL(url, "http://kanbalone.invalid");
  displayUrl.searchParams.set("include_blocker_references", "true");
  const fetchOptions = { isCurrent: options.isCurrent, init: { signal: options.signal } };
  for (let attempt = 0; ; attempt += 1) {
    const [display, references] = await Promise.all([
      collectTicketPages(api, displayUrl.pathname + displayUrl.search, fetchOptions),
      collectTicketPages(api, boardReferences(displayUrl.pathname), { ...fetchOptions, followPageLimit: true }),
    ]);
    if (display.ticketRevision !== references.ticketRevision) {
      if (attempt < 2 && options.isCurrent()) continue;
      throw changed();
    }
    const matched = new Set(display.tickets.map(ticket => ticket.id));
    const parents = new Set(display.tickets.map(ticket => ticket.parentTicketId)
      .filter(id => typeof id === "number" && !matched.has(id)));
    const needsParents = references.tickets.some(ticket => parents.has(ticket.id));
    /** @type {import("./app-ticket-pages.js").TicketPage["tickets"]} */
    let contextTickets = [];
    if (needsParents) {
      const roots = await collectTicketPages(api, displayUrl.pathname + "?archived=all&parent=none", fetchOptions);
      if (display.ticketRevision !== roots.ticketRevision) {
        if (attempt < 2 && options.isCurrent()) continue;
        throw changed();
      }
      contextTickets = roots.tickets.filter(ticket => parents.has(ticket.id));
    }
    return { ...display, contextTickets, referenceTickets: references.tickets };
  }
}

/** Query matches in the selected Group while keeping its complete family projection.
 * @param {FetchPage} api @param {string} url @param {LoadOptions} options */
export async function loadGroupTicketCollection(api, url, options) {
  const matchesUrl = new URL(url, "http://kanbalone.invalid");
  const scopeUrl = matchesUrl.pathname.replace(/\/tickets$/, "/group-tickets");
  const group = matchesUrl.searchParams.get("groupId");
  const archive = matchesUrl.searchParams.get("archived") === "all";
  const openOnly = matchesUrl.searchParams.get("resolved") === "false";
  const search = ["q", "lane_ids", "tag_ids", "priority"].some(key => matchesUrl.searchParams.has(key));
  const fetchOptions = { isCurrent: options.isCurrent, init: { signal: options.signal }, order: "id_asc" };
  const projectionOptions = { ...fetchOptions, followPageLimit: true };
  for (let attempt = 0; ; attempt += 1) {
    let maxTicketId = 0;
    const scopeApi = async (/** @type {string} */ pageUrl, /** @type {RequestInit | undefined} */ init) => {
      const response = await api(pageUrl, init);
      const maximum = /** @type {{maxTicketId?: number}} */ (response).maxTicketId;
      // Older servers lack the scalar metadata: use scoped IDs without fetching other Groups.
      maxTicketId = Number.isSafeInteger(maximum) && Number(maximum) >= 0 ? Number(maximum) : 0;
      return response;
    };
    const [scope, matches] = await Promise.all([
      collectTicketPages(scopeApi, scopeUrl + (group ? `?groupId=${group}` : ""), projectionOptions),
      search ? collectTicketPages(api, matchesUrl.pathname + matchesUrl.search, fetchOptions) : null,
    ]);
    if (matches && scope.ticketRevision !== matches.ticketRevision) {
      if (attempt < 2 && options.isCurrent()) continue;
      throw changed();
    }
    const matchingIds = matches
      ? matches.tickets.map(ticket => Number(ticket.id))
      : scope.tickets.filter(ticket => (archive || !ticket.isArchived) && (!openOnly || !ticket.isResolved)).map(ticket => Number(ticket.id));
    const boardIdDigits = scope.tickets.reduce((size, ticket) => Math.max(size, String(ticket.id).length), String(maxTicketId).length);
    return { scope, matchingIds, boardIdDigits };
  }
}
