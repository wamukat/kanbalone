import type { FastifyInstance } from "fastify";
import { parseIfMatch, requireVersionCondition } from "../conditional-request.js";
import type { CompletionLaneExpectation } from "../db-modules/lane-completion.js";

import { LaneNotEmptyError } from "../db-modules/board.js";
import type { KanbanDb } from "../db.js";
import { getBodyBoolean, getBodyNumberArray, getBodyString, sendOperationError } from "../route-helpers.js";
import type { Id } from "../types.js";
import type { RouteJsonSchema } from "./route-schema.js";
import { laneViewSchema } from "./schemas/lane.js";
import { archiveDeletionQuerySchema } from "./schemas/common.js";

const completionLaneSettingsSchema = {
  type: "object", required: ["laneIds", "lanes"], additionalProperties: false,
  properties: {
    laneIds: { type: "array", items: { type: "integer", minimum: 1 } },
    lanes: { type: "array", items: {
      ...laneViewSchema, required: [...laneViewSchema.required, "ticketCount", "liveTicketCount"],
      properties: { ...laneViewSchema.properties, ticketCount: { type: "integer", minimum: 0 },
        liveTicketCount: { type: "integer", minimum: 0 } },
    } },
  },
} as const;

const laneTicketCountsSchema = {
  type: "object",
  required: ["ticketCount", "archivedTicketCount"],
  additionalProperties: false,
  properties: {
    ticketCount: { type: "integer", minimum: 0 },
    archivedTicketCount: { type: "integer", minimum: 0 },
  },
} as const;

type LaneRoutesSchemas = {
  errorSchema: RouteJsonSchema;
  idParamsSchema(key: string): RouteJsonSchema;
  laneBodySchema: RouteJsonSchema;
  laneViewSchema: RouteJsonSchema;
  lanesResponseSchema: RouteJsonSchema;
  reorderLanesBodySchema: RouteJsonSchema;
};

type RegisterLaneRoutesContext = {
  db: KanbanDb;
  getIdParam(params: unknown, key: string): Id;
  publishBoardEvent(boardId: Id, event?: string): void;
  schemas: LaneRoutesSchemas;
};

