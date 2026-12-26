import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";

import { activityKinds, listActivityFeed, type ActivityKind, type ActivityPosition } from "../db-modules/activity-log.js";
import { requireValidUpdater } from "../operation-updater.js";
import { errorSchema, positiveIntegerSchema } from "./schemas/common.js";
import { activityLogViewSchema, activityTextHtmlSchema } from "./schemas/ticket-activity.js";

const cursorPattern = "^[A-Za-z0-9_-]+$";
const defaultLimit = 50;
const maxLimit = 100;

function readCursor(value: string): ActivityPosition | null {
  try {
    const position: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!Array.isArray(position) || position.length !== 2) return null;
    const [createdAt, id] = position;
    if (typeof createdAt !== "string" || !createdAt.length || createdAt.length > 128 ||
        typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

function writeCursor(position: ActivityPosition): string {
  return Buffer.from(JSON.stringify([position.createdAt, position.id]), "utf8").toString("base64url");
}

const activityBoundary = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } as const;
type ActivityQuery = {
  boardId?: number; updater?: string; kind?: ActivityKind; cursor?: string; limit?: number; includeHtml?: boolean;
  snapshot?: boolean; afterId?: number; throughId?: number;
};

export function registerActivityRoutes(app: FastifyInstance, sqlite: Database.Database): void {
  app.get<{ Querystring: ActivityQuery }>("/api/activity", {
    schema: {
      querystring: {
        type: "object",
        additionalProperties: false,
        properties: {
          boardId: { ...positiveIntegerSchema, maximum: Number.MAX_SAFE_INTEGER },
          updater: { type: "string", minLength: 1, maxLength: 80 },
          kind: { type: "string", enum: activityKinds },
          cursor: { type: "string", maxLength: 768, pattern: cursorPattern },
          limit: { ...positiveIntegerSchema, maximum: maxLimit, default: defaultLimit },
          includeHtml: { type: "boolean" },
          snapshot: { type: "boolean" },
          afterId: activityBoundary,
          throughId: activityBoundary,
        },
      },
      response: {
        200: {
          type: "object",
          additionalProperties: false,
          required: ["activity", "updaters", "nextCursor"],
          properties: {
            activity: {
              type: "array",
              items: {
                ...activityLogViewSchema,
                required: [...activityLogViewSchema.required, "ticketTitle", "boardName"],
                properties: {
                  ...activityLogViewSchema.properties,
                  ticketTitle: { type: ["string", "null"] },
                  boardName: { type: "string" },
                  textHtml: activityTextHtmlSchema,
                },
              },
            },
            updaters: { type: "array", items: { type: "string" } },
            nextCursor: { type: ["string", "null"] },
            activityThrough: activityBoundary,
            nextAfterId: { anyOf: [positiveIntegerSchema, { type: "null" }] },
          },
        },
        400: errorSchema,
        500: errorSchema,
      },
    },
  }, async (request, reply) => {
    const { boardId, updater, kind, cursor, limit = defaultLimit, includeHtml, afterId, throughId } = request.query;
    const position = cursor === undefined ? undefined : readCursor(cursor);
    if (position === null) return reply.code(400).send({ error: "Invalid activity cursor" });
    if (afterId !== undefined && (position !== undefined || (throughId !== undefined && throughId < afterId))) {
      return reply.code(400).send({ error: "afterId cannot be combined with cursor or a smaller throughId" });
    }
    if (updater !== undefined) requireValidUpdater(updater);
    const { activity, updaters, next, nextAfterId, activityThrough } = listActivityFeed(sqlite, {
      boardId, updater, kind, cursor: position, limit, includeHtml, afterId, throughId,
    });
    reply.header("Cache-Control", "no-store");
    const page = { activity, updaters, nextCursor: next ? writeCursor(next) : null };
    return request.query.snapshot || afterId !== undefined || throughId !== undefined
      ? { ...page, nextAfterId, activityThrough } : page;
  });
}
