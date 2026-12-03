import type { TicketRowData } from "./app-ticket-row-metadata.js";

export function renderListRow(
  entry: {
    ticket: TicketRowData;
    indent: number;
  },
  options: {
    boardTickets: import("../src/types.js").ListTicketReferenceView[];
    escapeHtml(value: string): string;
    lanes: Array<{ id: number; name: string }>;
    renderTicketStatusIcons(ticket: TicketRowData): string;
    selectedTicketIds: number[] | Set<number>;
    matchedIds: Set<number>;
    fullHierarchy: {
      byId: Map<number, unknown>;
      childrenByParent: Map<number, Array<{ id: number }>>;
    };
    digits: number;
  },
): string;
