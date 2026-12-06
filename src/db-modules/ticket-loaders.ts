import { ticketGroupFields } from "./groups.js";
import type Database from "better-sqlite3";

import { renderMarkdown } from "../markdown.js";
import { mapComment, mapRelation, mapTag } from "./mappers.js";
import { defaultCommentRemoteSync } from "./remote-tracking.js";
import type {
  CommentRow,
  CommentView,
  CommentRemoteSyncRow,
  Id,
  TagRow,
  TagView,
  TicketRemoteLinkRow,
  TicketRemoteLinkView,
  TicketBlockerReferenceView,
  TicketBlockerView,
  TicketRelationView,
  TicketRow,
} from "../types.js";

type TicketRelationRow = {
  ticket_id: Id;
  id: Id;
  title: string;
  lane_id: Id | null;
  is_archived: number;
  is_resolved: number;
  priority: number;
  board_name: string;
};

export function getTagsForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, TagView[]> {
  const tagsByTicket = new Map<Id, TagView[]>();
  if (ticketIds.length === 0) {
    return tagsByTicket;
  }
  const placeholders = ticketIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT tl.ticket_id, l.*
    FROM ticket_tags tl
    INNER JOIN tags l ON l.id = tl.tag_id
    WHERE tl.ticket_id IN (${placeholders})
    ORDER BY l.name ASC, l.id ASC
  `).all(...ticketIds) as Array<{ ticket_id: Id } & TagRow>;

  rows.forEach((row) => {
    const entry = tagsByTicket.get(row.ticket_id) ?? [];
    entry.push(mapTag(row));
    tagsByTicket.set(row.ticket_id, entry);
  });
  return tagsByTicket;
}

export function getCommentsForTicketIds(sqlite: Database.Database, ticketIds: Id[], options: { limit?: number; order?: "asc" | "desc" } = {}): Map<Id, CommentView[]> {
  const commentsByTicket = new Map<Id, CommentView[]>();
  if (ticketIds.length === 0) {
    return commentsByTicket;
  }
  const placeholders = ticketIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT *
    FROM comments
    WHERE ticket_id IN (${placeholders})
    ORDER BY created_at ${options.order === "asc" ? "ASC" : "DESC"}, id ${options.order === "asc" ? "ASC" : "DESC"}
    LIMIT ?
  `).all(...ticketIds, options.limit ?? -1) as CommentRow[];

  const syncByComment = getCommentSyncForCommentIds(sqlite, rows.map((row) => row.id));

  rows.forEach((row) => {
    const entry = commentsByTicket.get(row.ticket_id) ?? [];
    const sync = syncByComment.get(row.id) ?? {
      ...defaultCommentRemoteSync(row.id),
      createdAt: row.created_at,
      updatedAt: row.created_at,
    };
    entry.push(mapComment(row, sync));
    commentsByTicket.set(row.ticket_id, entry);
  });
  return commentsByTicket;
}

