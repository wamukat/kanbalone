import type { ServerResponse } from "node:http";

import type { FastifyInstance } from "fastify";

import type { PublishBoardEvent } from "../board-event-hub.js";
import type { KanbanDb } from "../db.js";
import { OperationError } from "../db-modules/operation-error.js";
import { PortableImportError } from "../db-modules/portable-import-error.js";
import { ImageValidationError } from "../image-format.js";
import { UpdaterValidationError } from "../operation-updater.js";
import { getBodyNumberArray, getBodyRecord, getBodyString, sendOperationError } from "../route-helpers.js";
import { registerBoardRemoteImportRoutes } from "./board-remote-import-routes.js";
import type { RemoteAdapterRegistry } from "../remote/adapters.js";
import type { BoardDetailView, Id } from "../types.js";
import type { RouteJsonSchema } from "./route-schema.js";

const portableImportInputCodes = new Set([
  "INVALID_EXPORT_FORMAT", "INVALID_GROUP_NAME", "INVALID_GROUP_DESCRIPTION", "GROUP_NAME_EXISTS", "TAG_NAME_EXISTS",
]);

type BoardRoutesSchemas = {
  boardCreateBodySchema: RouteJsonSchema;
  boardRenameBodySchema: RouteJsonSchema;
  boardShellResponseSchema: RouteJsonSchema;
  boardViewSchema: RouteJsonSchema;
  boardsResponseSchema: RouteJsonSchema;
  errorSchema: RouteJsonSchema;
  idParamsSchema(key: string): RouteJsonSchema;
  reorderBoardsBodySchema: RouteJsonSchema;
  ticketRemoteImportBodySchema: RouteJsonSchema;
  ticketRemoteImportPreviewResponseSchema: RouteJsonSchema;
  ticketSchema: RouteJsonSchema;
};

type RegisterBoardRoutesContext = {
  addBoardEventClient(boardId: Id, response: ServerResponse, additions: boolean): void;
  db: KanbanDb;
  getIdParam(params: unknown, key: string): Id;
  publishBoardEvent: PublishBoardEvent;
  publishGlobalBoardUpdate(): void;
  removeBoardEventClient(boardId: Id, response: ServerResponse): void;
  remoteAdapters: RemoteAdapterRegistry;
  sanitizeStringArray(values: unknown): string[] | undefined;
  schemas: BoardRoutesSchemas;
  serializeBoardDetail(detail: BoardDetailView): unknown;
  serializeTicket(ticket: NonNullable<ReturnType<KanbanDb["getTicket"]>>): unknown;
};

export function registerBoardRoutes(app: FastifyInstance, ctx: RegisterBoardRoutesContext): void {
  const {
    addBoardEventClient,
    db,
    getIdParam,
    publishBoardEvent,
    publishGlobalBoardUpdate,
    removeBoardEventClient,
    remoteAdapters,
    sanitizeStringArray,
    schemas,
    serializeBoardDetail,
    serializeTicket,
  } = ctx;

  app.get("/api/boards", {
    schema: {
      response: {
        200: schemas.boardsResponseSchema,
      },
    },
  }, async () => ({ boards: db.listBoards() }));

  app.get<{ Querystring: { additions?: string } }>("/api/boards/:boardId/events", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      response: {
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    if (!db.getBoard(boardId)) {
      return reply.code(404).send({ error: "board not found" });
    }

    reply.raw.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    });
    reply.raw.write(": connected\n\n");
    addBoardEventClient(boardId, reply.raw, request.query.additions === "true");

    const heartbeat = setInterval(() => {
      if (!reply.raw.destroyed && !reply.raw.writableEnded) {
        reply.raw.write(": ping\n\n");
      }
    }, 15000);

    const cleanup = () => {
      clearInterval(heartbeat);
      removeBoardEventClient(boardId, reply.raw);
    };

    request.raw.on("close", cleanup);
    request.raw.on("end", cleanup);
    reply.hijack();
  });

  app.post("/api/boards", {
    schema: {
      body: schemas.boardCreateBodySchema,
      response: {
        201: {
          type: "object",
          additionalProperties: true,
        },
        400: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const name = getBodyString(request.body, "name");
    if (!name) {
      return reply.code(400).send({ error: "name is required" });
    }
    const language = getBodyString(request.body, "defaultLaneLanguage");
    const board = db.createBoard({
      name, laneNames: sanitizeStringArray(getBodyRecord(request.body).laneNames),
      defaultLaneLanguage: language === "ja" || language === "en" ? language : undefined,
    });
    publishBoardEvent(board.board.id, "board_created");
    return reply.code(201).send(serializeBoardDetail(board));
  });

  app.get("/api/boards/:boardId", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      response: {
        200: schemas.boardShellResponseSchema,
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    try {
      return db.getBoardShell(getIdParam(request.params, "boardId"));
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.patch("/api/boards/:boardId", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      body: schemas.boardRenameBodySchema,
      response: {
        200: schemas.boardViewSchema,
        400: schemas.errorSchema,
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const name = getBodyString(request.body, "name");
    if (!name) {
      return reply.code(400).send({ error: "name is required" });
    }
    try {
      const board = db.updateBoard(getIdParam(request.params, "boardId"), name);
      publishBoardEvent(board.id);
      return board;
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.delete("/api/boards/:boardId", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      response: {
        204: { type: "null" },
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    try {
      db.deleteBoard(boardId);
      publishBoardEvent(boardId, "board_deleted");
      return reply.code(204).send();
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.post("/api/boards/reorder", {
    schema: {
      body: schemas.reorderBoardsBodySchema,
      response: {
        200: schemas.boardsResponseSchema,
        400: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardIds = getBodyNumberArray(request.body, "boardIds");
    if (!boardIds) {
      return reply.code(400).send({ error: "boardIds is required" });
    }
    try {
      const boards = db.reorderBoards(boardIds);
      publishGlobalBoardUpdate();
      return { boards };
    } catch (error) {
      return sendOperationError(reply, error);
    }
  });

  app.get("/api/boards/:boardId/export", {
    schema: {
      params: schemas.idParamsSchema("boardId"),
      response: {
        200: {
          type: "object",
          additionalProperties: true,
        },
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const boardId = getIdParam(request.params, "boardId");
    if (!db.getBoard(boardId)) return reply.code(404).send({ error: "board not found" });
    return db.exportBoard(boardId);
  });

  app.post("/api/boards/import", async (request, reply) => {
    try {
      const board = db.importBoard(request.body);
      publishBoardEvent(board.board.id, "board_imported");
      return reply.code(201).send(serializeBoardDetail(board));
    } catch (error) {
      if (error instanceof PortableImportError || error instanceof UpdaterValidationError) {
        return reply.code(400).send({ error: error.message });
      }
      if (error instanceof OperationError && error.code !== undefined && portableImportInputCodes.has(error.code)) {
        return reply.code(400).send({ error: error.message });
      }
      if (error instanceof ImageValidationError) return reply.code(error.statusCode).send({ error: error.message });
      reply.log.error({ err: error }, "Board import failed");
      return reply.code(500).send({ error: "internal server error" });
    }
  });

  registerBoardRemoteImportRoutes(app, {
    db,
    getIdParam,
    publishBoardEvent,
    remoteAdapters,
    schemas,
    serializeTicket,
  });
}
