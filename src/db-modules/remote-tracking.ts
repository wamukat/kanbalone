import { createHash } from "node:crypto";
import type Database from "better-sqlite3";

import { renderMarkdown } from "../markdown.js";
import { OperationError } from "./operation-error.js";
import { canonicalRemoteIssue, remoteIssueLocator, remoteIssueNumber, remoteIssueScope, type RemoteLocator } from "../remote/comment-identity.js";
import type {
  CommentRemoteSyncRow,
  CommentRemoteSyncView,
  CommentRemoteSyncStatus,
  Id,
  TicketRemoteLinkRow,
  TicketRemoteLinkView,
} from "../types.js";

export class RemoteIssueAlreadyLinkedError extends Error {
  constructor() {
    super("Remote issue already linked to another ticket");
  }
}

export type RemoteIdentityInput = {
  provider: string;
  instanceUrl: string;
  resourceType?: string;
  projectKey: string;
  issueKey: string;
  canonicalIssueId?: string;
  canonicalProjectId?: string;
};

export type UpsertTicketRemoteLinkInput = {
  ticketId: Id;
  provider: string;
  instanceUrl: string;
  resourceType?: string;
  projectKey: string;
  issueKey: string;
  canonicalIssueId?: string;
  canonicalProjectId?: string;
  displayRef: string;
  url: string;
  title: string;
  bodyMarkdown?: string;
  state?: string | null;
  updatedAt?: string | null;
  lastSyncedAt: string;
};

export type UpsertCommentRemoteSyncInput = {
  commentId: Id;
  status: CommentRemoteSyncStatus;
  remoteCommentId?: string | null;
  canonicalDestination?: string | null;
  pushedAt?: string | null;
  lastError?: string | null;
};

export function getTicketRemoteLink(sqlite: Database.Database, ticketId: Id): TicketRemoteLinkView | null {
  const row = sqlite.prepare("SELECT * FROM ticket_remote_links WHERE ticket_id = ?").get(ticketId) as TicketRemoteLinkRow | undefined;
  return row ? mapTicketRemoteLink(row) : null;
}

export function upsertTicketRemoteLink(
  sqlite: Database.Database,
  input: UpsertTicketRemoteLinkInput,
  now: string,
): TicketRemoteLinkView {
  assertTicketExists(sqlite, input.ticketId);
  assertRemoteIssueNotLinkedToAnotherTicket(sqlite, input);
  const previous = getTicketRemoteLink(sqlite, input.ticketId);
  const sameRawLocator = previous && JSON.stringify([
    previous.provider, previous.instanceUrl, previous.resourceType, previous.projectKey, previous.issueKey,
  ]) === JSON.stringify([input.provider, input.instanceUrl, input.resourceType ?? "issue", input.projectKey, input.issueKey]);
  const retained = sameRawLocator && input.canonicalIssueId === undefined ? previous : undefined;
  now = nextRemoteTimestamp(now, previous?.updatedAt);
  sqlite.prepare(`
    INSERT INTO ticket_remote_links (
      ticket_id,
      provider,
      instance_url,
      resource_type,
      project_key,
      issue_key,
      canonical_issue_id,
      canonical_project_id,
      display_ref,
      remote_url,
      remote_title,
      remote_body_markdown,
      remote_state,
      remote_updated_at,
      last_synced_at,
      created_at,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ticket_id) DO UPDATE SET
      provider = excluded.provider,
      instance_url = excluded.instance_url,
      resource_type = excluded.resource_type,
      project_key = excluded.project_key,
      issue_key = excluded.issue_key,
      canonical_issue_id = excluded.canonical_issue_id,
      canonical_project_id = excluded.canonical_project_id,
      display_ref = excluded.display_ref,
      remote_url = excluded.remote_url,
      remote_title = excluded.remote_title,
      remote_body_markdown = excluded.remote_body_markdown,
      remote_state = excluded.remote_state,
      remote_updated_at = excluded.remote_updated_at,
      last_synced_at = excluded.last_synced_at,
      updated_at = excluded.updated_at
  `).run(
    input.ticketId,
    input.provider,
    input.instanceUrl,
    input.resourceType ?? "issue",
    input.projectKey,
    input.issueKey,
    input.canonicalIssueId ?? retained?.canonicalIssueId ?? null,
    input.canonicalProjectId ?? retained?.canonicalProjectId ?? null,
    input.displayRef,
    input.url,
    input.title,
    input.bodyMarkdown ?? "",
    input.state ?? null,
    input.updatedAt ?? null,
    input.lastSyncedAt,
    now,
    now,
  );
  return getTicketRemoteLink(sqlite, input.ticketId)!;
}

