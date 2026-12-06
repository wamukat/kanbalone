export type TicketPage = {
  tickets: Array<Record<string, unknown>>;
  page: { nextCursor: string | null; total: number; archivedTotal?: number };
  readonly ticketRevision?: string;
  readonly ticketPageLimit?: number;
};
export type FetchPage = (url: string, init?: RequestInit) => Promise<unknown>;
export function readTicketPage(value: unknown): TicketPage;
export function ticketReadRevision(ticket: Record<string, unknown>): number;
export function ticketPageUrl(url: string | URL, limit: number, cursor?: string | null, order?: string): string;
export function collectTicketPages(fetchPage: FetchPage, url: string | URL, options?: {
  limit?: number;
  order?: string;
  init?: RequestInit;
  isCurrent?: () => boolean;
  followPageLimit?: boolean;
}): Promise<TicketPage>;
