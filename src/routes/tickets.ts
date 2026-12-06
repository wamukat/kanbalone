import { registerChangeRequestLinkRoutes } from './change-request-links.js';
import { registerTicketArchiveRoutes } from "./ticket-archive.js";
import { ticketCreateInput, ticketUpdateInput, ticketSelectionFilters, rejectCompletionFlags, rejectCompletedQuery, rejectInvalidNewTagNames, rejectTicketGroupIdUpdate, type TicketSelectionQuery } from "./ticket-input.js";
import { groupErrorSchema, groupPreviewSchema } from "./schemas/group.js";
import { sendOperationError } from "../route-helpers.js";
import type { FastifyInstance } from "fastify";
import { publishTicketMutation } from "../board-event-hub.js";
import type { TicketMutationTarget } from "../types.js";

import { registerTicketActivityRoutes } from "./ticket-activity.js";
import { registerTicketBulkRoutes } from "./ticket-bulk.js";
import { registerTicketCollectionProjectionRoutes } from "./ticket-collection-projections.js";
import { registerTicketCommentRoutes } from "./ticket-comments.js";
import { registerTicketEventRoutes } from "./ticket-events.js";
import { registerTicketExternalReferenceRoutes } from "./ticket-external-references.js";
import { registerTicketRelationRoutes } from "./ticket-relations.js";
import { registerTicketReorderRoutes } from "./ticket-reorder.js";
import { registerTicketTagReasonRoutes } from "./ticket-tag-reasons.js";
import { registerTicketTaskRoutes } from "./ticket-tasks.js";
import { sanitizeRemoteRefreshError } from "../remote/errors.js";
import { verifyLinkedRemoteIssue } from "../remote/verify-issue.js";
import { remoteLinkGeneration } from "../db-modules/remote-tracking.js";
import { OperationError } from "../db-modules/operation-error.js";
import { parseIfMatch } from "../conditional-request.js";
import type {
  RegisterTicketRoutesContext,
  TicketMoveBody,
  TicketPositionBody,
  TicketTransitionBody,
} from "./ticket-route-context.js";

