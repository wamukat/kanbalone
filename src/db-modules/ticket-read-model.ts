import { ticketGroupFields } from "./groups.js";
import { missingResource } from "./operation-error.js";
import type Database from "better-sqlite3";

import { getBoard } from "./board.js";
import { mapTicket, mapTicketSummary } from "./mappers.js";
import { getExternalReferencesForTicketIds } from "./ticket-external-references.js";
import { getTicketTaskCounts } from "./ticket-tasks.js";
import {
  getBlockedTicketsForTicketIds,
  getBlockerIdsForTicketIds,
  getBlockersForTicketIds,
  getChildrenForTicketIds,
  getCommentsForTicketIds,
  getParentsForTicketIds,
  getRelatedIdsForTicketIds,
  getRelatedTicketsForTicketIds,
  getRemoteLinksForTicketIds,
  getTagsForTicketIds,
} from "./ticket-loaders.js";
import {
  getTicketRowsForBoard,
  listTicketRows,
  type ListTicketsFilters,
} from "./ticket-queries.js";
import type {
  Id,
  TicketRelationsView,
  TicketRow,
  TicketSummaryView,
  TicketView,
} from "../types.js";

export function listTicketSummaries(
  sqlite: Database.Database,
  boardId: Id,
  filters: ListTicketsFilters = {},
): TicketSummaryView[] {
  const rows = listTicketRows(sqlite, boardId, filters);
  return mapTicketSummaries(sqlite, boardId, rows);
}

export function listTickets(
  sqlite: Database.Database,
  boardId: Id,
  filters: ListTicketsFilters = {},
): TicketView[] {
  const rows = listTicketRows(sqlite, boardId, filters);
  const ticketIds = rows.map((row) => row.id);
  const tagsByTicket = getTagsForTicketIds(sqlite, ticketIds);
  const commentsByTicket = getCommentsForTicketIds(sqlite, ticketIds);
  const blockersByTicket = getBlockersForTicketIds(sqlite, ticketIds);
  const blockedByByTicket = getBlockedTicketsForTicketIds(sqlite, ticketIds);
  const parentsByTicket = getParentsForTicketIds(sqlite, ticketIds);
  const childrenByTicket = getChildrenForTicketIds(sqlite, ticketIds);
  const relatedByTicket = getRelatedTicketsForTicketIds(sqlite, ticketIds);
  const remoteByTicket = getRemoteLinksForTicketIds(sqlite, ticketIds);
  const externalReferencesByTicket = getExternalReferencesForTicketIds(sqlite, ticketIds);
  const taskCounts = getTicketTaskCounts(sqlite, ticketIds);
  const board = getBoard(sqlite, boardId);
  return rows.map((row) =>
    mapTicket(
      row,
      board?.name ?? "",
      tagsByTicket.get(row.id) ?? [],
      commentsByTicket.get(row.id) ?? [],
      blockersByTicket.get(row.id) ?? [],
      blockedByByTicket.get(row.id) ?? [],
      relatedByTicket.get(row.id) ?? [],
      parentsByTicket.get(row.id) ?? null,
      childrenByTicket.get(row.id) ?? [],
      remoteByTicket.get(row.id) ?? null,
      externalReferencesByTicket.get(row.id) ?? [],
      ticketGroupFields(sqlite, row),
      taskCounts.get(row.id),
    ),
  );
}

export function getTicket(sqlite: Database.Database, ticketId: Id): TicketView | null {
  const row = getTicketRow(sqlite, ticketId);
  if (!row) {
    return null;
  }
  const tagsByTicket = getTagsForTicketIds(sqlite, [ticketId]);
  const commentsByTicket = getCommentsForTicketIds(sqlite, [ticketId]);
  const blockersByTicket = getBlockersForTicketIds(sqlite, [ticketId]);
  const blockedByByTicket = getBlockedTicketsForTicketIds(sqlite, [ticketId]);
  const parentsByTicket = getParentsForTicketIds(sqlite, [ticketId]);
  const childrenByTicket = getChildrenForTicketIds(sqlite, [ticketId]);
  const relatedByTicket = getRelatedTicketsForTicketIds(sqlite, [ticketId]);
  const remoteByTicket = getRemoteLinksForTicketIds(sqlite, [ticketId]);
  const externalReferencesByTicket = getExternalReferencesForTicketIds(sqlite, [ticketId]);
  const board = getBoard(sqlite, row.board_id);
  return mapTicket(
    row,
    board?.name ?? "",
    tagsByTicket.get(ticketId) ?? [],
    commentsByTicket.get(ticketId) ?? [],
    blockersByTicket.get(ticketId) ?? [],
    blockedByByTicket.get(ticketId) ?? [],
    relatedByTicket.get(ticketId) ?? [],
    parentsByTicket.get(ticketId) ?? null,
    childrenByTicket.get(ticketId) ?? [],
    remoteByTicket.get(ticketId) ?? null,
    externalReferencesByTicket.get(ticketId) ?? [],
    ticketGroupFields(sqlite, row, true),
    getTicketTaskCounts(sqlite, [ticketId]).get(ticketId),
  );
}

