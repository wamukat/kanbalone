// @ts-check
import { collectTicketPages } from "./app-ticket-pages.js";
import { t } from "./app-i18n.js";

/** @typedef {import("../src/types.js").BoardShellView} BoardShell */
/** @typedef {import("./app-ticket-pages.js").FetchPage} FetchPage */
/** @typedef {import("./app-ticket-pages.js").TicketPage} TicketPage */

// The normal cursor follows live changes. Flow requires all pages to describe
// the same revision before simulating dependencies across the board.
/** @param {FetchPage} api
 * @param {BoardShell} detail
 * @param {{signal?: AbortSignal, isCurrent: () => boolean}} options
 */
export async function loadFlowSnapshot(api, detail, { signal, isCurrent }) {
  const boardId = detail.board.id;
  const base = `/api/boards/${boardId}`;
  const layout = (/** @type {BoardShell} */ board) => JSON.stringify(board.lanes.map(({ id, position, name, isProgressExcludedLane }) =>
    [id, position, name, isProgressExcludedLane]));
  for (let attempt = 0; attempt < 3; attempt++) {
    /** @type {string | undefined} */ let revision;
    let changed = false;
    const result = await collectTicketPages(async (url, init) => {
      const page = /** @type {TicketPage} */ (await api(url, init));
      if (revision !== undefined && revision !== page.ticketRevision) changed = true;
      revision = page.ticketRevision;
      return page;
    }, `${base}/tickets?archived=all`, { order: "id_asc", isCurrent, init: { signal } });
    const latest = /** @type {BoardShell} */ (await api(base, { signal }));
    if (!isCurrent()) return null;
    if (!changed && result.tickets.length === result.page.total && layout(detail) === layout(latest)) {
      return { ...latest, tickets: result.tickets, flowRevision: revision };
    }
    detail = latest;
  }
  throw new Error(t("The board changed during loading. Refresh the flow to try again."));
}
