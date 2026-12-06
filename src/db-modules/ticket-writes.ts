import type Database from "better-sqlite3";

import { currentOperationUpdater } from "../operation-updater.js";
import { createTag } from "./board.js";
import { OperationError } from "./operation-error.js";
import type { Id } from "../types.js";

export function validateParentTicket(
  sqlite: Database.Database,
  ticketId: Id | null,
  parentTicketId: Id | null | undefined,
  boardId: Id,
): Id | null {
  if (parentTicketId == null) {
    return null;
  }
  if (ticketId != null && parentTicketId === ticketId) {
    throw new OperationError("Ticket cannot be its own parent", 400);
  }
  const parent = sqlite
    .prepare(`SELECT parent.id, parent.board_id, parent.is_archived,
      CASE WHEN grandparent.is_archived = 0 THEN parent.parent_ticket_id END AS active_parent_ticket_id
      FROM tickets parent LEFT JOIN tickets grandparent ON grandparent.id = parent.parent_ticket_id WHERE parent.id = ?`)
    .get(parentTicketId) as { id: Id; board_id: Id; is_archived: number; active_parent_ticket_id: Id | null } | undefined;
  if (!parent || parent.board_id !== boardId) {
    throw new OperationError("Parent ticket does not belong to board", 400);
  }
  if (parent.is_archived && ticketId != null) {
    const previous = sqlite.prepare("SELECT parent_ticket_id FROM tickets WHERE id = ?").pluck().get(ticketId);
    if (previous === parentTicketId) return parentTicketId;
  }
  if (parent.is_archived) throw new OperationError("Choose a parent ticket that is on the board", 409, "TICKET_ARCHIVED");
  if (parent.active_parent_ticket_id != null) {
    throw new OperationError("Child ticket cannot be a parent", 400);
  }
  if (ticketId != null) {
    const childCount = sqlite
      .prepare("SELECT COUNT(*) AS count FROM tickets WHERE parent_ticket_id = ? AND is_archived = 0")
      .get(ticketId) as { count: number };
    if (childCount.count > 0) {
      throw new OperationError("Ticket with children cannot become a child", 400);
    }
  }
  return parentTicketId;
}

