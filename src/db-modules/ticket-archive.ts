import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import type { ArchiveOrigin, Id, LaneRow, TicketMutationTarget, TicketRow } from "../types.js";
import { saveArchiveOrigin } from "./archive-origin.js";
import { OperationError } from "./operation-error.js";
import { nextTicketPosition, normalizeVisibleAndArchivedTicketPositions } from "./ordering.js";
import { getTicketRowsForBoard } from "./ticket-queries.js";
import { addTicketActivity, touchBoard, type Now } from "./ticket-mutation-shared.js";
import { historyDetails, readTicketHistory, recordTicketPeerHistory, ticketChanges } from "./ticket-history.js";

export type RestoreOptions = {
  destinations?: Array<{ ticketId: Id; laneId: Id }>;
  expectedToken?: string;
  detachConflicts?: boolean;
};

type GraphTicket = Pick<TicketRow, "id" | "title" | "board_id" | "group_id" | "parent_ticket_id" | "is_archived" | "is_resolved">;
type Relation = { kind: "parent" | "blocker" | "related"; ticketId: Id; peerId: Id };
type PlannedTicket = {
  ticketId: Id;
  title: string;
  laneId: Id | null;
  laneName: string | null;
  isResolved: boolean;
  wasResolved: boolean;
  lostGroup: string | null;
};

export function archiveWriteConflict(): never {
  throw new OperationError("Restore the ticket before changing its lane, board, membership or relationships", 409, "TICKET_ARCHIVED");
}

function graphForBoard(sqlite: Database.Database, boardId: Id) {
  const tickets = sqlite.prepare(`SELECT id, title, board_id, group_id, parent_ticket_id, is_archived, is_resolved
    FROM tickets WHERE board_id = ? ORDER BY id`).all(boardId) as GraphTicket[];
  const blockers = sqlite.prepare(`SELECT ticket_id AS ticketId, blocker_ticket_id AS peerId
    FROM ticket_blockers WHERE ticket_id IN (SELECT id FROM tickets WHERE board_id = ?)
      OR blocker_ticket_id IN (SELECT id FROM tickets WHERE board_id = ?) ORDER BY ticket_id, blocker_ticket_id`)
    .all(boardId, boardId) as Omit<Relation, "kind">[];
  const related = sqlite.prepare(`SELECT ticket_id AS ticketId, related_ticket_id AS peerId
    FROM ticket_related_links WHERE ticket_id IN (SELECT id FROM tickets WHERE board_id = ?)
      OR related_ticket_id IN (SELECT id FROM tickets WHERE board_id = ?) ORDER BY ticket_id, related_ticket_id`)
    .all(boardId, boardId) as Omit<Relation, "kind">[];
  const edges: Relation[] = [
    ...tickets.flatMap(({ id, parent_ticket_id }) => parent_ticket_id === null ? []
      : [{ kind: "parent" as const, ticketId: id, peerId: parent_ticket_id }]),
    ...blockers.map(edge => ({ kind: "blocker" as const, ...edge })),
    ...related.map(edge => ({ kind: "related" as const, ...edge })),
  ];
  return { tickets, edges };
}