export function findTicketIdByRemoteIdentity(
  sqlite: Database.Database,
  input: RemoteIdentityInput,
): Id | null {
  const row = sqlite.prepare(`
    SELECT ticket_id
    FROM ticket_remote_links
    WHERE provider = ?
      AND instance_url = ?
      AND resource_type = ?
      AND project_key = ?
      AND issue_key = ?
    LIMIT 1
  `).get(
    input.provider,
    input.instanceUrl,
    input.resourceType ?? "issue",
    input.projectKey,
    input.issueKey,
  ) as { ticket_id: Id } | undefined;
  return row?.ticket_id ?? null;
}

export function remoteLinkGeneration(link: TicketRemoteLinkView): string {
  return JSON.stringify([link.ticketId, link.provider, link.instanceUrl, link.resourceType,
    link.projectKey, link.issueKey, link.canonicalIssueId, link.canonicalProjectId, link.updatedAt]);
}

export type VerifiedRemoteTarget = Pick<RemoteIdentityInput, "canonicalIssueId" | "canonicalProjectId"> & {
  destination: string;
  expectedState: string;
};

export function recordRemoteObservation(
  sqlite: Database.Database,
  remote: TicketRemoteLinkView,
  proof: VerifiedRemoteTarget,
  now: string,
): TicketRemoteLinkView {
  const updated = { ...remote, canonicalIssueId: proof.canonicalIssueId, canonicalProjectId: proof.canonicalProjectId };
  const existing = canonicalRemoteIssue(remote);
  if (canonicalRemoteIssue(updated) !== proof.destination ||
      (existing !== null && (existing !== proof.destination || remote.canonicalProjectId !== proof.canonicalProjectId))) {
    throw new OperationError("The linked issue changed. Check it again.", 409, "REMOTE_ISSUE_IDENTITY_UNVERIFIED");
  }
  if (existing !== null) return remote;
  updated.updatedAt = nextRemoteTimestamp(now, remote.updatedAt);
  sqlite.prepare(`
    UPDATE ticket_remote_links SET canonical_issue_id = ?, canonical_project_id = ?, updated_at = ? WHERE ticket_id = ?
  `).run(proof.canonicalIssueId, proof.canonicalProjectId ?? null, updated.updatedAt, remote.ticketId);
  return updated;
}

export function findRemoteImportCandidates(sqlite: Database.Database, input: RemoteIdentityInput): TicketRemoteLinkView[] {
  const target = { ...input, resourceType: input.resourceType ?? "issue" };
  const identity = canonicalRemoteIssue(target);
  const scope = JSON.stringify(remoteIssueScope(target));
  const locator = JSON.stringify(remoteIssueLocator(target));
  const number = remoteIssueNumber(target.provider, target.issueKey) ?? target.issueKey;
  const rows = sqlite.prepare(`
    SELECT * FROM ticket_remote_links WHERE provider = ? AND resource_type = ? ORDER BY ticket_id
  `).all(target.provider, target.resourceType) as TicketRemoteLinkRow[];
  return rows.filter(row => {
    const link = mapRemoteLocator(row);
    if (!URL.canParse(link.instanceUrl) || JSON.stringify(remoteIssueScope(link)) !== scope) return false;
    const candidate = canonicalRemoteIssue(link);
    return (candidate !== null && candidate === identity)
      || JSON.stringify(remoteIssueLocator(link)) === locator
      || (candidate === null && (remoteIssueNumber(link.provider, link.issueKey) ?? link.issueKey) === number);
  }).map(mapTicketRemoteLink);
}

export function remoteImportGeneration(candidates: TicketRemoteLinkView[]): string {
  return JSON.stringify(candidates.map(remoteLinkGeneration));
}

function nextRemoteTimestamp(now: string, previous: string | undefined): string {
  const previousTime = previous === undefined ? NaN : Date.parse(previous);
  return Date.parse(now) <= previousTime ? new Date(previousTime + 1).toISOString() : now;
}

export function getCommentRemoteSync(sqlite: Database.Database, commentId: Id): CommentRemoteSyncView | null {
  const row = sqlite.prepare("SELECT * FROM comment_remote_sync WHERE comment_id = ?").get(commentId) as CommentRemoteSyncRow | undefined;
  return row ? mapCommentRemoteSync(row) : null;
}

