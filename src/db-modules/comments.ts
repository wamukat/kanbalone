import type Database from "better-sqlite3";
import { commentRepresentation, requireCommentMatch } from "../comment-conditional.js";
import { missingResource, OperationError } from "./operation-error.js";

import { currentOperationUpdater } from "../operation-updater.js";
import { mapActivityLog, mapComment } from "./mappers.js";
import { defaultCommentRemoteSync, getCommentRemoteSync, upsertCommentRemoteSync } from "./remote-tracking.js";
import { addActivity as insertActivity } from "./ticket-writes.js";
import { getCommentsForTicketIds } from "./ticket-loaders.js";
import { recordTicketContentActivity } from "./ticket-content-activity.js";
import type {
  ActivityLogRow,
  ActivityLogView,
  CommentRow,
  CommentView,
  Id,
} from "../types.js";

export type CreateCommentInput = {
  ticketId: Id;
  bodyMarkdown: string;
  historical?: { updater: string | null; createdAt?: string };
};

export type UpdateCommentInput = {
  commentId: Id;
  bodyMarkdown: string;
  expectedETags?: readonly string[];
};

export function addComment(
  sqlite: Database.Database,
  input: CreateCommentInput,
  now: string,
): CommentView {
  const boardId = getTicketBoardId(sqlite, input.ticketId);
  if (!boardId) {
    throw missingResource("Ticket");
  }
  const createdAt = input.historical?.createdAt ?? now;
  const updater = input.historical ? input.historical.updater : currentOperationUpdater();
  const result = sqlite
    .prepare("INSERT INTO comments (ticket_id, body_markdown, created_at, updater) VALUES (?, ?, ?, ?)")
    .run(input.ticketId, input.bodyMarkdown, createdAt, updater);
  const commentId = Number(result.lastInsertRowid);
  recordTicketContentActivity(sqlite, input.ticketId, now);
  insertActivity(sqlite, {
    boardId,
    ticketId: input.ticketId,
    action: input.historical ? "comment_imported" : "comment_added",
    message: input.historical ? "Comment imported" : "Comment added",
    details: { commentId, bodyMarkdown: input.bodyMarkdown },
    createdAt: now,
  });
  touchBoard(sqlite, boardId, now);
  const sync = upsertCommentRemoteSync(sqlite, {
    commentId,
    status: "local_only",
  }, now);
  return mapComment({
    id: commentId,
    ticket_id: input.ticketId,
    body_markdown: input.bodyMarkdown,
    created_at: createdAt,
    updater,
  }, sync);
}

export type ListCommentsOptions = { limit?: number; order?: "asc" | "desc" };

export function listComments(sqlite: Database.Database, ticketId: Id, options: ListCommentsOptions = {}): CommentView[] {
  if (!hasTicket(sqlite, ticketId)) {
    throw missingResource("Ticket");
  }
  if (options.limit === undefined && options.order === undefined) {
    return getCommentsForTicketIds(sqlite, [ticketId]).get(ticketId) ?? [];
  }
  if (options.limit !== undefined && (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100)) {
    throw new OperationError("limit must be an integer from 1 to 100", 400, "INVALID_COMMENT_LIMIT");
  }
  return getCommentsForTicketIds(sqlite, [ticketId], options).get(ticketId) ?? [];
}

export function getComment(sqlite: Database.Database, commentId: Id): CommentView | null {
  const row = sqlite
    .prepare("SELECT * FROM comments WHERE id = ?")
    .get(commentId) as CommentRow | undefined;
  if (!row) {
    return null;
  }
  return commentWithSync(row, getCommentRemoteSync(sqlite, commentId));
}

function commentWithSync(row: CommentRow, sync: CommentView["sync"] | null): CommentView {
  return mapComment(row, sync ?? {
    ...defaultCommentRemoteSync(row.id),
    createdAt: row.created_at,
    updatedAt: row.created_at,
  });
}

function requireMatchingComment(row: CommentRow, sync: CommentView["sync"] | null, expectedETags?: readonly string[]): void {
  if (expectedETags === undefined) return;
  const { etag } = commentRepresentation(commentWithSync(row, sync));
  requireCommentMatch(expectedETags, etag);
}

export function updateComment(
  sqlite: Database.Database,
  input: UpdateCommentInput,
  now: string,
): CommentView {
  const current = sqlite
    .prepare(
      `
      SELECT c.*, t.board_id
      FROM comments c
      INNER JOIN tickets t ON t.id = c.ticket_id
      WHERE c.id = ?
      `,
    )
    .get(input.commentId) as (CommentRow & { board_id: Id }) | undefined;
  if (!current) {
    throw missingResource("Comment");
  }
  const sync = getCommentRemoteSync(sqlite, current.id);
  if (sync?.status === "pushed") {
    throw new OperationError("Pushed comments are read-only", 400, "COMMENT_READ_ONLY");
  }
  if (sync?.status === "pushing") {
    throw new OperationError("Comments being pushed are read-only", 400, "COMMENT_READ_ONLY");
  }
  requireMatchingComment(current, sync, input.expectedETags);
  sqlite
    .prepare("UPDATE comments SET body_markdown = ? WHERE id = ?")
    .run(input.bodyMarkdown, input.commentId);
  if (input.bodyMarkdown !== current.body_markdown) recordTicketContentActivity(sqlite, current.ticket_id, now);
  insertActivity(sqlite, {
    boardId: current.board_id,
    ticketId: current.ticket_id,
    action: "comment_updated",
    message: "Comment updated",
    details: {
      commentId: current.id,
      oldBodyMarkdown: current.body_markdown,
      newBodyMarkdown: input.bodyMarkdown,
    },
    createdAt: now,
  });
  touchBoard(sqlite, current.board_id, now);
  return commentWithSync({
    id: current.id,
    ticket_id: current.ticket_id,
    body_markdown: input.bodyMarkdown,
    created_at: current.created_at,
    updater: current.updater,
  }, sync);
}

