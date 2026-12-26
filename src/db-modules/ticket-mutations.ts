import { planTicketGroupChange, applyTicketGroupPlan, clearGroupForBoardMove, type GroupEditFields } from "./groups.js";
import type Database from "better-sqlite3";
import { OperationError } from "./operation-error.js";
import { checkIfMatch, type IfMatch } from "../conditional-request.js";
import { laneCompletion } from "./lane-completion.js";

import { sanitizePriority } from "./mappers.js";
import {
  nextTicketPosition,
  normalizeVisibleAndArchivedTicketPositions,
} from "./ordering.js";
import {
  getTicket,
} from "./ticket-read-model.js";
import {
  replaceTicketBlockers,
  replaceTicketRelatedLinks,
  replaceTicketTags,
  resolveTicketTagNames,
  validateParentTicket,
  validateTicketTagSelection,
} from "./ticket-writes.js";
import { getTicketRemoteLink } from "./remote-tracking.js";
import { saveArchiveOrigin } from "./archive-origin.js";
import { archiveWriteConflict, changeTicketArchive, type RestoreOptions } from "./ticket-archive.js";
import { recordTicketContentActivity } from "./ticket-content-activity.js";
import { recordedActivityBody } from "./activity-log.js";
import {
  historyDetails,
  readTicketHistory,
  recordTicketPeerHistory,
  ticketChanges,
  ticketHistoryPeerIds,
} from "./ticket-history.js";
import {
  addBoardMoveActivity,
  addTicketActivity,
  cleanupTicketForBoardMove,
  getBoardName,
  getMoveDestination,
  touchBoard,
  type Now,
} from "./ticket-mutation-shared.js";
export {
  bulkArchiveTickets,
  bulkMoveTickets,
  bulkSetTicketPriority,
  bulkTransitionTickets,
} from "./ticket-bulk-mutations.js";
export {
  positionTicket,
} from "./ticket-positioning.js";
import type {
  Id,
  LaneRow,
  TicketMutationTarget,
  TicketView,
} from "../types.js";

export type CreateTicketInput = GroupEditFields & {
  boardId: Id;
  laneId: Id;
  title: string;
  bodyMarkdown?: string;
  isResolved?: boolean;
  isArchived?: boolean;
  priority?: number;
  parentTicketId?: Id | null;
  tagIds?: Id[];
  newTagNames?: string[];
  blockerIds?: Id[];
  relatedIds?: Id[];
};

export type UpdateTicketInput = Partial<CreateTicketInput> & {
  appendMarkdown?: string;
  title?: string;
  restore?: RestoreOptions;
};

export type MoveTicketInput = {
  boardId: Id;
  laneId: Id;
};

export type BulkMoveTicketsInput = MoveTicketInput & {
  sourceBoardId: Id;
  ticketIds: Id[];
};

export type BulkSetTicketPriorityInput = {
  boardId: Id;
  tickets: Array<{ id: Id; expectedPriority: number }>;
  priority: number;
};

export type PositionTicketInput = {
  laneId: Id;
  position?: number;
  beforeTicketId?: Id | null;
  afterTicketId?: Id | null;
  expectedSourceLaneId?: Id;
  expectedSourcePosition?: number;
  expectedAnchorOrder?: "after-before" | "before-after";
};

export type BulkTransitionTicketsInput = {
  boardId: Id;
  ticketIds: Id[];
  laneName: string;
};

export type BulkArchiveTicketsInput = {
  boardId: Id;
  ticketIds: Id[];
  isArchived: boolean;
  restore?: RestoreOptions;
};

function affectedEditTickets(
  input: CreateTicketInput | UpdateTicketInput,
  plan: ReturnType<typeof planTicketGroupChange>,
  current?: TicketView,
): Id[] {
  const ids = new Set<Id>(current ? [current.id] : []);
  for (const change of plan.preview.parentChanges) {
    for (const id of [change.ticketId, change.fromParentTicketId, change.toParentTicketId]) {
      if (id != null && id > 0) ids.add(id);
    }
  }
  for (const id of changedIds(current?.blockers.map(({ id }) => id) ?? [], input.blockerIds?.filter(id => id !== current?.id))) ids.add(id);
  for (const id of changedIds(current?.related.map(({ id }) => id) ?? [], input.relatedIds?.filter(id => id !== current?.id))) ids.add(id);
  if (current && input.boardId != null && input.boardId !== current.boardId) {
    if (current.parentTicketId != null) ids.add(current.parentTicketId);
    for (const relation of [...current.children, ...current.blockers, ...current.blockedBy, ...current.related]) ids.add(relation.id);
  }
  return [...ids];
}

