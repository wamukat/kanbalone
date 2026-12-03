import type { FastifyInstance } from "fastify";

import type { PublishBoardEvent } from "../board-event-hub.js";
import type { KanbanDb } from "../db.js";
import { remoteImportGeneration, RemoteIssueAlreadyLinkedError } from "../db-modules/remote-tracking.js";
import { OperationError } from "../db-modules/operation-error.js";
import type { RemoteAdapterRegistry, RemoteIssueAdapter, RemoteIssueSnapshot } from "../remote/adapters.js";
import { canonicalRemoteIssue, remoteIssueLocator } from "../remote/comment-identity.js";
import { verifyLinkedRemoteIssue } from "../remote/verify-issue.js";
import { sanitizeRemoteIssueLookupError } from "../remote/errors.js";
import { sendOperationError } from "../route-helpers.js";
import type { Id } from "../types.js";
import type { RouteJsonSchema } from "./route-schema.js";

type BoardRemoteImportSchemas = {
  errorSchema: RouteJsonSchema;
  idParamsSchema(key: string): RouteJsonSchema;
  ticketRemoteImportBodySchema: RouteJsonSchema;
  ticketRemoteImportPreviewResponseSchema: RouteJsonSchema;
  ticketSchema: RouteJsonSchema;
};

type RegisterBoardRemoteImportRoutesContext = {
  db: KanbanDb;
  getIdParam(params: unknown, key: string): Id;
  publishBoardEvent: PublishBoardEvent;
  remoteAdapters: RemoteAdapterRegistry;
  schemas: BoardRemoteImportSchemas;
  serializeTicket(ticket: NonNullable<ReturnType<KanbanDb["getTicket"]>>): unknown;
};

type RemoteImportBody = {
  provider?: string;
  laneId?: number;
  instanceUrl?: string;
  projectKey?: string;
  issueKey?: string;
  url?: string;
  postBacklinkComment?: boolean;
  backlinkUrl?: string;
};

const remoteImportConflictSchema = {
  type: "object",
  required: ["error"],
  additionalProperties: false,
  properties: {
    error: { type: "string" },
    code: { type: "string" },
    details: {
      type: "object",
      required: ["ticketIds"],
      additionalProperties: false,
      properties: { ticketIds: { type: "array", items: { type: "integer", minimum: 1 } } },
    },
  },
} as const;

const concurrentAliasReads = 4;

