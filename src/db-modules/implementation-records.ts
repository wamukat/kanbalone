import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import type { Id } from "../types.js";
import { addComment, getComment } from "./comments.js";
import { type ImplementationPatch } from "./implementation-patch.js";
import { missingResource, OperationError } from "./operation-error.js";
import { recordTicketContentActivity } from "./ticket-content-activity.js";
import { addActivity } from "./ticket-writes.js";

export type ImplementationRecord = {
  id: Id;
  ticketId: Id;
  commentId: Id | null;
  repository: string | null;
  commitOid: string | null;
  baseOid: string | null;
  summary: string | null;
  patchBytes: number;
  createdAt: string;
};

export type PortableImplementationRecord = ImplementationPatch & {
  commentId: Id | null;
  createdAt: string;
};

const fields = `
  id, ticket_id AS ticketId, comment_id AS commentId, repository, commit_oid AS commitOid,
  base_oid AS baseOid, summary, patch_bytes AS patchBytes, created_at AS createdAt
`;

export function migrateImplementationRecords(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS implementation_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      comment_id INTEGER REFERENCES comments(id) ON DELETE SET NULL,
      repository TEXT,
      commit_oid TEXT,
      base_oid TEXT,
      summary TEXT,
      patch TEXT NOT NULL,
      patch_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS implementation_records_ticket ON implementation_records(ticket_id, id DESC);
    CREATE INDEX IF NOT EXISTS implementation_records_comment ON implementation_records(comment_id);
    CREATE TABLE IF NOT EXISTS implementation_record_requests (
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      record_id INTEGER UNIQUE REFERENCES implementation_records(id) ON DELETE SET NULL,
      PRIMARY KEY (ticket_id, key)
    );
  `);
}

function getTicketBoardId(sqlite: Database.Database, ticketId: Id): Id {
  const ticket = sqlite.prepare("SELECT board_id AS boardId FROM tickets WHERE id = ?")
    .get(ticketId) as { boardId: Id } | undefined;
  if (!ticket) throw missingResource("Ticket");
  return ticket.boardId;
}

function recordMissing(): OperationError {
  return new OperationError("Implementation record not found", 404, "IMPLEMENTATION_RECORD_NOT_FOUND");
}

export function getImplementationRecord(sqlite: Database.Database, id: Id): ImplementationRecord {
  const record = sqlite.prepare("SELECT " + fields + " FROM implementation_records WHERE id = ?")
    .get(id) as ImplementationRecord | undefined;
  if (!record) throw recordMissing();
  return record;
}

export function listImplementationRecords(sqlite: Database.Database, ticketId: Id): ImplementationRecord[] {
  getTicketBoardId(sqlite, ticketId);
  return sqlite.prepare("SELECT " + fields + " FROM implementation_records WHERE ticket_id = ? ORDER BY id DESC")
    .all(ticketId) as ImplementationRecord[];
}

export function getImplementationRecordPatch(sqlite: Database.Database, id: Id): string {
  const record = sqlite.prepare("SELECT patch FROM implementation_records WHERE id = ?").get(id) as { patch: string } | undefined;
  if (!record) throw recordMissing();
  return record.patch;
}

export function insertImplementationRecord(sqlite: Database.Database, ticketId: Id, input: PortableImplementationRecord): Id {
  const { commentId, repository, commitOid, baseOid, summary, patch, createdAt } = input;
  return Number(sqlite.prepare(`
    INSERT INTO implementation_records
      (ticket_id, comment_id, repository, commit_oid, base_oid, summary, patch, patch_bytes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(ticketId, commentId, repository, commitOid, baseOid, summary, patch, Buffer.byteLength(patch), createdAt).lastInsertRowid);
}