function changedIds(before: Id[], after: Id[] | undefined): Id[] {
  if (after === undefined) return [];
  const previous = new Set(before);
  const next = new Set(after);
  return [...before.filter(id => !next.has(id)), ...[...next].filter(id => !previous.has(id))];
}

export function createTicket(
  sqlite: Database.Database,
  input: CreateTicketInput,
  now: Now,
  affected?: TicketMutationTarget[],
): TicketView {
  const createdAt = now();
  const bodyMarkdown = input.bodyMarkdown ?? "";
  const tx = sqlite.transaction(() => {
    const groupPlan = planTicketGroupChange(sqlite, null, input, true);
    validateTicketTagSelection(sqlite, input.boardId, input.tagIds);
    const knownPeers = affectedEditTickets(input, groupPlan);
    const peerBefore = readTicketHistory(sqlite, knownPeers, { relations: true });
    const position = nextTicketPosition(sqlite, input.laneId);
    const result = sqlite
      .prepare(
        `
        INSERT INTO tickets (
          board_id, lane_id, parent_ticket_id, title, body_markdown, is_resolved, is_archived, priority, position, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        input.boardId,
        input.laneId,
        validateParentTicket(sqlite, null, input.parentTicketId, input.boardId),
        input.title,
        bodyMarkdown,
        Number(laneCompletion(sqlite, input.laneId, input.isResolved, input.boardId)),
        input.isArchived ? 1 : 0,
        sanitizePriority(input.priority),
        position,
        createdAt,
        createdAt,
      );
    const ticketId = Number(result.lastInsertRowid);
    recordTicketContentActivity(sqlite, ticketId, createdAt);
    const groupTargets = applyTicketGroupPlan(sqlite, groupPlan, ticketId, now());
    const newTagIds = resolveTicketTagNames(sqlite, input.boardId, input.newTagNames);
    replaceTicketTags(sqlite, ticketId, [...(input.tagIds ?? []), ...newTagIds]);
    replaceTicketBlockers(sqlite, ticketId, input.blockerIds ?? [], input.boardId);
    replaceTicketRelatedLinks(sqlite, ticketId, input.relatedIds ?? [], input.boardId);
    if (input.isArchived) saveArchiveOrigin(sqlite, ticketId);
    const after = readTicketHistory(sqlite, [ticketId, ...knownPeers], { tags: true, relations: true });
    const empty = { boardId: input.boardId, values: { lane: null, tags: [], parent: null, blockers: [], related: [] } };
    addTicketActivity(sqlite, now, input.boardId, ticketId, "ticket_created", "Ticket created", {
      title: input.title, ...historyDetails(ticketChanges(empty, after.get(ticketId))), ...recordedActivityBody(bodyMarkdown),
    });
    const peers = recordTicketPeerHistory(sqlite, peerBefore, after, new Set(), createdAt);
    touchBoard(sqlite, input.boardId, now());
    return { ticketId, peers, groupTargets, ticket: getTicket(sqlite, ticketId)! };
  });
  const { ticket, peers, groupTargets } = tx.immediate();
  if (affected) {
    for (const peer of peers) affected.push(peer);
    for (const id of groupTargets) affected.push({ boardId: input.boardId, ticketId: id });
  }
  return ticket;
}

export function updateTicket(
  sqlite: Database.Database,
  ticketId: Id,
  input: UpdateTicketInput,
  now: Now,
  affected?: TicketMutationTarget[],
  ifMatch?: IfMatch,
): TicketView {
  if (input.appendMarkdown !== undefined) {
    if (typeof input.appendMarkdown !== "string" || input.appendMarkdown.length === 0 || input.bodyMarkdown !== undefined) {
      throw new OperationError("appendMarkdown must be non-empty and cannot be combined with bodyMarkdown", 400);
    }
    const { appendMarkdown, ...fields } = input;
    const nestedTargets: TicketMutationTarget[] = [];
    const updated = sqlite.transaction(() => {
      const latest = getTicket(sqlite, ticketId);
      if (!latest) throw new OperationError("Ticket not found", 404);
      const bodyMarkdown = latest.bodyMarkdown + appendMarkdown;
      if (Buffer.byteLength(bodyMarkdown, "utf8") > 64 * 1024 * 1024) {
        throw new OperationError("Resulting body exceeds 64 MiB", 400);
      }
      return updateTicket(sqlite, ticketId, { ...fields, bodyMarkdown }, now, nestedTargets, ifMatch);
    }).immediate();
    if (affected) for (const target of nestedTargets) affected.push(target);
    return updated;
  }
  const archiveTargets: TicketMutationTarget[] = [];
  const tx = sqlite.transaction(() => {
    let current = getTicket(sqlite, ticketId);
    if (!current) {
      throw new OperationError("Ticket not found", 404);
    }
    checkIfMatch(ifMatch, current.etag!);
    const remoteLink = getTicketRemoteLink(sqlite, ticketId);
    if (remoteLink && typeof input.title === "string" && input.title !== current.title) {
      throw new OperationError("Remote tracked ticket title is read-only", 400);
    }
    const archiveChanged = input.isArchived !== undefined && input.isArchived !== current.isArchived;
    if (!archiveChanged && input.isArchived !== undefined && Object.entries(input)
      .every(([key, value]) => key === "isArchived" || value === undefined)) {
      return { peers: [], groupTargets: [], sourceBoardId: current.boardId, targetBoardId: current.boardId, ticket: current };
    }
    if (current.isArchived || archiveChanged || input.restore !== undefined) {
      const sameIds = (a: Id[] | undefined, b: Id[]) => a === undefined
        || (new Set(a).size === b.length && b.every(id => a.includes(id)));
      if ((input.boardId !== undefined && input.boardId !== current.boardId)
          || (input.laneId !== undefined && input.laneId !== current.laneId && !(current.isArchived && input.isArchived === false))
          || (input.parentTicketId !== undefined && input.parentTicketId !== current.parentTicketId)
          || !sameIds(input.childTicketIds, current.children.map(child => child.id))
          || !sameIds(input.blockerIds, current.blockerIds) || !sameIds(input.relatedIds, current.relatedIds)
          || input.groupId !== undefined || input.groupResolution !== undefined
          || (input.isResolved !== undefined && input.isResolved !== current.isResolved)) archiveWriteConflict();
      if (input.expectedEditToken !== undefined && input.expectedEditToken !== current.editToken) {
        throw new OperationError("Ticket was edited; reload before saving", 409, "STALE_TICKET_EDIT");
      }
      if (input.restore !== undefined && !(current.isArchived && input.isArchived === false)) {
        throw new OperationError("Restore options require an archived ticket and isArchived=false", 409, "STALE_RESTORE_CONTEXT");
      }
      if (archiveChanged) {
        if (input.laneId !== undefined && input.restore?.destinations !== undefined) {
          throw new OperationError("Provide either laneId or restore destinations", 400);
        }
        const restore = input.isArchived === false && input.laneId !== undefined
          ? { ...input.restore, destinations: [{ ticketId, laneId: input.laneId }] } : input.restore;
        changeTicketArchive(sqlite, current.boardId, [ticketId], input.isArchived!, now, restore, archiveTargets);
        current = getTicket(sqlite, ticketId)!;
        if (input.title === undefined && input.bodyMarkdown === undefined && input.priority === undefined
            && input.tagIds === undefined && input.newTagNames === undefined) {
          return { peers: [], groupTargets: [], sourceBoardId: current.boardId, targetBoardId: current.boardId, ticket: current };
        }
      }
      input = { title: input.title, bodyMarkdown: input.bodyMarkdown, priority: input.priority,
        tagIds: input.tagIds, newTagNames: input.newTagNames };
    }
    const nextLaneId = input.laneId ?? current.laneId;
    const nextBoardId = input.boardId ?? current.boardId;
    const groupPlan = planTicketGroupChange(sqlite, ticketId, input, true, ifMatch);
    validateTicketTagSelection(sqlite, nextBoardId, input.tagIds, input.newTagNames?.length ? ticketId : undefined);
    const boardChanged = nextBoardId !== current.boardId;
    const affectedIds = affectedEditTickets(input, groupPlan, current);
    const historyOptions = {
      tags: boardChanged || changedIds(current.tags.map(({ id }) => id), input.tagIds).length > 0
        || Boolean(input.newTagNames?.length),
      relations: boardChanged || affectedIds.length > 1,
    };
    const before = readTicketHistory(sqlite, affectedIds, historyOptions);
    const groupTargets = applyTicketGroupPlan(sqlite, groupPlan, undefined, now());
    if (boardChanged) { clearGroupForBoardMove(sqlite, ticketId, current.boardId, now()); cleanupTicketForBoardMove(sqlite, ticketId, nextBoardId); }
    const updatedAt = now();
    const bodyChanged = input.bodyMarkdown != null && sqlite.prepare("SELECT body_markdown IS NOT ? FROM tickets WHERE id = ?")
      .pluck().get(input.bodyMarkdown, ticketId) === 1;
    sqlite
      .prepare(
        `
        UPDATE tickets
        SET group_id = CASE WHEN board_id <> ? THEN NULL ELSE group_id END, board_id = ?, lane_id = ?, parent_ticket_id = ?, title = ?, body_markdown = COALESCE(?, body_markdown), is_resolved = ?, is_archived = ?, priority = ?, updated_at = ?
        WHERE id = ?
        `,
      )
      .run(
        nextBoardId,
        nextBoardId,
        nextLaneId,
        boardChanged ? null : input.parentTicketId === undefined || input.parentTicketId === current.parentTicketId ? current.parentTicketId
          : validateParentTicket(sqlite, ticketId, input.parentTicketId, nextBoardId),
        input.title ?? current.title,
        input.bodyMarkdown ?? null,
        Number(current.isArchived ? current.isResolved : laneCompletion(sqlite, nextLaneId!, input.isResolved, nextBoardId)),
        Number(current.isArchived),
        input.priority == null ? current.priority : sanitizePriority(input.priority),
        updatedAt,
        ticketId,
      );
    if (bodyChanged) recordTicketContentActivity(sqlite, ticketId, updatedAt);
    const newTagIds = resolveTicketTagNames(sqlite, nextBoardId, input.newTagNames);
    if (input.tagIds || newTagIds.length) {
      const selectedTagIds = input.tagIds ?? (boardChanged ? getTicket(sqlite, ticketId)! : current).tags.map((tag) => tag.id);
      replaceTicketTags(sqlite, ticketId, [...selectedTagIds, ...newTagIds]);
    }
    if (input.blockerIds) {
      replaceTicketBlockers(sqlite, ticketId, input.blockerIds, nextBoardId);
    }
    if (input.relatedIds) {
      replaceTicketRelatedLinks(sqlite, ticketId, input.relatedIds, nextBoardId);
    }
    if (nextLaneId !== null && nextLaneId !== current.laneId) {
      sqlite
        .prepare("UPDATE tickets SET position = ? WHERE id = ?")
        .run(nextTicketPosition(sqlite, nextLaneId), ticketId);
      normalizeVisibleAndArchivedTicketPositions(sqlite, current.laneId);
      normalizeVisibleAndArchivedTicketPositions(sqlite, nextLaneId);
    }
    const nextResolved = typeof input.isResolved === "boolean" ? input.isResolved : current.isResolved;
    const nextTitle = input.title ?? current.title;
    const message = input.laneId != null && input.laneId !== current.laneId
          ? "Ticket moved"
          : typeof input.isResolved === "boolean" && nextResolved !== current.isResolved
            ? (nextResolved ? "Ticket resolved" : "Ticket reopened")
          : nextTitle !== current.title
            ? "Ticket title updated"
            : "Ticket updated";
    const action = input.laneId != null && input.laneId !== current.laneId
        ? "ticket_transitioned"
        : "ticket_updated";
    const after = readTicketHistory(sqlite, affectedIds, historyOptions);
    const changes = ticketChanges(before.get(ticketId), after.get(ticketId));
    if (bodyChanged) changes.bodyMarkdown = { before: current.bodyMarkdown, after: input.bodyMarkdown! };
    addTicketActivity(sqlite, now, nextBoardId, ticketId, action, message, historyDetails(changes));
    const peers = recordTicketPeerHistory(sqlite, before, after, new Set([ticketId]), updatedAt);
    touchBoard(sqlite, nextBoardId, now());
    if (boardChanged) touchBoard(sqlite, current.boardId, now());
    return { peers, groupTargets, sourceBoardId: current.boardId, targetBoardId: nextBoardId, ticket: getTicket(sqlite, ticketId)! };
  });
  const { peers, groupTargets, sourceBoardId, targetBoardId, ticket } = tx.immediate();
  if (affected) {
    for (const target of archiveTargets) affected.push(target);
    for (const peer of peers) affected.push(peer);
    for (const id of groupTargets) affected.push({ boardId: id === ticketId ? targetBoardId : sourceBoardId, ticketId: id });
  }
  return ticket;
}

export function moveTicket(
  sqlite: Database.Database,
  ticketId: Id,
  input: MoveTicketInput,
  now: Now,
  affected?: TicketMutationTarget[],
): TicketView {
  const tx = sqlite.transaction(() => {
    const current = getTicket(sqlite, ticketId);
    if (!current) throw new OperationError("Ticket not found", 400);
    if (current.isArchived) archiveWriteConflict();
    const { targetBoard, targetLane } = getMoveDestination(sqlite, input);
    const sourceBoardName = getBoardName(sqlite, current.boardId);
    const boardChanged = current.boardId !== input.boardId;
    const updatedAt = now();
    const nextPosition = current.laneId === input.laneId ? current.position : nextTicketPosition(sqlite, input.laneId);
    const options = { tags: boardChanged, relations: boardChanged };
    const subject = readTicketHistory(sqlite, [ticketId], options);
    const peers = ticketHistoryPeerIds(subject.values());
    const before = readTicketHistory(sqlite, peers, options);
    if (boardChanged) clearGroupForBoardMove(sqlite, ticketId, current.boardId, updatedAt);
    sqlite
      .prepare(
        `
        UPDATE tickets
        SET group_id = CASE WHEN board_id <> ? THEN NULL ELSE group_id END, board_id = ?, lane_id = ?, parent_ticket_id = ?, position = ?, updated_at = ?
        WHERE id = ?
        `,
      )
      .run(input.boardId, input.boardId, input.laneId, boardChanged ? null : current.parentTicketId, nextPosition, updatedAt, ticketId);

    if (boardChanged) {
      cleanupTicketForBoardMove(sqlite, ticketId, input.boardId);
    }

    normalizeVisibleAndArchivedTicketPositions(sqlite, current.laneId);
    normalizeVisibleAndArchivedTicketPositions(sqlite, input.laneId);
    const after = readTicketHistory(sqlite, [ticketId, ...peers], options);
    addBoardMoveActivity(sqlite, now, {
      ticketId,
      fromBoardId: current.boardId,
      fromBoardName: sourceBoardName,
      fromLaneId: current.laneId,
      targetBoard,
      targetLane,
      relationsCleared: boardChanged,
    }, ticketChanges(subject.get(ticketId), after.get(ticketId)));
    const affectedPeers = recordTicketPeerHistory(sqlite, before, after, new Set([ticketId]), updatedAt);
    touchBoard(sqlite, current.boardId, now());
    if (boardChanged) {
      touchBoard(sqlite, input.boardId, now());
    }
    return affectedPeers;
  });
  const affectedPeers = tx.immediate();
  if (affected) for (const target of affectedPeers) affected.push(target);
  return getTicket(sqlite, ticketId)!;
}

export function deleteTicket(sqlite: Database.Database, ticketId: Id, now: Now, affected?: TicketMutationTarget[], ifMatch?: IfMatch): Id {
  const tx = sqlite.transaction(() => {
    const ticket = getTicket(sqlite, ticketId);
    if (!ticket) throw new OperationError("Ticket not found", 404);
    checkIfMatch(ifMatch, ticket.etag!);
    const subject = readTicketHistory(sqlite, [ticketId], { relations: true });
    const peers = ticketHistoryPeerIds(subject.values());
    const before = readTicketHistory(sqlite, peers, { relations: true });
    addTicketActivity(sqlite, now, ticket.boardId, ticketId, "ticket_deleted", "Ticket deleted", {
      title: ticket.title,
      laneId: ticket.laneId,
      isResolved: ticket.isResolved,
      isArchived: ticket.isArchived,
    });
    sqlite.prepare("UPDATE tickets SET parent_ticket_id = NULL WHERE parent_ticket_id = ?").run(ticketId);
    sqlite.prepare("DELETE FROM tickets WHERE id = ?").run(ticketId);
    const affectedPeers = recordTicketPeerHistory(sqlite, before, readTicketHistory(sqlite, peers, { relations: true }), new Set([ticketId]), now());
    normalizeVisibleAndArchivedTicketPositions(sqlite, ticket.laneId);
    touchBoard(sqlite, ticket.boardId, now());
    return { affectedPeers, boardId: ticket.boardId };
  });
  const { affectedPeers, boardId } = tx.immediate();
  if (affected) for (const target of affectedPeers) affected.push(target);
  return boardId;
}

export function transitionTicket(
  sqlite: Database.Database,
  ticketId: Id,
  laneName: string,
  now: Now,
  ifMatch?: IfMatch,
): TicketView {
  return sqlite.transaction(() => {
    const current = getTicket(sqlite, ticketId);
    if (!current) throw new OperationError("Ticket not found", 404);
    checkIfMatch(ifMatch, current.etag!);
    const lane = sqlite.prepare("SELECT * FROM lanes WHERE board_id = ? AND name = ?")
      .get(current.boardId, laneName) as LaneRow | undefined;
    if (!lane) throw new OperationError("Lane not found", 400);
    return updateTicket(sqlite, ticketId, { laneId: lane.id }, now);
  }).immediate();
}
