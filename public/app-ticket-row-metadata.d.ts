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
  laneId: number | null;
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

type TicketMetadata = Omit<TicketRowData, "relatedIds">;
type TicketMetadataOptions = {
  boardTickets: import("../src/types.js").ListTicketReferenceView[];
  escapeHtml(value: string): string;
  lanes: Array<{ id: number; name: string }>;
};

export function renderTicketMetadataContent(
  ticket: TicketMetadata,
  options: TicketMetadataOptions & { showBlockerStatus?: boolean },
): { tags: string; remoteReferences: string; blockers: string; laneName: string; priority: string };

export function renderTicketRowMetadata(
  ticket: TicketMetadata,
  options: TicketMetadataOptions & { renderTicketStatusIcons(ticket: TicketMetadata): string },
): string;
