import { ticketGroupFields } from "./groups.js";
import { missingResource } from "./operation-error.js";
import { strongETag } from "../conditional-request.js";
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
  workParentTicketId,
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
  return sqlite.transaction(() => mapTicketSummaries(sqlite, boardId, listTicketRows(sqlite, boardId, filters)))();
}

function ticketETag(row: TicketRow, tags: Id[], blockers: Id[], related: Id[], children: Id[]): string {
  const sorted = (ids: Id[]) => ids.sort((a, b) => a - b);
  return strongETag(JSON.stringify([
    "ticket", row.id, row.board_id, row.lane_id, row.archive_version, row.is_archived,
    row.title, row.body_markdown, row.priority, row.parent_ticket_id, row.group_id ?? null,
    sorted(tags), sorted(blockers), sorted(related), sorted(children),
  ]));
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
  return sqlite.transaction(() => readTicket(sqlite, ticketId))();
}

function readTicket(sqlite: Database.Database, ticketId: Id): TicketView | null {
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
  const ticket = mapTicket(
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
  // Compare stored IDs, including any old dangling relation that cannot be rendered.
  const blockers = getBlockerIdsForTicketIds(sqlite, [ticketId]).get(ticketId) ?? [];
  const related = getRelatedIdsForTicketIds(sqlite, [ticketId]).get(ticketId) ?? [];
  return { ...ticket, etag: ticketETag(row, ticket.tags.map(tag => tag.id), blockers, related, ticket.children.map(child => child.id)) };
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
  const childIdsByTicket = getChildIdsForTicketIds(sqlite, ticketIds);
  const workParents = new Map(ticketIds.length ? (sqlite.prepare(`SELECT t.id, ${workParentTicketId} AS parent_id
    FROM tickets t WHERE t.id IN (SELECT value FROM json_each(?)) AND t.parent_ticket_id IS NOT NULL`)
    .all(JSON.stringify(ticketIds)) as Array<{id: Id; parent_id: Id | null}>).map(row => [row.id, row.parent_id]) : []);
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
  return rows.map((row) => {
    const children = childIdsByTicket.get(row.id) ?? [];
    const ticket = mapTicketSummary(
      row,
      board?.name ?? "",
      row.is_archived === 0 && children.some(child => !child.isArchived),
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
    );
    return { ...ticket, parentTicketId: workParents.get(row.id) ?? null,
      etag: ticketETag(row, ticket.tags.map(tag => tag.id), [...ticket.blockerIds], [...ticket.relatedIds], children.map(child => child.id)) };
  });
}

function getChildIdsForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, Array<{ id: Id; isArchived: boolean }>> {
  const childIdsByTicket = new Map<Id, Array<{ id: Id; isArchived: boolean }>>();
  if (ticketIds.length === 0) {
    return childIdsByTicket;
  }
  const placeholders = ticketIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT parent_ticket_id AS ticket_id, id, is_archived
    FROM tickets
    WHERE parent_ticket_id IN (${placeholders})
  `).all(...ticketIds) as Array<{ ticket_id: Id; id: Id; is_archived: number }>;

  rows.forEach((row) => {
    const children = childIdsByTicket.get(row.ticket_id) ?? [];
    children.push({ id: row.id, isArchived: Boolean(row.is_archived) });
    childIdsByTicket.set(row.ticket_id, children);
  });
  return childIdsByTicket;
}

function getUnresolvedBlockerCounts(sqlite: Database.Database, ticketIds: Id[]): Map<Id, number> {
  if (!ticketIds.length) return new Map();
  const placeholders = ticketIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT tb.ticket_id, COUNT(*) AS count
    FROM ticket_blockers tb
    INNER JOIN tickets blocker ON blocker.id = tb.blocker_ticket_id
    INNER JOIN tickets subject ON subject.id = tb.ticket_id
    WHERE tb.ticket_id IN (${placeholders}) AND blocker.is_resolved = 0 AND blocker.is_archived = 0 AND subject.is_archived = 0
    GROUP BY tb.ticket_id
  `).all(...ticketIds) as Array<{ ticket_id: Id; count: number }>;
  return new Map(rows.map((row) => [row.ticket_id, row.count]));
}
