import type Database from "better-sqlite3";
import { OperationError } from "./operation-error.js";
import { checkIfMatch, requireVersionCondition, strongETag, type IfMatch } from "../conditional-request.js";
import { mapLane } from "./mappers.js";
import type { LaneRow } from "../types.js";
import { nextLanePosition, normalizeVisibleAndArchivedTicketPositions } from "./ordering.js";
import { addActivity } from "./ticket-writes.js";

/** Validate compatibility input; callers must never use it as the source of completion. */
export function laneCompletion(sqlite: Database.Database, laneId: number, requested?: boolean, boardId?: number): boolean {
  const lane = sqlite.prepare("SELECT board_id, is_completion_lane FROM lanes WHERE id = ?")
    .get(laneId) as { board_id: number; is_completion_lane: number } | undefined;
  if (!lane || (boardId !== undefined && lane.board_id !== boardId)) throw new OperationError("Lane does not belong to board", 400);
  const resolved = Boolean(lane.is_completion_lane);
  if (requested !== undefined && requested !== resolved) {
    throw new OperationError("Completion is determined by the lane; choose a destination lane instead", 409);
  }
  return resolved;
}

/** Create a separate lane; never reuse or reinterpret an existing user lane. */
export function createMigratedCompletionLane(sqlite: Database.Database, boardId: number): number {
  const names = new Set((sqlite.prepare("SELECT name FROM lanes WHERE board_id = ?").all(boardId) as { name: string }[]).map((row) => row.name));
  const base = "Completed (migration)";
  let name = base;
  for (let suffix = 2; names.has(name); suffix++) name = `${base} ${suffix}`;
  return Number(sqlite.prepare("INSERT INTO lanes (board_id, name, position, is_completion_lane) VALUES (?, ?, ?, 1)")
    .run(boardId, name, nextLanePosition(sqlite, boardId)).lastInsertRowid);
}