export function addActivity(
  sqlite: Database.Database,
  input: {
    boardId: Id;
    ticketId: Id;
    action: string;
    message: string;
    details?: Record<string, unknown>;
    createdAt: string;
  },
): void {
  sqlite
    .prepare(
      `
      INSERT INTO activity_logs (board_id, ticket_id, subject_ticket_id, action, message, details_json, created_at, updater)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
    )
    .run(
      input.boardId,
      input.ticketId,
      input.ticketId,
      input.action,
      input.message,
      JSON.stringify(input.details ?? {}),
      input.createdAt,
      currentOperationUpdater(),
    );
}

export function validateTicketTagSelection(
  sqlite: Database.Database,
  boardId: Id,
  tagIds: Id[] | undefined,
  additiveTicketId?: Id,
): void {
  const invalid = tagIds !== undefined
    ? tagIds.length > 0 && sqlite.prepare(`
        SELECT 1 FROM json_each(?) selected
        LEFT JOIN tags ON selected.type = 'integer' AND tags.id = selected.value AND tags.board_id = ?
        WHERE tags.id IS NULL LIMIT 1
      `).get(JSON.stringify(tagIds), boardId) !== undefined
    // A board move uses the target board's remapped tags as its additive base.
    : additiveTicketId !== undefined && sqlite.prepare(`
        SELECT 1 FROM ticket_tags
        JOIN tickets ON tickets.id = ticket_tags.ticket_id AND tickets.board_id = ?
        LEFT JOIN tags ON tags.id = ticket_tags.tag_id AND tags.board_id = tickets.board_id
        WHERE ticket_tags.ticket_id = ? AND tags.id IS NULL LIMIT 1
      `).get(boardId, additiveTicketId) !== undefined;
  if (invalid) throw new OperationError("Tag does not belong to board", 400, "TAG_BOARD_MISMATCH");
}

export function replaceTicketTags(sqlite: Database.Database, ticketId: Id, tagIds: Id[]): void {
  const nextTagIds = [...new Set(tagIds)];
  if (nextTagIds.length === 0) {
    sqlite.prepare("DELETE FROM ticket_tags WHERE ticket_id = ?").run(ticketId);
  } else {
    const placeholders = nextTagIds.map(() => "?").join(", ");
    sqlite
      .prepare(`DELETE FROM ticket_tags WHERE ticket_id = ? AND tag_id NOT IN (${placeholders})`)
      .run(ticketId, ...nextTagIds);
  }
  const insert = sqlite.prepare("INSERT OR IGNORE INTO ticket_tags (ticket_id, tag_id) VALUES (?, ?)");
  nextTagIds.forEach((tagId) => insert.run(ticketId, tagId));
}

// Resolve within the ticket's write transaction so another writer cannot
// create the same name between the lookup and insert.
export function resolveTicketTagNames(sqlite: Database.Database, boardId: Id, names: string[] = []): Id[] {
  if (names.length === 0) return [];
  const tags = sqlite.prepare("SELECT id, name FROM tags WHERE board_id = ? ORDER BY id").all(boardId) as { id: Id; name: string }[];
  const exact = new Map(tags.map((tag) => [tag.name, tag.id]));
  const byCaseFoldedName = new Map<string, Id>();
  for (const tag of tags) {
    const key = tag.name.toLowerCase();
    if (!byCaseFoldedName.has(key)) byCaseFoldedName.set(key, tag.id);
  }
  const resolved = new Map<string, Id>();
  for (const value of names) {
    const name = value.trim();
    if (!name) throw new OperationError("Tag name is required", 400);
    const key = name.toLowerCase();
    if (resolved.has(key)) continue;
    const id = exact.get(name) ?? byCaseFoldedName.get(key) ?? createTag(sqlite, { boardId, name, color: "" }).id;
    resolved.set(key, id);
  }
  return [...resolved.values()];
}

function assertNoNewArchivedPeers(peers: Array<{ id: Id; is_archived: number }>, existingIds: () => Id[]): void {
  const archived = peers.filter(peer => peer.is_archived);
  if (!archived.length) return;
  const existing = new Set(existingIds());
  if (archived.some(peer => !existing.has(peer.id))) {
    throw new OperationError("Restore archived tickets before adding relationships", 409, "TICKET_ARCHIVED");
  }
}

export function replaceTicketBlockers(
  sqlite: Database.Database,
  ticketId: Id,
  blockerIds: Id[],
  boardId: Id,
  mode?: "import",
): void {
  const nextBlockerIds = [...new Set(blockerIds.filter((blockerId) => blockerId !== ticketId))];
  if (nextBlockerIds.length > 0) {
    const placeholders = nextBlockerIds.map(() => "?").join(", ");
    const validIds = sqlite
      .prepare(
        `
        SELECT id, is_archived
        FROM tickets
        WHERE board_id = ?
          AND id IN (${placeholders})
        `,
      )
      .all(boardId, ...nextBlockerIds) as Array<{ id: Id; is_archived: number }>;
    if (validIds.length !== nextBlockerIds.length) {
      throw new OperationError("Blocker ticket does not belong to board", 400);
    }
    if (mode !== "import") assertNoNewArchivedPeers(validIds, () =>
      sqlite.prepare("SELECT blocker_ticket_id FROM ticket_blockers WHERE ticket_id = ?").pluck().all(ticketId) as Id[]);
    const reverseLinks = sqlite
      .prepare(
        `
        SELECT link.ticket_id
        FROM ticket_blockers link JOIN tickets other ON other.id = link.ticket_id
        JOIN tickets subject ON subject.id = link.blocker_ticket_id
        WHERE link.blocker_ticket_id = ? AND other.is_archived = 0 AND subject.is_archived = 0
          AND link.ticket_id IN (${placeholders})
        `,
      )
      .all(ticketId, ...nextBlockerIds) as Array<{ ticket_id: Id }>;
    if (reverseLinks.length > 0) {
      throw new OperationError("Blocker would create a deadlock", 400);
    }
  }
  sqlite.prepare("DELETE FROM ticket_blockers WHERE ticket_id = ?").run(ticketId);
  const insert = sqlite.prepare(
    "INSERT INTO ticket_blockers (ticket_id, blocker_ticket_id) VALUES (?, ?)",
  );
  nextBlockerIds.forEach((blockerId) => insert.run(ticketId, blockerId));
}

export function replaceTicketRelatedLinks(
  sqlite: Database.Database,
  ticketId: Id,
  relatedIds: Id[],
  boardId: Id,
  mode?: "import",
): void {
  const nextRelatedIds = [...new Set(relatedIds.filter((relatedId) => relatedId !== ticketId))];
  if (nextRelatedIds.length > 0) {
    const placeholders = nextRelatedIds.map(() => "?").join(", ");
    const validIds = sqlite
      .prepare(
        `
        SELECT id, is_archived
        FROM tickets
        WHERE board_id = ?
          AND id IN (${placeholders})
        `,
      )
      .all(boardId, ...nextRelatedIds) as Array<{ id: Id; is_archived: number }>;
    if (validIds.length !== nextRelatedIds.length) {
      throw new OperationError("Related ticket does not belong to board", 400);
    }
    if (mode !== "import") assertNoNewArchivedPeers(validIds, () => sqlite.prepare(`
      SELECT related_ticket_id FROM ticket_related_links WHERE ticket_id = ?
      UNION ALL SELECT ticket_id FROM ticket_related_links WHERE related_ticket_id = ?`).pluck().all(ticketId, ticketId) as Id[]);
  }

  sqlite
    .prepare("DELETE FROM ticket_related_links WHERE ticket_id = ? OR related_ticket_id = ?")
    .run(ticketId, ticketId);

  const insert = sqlite.prepare(
    "INSERT INTO ticket_related_links (ticket_id, related_ticket_id) VALUES (?, ?)",
  );
  nextRelatedIds.forEach((relatedId) => {
    const leftId = Math.min(ticketId, relatedId);
    const rightId = Math.max(ticketId, relatedId);
    insert.run(leftId, rightId);
  });
}