function planRestore(sqlite: Database.Database, boardId: Id, selectedRows: TicketRow[], options: RestoreOptions) {
  const lanes = sqlite.prepare("SELECT * FROM lanes WHERE board_id = ? ORDER BY position, id").all(boardId) as LaneRow[];
  const lanesById = new Map(lanes.map(lane => [lane.id, lane]));
  const groups = sqlite.prepare("SELECT id, name FROM groups WHERE board_id = ? ORDER BY id").all(boardId) as Array<{ id: Id; name: string }>;
  const groupsById = new Map(groups.map(group => [group.id, group]));
  const archived = selectedRows.filter(row => row.is_archived === 1);
  const selected = new Set(archived.map(row => row.id));
  const destinations = new Map<Id, Id>();
  for (const { ticketId, laneId } of options.destinations ?? []) {
    if (!selected.has(ticketId) || destinations.has(ticketId)) {
      throw new OperationError("Restore destinations must specify a selected archived ticket only once", 400);
    }
    destinations.set(ticketId, laneId);
  }
  const plans = new Map<Id, PlannedTicket>();
  for (const row of archived) {
    const origin = row.archive_origin ? JSON.parse(row.archive_origin) as ArchiveOrigin : null;
    const lane = lanesById.get(destinations.get(row.id) ?? row.lane_id ?? 0);
    const lostGroup = row.group_id === null && origin?.group ? origin.group.name : null;
    plans.set(row.id, { ticketId: row.id, title: row.title, laneId: lane?.id ?? null, laneName: lane?.name ?? null,
      isResolved: Boolean(lane?.is_completion_lane), wasResolved: Boolean(row.is_resolved), lostGroup });
  }

  const { tickets, edges } = graphForBoard(sqlite, boardId);
  const byId = new Map(tickets.map(ticket => [ticket.id, ticket]));
  const reactivated = ({ ticketId, peerId }: Relation) => selected.has(ticketId) || selected.has(peerId);
  const isActive = (id: Id) => selected.has(id) || byId.get(id)?.is_archived === 0;
  const active = ({ ticketId, peerId }: Relation) => isActive(ticketId) && isActive(peerId);
  const key = ({ kind, ticketId, peerId }: Relation) => `${kind}:${ticketId}:${peerId}`;
  const activeParents = edges.filter(edge => edge.kind === "parent" && active(edge));
  const activeBlockers = edges.filter(edge => edge.kind === "blocker" && active(edge));
  const conflicts = new Map<string, Relation>();
  const addConflict = (edge: Relation) => { if (reactivated(edge)) conflicts.set(key(edge), edge); };
  const affectedIds = new Set(selected);
  for (const edge of edges) {
    if (!reactivated(edge)) continue;
    affectedIds.add(edge.ticketId);
    affectedIds.add(edge.peerId);
    if (!byId.has(edge.ticketId) || !byId.has(edge.peerId)) { addConflict(edge); continue; }
    if (!active(edge)) continue;
    if (edge.kind === "parent") {
      if (edge.ticketId === edge.peerId || byId.get(edge.ticketId)!.group_id !== byId.get(edge.peerId)!.group_id) addConflict(edge);
    }
  }
  // Keep existing live relationships. Test eligible restored edges against
  // the retained graph after discarding independently invalid relationships.
  const keptParents = new Map<Id, Relation>();
  const keptChildren = new Map<Id, Id[]>();
  const keepParent = (edge: Relation) => {
    keptParents.set(edge.ticketId, edge);
    const children = keptChildren.get(edge.peerId) ?? [];
    children.push(edge.ticketId);
    keptChildren.set(edge.peerId, children);
  };
  for (const edge of activeParents) if (!reactivated(edge)) keepParent(edge);
  for (const edge of activeParents) {
    if (!reactivated(edge) || conflicts.has(key(edge))) continue;
    const grandparent = keptParents.get(edge.peerId);
    const children = keptChildren.get(edge.ticketId);
    if (grandparent || children?.length) {
      addConflict(edge);
      if (grandparent) affectedIds.add(grandparent.peerId);
      for (const childId of children ?? []) affectedIds.add(childId);
    } else {
      keepParent(edge);
    }
  }
  const keptBlockers = new Set(activeBlockers.filter(edge => !reactivated(edge)).map(key));
  for (const edge of activeBlockers) {
    if (!reactivated(edge)) continue;
    const reverse = key({ ...edge, ticketId: edge.peerId, peerId: edge.ticketId });
    if (keptBlockers.has(reverse)) addConflict(edge);
    else keptBlockers.add(key(edge));
  }
  const reblocked = activeBlockers.filter(edge => reactivated(edge)
    && !conflicts.has(key(edge)) && !(plans.get(edge.peerId)?.isResolved ?? Boolean(byId.get(edge.peerId)?.is_resolved)));
  const relationDetails = (edge: Relation) => ({ ...edge, ticketTitle: byId.get(edge.ticketId)?.title ?? "",
    peerTitle: byId.get(edge.peerId)?.title ?? "" });
  const destinationsMissing = [...plans.values()].filter(plan => plan.laneId === null);
  const implicatedEdges = edges.filter(edge => affectedIds.has(edge.ticketId) && affectedIds.has(edge.peerId) || reactivated(edge));
  const expectedToken = createHash("sha256").update(JSON.stringify([
    selectedRows, [...plans.values()], [...plans.values()].map(plan => lanesById.get(plan.laneId ?? 0)),
    archived.map(row => groupsById.get(row.group_id ?? 0)), tickets.filter(ticket => affectedIds.has(ticket.id)),
    implicatedEdges, [...conflicts.keys()], reblocked,
  ])).digest("hex");
  const preview = {
    expectedToken,
    tickets: [...plans.values()],
    lanes: lanes.map(lane => ({ id: lane.id, name: lane.name, isCompletionLane: Boolean(lane.is_completion_lane) })),
    conflicts: [...conflicts.values()].map(relationDetails),
    reblocked: reblocked.map(relationDetails),
  };
  if (destinationsMissing.length) {
    throw new OperationError("Choose a destination lane for each archived ticket whose lane was deleted", 409, "RESTORE_DESTINATION_REQUIRED", preview);
  }
  if (options.expectedToken !== undefined && options.expectedToken !== expectedToken) {
    throw new OperationError("Restore context changed. Review again before restoring", 409, "STALE_RESTORE_CONTEXT", preview);
  }
  const requiresReview = conflicts.size || reblocked.length || archived.some(row => {
    const plan = plans.get(row.id)!;
    return plan.lostGroup !== null || plan.wasResolved !== plan.isResolved || row.lane_id !== plan.laneId;
  });
  if ((requiresReview && options.expectedToken === undefined) || (conflicts.size && !options.detachConflicts)) {
    throw new OperationError("Review the effects of restoring these tickets", 409, "RESTORE_CONFIRMATION_REQUIRED", preview);
  }
  return { plans, conflicts: [...conflicts.values()], affectedIds };
}