/** Runs once inside the database migration transaction. Preserve every legacy completion flag. */
export function migrateLaneCompletion(sqlite: Database.Database): void {
  const columns = sqlite.prepare("PRAGMA table_info(lanes)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "is_completion_lane")) {
    sqlite.exec("ALTER TABLE lanes ADD COLUMN is_completion_lane INTEGER NOT NULL DEFAULT 0 CHECK (is_completion_lane IN (0, 1))");
    const boards = sqlite.prepare("SELECT DISTINCT board_id FROM tickets WHERE is_resolved = 1 ORDER BY board_id").all() as { board_id: number }[];
    const now = new Date().toISOString();
    for (const board of boards) {
      const laneId = createMigratedCompletionLane(sqlite, board.board_id);
      const tickets = sqlite.prepare(`SELECT t.id, t.lane_id, t.position FROM tickets t JOIN lanes l ON l.id = t.lane_id
        WHERE t.board_id = ? AND t.is_resolved = 1 ORDER BY t.is_archived, l.position, l.id, t.position, t.id`)
        .all(board.board_id) as { id: number; lane_id: number; position: number }[];
      tickets.forEach((ticket, position) => {
        sqlite.prepare("UPDATE tickets SET lane_id = ?, position = ?, updated_at = ? WHERE id = ?").run(laneId, position, now, ticket.id);
        addActivity(sqlite, { boardId: board.board_id, ticketId: ticket.id, action: "ticket_transitioned",
          message: "Moved to auto-created completion lane during migration",
          details: { migration: "lane_completion", fromLaneId: ticket.lane_id, fromPosition: ticket.position, toLaneId: laneId }, createdAt: now });
      });
      for (const oldLaneId of new Set(tickets.map((ticket) => ticket.lane_id))) normalizeVisibleAndArchivedTicketPositions(sqlite, oldLaneId);
      sqlite.prepare("UPDATE boards SET updated_at = ? WHERE id = ?").run(now, board.board_id);
    }
  }
  if (!columns.some(column => column.name === "is_progress_excluded_lane")) {
    sqlite.exec(`ALTER TABLE lanes ADD COLUMN is_progress_excluded_lane INTEGER NOT NULL DEFAULT 0
      CHECK (is_progress_excluded_lane IN (0, 1) AND is_progress_excluded_lane + is_completion_lane <= 1)`);
  }
  const boardColumns = sqlite.prepare("PRAGMA table_info(boards)").all() as Array<{ name: string }>;
  if (!boardColumns.some(column => column.name === "lane_settings_revision")) {
    sqlite.exec("ALTER TABLE boards ADD COLUMN lane_settings_revision INTEGER NOT NULL DEFAULT 0");
  }
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS lane_settings_insert AFTER INSERT ON lanes BEGIN
      UPDATE boards SET lane_settings_revision = lane_settings_revision + 1 WHERE id = NEW.board_id;
    END;
    CREATE TRIGGER IF NOT EXISTS lane_settings_delete AFTER DELETE ON lanes BEGIN
      UPDATE boards SET lane_settings_revision = lane_settings_revision + 1 WHERE id = OLD.board_id;
    END;
    CREATE TRIGGER IF NOT EXISTS lane_settings_update AFTER UPDATE OF is_completion_lane, is_progress_excluded_lane ON lanes
    WHEN OLD.is_completion_lane <> NEW.is_completion_lane OR OLD.is_progress_excluded_lane <> NEW.is_progress_excluded_lane
    BEGIN UPDATE boards SET lane_settings_revision = lane_settings_revision + 1 WHERE id = NEW.board_id; END;
  `);
  installLaneCompletionProjection(sqlite);
}

export function installLaneCompletionProjection(sqlite: Database.Database): void {
  // Keep the existing indexed column as a database-maintained projection, not writable state.
  // This covers every move path, including ordering, bulk operations and board transfers.
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS ticket_completion_insert AFTER INSERT ON tickets
    WHEN NEW.is_archived = 0 AND NEW.is_resolved <> (SELECT is_completion_lane FROM lanes WHERE id = NEW.lane_id)
    BEGIN
      UPDATE tickets SET is_resolved = (SELECT is_completion_lane FROM lanes WHERE id = NEW.lane_id) WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS ticket_completion_update AFTER UPDATE OF lane_id, is_resolved ON tickets
    WHEN NEW.is_archived = 0 AND NEW.is_resolved <> (SELECT is_completion_lane FROM lanes WHERE id = NEW.lane_id)
    BEGIN
      UPDATE tickets SET is_resolved = (SELECT is_completion_lane FROM lanes WHERE id = NEW.lane_id) WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS lane_completion_update AFTER UPDATE OF is_completion_lane ON lanes
    WHEN OLD.is_completion_lane <> NEW.is_completion_lane
    BEGIN
      UPDATE tickets SET is_resolved = NEW.is_completion_lane,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE lane_id = NEW.id AND is_archived = 0;
    END;
  `);
}

export type CompletionLaneExpectation = { id: number; isCompletionLane: boolean; isProgressExcludedLane?: boolean; ticketCount: number };
export type LaneSetting = "completion" | "progress-excluded";

export function assertLaneSettings(isCompletionLane: boolean, isProgressExcludedLane: boolean): void {
  if (isCompletionLane && isProgressExcludedLane) {
    throw new OperationError("A lane cannot be both a completion lane and excluded from progress", 409, "LANE_SETTINGS_CONFLICT");
  }
}

export function readCompletionLanes(sqlite: Database.Database, boardId: number, setting: LaneSetting = "completion") {
  const revision = sqlite.prepare("SELECT lane_settings_revision FROM boards WHERE id = ?").pluck().get(boardId);
  if (revision === undefined) throw new OperationError("board not found", 404);
  const rows = sqlite.prepare(`SELECT l.*, COUNT(t.id) AS ticket_count, COUNT(CASE WHEN t.is_archived = 0 THEN 1 END) AS live_ticket_count FROM lanes l
    LEFT JOIN tickets t ON t.lane_id = l.id WHERE l.board_id = ? GROUP BY l.id ORDER BY l.position, l.id`)
    .all(boardId) as Array<LaneRow & { ticket_count: number; live_ticket_count: number }>;
  const lanes = rows.map(row => ({ ...mapLane(row), ticketCount: row.ticket_count, liveTicketCount: row.live_ticket_count }));
  const laneIds = lanes.filter(lane => setting === "completion" ? lane.isCompletionLane : lane.isProgressExcludedLane).map(lane => lane.id);
  // The reviewed impact is per-lane counts. Substituting tickets at the same count preserves the condition.
  const counts = [...lanes].sort((a, b) => a.id - b.id)
    .map(({ id, isCompletionLane, isProgressExcludedLane, ticketCount, liveTicketCount }) => setting === "completion"
      ? [id, isCompletionLane, isProgressExcludedLane, ticketCount, liveTicketCount] : [id, isCompletionLane, isProgressExcludedLane]);
  return { laneIds, lanes, etag: strongETag(JSON.stringify([setting, boardId, revision, counts])) };
}

