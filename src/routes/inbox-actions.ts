import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";

import { publishTicketMutation, type BoardEventHub } from "../board-event-hub.js";
import {
  executeInboxAction, getInboxActions, saveInboxActions, undoInboxAction, type InboxAction, type InboxActionInput,
} from "../db-modules/inbox-actions.js";
import { getBodyRecord, sendOperationError } from "../route-helpers.js";

const boardPath = "/api/boards/:boardId/inbox-actions";
const ticketPath = "/api/tickets/:ticketId/inbox-actions";
const id = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const version = { ...id, minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 };
const key = { type: "string", pattern: "^[A-Za-z0-9._:-]{1,128}$" };
const text = { type: "string", maxLength: 32768 };
const tagIds = { type: "array", uniqueItems: true, maxItems: 100, items: id };
const actionProperties = {
  id: key,
  name: { type: "string", minLength: 1, maxLength: 200 },
  commentMarkdown: text,
  laneId: { anyOf: [id, { type: "null" }] },
  removeTagIds: tagIds,
  requiresSupplement: { type: "boolean" },
};
const boardParams = { type: "object", required: ["boardId"], properties: { boardId: id } };
const ticketParams = { type: "object", required: ["ticketId"], properties: { ticketId: id } };

export function registerInboxActionRoutes(app: FastifyInstance, sqlite: Database.Database, events: BoardEventHub): void {
  app.get<{ Params: { boardId: number } }>(boardPath, { schema: { params: boardParams } }, async (request, reply) => {
    try {
      return reply.header("Cache-Control", "no-store").send(getInboxActions(sqlite, request.params.boardId));
    } catch (error) { return sendOperationError(reply, error); }
  });

  app.put<{ Params: { boardId: number }; Body: { expectedVersion: number; actions: InboxAction[] } }>(boardPath, { schema: {
    params: boardParams,
    body: {
      type: "object", required: ["expectedVersion", "actions"], additionalProperties: false,
      properties: {
        expectedVersion: version,
        actions: {
          type: "array", maxItems: 100,
          items: { type: "object", required: Object.keys(actionProperties), additionalProperties: false, properties: actionProperties },
        },
      },
    },
  } }, async (request, reply) => {
    const { boardId } = request.params;
    try {
      const settings = saveInboxActions(sqlite, boardId, request.body.expectedVersion, request.body.actions);
      events.publishGlobalBoardUpdate(boardId);
      return settings;
    } catch (error) { return sendOperationError(reply, error); }
  });

  app.post<{ Params: { ticketId: number }; Body: InboxActionInput }>(ticketPath, { schema: {
    params: ticketParams,
    body: {
      type: "object", required: ["requestId", "expectedActionToken"], additionalProperties: false,
      properties: {
        requestId: key, expectedActionToken: { type: "string", pattern: "^[0-9]{1,16}:[0-9]{1,16}$" },
        actionId: key, expectedActionsVersion: version, supplement: text, commentMarkdown: text, laneId: id, removeTagIds: tagIds,
      },
    },
  } }, async (request, reply) => {
    const { ticketId } = request.params;
    try {
      const { result, affected } = executeInboxAction(sqlite, ticketId, request.body, new Date().toISOString());
      if (affected.length) publishTicketMutation(events.publish, [result.boardId], affected);
      return result;
    } catch (error) { return sendOperationError(reply, error); }
  });

  app.post<{ Params: { ticketId: number; requestId: string } }>(`${ticketPath}/:requestId/undo`, {
    schema: { params: { type: "object", required: ["ticketId", "requestId"], properties: { ticketId: id, requestId: key } } },
  }, async (request, reply) => {
    const { ticketId, requestId } = request.params;
    const body = request.body;
    if (body !== undefined && (body !== getBodyRecord(body) || Object.keys(body).length > 0)) {
      return reply.code(400).send({ error: "Undo accepts an optional empty object" });
    }
    try {
      const { result, boardId, affected } = undoInboxAction(sqlite, ticketId, requestId, new Date().toISOString());
      if (affected.length) publishTicketMutation(events.publish, [boardId], affected);
      return result;
    } catch (error) { return sendOperationError(reply, error); }
  });
}