function activity(sqlite: Database.Database, record: ImplementationRecord, boardId: Id, action: "added" | "deleted", now: string) {
  addActivity(sqlite, {
    boardId, ticketId: record.ticketId, createdAt: now,
    action: "implementation_record_" + action,
    message: "Implementation record " + action,
    details: { recordId: record.id, commentId: record.commentId, commitOid: record.commitOid },
  });
  recordTicketContentActivity(sqlite, record.ticketId, now);
  sqlite.prepare("UPDATE boards SET updated_at = ? WHERE id = ?").run(now, boardId);
}

export function createImplementationRecord(
  sqlite: Database.Database, ticketId: Id, patch: ImplementationPatch, commentMarkdown: string | null,
  key: string, now: string,
) {
  // The original writer's attribution survives a replay, even if the operator changed in another tab.
  const requestHash = createHash("sha256").update(JSON.stringify([patch, commentMarkdown])).digest("hex");
  return sqlite.transaction(() => {
    const boardId = getTicketBoardId(sqlite, ticketId);
    const previous = sqlite.prepare(`
      SELECT request_hash AS requestHash, record_id AS recordId FROM implementation_record_requests
      WHERE ticket_id = ? AND key = ?
    `).get(ticketId, key) as { requestHash: string; recordId: Id | null } | undefined;
    if (previous) {
      if (previous.requestHash !== requestHash || previous.recordId === null) {
        throw new OperationError("Idempotency key already used for another or deleted record", 409, "IMPLEMENTATION_RECORD_KEY_CONFLICT");
      }
      const record = getImplementationRecord(sqlite, previous.recordId);
      const comment = record.commentId === null ? null : getComment(sqlite, record.commentId);
      return { boardId, record, comment, created: false };
    }
    const comment = commentMarkdown === null ? null : addComment(sqlite, { ticketId, bodyMarkdown: commentMarkdown }, now);
    const recordId = insertImplementationRecord(sqlite, ticketId, { ...patch, commentId: comment?.id ?? null, createdAt: now });
    sqlite.prepare(`
      INSERT INTO implementation_record_requests (ticket_id, key, request_hash, record_id) VALUES (?, ?, ?, ?)
    `).run(ticketId, key, requestHash, recordId);
    const record = getImplementationRecord(sqlite, recordId);
    activity(sqlite, record, boardId, "added", now);
    return { boardId, record, comment, created: true };
  }).immediate();
}

export function implementationRecordETag(record: ImplementationRecord): string {
  return '"' + createHash("sha256").update(JSON.stringify(record)).digest("hex") + '"';
}

export function deleteImplementationRecord(sqlite: Database.Database, id: Id, expected: string, now: string) {
  return sqlite.transaction(() => {
    const record = getImplementationRecord(sqlite, id);
    if (expected !== implementationRecordETag(record)) {
      throw new OperationError("Implementation record has changed", 412, "IMPLEMENTATION_RECORD_CHANGED");
    }
    const boardId = getTicketBoardId(sqlite, record.ticketId);
    sqlite.prepare("DELETE FROM implementation_records WHERE id = ?").run(id);
    activity(sqlite, record, boardId, "deleted", now);
    return { boardId, ticketId: record.ticketId };
  }).immediate();
}

export function exportImplementationRecords(sqlite: Database.Database, boardId: Id): Map<Id, PortableImplementationRecord[]> {
  const rows = sqlite.prepare(`
    SELECT r.ticket_id AS ticketId, r.comment_id AS commentId, r.repository,
      r.commit_oid AS commitOid, r.base_oid AS baseOid, r.summary, r.patch, r.created_at AS createdAt
    FROM implementation_records r JOIN tickets t ON t.id = r.ticket_id
    WHERE t.board_id = ? ORDER BY r.id
  `).all(boardId) as Array<PortableImplementationRecord & { ticketId: Id }>;
  const byTicket = new Map<Id, PortableImplementationRecord[]>();
  for (const { ticketId, ...record } of rows) {
    const records = byTicket.get(ticketId) ?? [];
    records.push(record);
    byTicket.set(ticketId, records);
  }
  return byTicket;
}
