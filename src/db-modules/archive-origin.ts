import type Database from "better-sqlite3";
import type { ArchiveOrigin } from "../types.js";
import { installCompletionTimeProjection, installLaneCompletionProjection } from "./lane-completion.js";
import { migrateTicketPagination } from "./ticket-pagination-revision.js";

type Sqlite = Database.Database;
const originSql = `json_object(
  'lane', json((SELECT json_object('id', id, 'name', name) FROM lanes WHERE id = tickets.lane_id)),
  'group', json((SELECT json_object('id', id, 'name', name) FROM groups WHERE id = tickets.group_id)),
  'parentTicketId', tickets.parent_ticket_id,
  'childTicketIds', json((SELECT json_group_array(id) FROM (SELECT id FROM tickets child WHERE child.parent_ticket_id = tickets.id ORDER BY id))),
  'blockerIds', json((SELECT json_group_array(blocker_ticket_id) FROM (SELECT blocker_ticket_id FROM ticket_blockers WHERE ticket_id = tickets.id ORDER BY blocker_ticket_id))),
  'blockedTicketIds', json((SELECT json_group_array(ticket_id) FROM (SELECT ticket_id FROM ticket_blockers WHERE blocker_ticket_id = tickets.id ORDER BY ticket_id))),
  'relatedIds', json((SELECT json_group_array(peer) FROM (
    SELECT CASE WHEN links.ticket_id = tickets.id THEN links.related_ticket_id ELSE links.ticket_id END AS peer
    FROM ticket_related_links links WHERE links.ticket_id = tickets.id OR links.related_ticket_id = tickets.id ORDER BY peer
  )))
)`;

export function saveArchiveOrigin(sqlite: Sqlite, ticketId: number): ArchiveOrigin {
  const origin = sqlite.prepare(`UPDATE tickets SET archive_origin = ${originSql} WHERE id = ? RETURNING archive_origin`)
    .pluck().get(ticketId) as string;
  return JSON.parse(origin) as ArchiveOrigin;
}

/**
 * Rebuild without running cascading foreign-key actions. Existing tables, IDs,
 * triggers and the AUTOINCREMENT high-water mark survive the swap.
 */
export function migrateArchiveOrigin(sqlite: Sqlite): void {
  const columns = () => sqlite.prepare("PRAGMA table_info(tickets)").all() as Array<{ name: string }>;
  if (columns().some(column => column.name === "archive_origin")) return;
  sqlite.pragma("foreign_keys = OFF");
  try {
    sqlite.transaction(() => {
      const ticketColumns = columns();
      if (ticketColumns.some(column => column.name === "archive_origin")) return;
      const schema = sqlite.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'tickets'").pluck().get() as string;
      const foreignKey = /lane_id\s+INTEGER\s+NOT NULL\s+REFERENCES\s+lanes\s*\(id\)\s+ON DELETE CASCADE/i;
      if (!foreignKey.test(schema)) throw new Error("Unexpected legacy ticket lane foreign key");
      const ticketTable = schema
        .replace(/^CREATE TABLE ["`]?tickets["`]?\s*\(/i, "CREATE TABLE tickets_rebuild (")
        .replace(foreignKey, "lane_id INTEGER REFERENCES lanes(id) ON DELETE SET NULL")
        .replace(/\)\s*$/, ", archive_origin TEXT, CHECK (is_archived = 1 OR lane_id IS NOT NULL))");
      if (!ticketTable.startsWith("CREATE TABLE tickets_rebuild (")) throw new Error("Unexpected legacy ticket table declaration");
      const triggers = sqlite.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND sql IS NOT NULL")
        .all() as Array<{ name: string; sql: string }>;
      const indexes = sqlite.prepare("SELECT sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'tickets' AND sql IS NOT NULL")
        .pluck().all() as string[];
      const sequence = sqlite.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'tickets'").pluck().get();
      for (const { name } of triggers) sqlite.exec(`DROP TRIGGER "${name.replaceAll('"', '""')}"`);
      sqlite.exec(ticketTable);
      const list = ticketColumns.map(({ name }) => `"${name.replaceAll('"', '""')}"`).join(", ");
      sqlite.exec(`INSERT INTO tickets_rebuild (${list}) SELECT ${list} FROM tickets;
        DROP TABLE tickets; ALTER TABLE tickets_rebuild RENAME TO tickets;`);
      if (sequence !== undefined) {
        sqlite.prepare("DELETE FROM sqlite_sequence WHERE name = 'tickets'").run();
        sqlite.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('tickets', ?)").run(sequence);
      }
      sqlite.exec(`UPDATE tickets SET archive_origin = ${originSql} WHERE is_archived = 1`);
      for (const sql of indexes) sqlite.exec(sql);
      const completionTriggers = new Set(["ticket_completion_insert", "ticket_completion_update", "lane_completion_update",
        "ticket_completion_time_insert", "ticket_completion_time_update"]);
      for (const trigger of triggers) if (!completionTriggers.has(trigger.name)) sqlite.exec(trigger.sql);
      installLaneCompletionProjection(sqlite);
      installCompletionTimeProjection(sqlite);
      migrateTicketPagination(sqlite);
      if (sqlite.prepare("PRAGMA foreign_key_check").get()) throw new Error("Foreign key check failed while migrating archived tickets");
    }).immediate();
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }
}
