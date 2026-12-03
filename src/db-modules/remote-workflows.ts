import type Database from "better-sqlite3";
import { canonicalRemoteIssue, remoteIssueLocator } from "../remote/comment-identity.js";
import { missingResource, OperationError } from "./operation-error.js";

import {
  getRemoteCommentContext,
  findRemoteImportCandidates,
  remoteImportGeneration,
  getTicketRemoteLink,
  remoteLinkGeneration,
  recordRemoteObservation,
  remoteCommentIdInUse,
  remoteCommentState,
  upsertCommentRemoteSync,
  upsertTicketRemoteLink,
  type UpsertCommentRemoteSyncInput,
  type UpsertTicketRemoteLinkInput,
  type RemoteCommentClaim,
  type VerifiedRemoteTarget,
} from "./remote-tracking.js";
import {
  deleteTicketExternalReference,
  upsertTicketExternalReference,
  type UpsertTicketExternalReferenceInput,
} from "./ticket-external-references.js";
import { createTicket, type CreateTicketInput } from "./ticket-mutations.js";
import { getComment } from "./comments.js";
import { getTicket, getTicketRow } from "./ticket-read-model.js";
import { addActivity } from "./ticket-writes.js";
import type { CommentRemoteSyncView, Id, TicketView } from "../types.js";

type Now = () => string;
type SentComment = { remoteCommentId: string; pushedAt: string };
export type RemoteCommentOutcome = { status: "pushed"; result: SentComment }
  | { status: "accepted" }
  | { status: "failed"; message: string };

type TicketActivityInput = {
  boardId: Id;
  ticketId: Id;
  action: string;
  message: string;
  details?: Record<string, unknown>;
};

export function createTrackedTicketFromRemote(
  sqlite: Database.Database,
  input: CreateTicketInput,
  remote: Omit<UpsertTicketRemoteLinkInput, "ticketId">,
  activity: Omit<TicketActivityInput, "boardId" | "ticketId"> | undefined,
  now: Now,
  expectedCandidates?: string,
): TicketView {
  const tx = sqlite.transaction(() => {
    if (expectedCandidates !== undefined) {
      const current = findRemoteImportCandidates(sqlite, remote);
      if (remoteImportGeneration(current) !== expectedCandidates) {
        throw new OperationError("Remote issue links changed. Check the import again.", 409,
          "REMOTE_ISSUE_IDENTITY_CHANGED", { ticketIds: current.map(link => link.ticketId) });
      }
    }
    const ticket = createTicket(sqlite, input, now);
    upsertTicketRemoteLink(sqlite, {
      ...remote,
      ticketId: ticket.id,
    }, now());
    if (activity) {
      addActivity(sqlite, {
        boardId: ticket.boardId,
        ticketId: ticket.id,
        ...activity,
        createdAt: now(),
      });
    }
    return getRequiredTicket(sqlite, ticket.id);
  });
  return tx.immediate();
}

export function recordRemoteImportBacklinkActivity(
  sqlite: Database.Database,
  ticketId: Id,
  activity: Omit<TicketActivityInput, "boardId" | "ticketId">,
  now: Now,
): Id {
  return sqlite.transaction(() => {
    const ticket = getTicketRow(sqlite, ticketId);
    // Import already committed. Failure to record its later remote effect is not an import rollback.
    if (!ticket) throw new Error("Imported ticket no longer exists for backlink history");
    addActivity(sqlite, { ...activity, boardId: ticket.board_id, ticketId, createdAt: now() });
    return ticket.board_id;
  }).immediate();
}

export function upsertTicketExternalReferenceWithActivity(
  sqlite: Database.Database,
  input: UpsertTicketExternalReferenceInput,
  activity: TicketActivityInput | undefined,
  now: Now,
): TicketView {
  const tx = sqlite.transaction(() => {
    upsertTicketExternalReference(sqlite, input, now());
    if (activity) {
      addActivity(sqlite, {
        ...activity,
        createdAt: now(),
      });
    }
    return input.ticketId;
  });
  return getRequiredTicket(sqlite, tx());
}