export function defaultCommentRemoteSync(commentId: Id): CommentRemoteSyncView {
  return {
    commentId,
    status: "local_only",
    remoteCommentId: null,
    pushedAt: null,
    lastError: null,
    createdAt: "",
    updatedAt: "",
  };
}

export function upsertCommentRemoteSync(
  sqlite: Database.Database,
  input: UpsertCommentRemoteSyncInput,
  now: string,
): CommentRemoteSyncView {
  assertCommentExists(sqlite, input.commentId);
  assertCommentRemoteSyncInput(input);
  const previous = getCommentRemoteSync(sqlite, input.commentId);
  // An identical failure in the same clock tick must invalidate the old retry token.
  now = nextRemoteTimestamp(now, previous?.updatedAt);
  sqlite.prepare(`
    INSERT INTO comment_remote_sync (
      comment_id,
      status,
      remote_comment_id,
      canonical_destination,
      pushed_at,
      last_error,
      created_at,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(comment_id) DO UPDATE SET
      status = excluded.status,
      remote_comment_id = excluded.remote_comment_id,
      canonical_destination = excluded.canonical_destination,
      pushed_at = excluded.pushed_at,
      last_error = excluded.last_error,
      updated_at = excluded.updated_at
  `).run(
    input.commentId,
    input.status,
    input.remoteCommentId ?? null,
    input.canonicalDestination ?? null,
    input.pushedAt ?? null,
    input.lastError ?? null,
    now,
    now,
  );
  return getCommentRemoteSync(sqlite, input.commentId)!;
}

export function startCommentRemotePush(
  sqlite: Database.Database,
  commentId: Id,
  now: string,
  retryToken: string | undefined,
  supportsProvider: (provider: string) => boolean,
  verification?: { proof?: VerifiedRemoteTarget },
) {
  const tx = sqlite.transaction(() => {
    const context = getRemoteCommentContext(sqlite, commentId);
    if (!context) return { status: "missing" } as const;
    const { sync: current, remote, bodyMarkdown, ticketId, boardId } = context;
    if (current.status === "pushed") return { status: "already-pushed" } as const;
    if (current.status === "pushing") return { status: "unresolved" } as const;
    if (!remote) return { status: "unlinked" } as const;
    if (!supportsProvider(remote.provider)) return { status: "unsupported-provider" } as const;
    if (context.canonicalDestination && canonicalRemoteIssue(remote) === null) {
      return { status: "unverified" } as const;
    }
    if (current.status === "push_failed") {
      const expectedToken = createHash("sha256").update(JSON.stringify([
        commentId, bodyMarkdown, current, context.canonicalDestination, remote,
      ])).digest("hex");
      if (retryToken !== expectedToken) {
        return { status: "confirmation-required", retryToken: expectedToken } as const;
      }
    } else if (retryToken !== undefined) {
      return { status: "unexpected-token" } as const;
    }
    const proof = verification?.proof;
    if (verification && (!proof || remoteCommentState(context) !== proof.expectedState)) {
      return { status: "unverified" } as const;
    }
    const target = proof ? recordRemoteObservation(sqlite, remote, proof, now) : remote;
    const sync = upsertCommentRemoteSync(sqlite, {
      commentId,
      status: "pushing",
      remoteCommentId: null,
      canonicalDestination: proof?.destination,
      pushedAt: null,
      lastError: null,
    }, now);
    return {
      status: "started",
      claim: { commentId, ticketId, boardId, bodyMarkdown, remote: target, sync, canonicalDestination: proof?.destination },
    } as const;
  });
  return tx.immediate();
}

export function getRemoteCommentContext(sqlite: Database.Database, commentId: Id) {
  const comment = sqlite.prepare(`
    SELECT c.ticket_id, c.body_markdown, t.board_id, s.canonical_destination
    FROM comments c JOIN tickets t ON c.ticket_id = t.id
    LEFT JOIN comment_remote_sync s ON s.comment_id = c.id
    WHERE c.id = ?
  `).get(commentId) as { ticket_id: Id; body_markdown: string; board_id: Id; canonical_destination: string | null } | undefined;
  if (!comment) return null;
  return {
    commentId,
    ticketId: comment.ticket_id,
    boardId: comment.board_id,
    bodyMarkdown: comment.body_markdown,
    sync: getCommentRemoteSync(sqlite, commentId) ?? defaultCommentRemoteSync(commentId),
    canonicalDestination: comment.canonical_destination ?? undefined,
    remote: getTicketRemoteLink(sqlite, comment.ticket_id),
  };
}

