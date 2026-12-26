import { rejectCompletionFlags } from "./ticket-input.js";
import type { FastifyInstance } from "fastify";
import { publishTicketMutation } from "../board-event-hub.js";
import type { TicketMutationTarget } from "../types.js";
import type { RestoreOptions } from "../db-modules/ticket-archive.js";
import type { BulkSetTicketPriorityInput } from "../db-modules/ticket-mutations.js";

import type { RegisterTicketRoutesContext } from "./ticket-route-context.js";
import { getBodyBoolean, getBodyNumber, getBodyNumberArray, getBodyString, sendOperationError } from "../route-helpers.js";

export function registerTicketBulkRoutes(app: FastifyInstance, ctx: RegisterTicketRoutesContext): void {
  const { db, getIdParam, publishBoardEvent, schemas, serializeTicketSummaries } = ctx;

  app.post<{ Body: Omit<BulkSetTicketPriorityInput, "boardId"> }>("/api/boards/:boardId/tickets/bulk-priority", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: schemas.bulkSetTicketPriorityBodySchema,
      response: {
        200: schemas.bulkSetTicketPriorityResponseSchema,
        400: schemas.errorSchema,
        404: schemas.errorSchema,
        409: schemas.errorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    try {
      const { tickets, changedTicketIds } = db.bulkSetTicketPriority({ ...request.body, boardId });
      if (changedTicketIds.length) publishBoardEvent(boardId, undefined, changedTicketIds);
      return { tickets: serializeTicketSummaries(tickets), changedTicketIds };
    } catch (error) {
      return sendOperationError(reply, error);
    }
  });

  app.post("/api/boards/:boardId/tickets/bulk-transition", {
    preValidation: rejectCompletionFlags,
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: schemas.bulkTransitionTicketsBodySchema,
      response: {
        200: schemas.ticketsResponseSchema,
        400: schemas.errorSchema,
        409: schemas.errorSchema,
        404: schemas.errorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    const ticketIds = getBodyNumberArray(request.body, "ticketIds");
    const laneName = getBodyString(request.body, "laneName");
    try {
      if (!db.getBoard(boardId)) {
        return reply.code(404).send({ error: "board not found" });
      }
      if (!ticketIds || ticketIds.length === 0) {
        return reply.code(400).send({ error: "ticketids is required" });
      }
      if (!laneName) {
        return reply.code(400).send({ error: "lanename is required" });
      }
      const tickets = db.bulkTransitionTickets({
        boardId,
        ticketIds,
        laneName,
      });
      publishBoardEvent(boardId, undefined, tickets.map(({ id }) => id));
      return { tickets: serializeTicketSummaries(tickets) };
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.post("/api/boards/:boardId/tickets/bulk-archive", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: schemas.bulkArchiveTicketsBodySchema,
      response: {
        200: schemas.ticketsResponseSchema,
        400: schemas.errorSchema,
        409: schemas.errorSchema,
        404: schemas.errorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    const ticketIds = getBodyNumberArray(request.body, "ticketIds");
    try {
      if (!db.getBoard(boardId)) {
        return reply.code(404).send({ error: "board not found" });
      }
      if (!ticketIds || ticketIds.length === 0) {
        return reply.code(400).send({ error: "ticketids is required" });
      }
      const affected: TicketMutationTarget[] = [];
      const tickets = db.bulkArchiveTickets({
        boardId,
        ticketIds,
        isArchived: Boolean(getBodyBoolean(request.body, "isArchived")),
        restore: (request.body as { restore?: RestoreOptions }).restore,
      }, affected);
      publishTicketMutation(publishBoardEvent, [boardId], affected);
      return { tickets: serializeTicketSummaries(tickets) };
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.post("/api/boards/:boardId/tickets/bulk-move", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: schemas.bulkMoveTicketsBodySchema,
      response: {
        200: schemas.ticketsResponseSchema,
        400: schemas.errorSchema,
        409: schemas.errorSchema,
        404: schemas.errorSchema,
        500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const sourceBoardId = getIdParam(request.params, "boardId");
    const ticketIds = getBodyNumberArray(request.body, "ticketIds");
    const targetBoardId = getBodyNumber(request.body, "boardId");
    const laneId = getBodyNumber(request.body, "laneId");
    try {
      if (!db.getBoard(sourceBoardId)) {
        return reply.code(404).send({ error: "board not found" });
      }
      if (!ticketIds || ticketIds.length === 0) {
        return reply.code(400).send({ error: "ticketids is required" });
      }
      if (!targetBoardId || !laneId) {
        return reply.code(400).send({ error: "boardid and laneid are required" });
      }
      const affected: TicketMutationTarget[] = [];
      const tickets = db.bulkMoveTickets({
        sourceBoardId,
        ticketIds,
        boardId: targetBoardId,
        laneId,
      }, affected);
      for (const ticket of tickets) affected.push({ boardId: targetBoardId, ticketId: ticket.id });
      publishTicketMutation(publishBoardEvent, [sourceBoardId, targetBoardId], affected);
      return { tickets: serializeTicketSummaries(tickets) };
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });
}