export function deleteTicketExternalReferenceWithActivity(
  sqlite: Database.Database,
  ticketId: Id,
  kind: string,
  activity: Omit<TicketActivityInput, "ticketId"> | undefined,
  now: Now,
): TicketView {
  const tx = sqlite.transaction(() => {
    const ticket = getRequiredTicket(sqlite, ticketId);
    const deleted = deleteTicketExternalReference(sqlite, ticketId, kind);
    if (deleted && activity) {
      addActivity(sqlite, {
        boardId: activity.boardId,
        ticketId,
        action: activity.action,
        message: activity.message,
        details: activity.details,
        createdAt: now(),
      });
    }
    return ticket.id;
  });
  return getRequiredTicket(sqlite, tx());
}

export function refreshTrackedTicketFromRemote(
  sqlite: Database.Database,
  ticketId: Id,
  input: UpsertTicketRemoteLinkInput,
  activity: Omit<TicketActivityInput, "ticketId" | "boardId"> | undefined,
  now: Now,
  expectedLink?: string,
): TicketView {
  const tx = sqlite.transaction(() => {
    const ticket = getRefreshTicket(sqlite, ticketId, expectedLink);
    sqlite.prepare("UPDATE tickets SET title = ?, updated_at = ? WHERE id = ?").run(input.title, now(), ticketId);
    upsertTicketRemoteLink(sqlite, input, now());
    if (activity) {
      addActivity(sqlite, {
        boardId: ticket.boardId,
        ticketId,
        action: activity.action,
        message: activity.message,
        details: activity.details,
        createdAt: now(),
      });
    }
    return getRequiredTicket(sqlite, ticketId);
  });
  return tx.immediate();
}

export function recordRemoteRefreshFailure(
  sqlite: Database.Database,
  ticketId: Id,
  activity: Omit<TicketActivityInput, "ticketId" | "boardId">,
  expectedLink: string,
  now: Now,
): void {
  sqlite.transaction(() => {
    const ticket = getRefreshTicket(sqlite, ticketId, expectedLink);
    addActivity(sqlite, { ...activity, ticketId, boardId: ticket.boardId, createdAt: now() });
  }).immediate();
}

function getRefreshTicket(sqlite: Database.Database, ticketId: Id, expectedLink?: string): { boardId: Id } {
  const ticket = getTicketRow(sqlite, ticketId);
  if (!ticket) throw missingResource("Ticket");
  if (expectedLink !== undefined) {
    const current = getTicketRemoteLink(sqlite, ticketId);
    if (!current || remoteLinkGeneration(current) !== expectedLink) {
      throw new OperationError("The local link changed. Check it again.", 409, "REMOTE_ISSUE_IDENTITY_CHANGED");
    }
  }
  return { boardId: ticket.board_id };
}

export function upsertCommentRemoteSyncWithActivity(
  sqlite: Database.Database,
  input: UpsertCommentRemoteSyncInput,
  activity: TicketActivityInput | undefined,
  now: Now,
): CommentRemoteSyncView {
  if (!activity) {
    return upsertCommentRemoteSync(sqlite, input, now());
  }
  const tx = sqlite.transaction(() => {
    const sync = upsertCommentRemoteSync(sqlite, input, now());
    addActivity(sqlite, {
      ...activity,
      createdAt: now(),
    });
    return sync;
  });
  return tx();
}

export function reconcileRemoteComment(
  sqlite: Database.Database, commentId: Id, proof: VerifiedRemoteTarget, result: SentComment, now: Now,
) {
  return sqlite.transaction(() => {
    const current = getRemoteCommentContext(sqlite, commentId);
    if (!current) throw missingResource("Comment");
    if (!current.remote || current.sync.status !== "pushing" || remoteCommentState(current) !== proof.expectedState ||
        (current.canonicalDestination && current.canonicalDestination !== proof.destination)) {
      throw new OperationError("The local comment changed. Check it again.", 409, "REMOTE_COMMENT_RECONCILIATION_STALE");
    }
    const claim = { ...current, remote: recordRemoteObservation(sqlite, current.remote, proof, now()) };
    if (remoteCommentIdInUse(sqlite, claim, result.remoteCommentId)) {
      throw new OperationError("This remote comment is already associated with another comment.", 409, "REMOTE_COMMENT_ID_IN_USE");
    }
    storePushedComment(sqlite, claim, result, now, true);
    return { boardId: current.boardId, comment: getComment(sqlite, commentId)! };
  }).immediate();
}