export function deleteComment(
  sqlite: Database.Database,
  commentId: Id,
  now: string,
  expectedETags?: readonly string[],
): { ticketId: Id; boardId: Id } {
  const current = sqlite
    .prepare(
      `
      SELECT c.*, t.board_id
      FROM comments c
      INNER JOIN tickets t ON t.id = c.ticket_id
      WHERE c.id = ?
      `,
    )
    .get(commentId) as (CommentRow & { board_id: Id }) | undefined;
  if (!current) {
    throw missingResource("Comment");
  }
  const sync = getCommentRemoteSync(sqlite, current.id);
  if (sync?.status === "pushed") {
    throw new OperationError("Pushed comments cannot be deleted", 400, "COMMENT_READ_ONLY");
  }
  if (sync?.status === "pushing") {
    throw new OperationError("Comments being pushed cannot be deleted", 400, "COMMENT_READ_ONLY");
  }
  requireMatchingComment(current, sync, expectedETags);
  sqlite.prepare("DELETE FROM comments WHERE id = ?").run(commentId);
  insertActivity(sqlite, {
    boardId: current.board_id,
    ticketId: current.ticket_id,
    action: "comment_deleted",
    message: "Comment deleted",
    details: {
      commentId: current.id,
      deletedBodyMarkdown: current.body_markdown,
    },
    createdAt: now,
  });
  touchBoard(sqlite, current.board_id, now);
  return { ticketId: current.ticket_id, boardId: current.board_id };
}

// Remove large Markdown values before they cross the SQLite/Node boundary.
// The ordinary Activity API still returns the complete stored details.
const compactActivityDetails = `
  CASE WHEN json_valid(details_json) THEN
    CASE WHEN (json_extract(details_json, '$.changeVersion') = 1 AND json_type(details_json, '$.changes.bodyMarkdown') = 'object')
      OR (action IN ('comment_added', 'comment_imported', 'comment_updated', 'comment_deleted', 'task_updated', 'task_deleted')
          AND 'text' IN (json_type(details_json, '$.bodyMarkdown'), json_type(details_json, '$.oldBodyMarkdown'),
            json_type(details_json, '$.newBodyMarkdown'), json_type(details_json, '$.deletedBodyMarkdown')))
    THEN json_set(
      json_remove(details_json, '$.changes.bodyMarkdown.before', '$.changes.bodyMarkdown.after',
        '$.bodyMarkdown', '$.oldBodyMarkdown', '$.newBodyMarkdown', '$.deletedBodyMarkdown'),
      CASE WHEN action = 'comment_updated' AND
        json_extract(details_json, '$.oldBodyMarkdown') = json_extract(details_json, '$.newBodyMarkdown')
        THEN '$.bodyUnchanged' ELSE '$.bodyDetailsDeferred' END, json('true'),
      '$.bodyExcerpt', coalesce(json_extract(details_json, '$.bodyExcerpt'),
        substr(coalesce(json_extract(details_json, '$.bodyMarkdown'), json_extract(details_json, '$.newBodyMarkdown'),
          json_extract(details_json, '$.deletedBodyMarkdown')), 1, 160)))
    ELSE details_json END
  ELSE details_json END
`;

export function listActivity(sqlite: Database.Database, ticketId: Id, compact = false, interval?: { after: number; through: number }): ActivityLogView[] {
  const hasActivity = sqlite
    .prepare("SELECT 1 FROM activity_logs WHERE subject_ticket_id = ? LIMIT 1")
    .get(ticketId) != null;
  if (!hasTicket(sqlite, ticketId) && !hasActivity) {
    throw new OperationError("Ticket not found", 404);
  }
  const fields = compact ? `id, board_id, ticket_id, subject_ticket_id, action, message,
    updater, created_at, ${compactActivityDetails} AS details_json` : "*";
  const rows = sqlite.prepare(`
    SELECT ${fields} FROM activity_logs WHERE subject_ticket_id = ?
    ${interval ? "AND id > ? AND id <= ? ORDER BY id DESC" : "ORDER BY created_at DESC, id DESC"}
  `).all(...(interval ? [ticketId, interval.after, interval.through] : [ticketId])) as ActivityLogRow[];
  return rows.map(mapActivityLog);
}

export function getActivity(sqlite: Database.Database, ticketId: Id, activityId: Id): ActivityLogView | null {
  const row = sqlite.prepare("SELECT * FROM activity_logs WHERE subject_ticket_id = ? AND id = ?")
    .get(ticketId, activityId) as ActivityLogRow | undefined;
  return row ? mapActivityLog(row) : null;
}

function hasTicket(sqlite: Database.Database, ticketId: Id): boolean {
  const row = sqlite.prepare("SELECT id FROM tickets WHERE id = ?").get(ticketId) as { id: Id } | undefined;
  return Boolean(row);
}

function getTicketBoardId(sqlite: Database.Database, ticketId: Id): Id | null {
  const row = sqlite.prepare("SELECT board_id FROM tickets WHERE id = ?").get(ticketId) as { board_id: Id } | undefined;
  return row?.board_id ?? null;
}

function touchBoard(sqlite: Database.Database, boardId: Id, updatedAt: string): void {
  sqlite.prepare("UPDATE boards SET updated_at = ? WHERE id = ?").run(updatedAt, boardId);
}
