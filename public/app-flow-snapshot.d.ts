import type { BoardShellView, TicketSummaryView } from "../src/types.js";
import type { FetchPage } from "./app-ticket-pages.js";

export function loadFlowSnapshot(api: FetchPage, detail: BoardShellView, options: {
  signal?: AbortSignal;
  isCurrent: () => boolean;
}): Promise<(BoardShellView & { tickets: TicketSummaryView[]; flowRevision?: string }) | null>;