export function getRemoteLinksForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, TicketRemoteLinkView> {
  const remoteByTicket = new Map<Id, TicketRemoteLinkView>();
  if (ticketIds.length === 0) {
    return remoteByTicket;
  }
  const placeholders = ticketIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT *
    FROM ticket_remote_links
    WHERE ticket_id IN (${placeholders})
  `).all(...ticketIds) as TicketRemoteLinkRow[];

  rows.forEach((row) => {
    remoteByTicket.set(row.ticket_id, {
      ticketId: row.ticket_id,
      provider: row.provider,
      instanceUrl: row.instance_url,
      resourceType: row.resource_type,
      projectKey: row.project_key,
      issueKey: row.issue_key,
      displayRef: row.display_ref,
      url: row.remote_url,
      title: row.remote_title,
      bodyMarkdown: row.remote_body_markdown,
      bodyHtml: renderMarkdown(row.remote_body_markdown),
      state: row.remote_state,
      remoteUpdatedAt: row.remote_updated_at,
      lastSyncedAt: row.last_synced_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  });
  return remoteByTicket;
}

export function getParentsForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, TicketRelationView> {
  const parentsByTicket = new Map<Id, TicketRelationView>();
  const relationsByTicket = getRelationEntriesForTicketIds(sqlite, ticketIds, `
    SELECT child.id AS ticket_id, parent.id, parent.title, parent.lane_id, parent.is_archived, parent.is_resolved, parent.priority, board.name AS board_name
    FROM tickets child
    INNER JOIN tickets parent ON parent.id = child.parent_ticket_id
    INNER JOIN boards board ON board.id = parent.board_id
    WHERE child.id IN ({placeholders})
  `);
  relationsByTicket.forEach((relations, ticketId) => {
    const [parent] = relations;
    if (parent) {
      parentsByTicket.set(ticketId, parent);
    }
  });
  return parentsByTicket;
}

export function getChildrenForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, TicketRelationView[]> {
  return getRelationEntriesForTicketIds(sqlite, ticketIds, `
    SELECT parent_ticket_id AS ticket_id, tickets.id, tickets.title, tickets.lane_id, tickets.is_archived, tickets.is_resolved, tickets.priority, board.name AS board_name
    FROM tickets
    INNER JOIN boards board ON board.id = tickets.board_id
    WHERE parent_ticket_id IN ({placeholders})
    ORDER BY tickets.priority DESC, tickets.id ASC
  `);
}

export function getBlockersForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, TicketBlockerView[]> {
  return getRelationEntriesForTicketIds(sqlite, ticketIds, `
    SELECT tb.ticket_id, t.id, t.title, t.lane_id, t.is_archived, t.is_resolved, t.priority, board.name AS board_name
    FROM ticket_blockers tb
    INNER JOIN tickets t ON t.id = tb.blocker_ticket_id
    INNER JOIN boards board ON board.id = t.board_id
    WHERE tb.ticket_id IN ({placeholders})
    ORDER BY t.priority DESC, t.id ASC
  `);
}

export function getBlockerIdsForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, Id[]> {
  const blockerIdsByTicket = new Map<Id, Id[]>();
  if (ticketIds.length === 0) {
    return blockerIdsByTicket;
  }
  const placeholders = ticketIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT ticket_id, blocker_ticket_id
    FROM ticket_blockers
    WHERE ticket_id IN (${placeholders})
    ORDER BY blocker_ticket_id ASC
  `).all(...ticketIds) as Array<{ ticket_id: Id; blocker_ticket_id: Id }>;

  rows.forEach((row) => {
    const entry = blockerIdsByTicket.get(row.ticket_id) ?? [];
    entry.push(row.blocker_ticket_id);
    blockerIdsByTicket.set(row.ticket_id, entry);
  });
  return blockerIdsByTicket;
}