export function finishCommentRemotePush(sqlite: Database.Database, claim: RemoteCommentClaim, outcome: RemoteCommentOutcome, now: Now) {
  return sqlite.transaction(() => {
    const current = getRemoteCommentContext(sqlite, claim.commentId);
    if (!current) return { status: "missing" } as const;
    const originalDestination = remoteIssueLocator(claim.remote);
    const currentDestination = current.remote && remoteIssueLocator(current.remote);
    const originalCanonicalDestination = claim.canonicalDestination ?? canonicalRemoteIssue(claim.remote);
    const currentCanonicalDestination = current.remote && canonicalRemoteIssue(current.remote);
    const sameTarget = (originalCanonicalDestination !== null
      ? originalCanonicalDestination === currentCanonicalDestination
      : JSON.stringify(originalDestination) === JSON.stringify(currentDestination))
      && claim.bodyMarkdown === current.bodyMarkdown && claim.ticketId === current.ticketId;
    const isCurrentClaim = sameTarget && current.sync.status === "pushing" && current.sync.updatedAt === claim.sync.updatedAt;
    const sameAssociation = current.sync.status === "pushed" && sameTarget && outcome.status === "pushed"
      && current.sync.remoteCommentId === outcome.result.remoteCommentId;
    if (sameAssociation) return { status: "pushed", boardId: current.boardId } as const;
    const collision = isCurrentClaim && outcome.status === "pushed"
      && remoteCommentIdInUse(sqlite, claim, outcome.result.remoteCommentId);
    if (!isCurrentClaim || collision) {
      addActivity(sqlite, {
        boardId: current.boardId, ticketId: current.ticketId, createdAt: now(),
        action: collision ? "remote_comment_push_collision" : "remote_comment_push_conflict",
        message: collision ? "Remote comment ID is already associated" : "Remote send finished after the local claim changed",
        details: {
          commentId: claim.commentId, originalDestination, currentDestination,
          outcome: outcome.status, currentStatus: current.sync.status, currentRemoteCommentId: current.sync.remoteCommentId,
          ...(outcome.status === "pushed" ? outcome.result : {}),
          ...(outcome.status === "failed" ? { error: outcome.message } : {}),
        },
      });
      return { status: collision ? "collision" : "conflict", boardId: current.boardId } as const;
    }
    const target = { ...claim, boardId: current.boardId };
    if (outcome.status === "pushed") {
      storePushedComment(sqlite, target, outcome.result, now, false);
    } else if (outcome.status === "failed") {
      upsertCommentRemoteSync(sqlite, {
        commentId: claim.commentId, status: "push_failed",
        canonicalDestination: claim.canonicalDestination, lastError: outcome.message,
      }, now());
      addActivity(sqlite, {
        boardId: current.boardId, ticketId: current.ticketId, createdAt: now(),
        action: "remote_comment_push_failed", message: "Remote comment push failed",
        details: { provider: claim.remote.provider, displayRef: claim.remote.displayRef, commentId: claim.commentId, error: outcome.message },
      });
    }
    return { status: outcome.status, boardId: current.boardId,
      ...(outcome.status === "pushed" ? { affectedTicketId: current.ticketId } : {}),
    } as const;
  }).immediate();
}

function storePushedComment(sqlite: Database.Database, claim: RemoteCommentClaim, result: SentComment, now: Now, reconciled: boolean): void {
  upsertCommentRemoteSync(sqlite, {
    commentId: claim.commentId, status: "pushed", canonicalDestination: canonicalRemoteIssue(claim.remote), ...result,
  }, now());
  addActivity(sqlite, {
    boardId: claim.boardId, ticketId: claim.ticketId, createdAt: now(),
    action: reconciled ? "remote_comment_reconciled" : "remote_comment_pushed",
    message: reconciled ? "Existing remote comment associated" : "Remote comment pushed",
    details: { provider: claim.remote.provider, displayRef: claim.remote.displayRef, commentId: claim.commentId, ...result },
  });
}

function getRequiredTicket(sqlite: Database.Database, ticketId: Id): TicketView {
  const ticket = getTicket(sqlite, ticketId);
  if (!ticket) {
    throw new Error("Ticket not found");
  }
  return ticket;
}