export function registerLaneRoutes(app: FastifyInstance, ctx: RegisterLaneRoutesContext): void {
  const { db, getIdParam, publishBoardEvent, schemas } = ctx;

  app.get("/api/boards/:boardId/lanes", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      response: {
        200: schemas.lanesResponseSchema,
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    if (!db.getBoard(boardId)) {
      return reply.code(404).send({ error: "board not found" });
    }
    return { lanes: db.listLanes(boardId) };
  });

  app.post("/api/boards/:boardId/lanes", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: schemas.laneBodySchema,
      response: {
        201: schemas.laneViewSchema,
        400: schemas.errorSchema,
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    const name = getBodyString(request.body, "name");
    if (!db.getBoard(boardId)) {
      return reply.code(404).send({ error: "board not found" });
    }
    if (!name) {
      return reply.code(400).send({ error: "name is required" });
    }
    try {
      const lane = db.createLane({ boardId, name, isCompletionLane: getBodyBoolean(request.body, "isCompletionLane"),
        isProgressExcludedLane: getBodyBoolean(request.body, "isProgressExcludedLane") });
      publishBoardEvent(boardId);
      return reply.code(201).send(lane);
    } catch (error) {
      return sendOperationError(reply, error);
    }
  });

  for (const setting of ["completion", "progress-excluded"] as const) {
  const settingsPath = `/api/boards/:boardId/${setting}-lanes`;
  app.get(settingsPath, { schema: {
    params: schemas.idParamsSchema("boardId"),
    response: { 200: completionLaneSettingsSchema, 404: schemas.errorSchema },
  } }, async (request, reply) => {
    try {
      const { etag, ...settings } = db.getCompletionLaneSettings(getIdParam(request.params, "boardId"), setting);
      return reply.header("ETag", etag).send(settings);
    } catch (error) { return sendOperationError(reply, error); }
  });

  app.put<{ Body: { laneIds: number[]; expectedLanes?: CompletionLaneExpectation[] } }>(settingsPath, {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: {
        type: "object", required: ["laneIds"], additionalProperties: false,
        properties: {
          laneIds: { type: "array", uniqueItems: true, items: { type: "integer", minimum: 1 } },
          ...(setting === "completion" ? { expectedLanes: { type: "array", items: {
            type: "object", required: ["id", "isCompletionLane", "ticketCount"], additionalProperties: false,
            properties: { id: { type: "integer", minimum: 1 }, isCompletionLane: { type: "boolean" },
              isProgressExcludedLane: { type: "boolean" }, ticketCount: { type: "integer", minimum: 0 } },
          } } } : {}),
        },
      },
      response: { 200: completionLaneSettingsSchema, 400: schemas.errorSchema, 404: schemas.errorSchema, 409: schemas.errorSchema, 412: schemas.errorSchema, 428: schemas.errorSchema },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    try {
      const { etag, ...settings } = db.replaceCompletionLaneSettings(boardId, request.body.laneIds, request.body.expectedLanes, parseIfMatch(request.headers["if-match"]), setting);
      publishBoardEvent(boardId);
      return reply.header("ETag", etag).send(settings);
    } catch (error) {
      return sendOperationError(reply, error);
    }
  });
  }

  app.patch("/api/lanes/:laneId", {
    schema: {
      params: schemas.idParamsSchema("laneId"),
      body: schemas.laneBodySchema,
      response: {
        200: schemas.laneViewSchema,
        400: schemas.errorSchema,
        404: schemas.errorSchema,
        409: schemas.errorSchema,
        412: schemas.errorSchema,
        428: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const name = getBodyString(request.body, "name");
    const isCompletionLane = getBodyBoolean(request.body, "isCompletionLane");
    const isProgressExcludedLane = getBodyBoolean(request.body, "isProgressExcludedLane");
    try {
      const ifMatch = parseIfMatch(request.headers["if-match"]);
      if (isCompletionLane !== undefined || isProgressExcludedLane !== undefined) requireVersionCondition(ifMatch);
      const lane = db.updateLane(getIdParam(request.params, "laneId"), { name, isCompletionLane, isProgressExcludedLane },
        ifMatch);
      publishBoardEvent(lane.boardId);
      return lane;
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.get("/api/lanes/:laneId/ticket-counts", {
    schema: {
      params: schemas.idParamsSchema("laneId"),
      response: { 200: laneTicketCountsSchema, 404: schemas.errorSchema },
    },
  }, async (request, reply) => {
    const counts = db.getLaneTicketCounts(getIdParam(request.params, "laneId"));
    if (!counts) return reply.code(404).send({ error: "lane not found" });
    return counts;
  });

  app.delete<{ Querystring: { expectedArchivedTicketCount?: number } }>("/api/lanes/:laneId", {
    schema: {
      params: schemas.idParamsSchema("laneId"),
      querystring: archiveDeletionQuerySchema,
      response: {
        204: { type: "null" },
        404: schemas.errorSchema,
        409: {
          type: "object", required: ["error", "details"], additionalProperties: false,
          properties: { error: { type: "string" }, code: { type: "string" }, details: laneTicketCountsSchema },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const boardId = db.deleteLane(getIdParam(request.params, "laneId"), request.query.expectedArchivedTicketCount);
      publishBoardEvent(boardId);
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof LaneNotEmptyError) {
        return reply.code(409).send({ error: "lane is not empty", details: error.counts });
      }
      return sendOperationError(reply, error, true);
    }
  });

  app.post("/api/boards/:boardId/lanes/reorder", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: schemas.reorderLanesBodySchema,
      response: {
        200: schemas.lanesResponseSchema,
        400: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    const laneIds = getBodyNumberArray(request.body, "laneIds");
    if (!laneIds) {
      return reply.code(400).send({ error: "laneIds is required" });
    }
    try {
      const lanes = db.reorderLanes(boardId, laneIds);
      publishBoardEvent(boardId);
      return { lanes };
    } catch (error) {
      return sendOperationError(reply, error);
    }
  });
}
