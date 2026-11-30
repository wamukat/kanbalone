type TicketRowTag = {
  name: string;
  color?: string | null;
};

type TicketRowRemoteReference = {
  provider: string;
  displayRef: string;
  url: string;
};

export type TicketRowData = {
  id: number;
  laneId: number;
  parentTicketId?: number | null;
  hasChildren?: boolean;
  title: string;
  blockerIds: number[];
  blockerReferences?: import("../src/types.js").TicketBlockerReferenceView[];
  relatedIds: number[];
  tags: TicketRowTag[];
  remote?: TicketRowRemoteReference | null;
  externalReferences?: TicketRowRemoteReference[];
  priority: number;
  isResolved: boolean;
  isArchived: boolean;
};

export function renderTicketRowMetadata(
  ticket: Omit<TicketRowData, "relatedIds">,
  options: {
    tagListClass?: string;
    laneCellClass?: string;
    boardTickets: import("../src/types.js").ListTicketReferenceView[];
    escapeHtml(value: string): string;
    lanes: Array<{ id: number; name: string }>;
    renderTicketStatusIcons(ticket: Omit<TicketRowData, "relatedIds">): string;
  },
): string;
