// @ts-check
import { collectTicketPages, ticketReadRevision } from "./app-ticket-pages.js";

/** @typedef {import("./app-ticket-pages.js").FetchPage} FetchPage */
/** @typedef {import("./app-ticket-pages.js").TicketPage} TicketPage */
/** @typedef {{isCurrent: () => boolean, signal?: AbortSignal}} LoadOptions */
/**
 * Load lanes independently and merge repeated IDs if a ticket changes lanes mid-read.
 * @param {FetchPage} api
 * @param {Array<{id: number, isCompletionLane?: boolean}>} lanes
 * @param {string} url
 * @param {LoadOptions & {limits: Map<number, number>}} options
 */
export async function loadKanbanTicketCollections(api, lanes, url, options) {
  const detachedUrl = new URL(url, "http://kanbalone.invalid");
  const showDetached = ["all", "true"].includes(detachedUrl.searchParams.get("archived") ?? "")
    && !["lane_id", "lane_ids", "lane"].some(param => detachedUrl.searchParams.has(param));
  detachedUrl.searchParams.set("detached", "true");
  const detached = showDetached ? collectTicketPages(api, detachedUrl.pathname + detachedUrl.search, {
    isCurrent: options.isCurrent, init: { signal: options.signal },
  }) : Promise.resolve(null);
  const [collections, detachedResult] = await Promise.all([Promise.all(lanes.map(async (lane) => {
    const parsed = new URL(url, "http://kanbalone.invalid");
    parsed.searchParams.set("lane_id", String(lane.id));
    if (lane.isCompletionLane) parsed.searchParams.set("order", "completed_desc");
    const laneUrl = parsed.pathname + parsed.search;
    const result = await collectTicketPages(api, laneUrl, {
      limit: lane.isCompletionLane ? options.limits.get(lane.id) ?? 5 : Infinity,
      isCurrent: options.isCurrent, init: { signal: options.signal },
    });
    return { lane, url: laneUrl, ...result, ticketRevision: result.ticketRevision };
  })), detached]);
  /** @type {Map<unknown, import("./app-ticket-pages.js").TicketPage["tickets"][number]>} */
  const tickets = new Map();
  for (const ticket of detachedResult?.tickets ?? []) tickets.set(ticket.id, ticket);
  for (const collection of collections) {
    for (const ticket of collection.tickets) {
      const existing = tickets.get(ticket.id);
      if (!existing || ticketReadRevision(ticket) >= ticketReadRevision(existing)) tickets.set(ticket.id, ticket);
    }
  }
  return {
    tickets: [...tickets.values()],
    completionPages: Object.fromEntries(collections.filter((item) => item.lane.isCompletionLane)
      .map((item) => [item.lane.id, {
        url: item.url, ...item.page, ticketRevision: item.ticketRevision,
        tickets: item.tickets.filter(ticket => tickets.get(ticket.id) === ticket),
      }])),
  };
}

/** @param {string} pathname */
const boardReferences = pathname => pathname.replace(/\/tickets$/, "/list-ticket-references");

/**
 * Find a single numeric search result without affecting the displayed order or
 * adding tickets outside the request's board, lane and filters.
 * @param {FetchPage} api @param {string} url
 * @param {{tickets: TicketPage["tickets"], completionPages?: Record<string, {url: string, nextCursor: string | null}>}} collection
 * @param {LoadOptions} options
 * @returns {Promise<number | null>}
 */
export async function findExactTicketSearchMatch(api, url, collection, options) {
  const query = new URL(url, "http://kanbalone.invalid").searchParams.get("q") ?? "";
  const match = /^#(\d+)$/.exec(query);
  const id = match ? Number(match[1]) : 0;
  if (!(Number.isSafeInteger(id) && id > 0)) return null;
  const containsId = (/** @type {TicketPage["tickets"]} */ tickets) => tickets.some(ticket => ticket.id === id);
  if (containsId(collection.tickets)) return id;
  // Only completion lanes can have matching results we have not loaded. The
  // extra read follows the same filtered query and leaves the preview intact.
  const pages = Object.values(collection.completionPages ?? {}).filter(page => page.nextCursor);
  for (const page of pages) {
    try {
      const result = await collectTicketPages(api, page.url, { isCurrent: options.isCurrent, init: { signal: options.signal } });
      if (containsId(result.tickets)) return id;
    } catch {
      if (!options.isCurrent() || options.signal?.aborted) break;
    }
  }
  return null;
}

/** Load matched rows and reference parents independently.
 * @param {FetchPage} api @param {string} url @param {LoadOptions & {groupIds?: number[]}} options */
export async function loadListTicketCollection(api, url, options) {
  const displayUrl = new URL(url, "http://kanbalone.invalid");
  displayUrl.searchParams.set("include_blocker_references", "true");
  const fetchOptions = { isCurrent: options.isCurrent, init: { signal: options.signal } };
  const [display, references] = await Promise.all([
    collectTicketPages(api, displayUrl.pathname + displayUrl.search, fetchOptions),
    collectTicketPages(api, boardReferences(displayUrl.pathname), { ...fetchOptions, followPageLimit: true }),
  ]);
  // Restrict matches before deriving reference parents. Keep board references intact.
  if (options.groupIds?.length) {
    const groups = new Set(options.groupIds);
    display.tickets = display.tickets.filter(ticket => groups.has(Number(ticket.groupId ?? 0)));
  }
  const matched = new Set(display.tickets.map(ticket => ticket.id));
  const parents = new Set(display.tickets.map(ticket => ticket.parentTicketId)
    .filter(id => typeof id === "number" && !matched.has(id)));
  const needsParents = references.tickets.some(ticket => parents.has(ticket.id));
  const contextTickets = needsParents
    ? (await collectTicketPages(api, displayUrl.pathname + "?parent=none", fetchOptions))
      .tickets.filter(ticket => parents.has(ticket.id))
    : [];
  return { ...display, contextTickets, referenceTickets: references.tickets };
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
  const matchingIds = matches
    ? matches.tickets.map(ticket => Number(ticket.id))
    : scope.tickets.filter(ticket => (archive || !ticket.isArchived) && (!openOnly || !ticket.isResolved)).map(ticket => Number(ticket.id));
  const boardIdDigits = scope.tickets.reduce((size, ticket) => Math.max(size, String(ticket.id).length), String(maxTicketId).length);
  return { scope, matchingIds, matchingRevision: matches?.ticketRevision, boardIdDigits };
}
