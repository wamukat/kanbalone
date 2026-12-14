import type Database from "better-sqlite3";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { BoardEventHub } from "../board-event-hub.js";
import { parseIfMatch } from "../conditional-request.js";
import { sendOperationError } from "../route-helpers.js";
import { getCustomViewCatalog, getCustomViewText, queryCustomView } from "../db-modules/custom-view-query.js";
import {
  createCustomView, customViewETag, customViewSorts, deleteCustomView, getCustomView, listCustomViews, updateCustomView, type CustomViewDefinition,
} from "../db-modules/custom-views.js";

const base = "/api/custom-views";
const id = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const ids = { type: "array", items: id, uniqueItems: true };
const definitionProperties = {
  name: { type: "string", minLength: 1, maxLength: 200 },
  scope: { type: "string", enum: ["all", "selected"] },
  boardIds: ids,
  rules: {
    type: "array",
    items: {
      type: "object", additionalProperties: false, required: ["boardId", "mode", "tagIds"],
      properties: {
        boardId: id, mode: { type: "string", enum: ["all", "tags"] }, tagIds: ids,
        laneMode: { type: "string", enum: ["all", "selected"] }, laneIds: ids,
      },
    },
  },
  completion: { type: "string", enum: ["open", "done", "all"] },
  sort: { type: "string", enum: customViewSorts },
  presentation: { type: "string", enum: ["classic", "inbox"] },
  showBody: { type: "boolean" },
  showLatestComment: { type: "boolean" },
};

const definitionSchema = {
  type: "object", additionalProperties: false,
  required: Object.keys(definitionProperties).filter(key => key !== "sort" && key !== "presentation"), properties: definitionProperties,
};

const params = {
  type: "object", additionalProperties: false, required: ["viewId"], properties: { viewId: id },
};

function normalizeDefinition(definition: CustomViewDefinition): CustomViewDefinition | null {
  const { scope, boardIds, rules, completion, sort, presentation, showBody, showLatestComment } = definition;
  const name = definition.name.trim();
  if (!name || rules.some(({ mode, tagIds, laneMode, laneIds }) =>
    (mode === "all" && tagIds.length > 0) || ((laneMode === undefined) !== (laneIds === undefined))
    || (laneMode === "all" && laneIds?.length))
    || new Set(rules.map(rule => rule.boardId)).size !== rules.length) return null;
  return { name, scope, boardIds, rules, completion, sort, presentation, showBody, showLatestComment };
}

function writeError(reply: FastifyReply, problem: "missing" | "conflict" | "invalid_reference") {
  switch (problem) {
    case "missing": return reply.code(404).send({ error: "custom view not found" });
    case "conflict": return reply.code(409).send({ code: "version_conflict", error: "custom view changed; reload before saving or deleting" });
    case "invalid_reference": return reply.code(400).send({ code: "invalid_reference", error: "new board references must exist, and new tag and lane references must belong to their configured board" });
  }
}

function invalidDefinition(reply: FastifyReply) {
  return reply.code(400).send({ error: "provide a name and one valid rule per configured board. Supply both laneMode and laneIds when setting a lane rule" });
}