export function registerTicketRoutes(app: FastifyInstance, ctx: RegisterTicketRoutesContext): void {
  const {
    db,
    getIdParam,
    parseBooleanQuery,
    parseTicketMutationBody,
    publishBoardEvent,
    remoteAdapters,
    schemas,
    serializeTicket,
    serializeTicketSummaries,
  } = ctx;

  registerTicketCollectionProjectionRoutes(app, ctx);
  registerTicketArchiveRoutes(app, ctx);

  app.get("/api/boards/:boardId/tickets", {
    preValidation: rejectCompletedQuery,
    schema: {
      params: schemas.idParamsSchema("boardId"),
      querystring: schemas.ticketListQuerySchema,
      response: {
        200: schemas.ticketsResponseSchema,
        400: schemas.errorSchema,
        409: schemas.errorSchema,
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    if (!db.getBoard(boardId)) {
      return reply.code(404).send({ error: "board not found" });
    }
    const query = request.query as TicketSelectionQuery & {
      limit?: number;
      cursor?: string;
      include_blocker_references?: "true" | "false";
      order?: "id_asc" | "position_asc" | "completed_desc";
      priority?: string;
      parent?: string;
      resolved?: string;
      archived?: string;
      detached?: string;
      q?: string;
      groupId?: number;
      ungrouped?: string;
      includeArchived?: string;
    };
    const selectionFilters = ticketSelectionFilters(query);
    if (query.parent !== undefined && query.parent !== "none" && !Number.isSafeInteger(Number(query.parent))) {
      return reply.code(400).send({ error: "parent must be a safe positive integer or none" });
    }
    if (query.groupId !== undefined && query.ungrouped === "true") {
      return reply.code(400).send({ error: "groupId and ungrouped cannot be combined" });
    }
    if (query.groupId !== undefined) {
      const group = db.getGroup(Number(query.groupId));
      if (!group || group.boardId !== boardId) return reply.code(404).send({ error: "Group not found in this board" });
    }
    const resolvedFilter = parseBooleanQuery(query.resolved);
    const priorities = query.priority === undefined ? undefined : [...new Set(query.priority.split(",").map(Number))].sort((a, b) => a - b);
    const filters = {
      priorities: priorities?.length === 4 ? undefined : priorities,
      groupId: query.ungrouped === "true" ? null : query.groupId === undefined ? undefined : Number(query.groupId),
      ...selectionFilters,
      parentTicketId: query.parent === "none" ? null : query.parent === undefined ? undefined : Number(query.parent),
      resolved: resolvedFilter,
      archived:
        query.archived === "true" ? true : query.archived === "false" ? false : undefined,
      includeArchived: query.archived === "all" || (query.archived === undefined && query.includeArchived === "true"),
      detached: query.detached === "true",
      q: query.q?.trim() || undefined,
    };
    const result = db.listTicketPage(boardId, filters, {
      limit: query.limit,
      cursor: query.cursor,
      order: query.order,
      includeBlockerReferences: query.include_blocker_references === "true",
    });
    if (result.page) reply.header("X-Kanbalone-Ticket-Revision", String(result.revision));
    return { tickets: serializeTicketSummaries(result.tickets), ...(result.page ? { page: result.page } : {}) };
  });

  app.post("/api/boards/:boardId/tickets", {
    preValidation: [rejectCompletionFlags, rejectInvalidNewTagNames],
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: schemas.ticketCreateBodySchema,
      response: {
        428: groupErrorSchema,
        201: {
          type: "object",
          additionalProperties: true,
        },
        400: groupErrorSchema,
        409: groupErrorSchema,
        404: groupErrorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    const body = parseTicketMutationBody(request.body);
    try {
      if (!db.getBoard(boardId)) {
        return reply.code(404).send({ error: "board not found" });
      }
      if (!body?.laneId || !body?.title?.trim()) {
        return reply.code(400).send({ error: "laneId and title are required" });
      }
      const affected: TicketMutationTarget[] = [];
      const ticket = db.createTicket(ticketCreateInput(boardId, body), affected);
      affected.push({ boardId, ticketId: ticket.id });
      publishTicketMutation(publishBoardEvent, [boardId], affected);
      return reply.code(201).header("ETag", ticket.etag!).send(serializeTicket(ticket));
    } catch (error) {
      return sendOperationError(reply, error);
    }
  });

  app.post("/api/boards/:boardId/tickets/preview", { preValidation: [rejectCompletionFlags, rejectInvalidNewTagNames], schema: {
    params: schemas.idParamsSchema("boardId"), body: schemas.ticketCreateBodySchema,
    response: { 200: groupPreviewSchema, 400: groupErrorSchema, 404: groupErrorSchema, 409: groupErrorSchema, 428: groupErrorSchema, 500: schemas.errorSchema },
  } }, async (request, reply) => {
    try {
      const boardId = getIdParam(request.params, "boardId");
      if (!db.getBoard(boardId)) return reply.code(404).send({ error: "board not found" });
      const body = parseTicketMutationBody(request.body);
      if (!body.title?.trim()) return reply.code(400).send({ error: "Title is required" });
      return db.previewTicketCreate(ticketCreateInput(boardId, body));
    } catch (error) { return sendOperationError(reply, error); }
  });
  app.post("/api/tickets/:ticketId/change-preview", { preValidation: [rejectCompletionFlags, rejectInvalidNewTagNames, rejectTicketGroupIdUpdate], schema: {
    params: schemas.idParamsSchema("ticketId"), body: schemas.ticketUpdateBodySchema,
    response: { 200: groupPreviewSchema, 400: groupErrorSchema, 404: groupErrorSchema, 409: groupErrorSchema, 428: groupErrorSchema, 500: schemas.errorSchema },
  } }, async (request, reply) => {
    try { return db.previewTicketChange(getIdParam(request.params, "ticketId"), ticketUpdateInput(parseTicketMutationBody(request.body))); }
    catch (error) { return sendOperationError(reply, error); }
  });

  app.get("/api/tickets/:ticketId", {
    schema: {
      params: schemas.idParamsSchema("ticketId"),
      response: {
        200: schemas.ticketSchema,
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const ticket = db.getTicket(getIdParam(request.params, "ticketId"));
    if (!ticket) {
      return reply.code(404).send({ error: "ticket not found" });
    }
    return reply.header("ETag", ticket.etag!).send(serializeTicket(ticket));
  });

  app.post("/api/tickets/:ticketId/remote-refresh", {
    schema: {
      params: schemas.idParamsSchema("ticketId"),
      response: {
        200: schemas.ticketSchema,
        400: schemas.errorSchema,
        409: schemas.errorSchema,
        404: schemas.errorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const ticketId = getIdParam(request.params, "ticketId");
    try {
      const ticket = db.getTicket(ticketId);
      if (!ticket) {
        return reply.code(404).send({ error: "ticket not found" });
      }
      const remote = db.getTicketRemoteLink(ticketId);
      if (!remote) {
        return reply.code(400).send({ error: "ticket is not linked to a remote issue" });
      }
      const adapter = remoteAdapters[remote.provider];
      if (!adapter) {
        return reply.code(400).send({ error: "unsupported remote provider" });
      }
      let snapshot;
      try {
        snapshot = (await verifyLinkedRemoteIssue(adapter, remote)).snapshot;
      } catch (error) {
        const identityMismatch = error instanceof OperationError && error.code === "REMOTE_ISSUE_IDENTITY_UNVERIFIED";
        const message = identityMismatch ? "remote refresh returned a different issue" : sanitizeRemoteRefreshError(error);
        db.recordRemoteRefreshFailure(ticketId, {
          action: "remote_refresh_failed",
          message: "Remote issue refresh failed",
          details: {
            provider: remote.provider,
            displayRef: remote.displayRef,
            error: message,
          },
        }, remoteLinkGeneration(remote));
        const providerConflict = !identityMismatch && error !== null && typeof error === "object" &&
          "statusCode" in error && error.statusCode === 409;
        return reply.code(providerConflict ? 409 : 400).send({ error: message });
      }

      const updated = db.refreshTrackedTicketFromRemote(ticketId, {
        ticketId,
        provider: remote.provider,
        instanceUrl: remote.instanceUrl,
        resourceType: remote.resourceType,
        projectKey: remote.projectKey,
        issueKey: remote.issueKey,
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
        action: "remote_refreshed",
        message: "Remote issue refreshed",
        details: {
          provider: snapshot.provider,
          displayRef: snapshot.displayRef,
          state: snapshot.state,
          remoteUpdatedAt: snapshot.updatedAt,
        },
      }, remoteLinkGeneration(remote));
      publishBoardEvent(updated.boardId, undefined, [updated.id]);
      return serializeTicket(updated);
    } catch (error) {
      if (error instanceof OperationError && error.code === "TICKET_NOT_FOUND") {
        return reply.code(404).send({ error: "ticket not found" });
      }
      if (error instanceof OperationError && error.code === "REMOTE_ISSUE_IDENTITY_CHANGED") {
        return reply.code(409).send({ error: error.message });
      }
      return sendOperationError(reply, error);
    }
  });

  app.patch("/api/tickets/:ticketId", {
    preValidation: [rejectCompletionFlags, rejectInvalidNewTagNames, rejectTicketGroupIdUpdate],
    schema: {
      params: schemas.idParamsSchema("ticketId"),
      body: schemas.ticketUpdateBodySchema,
      response: {
        412: groupErrorSchema,
        428: groupErrorSchema,
        200: {
          type: "object",
          additionalProperties: true,
        },
        400: groupErrorSchema,
        409: groupErrorSchema,
        404: groupErrorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const body = parseTicketMutationBody(request.body);
    try {
      const affected: TicketMutationTarget[] = [];
      const ticket = db.updateTicket(getIdParam(request.params, "ticketId"), ticketUpdateInput(body), affected, parseIfMatch(request.headers["if-match"]));
      affected.push({ boardId: ticket.boardId, ticketId: ticket.id });
      publishTicketMutation(publishBoardEvent, [ticket.boardId], affected);
      return reply.header("ETag", ticket.etag!).send(serializeTicket(ticket));
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.patch("/api/tickets/:ticketId/transition", {
    preValidation: rejectCompletionFlags,
    schema: {
      params: schemas.idParamsSchema("ticketId"),
      body: schemas.ticketTransitionBodySchema,
      response: {
        200: {
          type: "object",
          additionalProperties: true,
        },
        400: schemas.errorSchema,
        409: schemas.errorSchema,
        412: schemas.errorSchema,
        404: schemas.errorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const body = request.body as TicketTransitionBody;
    const laneName = body?.laneName?.trim();
    if (!laneName) {
      return reply.code(400).send({ error: "lanename is required" });
    }
    try {
      const ticket = db.transitionTicket(
        getIdParam(request.params, "ticketId"),
        laneName,
        parseIfMatch(request.headers["if-match"]),
      );
      publishBoardEvent(ticket.boardId, undefined, [ticket.id]);
      return reply.header("ETag", ticket.etag!).send(serializeTicket(ticket));
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.patch("/api/tickets/:ticketId/position", {
    schema: {
      params: schemas.idParamsSchema("ticketId"),
      body: schemas.ticketPositionBodySchema,
      response: {
        200: {
          type: "object",
          additionalProperties: true,
        },
        400: schemas.errorSchema,
        409: schemas.errorSchema,
        404: schemas.errorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const body = request.body as TicketPositionBody;
    if (!body?.laneId) {
      return reply.code(400).send({ error: "laneId is required" });
    }
    try {
      const ticket = db.positionTicket(
        getIdParam(request.params, "ticketId"),
        {
          laneId: body.laneId,
          position: body.position,
          beforeTicketId: body.beforeTicketId,
          afterTicketId: body.afterTicketId,
          expectedSourceLaneId: body.expectedSourceLaneId,
          expectedSourcePosition: body.expectedSourcePosition,
          expectedAnchorOrder: body.expectedAnchorOrder,
        },
      );
      publishBoardEvent(ticket.boardId, undefined, [ticket.id]);
      return serializeTicket(ticket);
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.post("/api/tickets/:ticketId/move", {
    schema: {
      params: schemas.idParamsSchema("ticketId"),
      body: schemas.ticketMoveBodySchema,
      response: {
        200: schemas.ticketSchema,
        400: schemas.errorSchema,
        409: schemas.errorSchema,
        404: schemas.errorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const ticketId = getIdParam(request.params, "ticketId");
    const body = request.body as TicketMoveBody;
    try {
      const current = db.getTicket(ticketId);
      if (!current) {
        return reply.code(404).send({ error: "ticket not found" });
      }
      const affected: TicketMutationTarget[] = [];
      const ticket = db.moveTicket(ticketId, {
        boardId: Number(body.boardId),
        laneId: Number(body.laneId),
      }, affected);
      affected.push({ boardId: ticket.boardId, ticketId });
      publishTicketMutation(publishBoardEvent, [current.boardId, ticket.boardId], affected);
      return serializeTicket(ticket);
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.delete("/api/tickets/:ticketId", {
    schema: {
      params: schemas.idParamsSchema("ticketId"),
      response: {
        204: { type: "null" },
        400: schemas.errorSchema,
        404: schemas.errorSchema,
        412: schemas.errorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const ticketId = getIdParam(request.params, "ticketId");
    try {
      const affected: TicketMutationTarget[] = [];
      const boardId = db.deleteTicket(ticketId, affected, parseIfMatch(request.headers["if-match"]));
      publishTicketMutation(publishBoardEvent, [boardId], affected);
      return reply.code(204).send();
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  registerTicketBulkRoutes(app, ctx);
  registerTicketCommentRoutes(app, ctx);
  registerTicketEventRoutes(app, ctx);
  registerTicketActivityRoutes(app, ctx);
  registerTicketTaskRoutes(app, ctx);
  registerTicketRelationRoutes(app, ctx);
  registerTicketReorderRoutes(app, ctx);
  registerTicketTagReasonRoutes(app, ctx);
  registerTicketExternalReferenceRoutes(app, ctx);
  registerChangeRequestLinkRoutes(app, ctx);
}