export function registerBoardRemoteImportRoutes(
  app: FastifyInstance,
  ctx: RegisterBoardRemoteImportRoutesContext,
): void {
  const {
    db,
    getIdParam,
    publishBoardEvent,
    remoteAdapters,
    schemas,
    serializeTicket,
  } = ctx;

  app.post("/api/boards/:boardId/remote-import", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: schemas.ticketRemoteImportBodySchema,
      response: {
        201: schemas.ticketSchema,
        400: schemas.errorSchema,
        404: schemas.errorSchema,
        409: remoteImportConflictSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    const body = request.body as RemoteImportBody;
    if (!db.getBoard(boardId)) {
      return reply.code(404).send({ error: "board not found" });
    }
    if (!body?.provider || !body?.laneId) {
      return reply.code(400).send({ error: "provider and laneId are required" });
    }
    const backlinkUrl = normalizeBacklinkUrl(body.backlinkUrl);
    if (body.backlinkUrl && !backlinkUrl) {
      return reply.code(400).send({ error: "backlinkUrl must be an absolute http or https URL" });
    }
    const lane = db.getLane(Number(body.laneId));
    if (!lane || lane.boardId !== boardId) {
      return reply.code(400).send({ error: "lane does not belong to board" });
    }
    const adapter = remoteAdapters[body.provider];
    if (!adapter) {
      return reply.code(400).send({ error: "unsupported remote provider" });
    }
    let snapshot: RemoteIssueSnapshot;
    try {
      snapshot = await adapter.fetchIssue({
        provider: body.provider,
        instanceUrl: body.instanceUrl,
        projectKey: body.projectKey,
        issueKey: body.issueKey,
        url: body.url,
      });
    } catch (error) {
      return reply.code(400).send({ error: sanitizeRemoteIssueLookupError(error, "remote import failed") });
    }
    try {
      const { existingTicketId, generation } = await inspectRemoteImport(db, adapter, snapshot);
      if (existingTicketId != null) {
        return reply.code(409).send({ error: "remote issue already imported" });
      }
      const ticket = db.createTrackedTicketFromRemote({
        boardId,
        laneId: Number(body.laneId),
        title: snapshot.title,
        bodyMarkdown: snapshot.bodyMarkdown,
      }, {
        provider: snapshot.provider,
        instanceUrl: snapshot.instanceUrl,
        resourceType: snapshot.resourceType,
        projectKey: snapshot.projectKey,
        issueKey: snapshot.issueKey,
        canonicalIssueId: snapshot.canonicalIssueId,
        canonicalProjectId: snapshot.canonicalProjectId,
        displayRef: snapshot.displayRef,
        url: snapshot.url,
        title: snapshot.title,
        bodyMarkdown: snapshot.bodyMarkdown,
        state: snapshot.state,
        updatedAt: snapshot.updatedAt,
        lastSyncedAt: new Date().toISOString(),
      }, {
        action: "remote_imported",
        message: "Remote issue imported",
        details: {
          provider: snapshot.provider,
          displayRef: snapshot.displayRef,
          state: snapshot.state,
          remoteUpdatedAt: snapshot.updatedAt,
          backlinkRequested: Boolean(body.postBacklinkComment),
        },
      }, generation);
      const notificationBoards = new Set([boardId]);
      let ticketBoardId = ticket.boardId;
      try {
        if (body.postBacklinkComment) {
          const remote = db.getTicketRemoteLink(ticket.id);
          if (remote) {
            let accepted = false;
            try {
              await adapter.postComment(remote, buildRemoteImportBacklinkComment(ticket.ref, backlinkUrl ?? undefined));
              accepted = true;
            } catch {
              // A provider-call failure does not prove that no remote write occurred.
            }
            // A local history failure must not be classified as a provider failure.
            const activityBoardId = db.recordRemoteImportBacklinkActivity(ticket.id, {
              action: accepted ? "remote_backlink_posted" : "remote_backlink_failed",
              message: accepted ? "Remote backlink comment posted" : "Remote backlink comment failed",
              details: {
                provider: remote.provider,
                displayRef: remote.displayRef,
                hasBacklinkUrl: Boolean(backlinkUrl),
              },
            });
            notificationBoards.add(activityBoardId);
            ticketBoardId = activityBoardId;
          }
        }
      } finally {
        // The local import committed even if its subsequent backlink history failed.
        for (const affectedBoardId of notificationBoards) {
          publishBoardEvent(affectedBoardId, undefined, affectedBoardId === ticketBoardId ? [ticket.id] : undefined);
        }
      }
      return reply.code(201).send(serializeTicket(ticket));
    } catch (error) {
      if (isRemoteIdentityConflict(error)) {
        return reply.code(409).send({ error: error.message, code: error.code, details: error.details });
      }
      if (error instanceof RemoteIssueAlreadyLinkedError) {
        return reply.code(409).send({ error: "remote issue already imported" });
      }
      if (error instanceof OperationError) {
        return reply.code(400).send({ error: sanitizeRemoteIssueLookupError(error, "remote import failed") });
      }
      return sendOperationError(reply, error);
    }
  });

  app.post("/api/boards/:boardId/remote-import/preview", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: schemas.ticketRemoteImportBodySchema,
      response: {
        200: schemas.ticketRemoteImportPreviewResponseSchema,
        400: schemas.errorSchema,
        404: schemas.errorSchema,
        409: remoteImportConflictSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    const body = request.body as RemoteImportBody;
    if (!db.getBoard(boardId)) {
      return reply.code(404).send({ error: "board not found" });
    }
    if (!body?.provider || !body?.laneId) {
      return reply.code(400).send({ error: "provider and laneId are required" });
    }
    const lane = db.getLane(Number(body.laneId));
    if (!lane || lane.boardId !== boardId) {
      return reply.code(400).send({ error: "lane does not belong to board" });
    }
    const adapter = remoteAdapters[body.provider];
    if (!adapter) {
      return reply.code(400).send({ error: "unsupported remote provider" });
    }
    let snapshot: RemoteIssueSnapshot;
    try {
      snapshot = await adapter.fetchIssue({
        provider: body.provider,
        instanceUrl: body.instanceUrl,
        projectKey: body.projectKey,
        issueKey: body.issueKey,
        url: body.url,
      });
    } catch (error) {
      return reply.code(400).send({ error: sanitizeRemoteIssueLookupError(error, "remote import preview failed") });
    }
    try {
      const { existingTicketId } = await inspectRemoteImport(db, adapter, snapshot);
      return serializeRemoteImportPreview(db, snapshot, existingTicketId);
    } catch (error) {
      if (isRemoteIdentityConflict(error)) {
        return reply.code(409).send({ error: error.message, code: error.code, details: error.details });
      }
      return sendOperationError(reply, error);
    }
  });
}

