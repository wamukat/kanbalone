// @ts-check
import { collectTicketPages } from "./app-ticket-pages.js";
import { translateError } from "./app-i18n.js";
import { withOperationUpdater } from "./app-operation-updater.js";

function makeMutationOrigin() {
  if (typeof window === "undefined" || !globalThis.crypto?.getRandomValues) return null;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = bytes[6] & 0x0f | 0x40;
  bytes[8] = bytes[8] & 0x3f | 0x80;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export const apiMutationOrigin = makeMutationOrigin();

/**
 * @param {string | URL} url
 * @param {RequestInit} [init]
 * @returns {Promise<unknown>}
 */
export async function api(url, init = {}) {
  const base = new URL(globalThis.location?.href ?? "http://kanbalone.invalid");
  const parsed = new URL(String(url), base);
  const relationCandidates = /^\/api\/boards\/\d+\/relation-candidates$/.test(parsed.pathname);
  const ticketList = /^\/api\/boards\/\d+\/tickets$/.test(parsed.pathname);
  if ((init.method ?? "GET").toUpperCase() === "GET" && (ticketList || relationCandidates) && !parsed.searchParams.has("limit") && !parsed.searchParams.has("cursor")) {
    const result = await collectTicketPages(requestJson, url, { init, order: relationCandidates ? "id_asc" : undefined });
    return { tickets: result.tickets };
  }
  const withUpdater = withOperationUpdater(parsed, init, base.origin);
  const method = (init.method ?? "GET").toUpperCase();
  if (apiMutationOrigin && parsed.origin === base.origin && parsed.pathname.startsWith("/api/")
      && ["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const headers = new Headers(withUpdater.headers);
    headers.set("X-Kanbalone-Mutation-Origin", apiMutationOrigin);
    return requestJson(url, { ...withUpdater, headers: Object.fromEntries(headers) });
  }
  return requestJson(url, withUpdater);
}

/** @param {string | URL} url @param {RequestInit} [init] @returns {Promise<unknown>} */
async function requestJson(url, init = {}) {
  const headers = {
    ...(init.body == null ? {} : { "content-type": "application/json" }),
    ...(init.headers ?? {}),
  };
  const { headers: _headers, ...fetchInit } = init;
  const response = await fetch(url, {
    ...fetchInit,
    headers,
  });
  if (!response.ok) {
    const payload = /** @type {{ error?: string; code?: string; details?: unknown }} */ (await response.json().catch(() => ({ error: response.statusText })));
    throw Object.assign(new Error(translateError(payload.error ?? response.statusText)), { status: response.status, code: payload.code, details: payload.details });
  }
  if (response.status === 204) {
    return null;
  }
  const payload = await response.json();
  const etag = response.headers.get("ETag");
  const revision = response.headers.get("X-Kanbalone-Ticket-Revision");
  const pageLimit = Number(response.headers.get("X-Kanbalone-Ticket-Page-Limit"));
  const maximum = response.headers.get("X-Kanbalone-Max-Ticket-Id");
  const maxTicketId = Number(maximum);
  if (payload && typeof payload === "object") {
    if (etag && !Object.hasOwn(payload, "etag")) Object.defineProperty(payload, "etag", { value: etag });
    if (revision) Object.defineProperty(payload, "ticketRevision", { value: revision });
    if (Number.isSafeInteger(pageLimit) && pageLimit > 0) {
      Object.defineProperty(payload, "ticketPageLimit", { value: pageLimit });
    }
    if (maximum !== null && Number.isSafeInteger(maxTicketId) && maxTicketId >= 0) {
      Object.defineProperty(payload, "maxTicketId", { value: maxTicketId });
    }
  }
  return payload;
}

/**
 * @param {(url: string | URL, init?: RequestInit) => Promise<unknown>} apiClient
 * @returns {(url: string, options: { method: string; body?: unknown }) => Promise<unknown>}
 */
export function createSendJson(apiClient) {
  return function sendJson(url, { method, body }) {
    return apiClient(url, {
      method,
      body: JSON.stringify(body),
    });
  };
}
