// @ts-check
import { translateError } from "./app-i18n.js";
/** @typedef {{tickets: Array<Record<string, unknown>>, page: {nextCursor: string | null, total: number, archivedTotal?: number}, ticketRevision?: string, ticketPageLimit?: number}} TicketPage */
/** @typedef {(url: string, init?: RequestInit) => Promise<unknown>} FetchPage */

const defaultPageSize = 200;
const maxProjectionPageSize = 800;
/** @type {WeakMap<Record<string, unknown>, number>} */
const ticketReadRevisions = new WeakMap();

/** @param {Record<string, unknown>} ticket */
export function ticketReadRevision(ticket) {
  return ticketReadRevisions.get(ticket) ?? -1;
}

/** @param {unknown} value @returns {TicketPage} */
export function readTicketPage(value) {
  const page = /** @type {TicketPage} */ (value);
  if (!page || !Array.isArray(page.tickets) || !page.page ||
      page.tickets.some(ticket => !ticket || !Number.isSafeInteger(ticket.id)) ||
      !Number.isSafeInteger(page.page.total) || page.page.total < 0 ||
      !(page.page.nextCursor === null || typeof page.page.nextCursor === "string") ||
      page.page.nextCursor === "") throw new Error(translateError("Invalid ticket page response"));
  return page;
}

/** @param {string | URL} url @param {number} limit @param {string | null} cursor @param {string} order */
export function ticketPageUrl(url, limit, cursor = null, order = "position_asc") {
  const parsed = new URL(String(url), "http://kanbalone.invalid");
  parsed.searchParams.set("limit", String(limit));
  if (!parsed.searchParams.has("order")) parsed.searchParams.set("order", order);
  if (cursor) parsed.searchParams.set("cursor", cursor);
  else parsed.searchParams.delete("cursor");
  return /^https?:/.test(String(url)) ? parsed.href : parsed.pathname + parsed.search;
}

/**
 * Follow the live cursor and stage unique rows before exposing the collection.
 * @param {FetchPage} fetchPage
 * @param {string | URL} url
 * @param {{limit?: number, order?: string, init?: RequestInit, isCurrent?: () => boolean, followPageLimit?: boolean}} [options]
 * @returns {Promise<TicketPage>}
 */
export async function collectTicketPages(fetchPage, url, options = {}) {
  const wanted = options.limit ?? Infinity;
  const isCurrent = options.isCurrent ?? (() => true);
  function checkCurrent() {
    if (!isCurrent() || options.init?.signal?.aborted) throw new DOMException("Request superseded", "AbortError");
  }
  let pageLimitDowngraded = false;
  for (let attempt = 0; ; attempt += 1) {
    /** @type {Map<unknown, Record<string, unknown>>} */ const tickets = new Map();
    /** @type {string | null} */ let cursor = null;
    const seen = new Set();
    let total = -1;
    let archivedTotal;
    let pageSize = defaultPageSize;
    /** @type {string | undefined} */ let revision;
    try {
      do {
        checkCurrent();
        const remaining = wanted - tickets.size;
        let count = Math.min(pageSize, remaining);
        let response;
        try {
          response = await fetchPage(ticketPageUrl(url, count, cursor, options.order), options.init);
        } catch (error) {
          if (count <= defaultPageSize || (/** @type {{status?: number}} */ (error)?.status !== 400)) throw error;
          // A server rolled back after the first page can still continue its cursor at the original limit.
          checkCurrent();
          pageLimitDowngraded = true;
          pageSize = defaultPageSize;
          count = Math.min(pageSize, remaining);
          response = await fetchPage(ticketPageUrl(url, count, cursor, options.order), options.init);
        }
        checkCurrent();
        const page = readTicketPage(response);
        if (total === -1 && options.followPageLimit && !pageLimitDowngraded && page.ticketPageLimit
          && Number.isSafeInteger(page.ticketPageLimit) && page.ticketPageLimit > defaultPageSize) {
          pageSize = Math.min(maxProjectionPageSize, page.ticketPageLimit);
        }
        revision = page.ticketRevision;
        total = page.page.total;
        archivedTotal = page.page.archivedTotal;
        if (page.tickets.length > count || (page.page.nextCursor && page.tickets.length === 0)) throw new Error(translateError("Invalid ticket page response"));
        const readRevision = Number(revision);
        for (const ticket of page.tickets) {
          if (Number.isSafeInteger(readRevision)) ticketReadRevisions.set(ticket, readRevision);
          tickets.set(ticket.id, ticket);
        }
        cursor = page.page.nextCursor;
        if (cursor && seen.has(cursor)) throw new Error(translateError("Repeated ticket page cursor"));
        if (cursor) seen.add(cursor);
      } while (cursor && tickets.size < wanted);
      const result = { tickets: [...tickets.values()], page: { nextCursor: cursor, total,
        ...(archivedTotal === undefined ? {} : { archivedTotal }) } };
      if (revision) Object.defineProperty(result, "ticketRevision", { value: revision });
      return result;
    } catch (error) {
      checkCurrent();
      // Older servers can still reject a continuation after a write.
      if (/** @type {{status?: number}} */ (error)?.status !== 409 || attempt >= 2) throw error;
    }
  }
}