function isRemoteIdentityConflict(error: unknown): error is OperationError {
  return error instanceof OperationError && error.statusCode === 409 && error.code?.startsWith("REMOTE_ISSUE_IDENTITY_") === true;
}

async function inspectRemoteImport(db: KanbanDb, adapter: RemoteIssueAdapter, snapshot: RemoteIssueSnapshot) {
  const destination = canonicalRemoteIssue(snapshot);
  if (!destination || snapshot.provider !== adapter.provider) {
    throw new OperationError("The provider did not verify the issue identity.", 409,
      "REMOTE_ISSUE_IDENTITY_UNVERIFIED", { ticketIds: [] });
  }
  const candidates = db.findRemoteImportCandidates(snapshot);
  const generation = remoteImportGeneration(candidates);
  const locator = JSON.stringify(remoteIssueLocator(snapshot));
  const observe = async (link: typeof candidates[number]) => {
    const known = canonicalRemoteIssue(link);
    if (known === destination) return "duplicate";
    if (JSON.stringify(remoteIssueLocator(link)) === locator) return known ? "unverified" : "duplicate";
    try {
      const proof = await verifyLinkedRemoteIssue(adapter, link);
      return proof.destination === destination ? "duplicate" : "distinct";
    } catch {
      return "unverified";
    }
  };
  const observations: string[] = [];
  for (let offset = 0; offset < candidates.length; offset += concurrentAliasReads) {
    observations.push(...await Promise.all(candidates.slice(offset, offset + concurrentAliasReads).map(observe)));
  }
  const latest = db.findRemoteImportCandidates(snapshot);
  if (remoteImportGeneration(latest) !== generation) {
    throw new OperationError("Remote issue links changed. Check the import again.", 409,
      "REMOTE_ISSUE_IDENTITY_CHANGED", { ticketIds: latest.map(link => link.ticketId) });
  }
  const duplicates = candidates.filter((_, index) => observations[index] === "duplicate");
  const unverified = candidates.filter((_, index) => observations[index] === "unverified");
  if (duplicates.length > 1) throw new OperationError("Several existing tickets link to this issue. Review the listed tickets.", 409,
    "REMOTE_ISSUE_IDENTITY_AMBIGUOUS", { ticketIds: duplicates.map(link => link.ticketId) });
  if (unverified.length) throw new OperationError("An existing link could refer to this issue. Check the listed tickets and provider access.", 409,
    "REMOTE_ISSUE_IDENTITY_UNVERIFIED", { ticketIds: unverified.map(link => link.ticketId) });
  return { generation, existingTicketId: duplicates[0]?.ticketId ?? null };
}

function serializeRemoteImportPreview(db: KanbanDb, snapshot: RemoteIssueSnapshot, existingTicketId: Id | null): unknown {
  const existingTicket = existingTicketId == null ? null : db.getTicket(existingTicketId);
  return {
    provider: snapshot.provider,
    instanceUrl: snapshot.instanceUrl,
    resourceType: snapshot.resourceType,
    projectKey: snapshot.projectKey,
    issueKey: snapshot.issueKey,
    displayRef: snapshot.displayRef,
    url: snapshot.url,
    title: snapshot.title,
    state: snapshot.state,
    remoteUpdatedAt: snapshot.updatedAt,
    duplicate: existingTicketId != null,
    existingTicketId,
    existingTicketRef: existingTicket?.ref ?? null,
  };
}

function buildRemoteImportBacklinkComment(ticketRef: string, backlinkUrl?: string): string {
  const trimmedUrl = backlinkUrl?.trim();
  if (trimmedUrl) {
    return `Imported into Kanbalone as ${ticketRef}: ${trimmedUrl}`;
  }
  return `Imported into Kanbalone as ${ticketRef}.`;
}

function normalizeBacklinkUrl(backlinkUrl?: string): string | null {
  const trimmed = backlinkUrl?.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}
