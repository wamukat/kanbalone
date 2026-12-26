import { createGroup, groupError } from "./groups.js";
import type Database from "better-sqlite3";
import { assertLaneSettings, createMigratedCompletionLane } from "./lane-completion.js";
import { saveArchiveOrigin } from "./archive-origin.js";
import { nextTicketPosition } from "./ordering.js";
import { recordTicketContentActivity } from "./ticket-content-activity.js";
import { recordedActivityBody } from "./activity-log.js";
import { OperationError } from "./operation-error.js";
import { PortableImportError } from "./portable-import-error.js";
import { requireValidUpdater } from "../operation-updater.js";
import type { CreateCommentInput } from "./comments.js";
import { importTicketTaskState, isTaskBody, isTaskPositiveInteger } from "./ticket-tasks.js";
import { insertImplementationRecord, type PortableImplementationRecord } from "./implementation-records.js";
import { readImplementationPatch } from "./implementation-patch.js";

import { addActivity, replaceTicketBlockers, replaceTicketRelatedLinks, replaceTicketTags } from "./ticket-writes.js";
import type {
  BoardDetailView,
  BoardExport,
  CommentView,
  Id,
  TagView,
  TicketTaskState,
  TicketView,
} from "../types.js";

type ImportBoardOps = {
  addComment(input: CreateCommentInput): CommentView;
  createBoard(input: { name: string; laneNames?: string[] }): BoardDetailView;
  createTag(input: { boardId: Id; name: string; color?: string }): TagView;
  createTicket(input: {
    boardId: Id;
    laneId: Id;
    title: string;
    bodyMarkdown?: string;
    isResolved?: boolean;
    isArchived?: boolean;
    priority?: number;
    tagIds?: Id[];
  }): TicketView;
  getBoardDetail(boardId: Id): BoardDetailView;
};

