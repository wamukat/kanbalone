import { createHash } from "node:crypto";
import type Database from "better-sqlite3";

import type { TicketMutationTarget, TicketRow, TicketTagReasonRow } from "../types.js";
import { addComment, deleteComment } from "./comments.js";
import { inboxActionToken, readInboxRevision } from "./inbox-action-state.js";
import { missingResource, OperationError } from "./operation-error.js";
import { getCommentRemoteSync } from "./remote-tracking.js";
import { updateTicket } from "./ticket-mutations.js";

export type InboxAction = {
  id: string;
  name: string;
  commentMarkdown: string;
  laneId: number | null;
  removeTagIds: number[];
  requiresSupplement: boolean;
};
type Actions = { version: number; actions: InboxAction[] };
export type InboxActionInput = {
  requestId: string;
  expectedActionToken: string;
  actionId?: string;
  expectedActionsVersion?: number;
  supplement?: string;
  commentMarkdown?: string;
  laneId?: number;
  removeTagIds?: number[];
};
type TicketState = { laneId: number; tagIds: number[] };
type Context = Pick<TicketRow, "board_id" | "is_archived" | "is_resolved" | "resolved_at"> & { lane_id: number };
type Comment = { id: number; createdAt: string; bodyMarkdown: string };
type CommentPointer = Omit<Comment, "bodyMarkdown">;
type Result = {
  requestId: string;
  ticketId: number;
  boardId: number;
  actionName: string | null;
  sourceComment: Comment | null;
  comment: Comment | null;
  before: TicketState;
  after: TicketState;
  actionToken: string;
};
type StoredResult = Omit<Result, "sourceComment" | "comment"> & {
  sourceComment: (CommentPointer & { digest: string }) | null;
  comment: CommentPointer | null;
};
type Restore = { resolved: number; resolvedAt: string | null; tagReasons: TicketTagReasonRow[] };
type Receipt = { fingerprint: string; result: string; restore: string; undo_token: string | null };

function conflict(message: string, code: string): never {
  throw new OperationError(message, 409, code);
}

function invalid(message: string): never {
  throw new OperationError(message, 400, "INVALID_INBOX_ACTION");
}

function referencesExist(sqlite: Database.Database, boardId: number, laneId: number | null, tagIds: number[]): boolean {
  return (laneId === null || sqlite.prepare("SELECT 1 FROM lanes WHERE id = ? AND board_id = ?").get(laneId, boardId) !== undefined)
    && sqlite.prepare(`
      SELECT 1 FROM json_each(?) chosen LEFT JOIN tags ON tags.id = chosen.value AND tags.board_id = ?
      WHERE tags.id IS NULL LIMIT 1
    `).get(JSON.stringify(tagIds), boardId) === undefined;
}

export function getInboxActions(sqlite: Database.Database, boardId: number): Actions {
  const row = sqlite.prepare(`
    SELECT a.version, a.definitions FROM boards b LEFT JOIN board_inbox_actions a ON a.board_id = b.id WHERE b.id = ?
  `).get(boardId) as { version: number | null; definitions: string | null } | undefined;
  if (!row) throw missingResource("Board");
  return { version: row.version ?? 0, actions: row.definitions === null ? [] : JSON.parse(row.definitions) as InboxAction[] };
}

