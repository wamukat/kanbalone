import { ticketSchema } from "./schemas/ticket.js";
import { checkIfMatch, parseIfMatch, requireVersionCondition } from "../conditional-request.js";
import { OperationError } from "../db-modules/operation-error.js";
import { sendOperationError } from "../route-helpers.js";
import type { FastifyInstance } from "fastify";
import type { RegisterTicketRoutesContext } from "./ticket-route-context.js";
import type { RestoreOptions } from "../db-modules/ticket-archive.js";
import type { TicketMutationTarget } from "../types.js";
import { restoreOptionsSchema } from "./schemas/ticket-archive.js";
import { publishTicketMutation } from "../board-event-hub.js";

export function registerTicketArchiveRoutes(app: FastifyInstance, ctx: RegisterTicketRoutesContext): void {
  const { db, schemas, getIdParam, serializeTicket, publishBoardEvent } = ctx;
  app.patch("/api/tickets/:ticketId/archive", { schema: {
    params: schemas.idParamsSchema("ticketId"),
    body: { type: "object", additionalProperties: false,
      required: ["isArchived"],
      properties: {
        isArchived: { type: "boolean" },
        expectedArchiveVersion: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        expectedBoardId: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
        restore: restoreOptionsSchema,
      },
    },
    response: { 200: { ...ticketSchema, properties: { ...ticketSchema.properties, previousEditToken: { type: "string" }, previousETag: { type: "string" } } }, 400: schemas.errorSchema, 404: schemas.errorSchema, 409: schemas.errorSchema, 412: schemas.errorSchema, 428: schemas.errorSchema },
  } }, async (request, reply) => {
    const ticketId = getIdParam(request.params, "ticketId");
    const body = request.body as { isArchived: boolean; expectedArchiveVersion?: number; expectedBoardId?: number; restore?: RestoreOptions };
    try {
      const ifMatch = parseIfMatch(request.headers["if-match"]);
      const legacy = body.expectedBoardId !== undefined || body.expectedArchiveVersion !== undefined;
      if (legacy && (body.expectedBoardId === undefined || body.expectedArchiveVersion === undefined)) {
        throw new OperationError("Provide both expectedArchiveVersion and expectedBoardId", 400);
      }
      if (!legacy) requireVersionCondition(ifMatch);
      const affected: TicketMutationTarget[] = [];
      const { ticket, previousEditToken, previousETag, changed } = db.sqlite.transaction(() => {
        const current = db.getTicket(ticketId);
        if (!current) throw new OperationError("ticket not found", 404);
        checkIfMatch(ifMatch, current.etag!);
        const changed = current.isArchived !== body.isArchived;
        if (legacy && (current.boardId !== body.expectedBoardId || current.archiveVersion !== body.expectedArchiveVersion || !changed)) {
          throw new OperationError("ticket archive state changed", 409);
        }
        if (body.restore !== undefined && (!changed || body.isArchived)) {
          throw new OperationError("Restore options require an archived ticket and isArchived=false", 409, "STALE_RESTORE_CONTEXT");
        }
        const ticket = changed ? db.updateTicket(ticketId, { isArchived: body.isArchived, restore: body.restore }, affected) : current;
        return { ticket, previousEditToken: current.editToken, previousETag: current.etag, changed };
      }).immediate();
      if (changed) publishTicketMutation(publishBoardEvent, [ticket.boardId], affected);
      return reply.header("ETag", ticket.etag!).send({ ...(serializeTicket(ticket) as Record<string, unknown>), previousEditToken, previousETag });
    } catch (error) {
      return sendOperationError(reply, error);
    }
  });
}