export function getTicketRelations(sqlite: Database.Database, ticketId: Id): TicketRelationsView {
  const row = getTicketRow(sqlite, ticketId);
  if (!row) {
    throw missingResource("Ticket");
  }
  const parent = row.parent_ticket_id == null ? null : getParentsForTicketIds(sqlite, [ticketId]).get(ticketId) ?? null;
  return {
    parent,
    children: getChildrenForTicketIds(sqlite, [ticketId]).get(ticketId) ?? [],
    blockers: getBlockersForTicketIds(sqlite, [ticketId]).get(ticketId) ?? [],
    blockedBy: getBlockedTicketsForTicketIds(sqlite, [ticketId]).get(ticketId) ?? [],
    related: getRelatedTicketsForTicketIds(sqlite, [ticketId]).get(ticketId) ?? [],
  };
}

export function getTicketRow(sqlite: Database.Database, ticketId: Id): TicketRow | null {
  const row = sqlite.prepare("SELECT * FROM tickets WHERE id = ?").get(ticketId) as TicketRow | undefined;
  return row ?? null;
}

export function listTicketSummariesByIds(
  sqlite: Database.Database,
  boardId: Id,
  ticketIds: Id[],
): TicketSummaryView[] {
  const rows = getTicketRowsForBoard(sqlite, boardId, ticketIds);
  const order = new Map(ticketIds.map((ticketId, index) => [ticketId, index]));
  return mapTicketSummaries(sqlite, boardId, rows)
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

export function mapTicketSummaries(
  sqlite: Database.Database,
  boardId: Id,
  rows: TicketRow[],
): TicketSummaryView[] {
  const ticketIds = rows.map((row) => row.id);
  const tagsByTicket = getTagsForTicketIds(sqlite, ticketIds);
  const blockerIdsByTicket = getBlockerIdsForTicketIds(sqlite, ticketIds);
  const unresolvedBlockerCounts = getUnresolvedBlockerCounts(sqlite, ticketIds);
  const childCountsByTicket = getChildCountsForTicketIds(sqlite, ticketIds);
  const relatedIdsByTicket = getRelatedIdsForTicketIds(sqlite, ticketIds);
  const remoteByTicket = getRemoteLinksForTicketIds(sqlite, ticketIds);
  const externalReferencesByTicket = getExternalReferencesForTicketIds(sqlite, ticketIds);
  const taskCounts = getTicketTaskCounts(sqlite, ticketIds);
  const board = getBoard(sqlite, boardId);
  // Reuse Group lookups only within this collection. A later page/request must
  // see renames and membership changes rather than a process-wide cached value.
  const groupFieldsById = new Map<number | null, ReturnType<typeof ticketGroupFields>>();
  const groupFields = (row: TicketRow) => {
    const groupId = row.group_id ?? null;
    if (!groupFieldsById.has(groupId)) groupFieldsById.set(groupId, ticketGroupFields(sqlite, row));
    const fields = groupFieldsById.get(groupId)!;
    return { groupId, group: fields.group ? { ...fields.group } : null };
  };
  return rows.map((row) =>
    mapTicketSummary(
      row,
      board?.name ?? "",
      (childCountsByTicket.get(row.id) ?? 0) > 0,
      tagsByTicket.get(row.id) ?? [],
      blockerIdsByTicket.get(row.id) ?? [],
      relatedIdsByTicket.get(row.id) ?? [],
      remoteByTicket.get(row.id)
        ? {
          provider: remoteByTicket.get(row.id)!.provider,
          displayRef: remoteByTicket.get(row.id)!.displayRef,
          url: remoteByTicket.get(row.id)!.url,
        }
        : null,
      externalReferencesByTicket.get(row.id) ?? [],
      groupFields(row),
      unresolvedBlockerCounts.get(row.id) ?? 0,
      taskCounts.get(row.id),
    ),
  );
}

function getChildCountsForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, number> {
  const childCountsByTicket = new Map<Id, number>();
  if (ticketIds.length === 0) {
    return childCountsByTicket;
  }
  const placeholders = ticketIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT parent_ticket_id AS ticket_id, COUNT(*) AS child_count
    FROM tickets
    WHERE parent_ticket_id IN (${placeholders})
    GROUP BY parent_ticket_id
  `).all(...ticketIds) as Array<{ ticket_id: Id; child_count: number }>;

  rows.forEach((row) => {
    childCountsByTicket.set(row.ticket_id, row.child_count);
  });
  return childCountsByTicket;
}

function getUnresolvedBlockerCounts(sqlite: Database.Database, ticketIds: Id[]): Map<Id, number> {
  if (!ticketIds.length) return new Map();
  const placeholders = ticketIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT tb.ticket_id, COUNT(*) AS count
    FROM ticket_blockers tb
    INNER JOIN tickets blocker ON blocker.id = tb.blocker_ticket_id
    WHERE tb.ticket_id IN (${placeholders}) AND blocker.is_resolved = 0
    GROUP BY tb.ticket_id
  `).all(...ticketIds) as Array<{ ticket_id: Id; count: number }>;
  return new Map(rows.map((row) => [row.ticket_id, row.count]));
}