/** Replace the selection atomically, only against the state the caller reviewed. */
export function setCompletionLanes(sqlite: Database.Database, boardId: number, laneIds: number[], expected?: CompletionLaneExpectation[], ifMatch?: IfMatch, setting: LaneSetting = "completion") {
  return sqlite.transaction(() => {
    const current = readCompletionLanes(sqlite, boardId, setting);
    if (expected === undefined) requireVersionCondition(ifMatch);
    checkIfMatch(ifMatch, current.etag);
    if (expected !== undefined) {
      const byId = new Map(expected.map(item => [item.id, item]));
      if (expected.length !== current.lanes.length || byId.size !== current.lanes.length || current.lanes.some(lane => {
        const item = byId.get(lane.id);
        return !item || item.isCompletionLane !== lane.isCompletionLane || item.ticketCount !== lane.ticketCount
          || (item.isProgressExcludedLane ?? false) !== lane.isProgressExcludedLane;
      })) throw new OperationError("Lanes or ticket counts changed. Review the selection again.", 409);
    }
    const selection = new Set(laneIds);
    const validIds = new Set(current.lanes.map(lane => lane.id));
    if (selection.size !== laneIds.length || laneIds.some(id => !validIds.has(id))) {
      throw new OperationError("Invalid lane selection", 400);
    }
    const completion = setting === "completion";
    for (const lane of current.lanes) {
      assertLaneSettings(completion ? selection.has(lane.id) : lane.isCompletionLane,
        completion ? lane.isProgressExcludedLane : selection.has(lane.id));
    }
    const column = completion ? "is_completion_lane" : "is_progress_excluded_lane";
    const update = sqlite.prepare(`UPDATE lanes SET ${column} = ? WHERE id = ?`);
    for (const lane of current.lanes) {
      const next = selection.has(lane.id);
      if (next !== (completion ? lane.isCompletionLane : lane.isProgressExcludedLane)) update.run(Number(next), lane.id);
    }
    sqlite.prepare("UPDATE boards SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), boardId);
    return readCompletionLanes(sqlite, boardId, setting);
  }).immediate();
}

/** Record new completion arrivals without inventing dates for existing completed tickets. */
export function migrateCompletionTime(sqlite: Database.Database): void {
  const columns = sqlite.prepare("PRAGMA table_info(tickets)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "resolved_at")) {
    sqlite.exec("ALTER TABLE tickets ADD COLUMN resolved_at TEXT");
  }
  installCompletionTimeProjection(sqlite);
}

export function installCompletionTimeProjection(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS ticket_completion_time_insert AFTER INSERT ON tickets
    WHEN (SELECT is_completion_lane FROM lanes WHERE id = NEW.lane_id) = 1
    BEGIN
      UPDATE tickets SET resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS ticket_completion_time_update AFTER UPDATE OF lane_id, is_resolved ON tickets
    WHEN OLD.is_archived = 0 AND NEW.is_archived = 0
      AND (OLD.lane_id IS NOT NEW.lane_id OR OLD.is_resolved <> NEW.is_resolved)
    BEGIN
      UPDATE tickets SET resolved_at = CASE
        WHEN (SELECT is_completion_lane FROM lanes WHERE id = NEW.lane_id) = 1
        THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE NULL END WHERE id = NEW.id;
    END;
  `);
}