export function changeTicketArchive(
  sqlite: Database.Database, boardId: Id, ticketIds: Id[], isArchived: boolean, now: Now,
  restore?: RestoreOptions, affected?: TicketMutationTarget[],
): void {
  if (isArchived && restore !== undefined) {
    throw new OperationError("Restore options require isArchived=false", 400);
  }
  const rows = getTicketRowsForBoard(sqlite, boardId, ticketIds);
  if (rows.length !== ticketIds.length) throw new OperationError("Some tickets do not belong to board", 400);
  const changed = rows.filter(row => Boolean(row.is_archived) !== isArchived);
  const plan = isArchived ? undefined : planRestore(sqlite, boardId, rows, restore ?? {});
  if (!changed.length) return;
  const at = now();
  const laneIds = new Set<Id>();
  const affectedIds = plan?.affectedIds ?? new Set<Id>();
  const changedIds = new Set(changed.map(row => row.id));
  const historyIds = new Set(changedIds);
  for (const edge of plan?.conflicts ?? []) {
    historyIds.add(edge.ticketId);
    historyIds.add(edge.peerId);
  }
  const historyOptions = { relations: Boolean(plan?.conflicts.length) };
  const before = readTicketHistory(sqlite, historyIds, historyOptions);
  for (const edge of plan?.conflicts ?? []) {
    if (edge.kind === "parent") sqlite.prepare("UPDATE tickets SET parent_ticket_id = NULL, updated_at = ? WHERE id = ? AND parent_ticket_id = ?")
      .run(at, edge.ticketId, edge.peerId);
    if (edge.kind === "blocker") sqlite.prepare("DELETE FROM ticket_blockers WHERE ticket_id = ? AND blocker_ticket_id = ?")
      .run(edge.ticketId, edge.peerId);
    if (edge.kind === "related") sqlite.prepare("DELETE FROM ticket_related_links WHERE ticket_id = ? AND related_ticket_id = ?")
      .run(edge.ticketId, edge.peerId);
  }
  const archive = sqlite.prepare("UPDATE tickets SET is_archived = 1, position = ?, updated_at = ? WHERE id = ?");
  const restoreTicket = sqlite.prepare(`UPDATE tickets SET is_archived = 0, lane_id = ?, position = ?, is_resolved = ?,
    resolved_at = ?, archive_origin = NULL, updated_at = ? WHERE id = ?`);
  const eventDetails = new Map<Id, Record<string, unknown>>();
  for (const row of changed) {
    affectedIds.add(row.id);
    if (row.lane_id !== null) laneIds.add(row.lane_id);
    let details: Record<string, unknown>;
    if (isArchived) {
      const origin = saveArchiveOrigin(sqlite, row.id);
      if (origin.parentTicketId !== null) affectedIds.add(origin.parentTicketId);
      for (const id of [...origin.childTicketIds, ...origin.blockerIds, ...origin.blockedTicketIds, ...origin.relatedIds]) affectedIds.add(id);
      archive.run(nextTicketPosition(sqlite, row.lane_id!), at, row.id);
      details = { origin, isResolved: Boolean(row.is_resolved), resolvedAt: row.resolved_at };
    } else {
      const next = plan!.plans.get(row.id)!;
      const laneId = next.laneId!;
      const resolvedAt = next.isResolved ? (row.is_resolved ? row.resolved_at : at) : null;
      restoreTicket.run(laneId, laneId === row.lane_id ? row.position : nextTicketPosition(sqlite, laneId),
        Number(next.isResolved), resolvedAt, at, row.id);
      laneIds.add(laneId);
      details = { origin: row.archive_origin ? JSON.parse(row.archive_origin) : null, laneId,
        previousIsResolved: Boolean(row.is_resolved), previousResolvedAt: row.resolved_at,
        isResolved: next.isResolved, resolvedAt, removedRelations: plan!.conflicts.filter(edge => edge.ticketId === row.id || edge.peerId === row.id) };
    }
    eventDetails.set(row.id, details);
  }
  laneIds.forEach(laneId => normalizeVisibleAndArchivedTicketPositions(sqlite, laneId));
  const after = readTicketHistory(sqlite, historyIds, historyOptions);
  for (const [ticketId, details] of eventDetails) {
    addTicketActivity(sqlite, () => at, boardId, ticketId, isArchived ? "ticket_archived" : "ticket_restored",
      isArchived ? "Ticket archived" : "Ticket restored",
      { ...details, ...historyDetails(ticketChanges(before.get(ticketId), after.get(ticketId))) });
  }
  recordTicketPeerHistory(sqlite, before, after, changedIds, at);
  touchBoard(sqlite, boardId, at);
  if (affected) for (const ticketId of affectedIds) affected.push({ boardId, ticketId });
}