export function saveInboxActions(sqlite: Database.Database, boardId: number, expectedVersion: number, actions: InboxAction[]): Actions {
  return sqlite.transaction(() => {
    const current = getInboxActions(sqlite, boardId);
    if (current.version !== expectedVersion) conflict("Board actions changed; reload before saving", "INBOX_ACTIONS_CHANGED");
    if (new Set(actions.map(action => action.id)).size !== actions.length) invalid("Action IDs must be unique");
    const previous = new Map(current.actions.map(action => [action.id, action]));
    const normalized = actions.map(action => {
      const name = action.name.trim();
      const commentMarkdown = nonBlank(action.commentMarkdown);
      if (!name || !(commentMarkdown || action.laneId !== null || action.removeTagIds.length || action.requiresSupplement)) {
        invalid("Each action needs a name and an operation");
      }
      // Keep existing references when catalog entries are deleted. Execution
      // still checks the complete action against the current board.
      const prior = previous.get(action.id);
      const laneId = action.laneId === prior?.laneId ? null : action.laneId;
      const tagIds = action.removeTagIds.filter(id => !prior?.removeTagIds.includes(id));
      if (!referencesExist(sqlite, boardId, laneId, tagIds)) invalid("Destination lane and tags must belong to the board");
      return { ...action, name, commentMarkdown };
    });
    const version = expectedVersion + 1;
    sqlite.prepare(`
      INSERT INTO board_inbox_actions (board_id, version, definitions) VALUES (?, ?, ?)
      ON CONFLICT(board_id) DO UPDATE SET version = excluded.version, definitions = excluded.definitions
    `).run(boardId, version, JSON.stringify(normalized));
    return { version, actions: normalized };
  }).immediate();
}

function nonBlank(value?: string): string {
  return value?.trim() ? value : "";
}

function resolveAction(sqlite: Database.Database, boardId: number, input: InboxActionInput) {
  const { actionId, expectedActionsVersion, supplement, laneId, removeTagIds, commentMarkdown } = input;
  if (actionId === undefined) {
    if (expectedActionsVersion !== undefined || supplement !== undefined) invalid("Manual operations do not accept preset fields");
    return { name: null, laneId: laneId ?? null, removeTagIds: removeTagIds ?? [], commentMarkdown: nonBlank(commentMarkdown) };
  }
  if (expectedActionsVersion === undefined || laneId !== undefined || removeTagIds !== undefined || commentMarkdown !== undefined) {
    invalid("Provide the reviewed version and preset fields only");
  }
  const settings = getInboxActions(sqlite, boardId);
  const action = settings.actions.find(item => item.id === actionId);
  if (settings.version !== expectedActionsVersion || !action) conflict("Board actions changed; reload before answering", "INBOX_ACTIONS_CHANGED");
  const additional = nonBlank(supplement);
  if (action.requiresSupplement ? !additional : supplement !== undefined) invalid("Supply a non-empty supplement for actions that require it");
  return { ...action, commentMarkdown: [action.commentMarkdown, additional].filter(Boolean).join("\n\n") };
}

function ticketContext(sqlite: Database.Database, ticketId: number): Context {
  const ticket = sqlite.prepare("SELECT board_id, lane_id, is_archived, is_resolved, resolved_at FROM tickets WHERE id = ?").get(ticketId) as Context | undefined;
  if (!ticket) throw missingResource("Ticket");
  if (ticket.is_archived) conflict("Ticket is archived", "TICKET_ARCHIVED");
  return ticket;
}

function actionToken(sqlite: Database.Database, ticketId: number): string {
  return inboxActionToken(ticketId, readInboxRevision(sqlite, ticketId));
}

