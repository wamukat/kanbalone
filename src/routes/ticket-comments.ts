import type { FastifyInstance } from "fastify";
import { commentRepresentation, parseCommentIfMatch, requireCommentMatch } from "../comment-conditional.js";

import type { RegisterTicketRoutesContext } from "./ticket-route-context.js";
import { getRemoteErrorMessage, sanitizeRemoteCommentPushError } from "../remote/errors.js";
import { getBodyRecord, getBodyString, sendOperationError } from "../route-helpers.js";

const retryTokenPattern = "^[a-f0-9]{64}$";
const retryTokenFormat = new RegExp(retryTokenPattern);
const outcomeUnknown = "REMOTE_COMMENT_OUTCOME_UNKNOWN";
const pushUnresolved = "REMOTE_COMMENT_PUSH_UNRESOLVED";

export function registerTicketCommentRoutes(app: FastifyInstance, ctx: RegisterTicketRoutesContext): void {
  const { db, getIdParam, publishBoardEvent, remoteAdapters, schemas } = ctx;

  app.get("/api/tickets/:ticketId/comments", {
    schema: {
      params: schemas.idParamsSchema("ticketId"),
      querystring: {
        type: "object",
        additionalProperties: false,
        properties: {
          limit: { type: "integer", minimum: 1, maximum: 100 },
          order: { type: "string", enum: ["asc", "desc"] },
        },
      },
      response: {
        200: schemas.commentsResponseSchema,
        400: schemas.errorSchema,
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const query = request.query as { limit?: number; order?: "asc" | "desc" };
      return { comments: db.listComments(getIdParam(request.params, "ticketId"), query) };
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.post("/api/tickets/:ticketId/comments", {
    schema: {
      params: schemas.idParamsSchema("ticketId"),
      body: schemas.ticketCommentBodySchema,
      response: {
        201: schemas.commentViewSchema,
        400: schemas.errorSchema,
        404: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const bodyMarkdown = getBodyString(request.body, "bodyMarkdown");
    if (!bodyMarkdown) {
      return reply.code(400).send({ error: "bodyMarkdown is required" });
    }
    try {
      const comment = db.addComment({
        ticketId: getIdParam(request.params, "ticketId"),
        bodyMarkdown,
      });
      const ticket = db.getTicket(comment.ticketId);
      if (ticket) {
        publishBoardEvent(ticket.boardId);
      }
      return reply.code(201).header("Location", `/api/comments/${comment.id}`).send(comment);
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.get("/api/comments/:commentId", {
    schema: {
      params: schemas.idParamsSchema("commentId"),
      response: { 200: schemas.commentViewSchema, 400: schemas.errorSchema, 404: schemas.errorSchema, 412: schemas.errorSchema },
    },
  }, async (request, reply) => {
    try {
      const expectedETags = parseCommentIfMatch(request.headers["if-match"]);
      const comment = db.getComment(getIdParam(request.params, "commentId"));
      if (!comment) return reply.code(404).send({ error: "comment not found" });
      const { body, etag } = commentRepresentation(comment);
      requireCommentMatch(expectedETags, etag);
      return reply.type("application/json").header("Cache-Control", "no-store, no-transform").header("ETag", etag).send(body);
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.patch("/api/comments/:commentId", {
    schema: {
      params: schemas.idParamsSchema("commentId"),
      body: schemas.ticketCommentUpdateBodySchema,
      response: {
        200: schemas.commentViewSchema,
        400: schemas.errorSchema,
        404: schemas.errorSchema,
        412: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const bodyMarkdown = getBodyString(request.body, "bodyMarkdown");
    if (!bodyMarkdown) {
      return reply.code(400).send({ error: "bodymarkdown is required" });
    }
    try {
      const comment = db.updateComment({
        commentId: getIdParam(request.params, "commentId"),
        bodyMarkdown,
        expectedETags: parseCommentIfMatch(request.headers["if-match"]),
      });
      const ticket = db.getTicket(comment.ticketId);
      if (ticket) {
        publishBoardEvent(ticket.boardId);
      }
      return comment;
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });

  app.post("/api/comments/:commentId/push-remote", {
    schema: {
      params: schemas.idParamsSchema("commentId"),
      response: {
        200: schemas.commentViewSchema,
        400: schemas.errorSchema,
        404: schemas.errorSchema,
        409: {
          type: "object",
          required: ["error", "code"],
          additionalProperties: false,
          properties: {
            error: { type: "string" },
            code: { type: "string", enum: [outcomeUnknown, pushUnresolved] },
            details: {
              type: "object",
              required: ["retryToken"],
              additionalProperties: false,
              properties: { retryToken: { type: "string", pattern: retryTokenPattern } },
            },
          },
        },
      },
    },
  }, async (request, reply) => {
    // Optional body: preserve the body-less first-send API and validate without coercion.
    const body = request.body;
    const input = getBodyRecord(body);
    if ((body !== undefined && body !== input) || Object.keys(input).some(key => key !== "retryToken")) {
      return reply.code(400).send({ error: "expected an optional object containing retryToken" });
    }
    const { retryToken } = input;
    if (retryToken !== undefined && (typeof retryToken !== "string" || !retryTokenFormat.test(retryToken))) {
      return reply.code(400).send({ error: "retryToken must contain 64 lowercase hexadecimal characters" });
    }
    const commentId = getIdParam(request.params, "commentId");
    const push = db.startCommentRemotePush(commentId, retryToken, provider => Object.hasOwn(remoteAdapters, provider));
    switch (push.status) {
      case "missing":
        return reply.code(404).send({ error: "comment not found" });
      case "unlinked":
        return reply.code(400).send({ error: "ticket is not linked to a remote issue" });
      case "unsupported-provider":
        return reply.code(400).send({ error: "unsupported remote provider" });
      case "already-pushed":
        return reply.code(400).send({ error: "comment already pushed to remote" });
      case "unexpected-token":
        return reply.code(400).send({ error: "retryToken is only accepted after an uncertain send" });
      case "confirmation-required":
        return reply.code(409).send({
          error: "The previous send may have succeeded. Check the remote issue before explicitly retrying; a retry can create a duplicate.",
          code: outcomeUnknown,
          details: { retryToken: push.retryToken },
        });
      case "unresolved":
        return reply.code(409).send({
          error: "Comment push is in progress or its outcome is unresolved. Check the remote issue and do not resend.",
          code: pushUnresolved,
        });
    }
    const { ticketId, remote, bodyMarkdown } = push;
    const currentBoardId = () => db.getTicket(ticketId)?.boardId ?? push.boardId;
    let result;
    try {
      result = await remoteAdapters[remote.provider].postComment(remote, bodyMarkdown);
    } catch (error) {
      const message = sanitizeRemoteCommentPushError(getRemoteErrorMessage(error));
      const boardId = currentBoardId();
      const failedSync = db.upsertCommentRemoteSync({
        commentId,
        status: "push_failed",
        lastError: message,
      }, {
        boardId,
        ticketId,
        action: "remote_comment_push_failed",
        message: "Remote comment push failed",
        details: { provider: remote.provider, displayRef: remote.displayRef, commentId, error: message },
      });
      publishBoardEvent(boardId);
      return reply.code(400).send({ error: failedSync.lastError ?? "remote comment push failed" });
    }
    // A local persistence failure after remote success must retain pushing. It is
    // not evidence of a failed remote send and must never enable a blind retry.
    const boardId = currentBoardId();
    db.upsertCommentRemoteSync({
      commentId,
      status: "pushed",
      remoteCommentId: result.remoteCommentId,
      pushedAt: result.pushedAt,
      lastError: null,
    }, {
      boardId,
      ticketId,
      action: "remote_comment_pushed",
      message: "Remote comment pushed",
      details: {
        provider: remote.provider,
        displayRef: remote.displayRef,
        commentId,
        remoteCommentId: result.remoteCommentId,
        pushedAt: result.pushedAt,
      },
    });
    publishBoardEvent(boardId);
    return db.getComment(commentId);
  });

  app.delete("/api/comments/:commentId", {
    schema: {
      params: schemas.idParamsSchema("commentId"),
      response: {
        204: { type: "null" },
        400: schemas.errorSchema,
        404: schemas.errorSchema,
        412: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const deleted = db.deleteComment(getIdParam(request.params, "commentId"), parseCommentIfMatch(request.headers["if-match"]));
      publishBoardEvent(deleted.boardId);
      return reply.code(204).send();
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });
}