export function toBoardExport(
  detail: BoardDetailView,
  taskStates: Map<Id, TicketTaskState>,
  implementationRecords: Map<Id, PortableImplementationRecord[]>,
): BoardExport {
  const archiveFormat = detail.tickets.some(ticket => ticket.isArchived)
    || detail.lanes.some(lane => lane.isProgressExcludedLane);
  return {
    formatVersion: archiveFormat ? 6 : implementationRecords.size > 0 ? 5 : taskStates.size > 0 ? 4 : 2,
    groups: (detail.groups ?? []).map(({ id, name, descriptionMarkdown, createdAt, updatedAt }) => ({ id, name, descriptionMarkdown, createdAt, updatedAt })),
    board: detail.board,
    lanes: detail.lanes.map(({ isProgressExcludedLane, ...lane }) => archiveFormat ? { ...lane, isProgressExcludedLane } : lane),
    tags: detail.tags,
    tickets: detail.tickets.map(({
      group: _group,
      editToken: _editToken,
      archiveVersion: _archiveVersion,
      archiveOrigin,
      bodyHtml: _bodyHtml,
      blockers: _blockers,
      blockedBy: _blockedBy,
      related: _related,
      parent: _parent,
      children: _children,
      ref: _ref,
      shortRef: _shortRef,
      remote: _remote,
      externalReferences: _externalReferences,
      taskCount: _taskCount,
      doneTaskCount: _doneTaskCount,
      ...ticket
    }) => ({
      ...ticket,
      ...(archiveOrigin ? { archiveOrigin } : {}),
      comments: ticket.comments.map(({ sync: _sync, ...comment }) => comment),
      ...(taskStates.has(ticket.id) ? { taskState: taskStates.get(ticket.id)! } : {}),
      ...(implementationRecords.has(ticket.id) ? { implementationRecords: implementationRecords.get(ticket.id)! } : {}),
    })),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// SQLite historically accepts numeric names and other TEXT inputs in this import.
function isImportText(value: unknown): boolean {
  return typeof value === "string" || typeof value === "number";
}

function isTicketImportMarkdown(value: unknown): boolean {
  return typeof value === "string" || value === 0;
}

export function validateBoardImport(payload: unknown): asserts payload is BoardExport {
  if (!isRecord(payload) || !isRecord(payload.board) || !Array.isArray(payload.lanes) ||
      !Array.isArray(payload.tags) || !Array.isArray(payload.tickets)) {
    throw new PortableImportError("invalid import payload");
  }
  if (!isImportText(payload.board.name)) throw new PortableImportError("Invalid board name in import payload");
  for (const lane of payload.lanes) {
    if (!isRecord(lane) || !isImportText(lane.name)) throw new PortableImportError("Invalid lane in board export");
    if (Object.hasOwn(lane, "isProgressExcludedLane") &&
      (payload.formatVersion !== 6 || typeof lane.isProgressExcludedLane !== "boolean")) {
      throw new PortableImportError("Progress exclusion requires board export format 6");
    }
    if (lane.isProgressExcludedLane === true && lane.isCompletionLane === true) {
      throw new PortableImportError("A lane cannot be both a completion lane and excluded from progress", 409);
    }
  }
  for (const tag of payload.tags) {
    if (!isRecord(tag) || !isImportText(tag.name) || (tag.color != null && !isImportText(tag.color))) {
      throw new PortableImportError("Invalid tag in board export");
    }
  }
  if (payload.groups != null && (!Array.isArray(payload.groups) ||
      payload.groups.some(group => !isRecord(group) || typeof group.descriptionMarkdown !== "string"))) {
    groupError("Invalid Group definition", "INVALID_EXPORT_FORMAT", 400);
  }
  for (const ticket of payload.tickets) {
    if (!isRecord(ticket) || !isImportText(ticket.title) ||
        (ticket.bodyMarkdown != null && !isTicketImportMarkdown(ticket.bodyMarkdown))) {
      throw new PortableImportError("Invalid ticket in board export");
    }
    if (!Array.isArray(ticket.tags) || ticket.tags.some(tag => tag == null)) {
      throw new PortableImportError("Invalid ticket tags in board export");
    }
    if ((ticket.blockerIds != null && !Array.isArray(ticket.blockerIds)) ||
        (ticket.relatedIds != null && !Array.isArray(ticket.relatedIds))) {
      throw new PortableImportError("Invalid ticket links in board export");
    }
    if (Object.hasOwn(ticket, "archiveOrigin") && (payload.formatVersion !== 6 || ticket.isArchived !== true || !isArchiveOrigin(ticket.archiveOrigin))) {
      throw new PortableImportError("Invalid archive origin in board export");
    }
    if (payload.formatVersion === 6 && ticket.isArchived === true &&
      (!isArchiveOrigin(ticket.archiveOrigin) || typeof ticket.isResolved !== "boolean")) {
      throw new PortableImportError("Archive origin and completion snapshot are required for archived tickets");
    }
    // An empty legacy comments string was treated as an empty collection.
    if (ticket.comments === "") continue;
    if (!Array.isArray(ticket.comments) || ticket.comments.some(comment => !isRecord(comment) || typeof comment.bodyMarkdown !== "string")) {
      throw new PortableImportError("Invalid comment in board export");
    }
  }
  validateBoardTaskStates(payload as BoardExport);
  validateBoardImplementationRecords(payload as BoardExport);
}

function isArchiveOrigin(value: unknown): boolean {
  const reference = (ref: unknown) => ref === null || (isRecord(ref) && isTaskPositiveInteger(ref.id) && typeof ref.name === "string");
  return isRecord(value) && reference(value.lane) && reference(value.group)
    && (value.parentTicketId === null || isTaskPositiveInteger(value.parentTicketId))
    && ["childTicketIds", "blockerIds", "blockedTicketIds", "relatedIds"].every(key => Array.isArray(value[key]) && value[key].every(isTaskPositiveInteger));
}

function validateBoardImplementationRecords(payload: BoardExport): void {
  let hasRecords = false;
  for (const ticket of payload.tickets) {
    if (!Object.hasOwn(ticket, "implementationRecords")) continue;
    const records = ticket.implementationRecords;
    if ((payload.formatVersion !== 5 && payload.formatVersion !== 6) || !Array.isArray(records) || !records.length) {
      throw new PortableImportError("Implementation records require a non-empty collection in board export format 5 or 6");
    }
    hasRecords = true;
    const comments = Array.isArray(ticket.comments) ? ticket.comments : [];
    const commentIds = new Set(comments.map(comment => comment.id));
    if (commentIds.size !== comments.length) throw new PortableImportError("Duplicate comment IDs in board export");
    for (const record of records) {
      if (!isRecord(record) || typeof record.createdAt !== "string" || !Number.isFinite(Date.parse(record.createdAt)) ||
          (record.commentId !== null && (!isTaskPositiveInteger(record.commentId) || !commentIds.has(record.commentId))) ||
          ["patch", "repository", "commitOid", "baseOid", "summary"].some(key => !Object.hasOwn(record, key))) {
        throw new PortableImportError("Invalid implementation record in board export");
      }
      try { readImplementationPatch(record); }
      catch (error) {
        if (error instanceof OperationError) throw new PortableImportError(error.message);
        throw error;
      }
    }
  }
  if (payload.formatVersion === 5 && !hasRecords) throw new PortableImportError("Implementation records missing from board export format 5");
}

function validateBoardTaskStates(payload: BoardExport): void {
  let hasTaskState = false;
  for (const ticket of payload.tickets) {
    if (!Object.hasOwn(ticket, "taskState")) continue;
    hasTaskState = true;
    if (payload.formatVersion !== 4 && payload.formatVersion !== 5 && payload.formatVersion !== 6) throw new PortableImportError("Task data requires board export format 4, 5 or 6");
    const state = ticket.taskState;
    if (!state || !isTaskPositiveInteger(state.lastNumber) || !Array.isArray(state.tasks)) {
      throw new PortableImportError("Invalid Task numbering state in board export");
    }
    const numbers = new Set<number>();
    for (const task of state.tasks) {
      if (!task || !isTaskPositiveInteger(task.number) || task.number > state.lastNumber ||
          !isTaskPositiveInteger(task.revision) || !isTaskBody(task.bodyMarkdown) ||
          typeof task.done !== "boolean" || numbers.has(task.number)) {
        throw new PortableImportError("Invalid or duplicate Task in board export");
      }
      numbers.add(task.number);
    }
  }
  if (payload.formatVersion === 4 && !hasTaskState) throw new PortableImportError("Task data missing from board export format 4");
}

function sortPortableItems<T>(items: readonly T[], compare: (left: T, right: T) => number): T[] {
  try {
    return [...items].sort(compare);
  } catch (error) {
    if (error instanceof TypeError) throw new PortableImportError("Invalid item order in board export");
    throw error;
  }
}

export function importBoardPayload(
  sqlite: Database.Database,
  payload: BoardExport,
  ops: ImportBoardOps,
): BoardDetailView {
  const tx = sqlite.transaction(() => {
    const positiveId = (id: unknown) => typeof id === "number" && Number.isSafeInteger(id) && id > 0;
    const importedTickets = new Map(payload.tickets.map(t=>[t.id,t]));
    if (importedTickets.size !== payload.tickets.length || payload.tickets.some(t=>!positiveId(t.id))) groupError("Invalid or duplicate ticket IDs", "INVALID_EXPORT_FORMAT", 400);
    for (const ticket of payload.tickets) {
      if (ticket.parentTicketId == null) continue;
      const parent = importedTickets.get(ticket.parentTicketId);
      if (!positiveId(ticket.parentTicketId) || !parent || parent.id === ticket.id) groupError("Invalid parent/child relationships in export", "INVALID_EXPORT_FORMAT", 400);
      const grandparent = parent.parentTicketId == null ? undefined : importedTickets.get(parent.parentTicketId);
      if (!ticket.isArchived && !parent.isArchived && grandparent && !grandparent.isArchived) {
        groupError("Invalid parent/child relationships in export", "INVALID_EXPORT_FORMAT", 400);
      }
    }
    const version = payload.formatVersion;
    if (version !== undefined && version !== 2 && version !== 3 && version !== 4 && version !== 5 && version !== 6) groupError("Unsupported board export format", "INVALID_EXPORT_FORMAT", 400);
    if (version === undefined && (Object.hasOwn(payload, "groups") || payload.tickets.some(t => Object.hasOwn(t, "groupId")))) groupError("Group fields require formatVersion 2", "INVALID_EXPORT_FORMAT", 400);
    if (version !== undefined) {
      if (!Array.isArray(payload.groups) || payload.tickets.some(t => !Object.hasOwn(t, "groupId"))) groupError("Group data missing from board export", "INVALID_EXPORT_FORMAT", 400);
      const validId = (id: unknown) => typeof id === "number" && Number.isSafeInteger(id) && id > 0;
      const validDate = (date: unknown) => typeof date === "string" && Number.isFinite(Date.parse(date));
      if (payload.groups!.some(g=>!validId(g.id) || typeof g.name!=="string" || typeof g.descriptionMarkdown!=="string" || !validDate(g.createdAt) || !validDate(g.updatedAt))) groupError("Invalid Group definition", "INVALID_EXPORT_FORMAT", 400);
      if (payload.tickets.some(t=>!validId(t.id) || (t.groupId!==null && !validId(t.groupId)))) groupError("Invalid Group membership", "INVALID_EXPORT_FORMAT", 400);
      const groupIds = new Set(payload.groups!.map(g=>g.id));
      const ticketIds = new Set(payload.tickets.map(t=>t.id));
      if (groupIds.size !== payload.groups!.length || ticketIds.size !== payload.tickets.length) groupError("Duplicate IDs in export", "INVALID_EXPORT_FORMAT", 400);
      for (const ticket of payload.tickets) {
        if (ticket.groupId != null && !groupIds.has(ticket.groupId)) groupError("Unknown Group reference", "INVALID_EXPORT_FORMAT", 400);
        if (ticket.parentTicketId != null) {
          const parent = importedTickets.get(ticket.parentTicketId)!;
          if (!ticket.isArchived && !parent.isArchived && parent.groupId !== ticket.groupId) groupError("Invalid parent/child Group data", "INVALID_EXPORT_FORMAT", 400);
        }
      }
    }
    const created = ops.createBoard({
      name: payload.board.name,
      laneNames: payload.lanes.map((lane) => lane.name),
    });
    if (version === 6 && payload.lanes.length === 0) {
      sqlite.prepare("DELETE FROM lanes WHERE board_id = ?").run(created.board.id);
    }
    const groupById = new Map<number,number>();
    for (const group of payload.groups ?? []) {
      const imported = createGroup(sqlite, { boardId: created.board.id, name: group.name, descriptionMarkdown: group.descriptionMarkdown }, new Date().toISOString());
      groupById.set(group.id, imported.id);
      sqlite.prepare("UPDATE groups SET created_at=?,updated_at=? WHERE id=?").run(new Date(group.createdAt).toISOString(), new Date(group.updatedAt).toISOString(), imported.id);
    }
    const laneById = new Map(payload.lanes.map((lane, index) => [lane.id, created.lanes[index].id]));
    if (laneById.size !== payload.lanes.length) throw new PortableImportError("Duplicate lane IDs in import payload");
    for (const lane of payload.lanes) {
      if (lane.isCompletionLane !== undefined && typeof lane.isCompletionLane !== "boolean") {
        throw new PortableImportError("Invalid lane completion attribute");
      }
      const completion = lane.isCompletionLane ?? false;
      assertLaneSettings(completion, lane.isProgressExcludedLane ?? false);
      sqlite.prepare("UPDATE lanes SET is_completion_lane = ?, is_progress_excluded_lane = ? WHERE id = ?")
        .run(Number(completion), Number(lane.isProgressExcludedLane ?? false), laneById.get(lane.id)!);
    }
    let migratedLaneId: number | undefined;
    const tagByName = new Map<string, Id>();
    const createdTicketIds = new Map<Id, Id>();
    payload.tags.forEach((tag) => {
      const createdTag = ops.createTag({
        boardId: created.board.id,
        name: tag.name,
        color: tag.color,
      });
      tagByName.set(createdTag.name, createdTag.id);
    });

    const sortedTickets = sortPortableItems(payload.tickets, (a, b) => a.position - b.position || a.id - b.id);
    sortedTickets.forEach((source) => {
      // Legacy exports allow numeric zero. Store the same text in the ticket and its creation history.
      const ticket = typeof source.bodyMarkdown === "number" ? { ...source, bodyMarkdown: String(source.bodyMarkdown) } : source;
      const sourceLane = payload.lanes.find(lane => lane.id === ticket.laneId);
      const archivedSnapshot = version === 6 && ticket.isArchived;
      if (!sourceLane && !(archivedSnapshot && ticket.laneId === null)) {
        throw new PortableImportError("Invalid ticket lane in import payload");
      }
      if (typeof ticket.isResolved === "boolean" && typeof ticket.isCompleted === "boolean" && ticket.isResolved !== ticket.isCompleted) {
        throw new PortableImportError("isResolved and isCompleted must agree");
      }
      const requestedCompletion = ticket.isResolved ?? ticket.isCompleted;
      const legacyResolved = !archivedSnapshot && sourceLane?.isCompletionLane === undefined && requestedCompletion;
      if (!archivedSnapshot && requestedCompletion !== undefined && requestedCompletion !== (Boolean(legacyResolved) || sourceLane?.isCompletionLane === true)) {
        throw new PortableImportError("Completion is determined by the lane; choose a destination lane instead", 409);
      }
      if (ticket.priority !== undefined && (!Number.isInteger(ticket.priority) || ticket.priority < 1 || ticket.priority > 4)) {
        throw new PortableImportError("Priority must be 1, 2, 3, or 4");
      }
      if (legacyResolved && migratedLaneId === undefined) migratedLaneId = createMigratedCompletionLane(sqlite, created.board.id);
      const targetLaneId = legacyResolved ? migratedLaneId! : ticket.laneId === null ? null : laneById.get(ticket.laneId)!;
      const tagIds = ticket.tags.map(tag => tagByName.get(tag.name)).filter((id): id is Id => typeof id === "number");
      const createdTicket = archivedSnapshot ? importArchivedTicket(sqlite, created.board.id, targetLaneId, ticket, tagIds)
        : ops.createTicket({
        boardId: created.board.id,
        laneId: targetLaneId!,
        title: ticket.title,
        bodyMarkdown: ticket.bodyMarkdown,
        isResolved: requestedCompletion,
        isArchived: ticket.isArchived,
        priority: ticket.priority,
        tagIds,
      });
      // Older exports have no completion date. Keep that history unknown, rather than
      // treating import time as completion time. Current exports retain their order.
      let resolvedAt: string | null = null;
      if (ticket.resolvedAt != null) {
        if (typeof ticket.resolvedAt !== "string" || !Number.isFinite(Date.parse(ticket.resolvedAt)) || !createdTicket.isResolved) {
          throw new PortableImportError("Invalid ticket completion date");
        }
        resolvedAt = new Date(ticket.resolvedAt).toISOString();
      }
      sqlite.prepare("UPDATE tickets SET resolved_at = ? WHERE id = ?").run(resolvedAt, createdTicket.id);
      createdTicketIds.set(ticket.id, createdTicket.id);
      if (ticket.groupId != null) sqlite.prepare("UPDATE tickets SET group_id=? WHERE id=?").run(groupById.get(ticket.groupId), createdTicket.id);
      if (ticket.taskState) importTicketTaskState(sqlite, createdTicket.id, ticket.taskState);
      // Assign fresh IDs in chronological order to retain the source order for tied timestamps.
      const comments = sortPortableItems(ticket.comments, (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id);
      const commentById = new Map<Id, Id>();
      for (const comment of comments) {
        const imported = ops.addComment({
          ticketId: createdTicket.id,
          bodyMarkdown: comment.bodyMarkdown,
          historical: {
            updater: comment.updater == null ? null : requireValidUpdater(comment.updater),
            createdAt: typeof comment.createdAt === "string" && Number.isFinite(Date.parse(comment.createdAt))
              ? comment.createdAt : undefined,
          },
        });
        commentById.set(comment.id, imported.id);
      }
      for (const record of ticket.implementationRecords ?? []) {
        insertImplementationRecord(sqlite, createdTicket.id, {
          ...readImplementationPatch(record),
          createdAt: new Date(record.createdAt).toISOString(),
          commentId: record.commentId === null ? null : commentById.get(record.commentId)!,
        });
      }
    });

    sortedTickets.forEach((ticket) => {
      const ticketId = createdTicketIds.get(ticket.id);
      if (!ticketId) {
        return;
      }
      sqlite
        .prepare("UPDATE tickets SET parent_ticket_id = ? WHERE id = ?")
        .run(ticket.parentTicketId == null ? null : createdTicketIds.get(ticket.parentTicketId) ?? null, ticketId);
      try {
        replaceTicketBlockers(
          sqlite,
          ticketId,
          (ticket.blockerIds ?? []).map((blockerId) => createdTicketIds.get(blockerId)).filter((value): value is number => typeof value === "number"),
          created.board.id,
          "import",
        );
      } catch (error) {
        if (error instanceof OperationError && error.statusCode === 400) throw new PortableImportError(error.message);
        throw error;
      }
      replaceTicketRelatedLinks(
        sqlite,
        ticketId,
        (ticket.relatedIds ?? []).map((relatedId) => createdTicketIds.get(relatedId)).filter((value): value is number => typeof value === "number"),
        created.board.id,
        "import",
      );
    });
    if (version !== 6) for (const ticket of sortedTickets) {
      if (ticket.isArchived) saveArchiveOrigin(sqlite, createdTicketIds.get(ticket.id)!);
    }

    return ops.getBoardDetail(created.board.id);
  });
  return tx();
}

function importArchivedTicket(sqlite: Database.Database, boardId: Id, laneId: Id | null, ticket: BoardExport["tickets"][number], tagIds: Id[]) {
  const now = new Date().toISOString();
  const bodyMarkdown = ticket.bodyMarkdown ?? "";
  const id = Number(sqlite.prepare(`INSERT INTO tickets (board_id, lane_id, title, body_markdown, is_resolved, is_archived,
    priority, position, created_at, updated_at, archive_origin) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`)
    .run(boardId, laneId, ticket.title, bodyMarkdown, Number(ticket.isResolved), ticket.priority ?? 2,
      laneId === null ? ticket.position : nextTicketPosition(sqlite, laneId), now, now,
      JSON.stringify(ticket.archiveOrigin)).lastInsertRowid);
  replaceTicketTags(sqlite, id, tagIds);
  recordTicketContentActivity(sqlite, id, now);
  addActivity(sqlite, {
    boardId, ticketId: id, action: "ticket_created", message: "Ticket created", createdAt: now,
    details: recordedActivityBody(bodyMarkdown),
  });
  return { id, isResolved: ticket.isResolved };
}