export function registerCustomViewRoutes(app: FastifyInstance, sqlite: Database.Database, events: BoardEventHub): void {
  const withETag = <View extends { id: number; version: number }>(view: View) => ({ ...view, etag: customViewETag(view) });
  const sendView = (reply: FastifyReply, view: NonNullable<ReturnType<typeof getCustomView>>) => {
    return reply.header("ETag", customViewETag(view)).send(view);
  };
  app.get(base, async () => ({ views: listCustomViews(sqlite).map(withETag) }));

  app.get(`${base}/catalog`, async () => getCustomViewCatalog(sqlite));

  app.get(`${base}/events`, async (_request, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    });
    reply.raw.write(": connected\n\n");
    events.addCustomViewClient(reply.raw);
    const heartbeat = setInterval(() => {
      if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.write(": ping\n\n");
    }, 15000);
    reply.raw.once("close", () => clearInterval(heartbeat));
  });

  app.get<{ Params: { viewId: number } }>(`${base}/:viewId`, { schema: { params } }, async (request, reply) => {
    const view = getCustomView(sqlite, request.params.viewId);
    return view ? sendView(reply, view) : writeError(reply, "missing");
  });

  app.post<{ Body: CustomViewDefinition }>(base, { schema: { body: definitionSchema } }, async (request, reply) => {
    const definition = normalizeDefinition(request.body);
    if (!definition) return invalidDefinition(reply);
    const view = createCustomView(sqlite, definition);
    if (typeof view === "string") return writeError(reply, view);
    events.publishCustomViews();
    return sendView(reply.code(201), view);
  });

  app.put<{ Params: { viewId: number }; Body: CustomViewDefinition & { expectedVersion?: number } }>(`${base}/:viewId`, {
    schema: {
      params,
      body: {
        ...definitionSchema,
        properties: { ...definitionProperties, expectedVersion: id },
      },
    },
  }, async (request, reply) => {
    const definition = normalizeDefinition(request.body);
    if (!definition) return invalidDefinition(reply);
    try {
      const view = updateCustomView(sqlite, request.params.viewId, request.body.expectedVersion, definition, parseIfMatch(request.headers["if-match"]));
      if (typeof view === "string") return writeError(reply, view);
      events.publishCustomViews();
      return sendView(reply, view);
    } catch (error) { return sendOperationError(reply, error); }
  });

  app.delete<{ Params: { viewId: number }; Querystring: { expectedVersion?: number } }>(`${base}/:viewId`, {
    schema: {
      params,
      querystring: { type: "object", additionalProperties: false, properties: { expectedVersion: id } },
    },
  }, async (request, reply) => {
    try {
      const deleted = deleteCustomView(sqlite, request.params.viewId, request.query.expectedVersion, parseIfMatch(request.headers["if-match"]));
      if (typeof deleted === "string") return writeError(reply, deleted);
      events.publishCustomViews();
      return reply.code(204).send();
    } catch (error) { return sendOperationError(reply, error); }
  });

  app.post<{ Body: { definition: CustomViewDefinition; limit?: number; cursor?: string; trackedTicketIds?: number[]; includeActionToken?: boolean } }>(`${base}/query`, {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["definition"],
        properties: {
          definition: definitionSchema, limit: { type: "integer", minimum: 1, maximum: 100 }, cursor: { type: "string", minLength: 1, maxLength: 4096 },
          trackedTicketIds: { ...ids, maxItems: 1000 },
          includeActionToken: { type: "boolean" },
        },
      },
    },
  }, async (request, reply) => {
    const definition = normalizeDefinition(request.body.definition);
    if (!definition) return invalidDefinition(reply);
    const { limit = 50, cursor, trackedTicketIds, includeActionToken } = request.body;
    const result = queryCustomView(sqlite, definition, { limit, cursor, trackedTicketIds, includeActionToken });
    if (result === "invalid_cursor") return reply.code(400).send({ code: result, error: "invalid custom view cursor" });
    if (result === "stale_cursor") return reply.code(409).send({ code: result, error: "custom view cursor is stale; restart pagination" });
    return result;
  });

  app.get<{ Params: { ticketId: number }; Querystring: { field: "body" | "comment"; commentId?: number } }>(`${base}/tickets/:ticketId/text`, {
    schema: {
      params: { type: "object", additionalProperties: false, required: ["ticketId"], properties: { ticketId: id } },
      querystring: {
        type: "object", additionalProperties: false, required: ["field"],
        properties: { field: { type: "string", enum: ["body", "comment"] }, commentId: id },
      },
    },
  }, async (request, reply) => {
    const { field, commentId } = request.query;
    if ((field === "comment") !== (commentId !== undefined)) {
      return reply.code(400).send({ error: "commentId is required only when field is comment" });
    }
    return getCustomViewText(sqlite, request.params.ticketId, commentId) ?? reply.code(404).send({ error: "ticket text not found" });
  });
}
