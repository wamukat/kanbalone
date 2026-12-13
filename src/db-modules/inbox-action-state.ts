import type Database from "better-sqlite3";

export function migrateInboxActions(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS board_inbox_actions (
      board_id INTEGER PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      definitions TEXT NOT NULL CHECK(json_valid(definitions))
    );
    CREATE TABLE IF NOT EXISTS ticket_inbox_revisions (
      ticket_id INTEGER PRIMARY KEY REFERENCES tickets(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ticket_inbox_action_receipts (
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      result TEXT NOT NULL CHECK(json_valid(result)),
      restore TEXT NOT NULL CHECK(json_valid(restore)),
      undo_token TEXT,
      PRIMARY KEY (ticket_id, request_id)
    );
  `);
  // Monotonic per ticket, including comment changes and changes made by other
  // routes. Use the activity subject to also catch edits to related reviews.
  // Lane normalization can renumber neighbors without editing them.
  const ticketFields = ["board_id", "lane_id", "parent_ticket_id", "group_id", "title", "body_markdown",
    "is_resolved", "resolved_at", "is_archived", "archive_version", "priority", "updated_at"];
  for (const [table, column, operations] of [
    ["tickets", "id", ["UPDATE"]],
    ["comments", "ticket_id", ["INSERT", "UPDATE", "DELETE"]],
    ["ticket_tags", "ticket_id", ["INSERT", "DELETE"]],
    ["ticket_tag_reasons", "ticket_id", ["INSERT", "UPDATE", "DELETE"]],
    ["activity_logs", "subject_ticket_id", ["INSERT"]],
  ] as const) {
    for (const operation of operations) {
      const row = operation === "DELETE" ? "OLD" : "NEW";
      const changed = table === "tickets" ? `WHEN ${ticketFields.map(field => `OLD.${field} IS NOT NEW.${field}`).join(" OR ")}` : "";
      sqlite.exec(`
        CREATE TRIGGER IF NOT EXISTS inbox_revision_${table}_${operation.toLowerCase()}
        AFTER ${operation} ON ${table}
        ${changed}
        BEGIN
          INSERT INTO ticket_inbox_revisions (ticket_id, revision)
          SELECT id, 1 FROM tickets WHERE id = ${row}.${column}
          ON CONFLICT(ticket_id) DO UPDATE SET revision = revision + 1;
        END;
      `);
    }
  }
}

export function inboxActionToken(ticketId: number, revision: number): string {
  return `${ticketId}:${revision}`;
}

export function readInboxRevision(sqlite: Database.Database, ticketId: number): number {
  return (sqlite.prepare("SELECT revision FROM ticket_inbox_revisions WHERE ticket_id = ?").pluck().get(ticketId) as number | undefined) ?? 0;
}