export function getBlockerReferencesForTicketIds(
  sqlite: Database.Database,
  boardId: Id,
  ticketIds: Id[],
): Map<Id, TicketBlockerReferenceView[]> {
  const referencesByTicket = new Map<Id, TicketBlockerReferenceView[]>();
  if (ticketIds.length === 0) return referencesByTicket;
  const placeholders = ticketIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT tb.ticket_id, blocker.id, blocker.title, blocker.is_resolved, blocker.is_archived
    FROM ticket_blockers tb
    JOIN tickets blocker ON blocker.id = tb.blocker_ticket_id
    WHERE tb.ticket_id IN (${placeholders}) AND blocker.board_id = ?
    ORDER BY tb.ticket_id, tb.blocker_ticket_id
  `).all(...ticketIds, boardId) as Array<Pick<TicketRow, "id" | "title" | "is_resolved" | "is_archived"> & { ticket_id: Id }>;
  for (const row of rows) {
    const references = referencesByTicket.get(row.ticket_id) ?? [];
    references.push({ id: row.id, title: row.title, isResolved: Boolean(row.is_resolved), isArchived: Boolean(row.is_archived) });
    referencesByTicket.set(row.ticket_id, references);
  }
  return referencesByTicket;
}

export function getBlockedTicketsForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, TicketRelationView[]> {
  return getRelationEntriesForTicketIds(sqlite, ticketIds, `
    SELECT tb.blocker_ticket_id AS ticket_id, t.id, t.title, t.lane_id, t.is_archived, t.is_resolved, t.priority, board.name AS board_name
    FROM ticket_blockers tb
    INNER JOIN tickets t ON t.id = tb.ticket_id
    INNER JOIN boards board ON board.id = t.board_id
    WHERE tb.blocker_ticket_id IN ({placeholders})
    ORDER BY t.priority DESC, t.id ASC
  `);
}

export function getRelatedTicketsForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, TicketRelationView[]> {
  return getRelationEntriesForTicketIds(sqlite, ticketIds, `
    SELECT *
    FROM (
      SELECT trl.ticket_id, t.id, t.title, t.lane_id, t.is_archived, t.is_resolved, t.priority, board.name AS board_name
      FROM ticket_related_links trl
      INNER JOIN tickets t ON t.id = trl.related_ticket_id
      INNER JOIN boards board ON board.id = t.board_id
      WHERE trl.ticket_id IN ({placeholders})
      UNION ALL
      SELECT trl.related_ticket_id AS ticket_id, t.id, t.title, t.lane_id, t.is_archived, t.is_resolved, t.priority, board.name AS board_name
      FROM ticket_related_links trl
      INNER JOIN tickets t ON t.id = trl.ticket_id
      INNER JOIN boards board ON board.id = t.board_id
      WHERE trl.related_ticket_id IN ({placeholders})
    )
    ORDER BY priority DESC, id ASC
  `);
}

export function getRelatedIdsForTicketIds(sqlite: Database.Database, ticketIds: Id[]): Map<Id, Id[]> {
  const relatedIdsByTicket = new Map<Id, Id[]>();
  if (ticketIds.length === 0) {
    return relatedIdsByTicket;
  }
  const placeholders = ticketIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT ticket_id, related_ticket_id
    FROM ticket_related_links
    WHERE ticket_id IN (${placeholders})
       OR related_ticket_id IN (${placeholders})
    ORDER BY related_ticket_id ASC, ticket_id ASC
  `).all(...ticketIds, ...ticketIds) as Array<{ ticket_id: Id; related_ticket_id: Id }>;

  rows.forEach((row) => {
    const entries: Array<[Id, Id]> = [
      [row.ticket_id, row.related_ticket_id],
      [row.related_ticket_id, row.ticket_id],
    ];
    entries.forEach(([ticketId, relatedId]) => {
      if (!ticketIds.includes(ticketId)) {
        return;
      }
      const entry = relatedIdsByTicket.get(ticketId) ?? [];
      entry.push(relatedId);
      relatedIdsByTicket.set(ticketId, entry);
    });
  });
  return relatedIdsByTicket;
}

function getRelationEntriesForTicketIds(
  sqlite: Database.Database,
  ticketIds: Id[],
  query: string,
): Map<Id, TicketRelationView[]> {
  const relationsByTicket = new Map<Id, TicketRelationView[]>();
  if (ticketIds.length === 0) {
    return relationsByTicket;
  }
  const placeholders = ticketIds.map(() => "?").join(", ");
  const placeholderCount = [...query.matchAll(/\{placeholders\}/g)].length;
  const rows = sqlite
    .prepare(query.replaceAll("{placeholders}", placeholders))
    .all(...Array.from({ length: placeholderCount }, () => ticketIds).flat()) as TicketRelationRow[];

  rows.forEach((row) => {
    const entry = relationsByTicket.get(row.ticket_id) ?? [];
    const groupRow = sqlite.prepare("SELECT group_id FROM tickets WHERE id=?").get(row.id) as { group_id: number | null };
    entry.push({ ...mapRelation(row, row.board_name), ...ticketGroupFields(sqlite, { id: row.id, group_id: groupRow.group_id }) });
    relationsByTicket.set(row.ticket_id, entry);
  });
  return relationsByTicket;
}

function getCommentSyncForCommentIds(sqlite: Database.Database, commentIds: Id[]): Map<Id, CommentView["sync"]> {
  const syncByComment = new Map<Id, CommentView["sync"]>();
  if (commentIds.length === 0) {
    return syncByComment;
  }
  const placeholders = commentIds.map(() => "?").join(", ");
  const rows = sqlite.prepare(`
    SELECT *
    FROM comment_remote_sync
    WHERE comment_id IN (${placeholders})
  `).all(...commentIds) as CommentRemoteSyncRow[];

  rows.forEach((row) => {
    syncByComment.set(row.comment_id, {
      commentId: row.comment_id,
      status: row.status,
      remoteCommentId: row.remote_comment_id,
      pushedAt: row.pushed_at,
      lastError: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  });
  return syncByComment;
}