function receipt(sqlite: Database.Database, ticketId: number, requestId: string): Receipt | undefined {
  return sqlite.prepare(`
    SELECT fingerprint, result, restore, undo_token FROM ticket_inbox_action_receipts WHERE ticket_id = ? AND request_id = ?
  `).get(ticketId, requestId) as Receipt | undefined;
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function replay(sqlite: Database.Database, stored: StoredResult): Result {
  const source = stored.sourceComment;
  const sourceBody = source && sqlite.prepare("SELECT body_markdown FROM comments WHERE id = ? AND ticket_id = ?")
    .pluck().get(source.id, stored.ticketId) as string | null | undefined;
  const reply = stored.comment;
  const replyBody = reply && sqlite.prepare(`
    SELECT json_extract(details_json, '$.bodyMarkdown') FROM activity_logs
    WHERE subject_ticket_id = ? AND action = 'comment_added'
      AND json_valid(details_json) AND json_extract(details_json, '$.commentId') = ?
    ORDER BY id DESC LIMIT 1
  `).pluck().get(stored.ticketId, reply.id) as string | null | undefined;
  return {
    ...stored,
    sourceComment: source && typeof sourceBody === "string" && digest(sourceBody) === source.digest
      ? { id: source.id, createdAt: source.createdAt, bodyMarkdown: sourceBody } : null,
    comment: reply && typeof replyBody === "string" ? { ...reply, bodyMarkdown: replyBody } : null,
  };
}

export function executeInboxAction(sqlite: Database.Database, ticketId: number, input: InboxActionInput, now: string) {
  const { requestId, expectedActionToken, actionId, expectedActionsVersion, supplement, commentMarkdown, laneId, removeTagIds } = input;
  const fingerprint = digest(JSON.stringify([expectedActionToken, actionId, expectedActionsVersion, supplement, commentMarkdown, laneId, removeTagIds]));
  return sqlite.transaction(() => {
    const prior = receipt(sqlite, ticketId, requestId);
    if (prior) {
      if (prior.fingerprint !== fingerprint) conflict("Request ID was already used for a different operation", "INBOX_REQUEST_REUSED");
      if (prior.undo_token) conflict("This answer has already been undone", "INBOX_ACTION_UNDONE");
      return { result: replay(sqlite, JSON.parse(prior.result) as StoredResult), affected: [] };
    }
    const ticket = ticketContext(sqlite, ticketId);
    if (actionToken(sqlite, ticketId) !== expectedActionToken) conflict("Ticket or comments changed; reload before answering", "INBOX_TICKET_CHANGED");
    const boardId = ticket.board_id;
    const action = resolveAction(sqlite, boardId, input);
    if (!referencesExist(sqlite, boardId, action.laneId, action.removeTagIds)) {
      if (actionId) conflict("A preset lane or tag is no longer on this board", "INBOX_ACTIONS_CHANGED");
      invalid("Destination lane and tags must belong to the board");
    }
    const tagIds = sqlite.prepare("SELECT tag_id FROM ticket_tags WHERE ticket_id = ? ORDER BY tag_id").pluck().all(ticketId) as number[];
    const before = { laneId: ticket.lane_id, tagIds };
    const removed = new Set(action.removeTagIds);
    const after = { laneId: action.laneId ?? before.laneId, tagIds: tagIds.filter(id => !removed.has(id)) };
    const move = after.laneId !== before.laneId;
    const untag = after.tagIds.length !== before.tagIds.length;
    if (!move && !untag && !action.commentMarkdown) invalid("The action has no effect on this ticket");
    const tagReasons = untag ? sqlite.prepare(`
      SELECT * FROM ticket_tag_reasons WHERE ticket_id = ? AND tag_id IN (SELECT value FROM json_each(?))
    `).all(ticketId, JSON.stringify(action.removeTagIds)) as TicketTagReasonRow[] : [];
    const sourceComment = sqlite.prepare(`
      SELECT id, created_at AS createdAt, body_markdown AS bodyMarkdown
      FROM comments WHERE ticket_id = ? ORDER BY created_at DESC, id DESC LIMIT 1
    `).get(ticketId) as Comment | undefined;
    const affected: TicketMutationTarget[] = [{ boardId, ticketId }];
    if (move || untag) updateTicket(sqlite, ticketId, {
      laneId: move ? after.laneId : undefined, tagIds: untag ? after.tagIds : undefined,
    }, () => now, affected);
    const added = action.commentMarkdown && addComment(sqlite, { ticketId, bodyMarkdown: action.commentMarkdown }, now);
    const comment = added ? { id: added.id, createdAt: added.createdAt, bodyMarkdown: added.bodyMarkdown } : null;
    const result: Result = {
      requestId, ticketId, boardId, actionName: action.name, sourceComment: sourceComment ?? null,
      comment, before, after, actionToken: actionToken(sqlite, ticketId),
    };
    const stored: StoredResult = {
      ...result,
      sourceComment: sourceComment ? { id: sourceComment.id, createdAt: sourceComment.createdAt, digest: digest(sourceComment.bodyMarkdown) } : null,
      comment: comment && { id: comment.id, createdAt: comment.createdAt },
    };
    const restore: Restore = { resolved: ticket.is_resolved, resolvedAt: ticket.resolved_at, tagReasons };
    sqlite.prepare(`
      INSERT INTO ticket_inbox_action_receipts (ticket_id, request_id, fingerprint, result, restore) VALUES (?, ?, ?, ?, ?)
    `).run(ticketId, requestId, fingerprint, JSON.stringify(stored), JSON.stringify(restore));
    return { result, affected };
  }).immediate();
}

export function undoInboxAction(sqlite: Database.Database, ticketId: number, requestId: string, now: string) {
  return sqlite.transaction(() => {
    const prior = receipt(sqlite, ticketId, requestId);
    if (!prior) throw new OperationError("Answer not found for this ticket", 404, "INBOX_ACTION_NOT_FOUND");
    const { boardId, before, after, comment, actionToken: expected } = JSON.parse(prior.result) as StoredResult;
    if (prior.undo_token) return { boardId, result: { ticketId, actionToken: prior.undo_token }, affected: [] };
    const ticket = ticketContext(sqlite, ticketId);
    if (boardId !== ticket.board_id || actionToken(sqlite, ticketId) !== expected) {
      conflict("Ticket or comments changed after answering", "INBOX_UNDO_CONFLICT");
    }
    const { resolved, resolvedAt, tagReasons } = JSON.parse(prior.restore) as Restore;
    const move = before.laneId !== after.laneId;
    const removedTags = before.tagIds.filter(id => !after.tagIds.includes(id));
    const originalLane = move ? sqlite.prepare("SELECT is_completion_lane FROM lanes WHERE id = ? AND board_id = ?")
      .pluck().get(before.laneId, boardId) : resolved;
    if (originalLane !== resolved || !referencesExist(sqlite, boardId, null, removedTags)
      || tagReasons.some(row => row.reason_comment_id !== null
        && !sqlite.prepare("SELECT 1 FROM comments WHERE id = ?").get(row.reason_comment_id))) {
      conflict("The previous lane or tags can no longer be restored", "INBOX_UNDO_CONFLICT");
    }
    if (comment) {
      const sync = getCommentRemoteSync(sqlite, comment.id);
      if (sync?.status !== "local_only") conflict("The answer is no longer a local-only comment", "INBOX_UNDO_CONFLICT");
      deleteComment(sqlite, comment.id, now);
    }
    const affected: TicketMutationTarget[] = [{ boardId, ticketId }];
    if (move || removedTags.length) {
      updateTicket(sqlite, ticketId, { laneId: move ? before.laneId : undefined, tagIds: removedTags.length ? before.tagIds : undefined },
        () => now, affected);
      if (move) sqlite.prepare("UPDATE tickets SET resolved_at = ? WHERE id = ?").run(resolvedAt, ticketId);
      const restoreTagReason = sqlite.prepare(`
        INSERT INTO ticket_tag_reasons (ticket_id, tag_id, reason, details_json, reason_comment_id, attached_at, updated_at)
        VALUES (@ticket_id, @tag_id, @reason, @details_json, @reason_comment_id, @attached_at, @updated_at)
      `);
      for (const row of tagReasons) restoreTagReason.run(row);
    }
    const token = actionToken(sqlite, ticketId);
    sqlite.prepare("UPDATE ticket_inbox_action_receipts SET undo_token = ?, restore = '{}' WHERE ticket_id = ? AND request_id = ?")
      .run(token, ticketId, requestId);
    return { boardId, result: { ticketId, actionToken: token }, affected };
  }).immediate();
}