export type RemoteCommentContext = NonNullable<ReturnType<typeof getRemoteCommentContext>>;
export type RemoteCommentClaim = RemoteCommentContext & { remote: TicketRemoteLinkView };

export function remoteCommentState(context: RemoteCommentContext): string {
  return JSON.stringify([
    context.commentId, context.ticketId, context.boardId, context.bodyMarkdown, context.sync, context.canonicalDestination,
    context.remote && remoteLinkGeneration(context.remote),
  ]);
}

export function remoteCommentIdInUse(
  sqlite: Database.Database,
  context: RemoteCommentClaim,
  remoteCommentId: string,
): boolean {
  const links = sqlite.prepare(`
    SELECT s.canonical_destination AS destination,
      r.provider, r.instance_url AS instanceUrl, r.resource_type AS resourceType,
      r.project_key AS projectKey, r.issue_key AS issueKey
    FROM comment_remote_sync s
    JOIN comments c ON c.id = s.comment_id
    LEFT JOIN ticket_remote_links r ON r.ticket_id = c.ticket_id
    WHERE s.status = 'pushed' AND s.remote_comment_id = ? AND s.comment_id <> ?
  `).all(remoteCommentId, context.commentId) as (RemoteLocator & { destination: string | null })[];
  const destination = canonicalRemoteIssue(context.remote);
  const scope = JSON.stringify(remoteIssueScope(context.remote));
  const locator = JSON.stringify(remoteIssueLocator(context.remote));
  return links.some(link => {
    if (link.destination !== null) return link.destination === destination;
    if (!link.provider || !link.instanceUrl || !URL.canParse(link.instanceUrl)) return false;
    // An old association did not record a destination. Do not reinterpret it
    // using a canonical ID first observed later on the ticket's current link.
    return destination !== null
      ? JSON.stringify(remoteIssueScope(link)) === scope
      : JSON.stringify(remoteIssueLocator(link)) === locator;
  });
}

function mapRemoteLocator(row: TicketRemoteLinkRow): RemoteLocator {
  return {
    provider: row.provider,
    instanceUrl: row.instance_url,
    resourceType: row.resource_type,
    projectKey: row.project_key,
    issueKey: row.issue_key,
    ...(row.canonical_issue_id !== null ? { canonicalIssueId: row.canonical_issue_id } : {}),
    ...(row.canonical_project_id !== null ? { canonicalProjectId: row.canonical_project_id } : {}),
  };
}

function mapTicketRemoteLink(row: TicketRemoteLinkRow): TicketRemoteLinkView {
  return {
    ticketId: row.ticket_id,
    ...mapRemoteLocator(row),
    displayRef: row.display_ref,
    url: row.remote_url,
    title: row.remote_title,
    bodyMarkdown: row.remote_body_markdown,
    bodyHtml: renderMarkdown(row.remote_body_markdown),
    state: row.remote_state,
    remoteUpdatedAt: row.remote_updated_at,
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCommentRemoteSync(row: CommentRemoteSyncRow): CommentRemoteSyncView {
  return {
    commentId: row.comment_id,
    status: row.status,
    remoteCommentId: row.remote_comment_id,
    pushedAt: row.pushed_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function assertTicketExists(sqlite: Database.Database, ticketId: Id): void {
  const row = sqlite.prepare("SELECT id FROM tickets WHERE id = ?").get(ticketId) as { id: Id } | undefined;
  if (!row) {
    throw new Error("Ticket not found");
  }
}

function assertCommentExists(sqlite: Database.Database, commentId: Id): void {
  const row = sqlite.prepare("SELECT id FROM comments WHERE id = ?").get(commentId) as { id: Id } | undefined;
  if (!row) {
    throw new Error("Comment not found");
  }
}

function assertRemoteIssueNotLinkedToAnotherTicket(
  sqlite: Database.Database,
  input: UpsertTicketRemoteLinkInput,
): void {
  const ticketId = findTicketIdByRemoteIdentity(sqlite, input);
  if (ticketId != null && ticketId !== input.ticketId) {
    throw new RemoteIssueAlreadyLinkedError();
  }
}

function assertCommentRemoteSyncInput(input: UpsertCommentRemoteSyncInput): void {
  if (input.status === "pushed") {
    if (!input.remoteCommentId || !input.pushedAt) {
      throw new Error("Pushed comment sync requires remoteCommentId and pushedAt");
    }
  }
}
