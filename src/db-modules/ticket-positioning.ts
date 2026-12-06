import type Database from "better-sqlite3";
import { OperationError } from "./operation-error.js";
import { archiveWriteConflict } from "./ticket-archive.js";

import {
  normalizeVisibleAndArchivedTicketPositions,
} from "./ordering.js";
import {
  getTicket,
  listTicketSummaries,
} from "./ticket-read-model.js";
import {
  addTicketActivity,
  touchBoard,
  type Now,
} from "./ticket-mutation-shared.js";
import type { PositionTicketInput } from "./ticket-mutations.js";
import type { Id, LaneRow, TicketView } from "../types.js";
import { historyDetails, readTicketHistory, ticketChanges } from "./ticket-history.js";

function positionConflict(): never {
  throw new OperationError("Ticket position changed; refresh the board", 409);
}

export function positionTicket(
  sqlite: Database.Database,
  ticketId: Id,
  input: PositionTicketInput,
  now: Now,
): TicketView {
  return sqlite.transaction(() => {
    const bothAnchors = input.beforeTicketId != null && input.afterTicketId != null;
    const guarded = input.expectedSourceLaneId !== undefined;
    if ((input.expectedSourcePosition !== undefined) !== guarded
        || (input.expectedAnchorOrder !== undefined) !== (guarded && bothAnchors)
        || (guarded && bothAnchors && input.beforeTicketId === input.afterTicketId)) {
      throw new OperationError("Invalid position precondition", 400);
    }
    const current = getTicket(sqlite, ticketId);
    if (!current) {
      if (guarded) positionConflict();
      throw new OperationError("Ticket not found", 404);
    }
    if (guarded && (current.laneId !== input.expectedSourceLaneId || current.position !== input.expectedSourcePosition)) positionConflict();
    if (current.isArchived) archiveWriteConflict();
    const lane = sqlite
      .prepare("SELECT * FROM lanes WHERE id = ?")
      .get(input.laneId) as LaneRow | undefined;
    if (!lane && guarded) positionConflict();
    if (!lane || lane.board_id !== current.boardId) {
      throw new OperationError("Lane does not belong to board", 400);
    }

    const targetRows = sqlite
      .prepare("SELECT id FROM tickets WHERE lane_id = ? AND id != ? ORDER BY is_archived ASC, position ASC, id ASC")
      .all(input.laneId, ticketId) as Array<{ id: Id }>;
    const beforeIndex = input.beforeTicketId == null
      ? -1
      : targetRows.findIndex((row) => row.id === input.beforeTicketId);
    const afterIndex = input.afterTicketId == null
      ? -1
      : targetRows.findIndex((row) => row.id === input.afterTicketId);
    if ((input.beforeTicketId != null && beforeIndex < 0) || (input.afterTicketId != null && afterIndex < 0)) {
      if (guarded) positionConflict();
      throw new OperationError("Anchor ticket does not belong to lane", 400);
    }
    if (input.expectedAnchorOrder
        && input.expectedAnchorOrder !== (afterIndex < beforeIndex ? "after-before" : "before-after")) {
      positionConflict();
    }
    const fallbackPosition = typeof input.position === "number" ? input.position : targetRows.length;
    const targetIndex = beforeIndex >= 0
      ? beforeIndex
      : afterIndex >= 0
        ? afterIndex + 1
        : Math.max(0, Math.min(fallbackPosition, targetRows.length));
    targetRows.splice(targetIndex, 0, { id: ticketId });

    const sourceRows = current.laneId === input.laneId
      ? []
      : sqlite
        .prepare("SELECT id FROM tickets WHERE lane_id = ? AND id != ? ORDER BY is_archived ASC, position ASC, id ASC")
        .all(current.laneId, ticketId) as Array<{ id: Id }>;
    const updateStmt = sqlite.prepare("UPDATE tickets SET lane_id = ?, position = ?, updated_at = ? WHERE id = ?");
    const updatedAt = now();
    const historyBefore = current.laneId !== input.laneId ? readTicketHistory(sqlite, [ticketId]).get(ticketId) : undefined;
    if (current.laneId !== input.laneId) {
      sourceRows.forEach((row, index) => updateStmt.run(current.laneId, index, updatedAt, row.id));
    }
    targetRows.forEach((row, index) => updateStmt.run(input.laneId, index, updatedAt, row.id));
    normalizeVisibleAndArchivedTicketPositions(sqlite, current.laneId);
    if (current.laneId !== input.laneId) {
      normalizeVisibleAndArchivedTicketPositions(sqlite, input.laneId);
      addTicketActivity(
        sqlite,
        now,
        current.boardId,
        ticketId,
        "ticket_transitioned",
        `Moved to ${lane.name}`,
        {
          fromLaneId: current.laneId,
          toLaneId: input.laneId,
          ...historyDetails(ticketChanges(historyBefore, readTicketHistory(sqlite, [ticketId]).get(ticketId))),
        },
      );
    }
    touchBoard(sqlite, current.boardId, now());
    return getTicket(sqlite, ticketId)!;
  }).immediate();
}

export function reorderLaneTickets(sqlite: Database.Database, laneId: Id, ticketIds: Id[], now: Now) {
  return sqlite.transaction(() => {
    const lane = sqlite.prepare("SELECT * FROM lanes WHERE id = ?").get(laneId) as LaneRow | undefined;
    if (!lane) throw new OperationError("Lane not found", 404);
    const rows = sqlite.prepare("SELECT id, is_archived FROM tickets WHERE lane_id = ? ORDER BY is_archived ASC, position ASC, id ASC")
      .all(laneId) as Array<{ id: Id; is_archived: number }>;
    const eligible = new Set(rows.filter((row) => !row.is_archived).map((row) => row.id));
    const selected = new Set(ticketIds);
    if (selected.size !== ticketIds.length || ticketIds.some((id) => !eligible.has(id))) {
      throw new OperationError("ticketIds must be unique non-archived tickets in the target lane", 400);
    }
    const previousPositions = new Map(rows.map(({ id }, position) => [id, position]));
    const changedTicketIds = ticketIds.filter((id, index) => previousPositions.get(id) !== index);
    if (ticketIds.length > 0) {
      const ordered = [...ticketIds, ...rows.filter((row) => !selected.has(row.id)).map((row) => row.id)];
      const update = sqlite.prepare("UPDATE tickets SET position = ?, updated_at = ? WHERE id = ?");
      const updatedAt = now();
      ordered.forEach((id, position) => update.run(position, updatedAt, id));
      touchBoard(sqlite, lane.board_id, updatedAt);
    }
    return { boardId: lane.board_id, changedTicketIds, tickets: listTicketSummaries(sqlite, lane.board_id, { laneId }) };
  }).immediate();
}
