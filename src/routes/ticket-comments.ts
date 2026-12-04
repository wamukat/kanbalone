import type { FastifyInstance } from "fastify";
import { createHash } from "node:crypto";
import { commentRepresentation, parseCommentIfMatch, requireCommentMatch } from "../comment-conditional.js";
import { remoteCommentState, type VerifiedRemoteTarget } from "../db-modules/remote-tracking.js";
import type { RemoteCommentOutcome } from "../db-modules/remote-workflows.js";

import type { RegisterTicketRoutesContext } from "./ticket-route-context.js";
import { getRemoteErrorMessage, sanitizeRemoteCommentPushError } from "../remote/errors.js";
import { verifyLinkedRemoteIssue } from "../remote/verify-issue.js";
import { getBodyRecord, getBodyString, sendOperationError } from "../route-helpers.js";

const retryTokenPattern = "^[a-f0-9]{64}$";
const retryTokenFormat = new RegExp(retryTokenPattern);
const outcomeUnknown = "REMOTE_COMMENT_OUTCOME_UNKNOWN";
const pushUnresolved = "REMOTE_COMMENT_PUSH_UNRESOLVED";
const pushConflict = "REMOTE_COMMENT_PUSH_CONFLICT";
const remoteIdInUse = "REMOTE_COMMENT_ID_IN_USE";
const reconciliationStale = "REMOTE_COMMENT_RECONCILIATION_STALE";
const identityUnverified = "REMOTE_ISSUE_IDENTITY_UNVERIFIED";
const identityUnverifiedMessage = "Could not verify the linked issue. Check its current destination and provider access.";
const remoteCommentIdSchema = { type: "string", maxLength: 32, pattern: "^[1-9][0-9]*$" } as const;
const providerTimestamp = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function normalizeRemoteCreationTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = providerTimestamp.exec(value);
  if (!match || match[0] !== value) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1]
    || hour > 23 || minute > 59 || second > 59) return null;
  const instant = Date.parse(value);
  if (!Number.isFinite(instant)) return null;
  const normalized = new Date(instant).toISOString();
  return normalized.length === 24 ? normalized : null;
}

export function registerTicketCommentRoutes(app: FastifyInstance, ctx: RegisterTicketRoutesContext): void {
  const { db, getIdParam, publishBoardEvent, remoteAdapters, schemas } = ctx;
  const activePushes = new Set<number>();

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
      const comments = db.listComments(getIdParam(request.params, "ticketId"), query);
      return { comments: comments.map(comment => ({ ...comment, etag: commentRepresentation(comment).etag })) };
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
        publishBoardEvent(ticket.boardId, undefined, [comment.ticketId]);
      }
      return reply.code(201).header("Location", `/api/comments/${comment.id}`).header("ETag", commentRepresentation(comment).etag).send(comment);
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
        publishBoardEvent(ticket.boardId, undefined, [comment.ticketId]);
      }
      return reply.header("ETag", commentRepresentation(comment).etag).send(comment);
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
            code: { type: "string", enum: [outcomeUnknown, pushUnresolved, pushConflict, remoteIdInUse, identityUnverified] },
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
    const context = db.getRemoteCommentContext(commentId);
    let proof: VerifiedRemoteTarget | undefined;
    if (context?.remote && Object.hasOwn(remoteAdapters, context.remote.provider) &&
        ((context.sync.status === "local_only" && retryToken === undefined) ||
         (context.sync.status === "push_failed" && retryToken !== undefined))) {
      try {
        const { snapshot, destination } = await verifyLinkedRemoteIssue(remoteAdapters[context.remote.provider], context.remote);
        proof = { canonicalIssueId: snapshot.canonicalIssueId, canonicalProjectId: snapshot.canonicalProjectId,
          destination, expectedState: remoteCommentState(context) };
      } catch {
        return reply.code(409).send({ error: identityUnverifiedMessage, code: identityUnverified });
      }
    }
    let push;
    try {
      push = db.startCommentRemotePush(commentId, retryToken, provider => Object.hasOwn(remoteAdapters, provider), { proof });
    } catch (error) {
      return sendOperationError(reply, error);
    }
    switch (push.status) {
      case "missing":
        return reply.code(404).send({ error: "comment not found" });
      case "unlinked":
        return reply.code(400).send({ error: "ticket is not linked to a remote issue" });
      case "unsupported-provider":
        return reply.code(400).send({ error: "unsupported remote provider" });
      case "unverified":
        return reply.code(409).send({ error: identityUnverifiedMessage, code: identityUnverified });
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
    const { claim } = push;
    activePushes.add(commentId);
    try {
      let outcome: RemoteCommentOutcome;
      try {
        const result = await remoteAdapters[claim.remote.provider].postComment(claim.remote, claim.bodyMarkdown);
        outcome = "remoteCommentId" in result ? { status: "pushed", result } : result;
      } catch (error) {
        outcome = { status: "failed", message: sanitizeRemoteCommentPushError(getRemoteErrorMessage(error)) };
      }
      const final = db.finishCommentRemotePush(claim, outcome);
      if (final.status === "missing") return reply.code(404).send({ error: "comment not found" });
      publishBoardEvent(final.boardId, undefined, "affectedTicketId" in final && final.affectedTicketId ? [final.affectedTicketId] : undefined);
      if (final.status === "pushed") return db.getComment(commentId);
      if (final.status === "accepted") {
        return reply.code(409).send({ error: "The provider accepted the send without a verified comment association. Check the remote issue and reconcile the existing comment.", code: pushUnresolved });
      }
      if (final.status === "collision") {
        return reply.code(409).send({ error: "This remote comment is already associated with another comment.", code: remoteIdInUse });
      }
      if (final.status === "conflict") {
        return reply.code(409).send({ error: "The original send finished after the local state changed. Review the comment and its activity.", code: pushConflict });
      }
      return reply.code(400).send({ error: outcome.status === "failed" ? outcome.message : "remote comment push failed" });
    } catch (error) {
      // A local failure after provider success must leave the claim unresolved.
      return sendOperationError(reply, error);
    } finally {
      activePushes.delete(commentId);
    }
  });

  app.post("/api/comments/:commentId/reconcile-remote", {
    schema: {
      params: schemas.idParamsSchema("commentId"),
      body: {
        type: "object", additionalProperties: false, required: ["remoteCommentId"],
        properties: { remoteCommentId: remoteCommentIdSchema, confirmationToken: { type: "string", pattern: retryTokenPattern } },
      },
      response: {
        200: { oneOf: [
          {
            type: "object", additionalProperties: false,
            required: ["status", "remoteCommentId", "destination", "remoteCreatedAt", "confirmationToken"],
            properties: {
              status: { const: "preview" }, remoteCommentId: remoteCommentIdSchema,
              destination: { type: "string" }, remoteCreatedAt: { type: "string", format: "date-time" },
              confirmationToken: { type: "string", pattern: retryTokenPattern },
            },
          },
          {
            type: "object", additionalProperties: false, required: ["status", "comment"],
            properties: { status: { const: "applied" }, comment: schemas.commentViewSchema },
          },
        ] },
        400: schemas.errorSchema, 404: schemas.errorSchema, 409: schemas.errorSchema, 500: schemas.errorSchema,
      },
    },
  }, async (request, reply) => {
    const commentId = getIdParam(request.params, "commentId");
    const { remoteCommentId, confirmationToken } = request.body as { remoteCommentId: string; confirmationToken?: string };
    try {
      if (activePushes.has(commentId)) {
        return reply.code(409).send({ error: "A send is still running in this server. Wait for it to finish before checking the remote comment.", code: "REMOTE_COMMENT_PUSH_BUSY" });
      }
      const context = db.getRemoteCommentContext(commentId);
      if (!context) return reply.code(404).send({ error: "comment not found" });
      if (context.sync.status !== "pushing" || !context.remote) {
        return reply.code(409).send({ error: "The comment is no longer eligible for reconciliation.", code: reconciliationStale });
      }
      const adapter = Object.hasOwn(remoteAdapters, context.remote.provider) ? remoteAdapters[context.remote.provider] : undefined;
      if (!adapter?.fetchComment) {
        return reply.code(400).send({ error: "The remote provider cannot verify an existing comment.", code: "REMOTE_COMMENT_LOOKUP_UNSUPPORTED" });
      }
      let identity;
      try {
        identity = await verifyLinkedRemoteIssue(adapter, context.remote);
      } catch {
        return reply.code(409).send({ error: identityUnverifiedMessage, code: identityUnverified });
      }
      if (context.canonicalDestination && context.canonicalDestination !== identity.destination) {
        return reply.code(409).send({ error: identityUnverifiedMessage, code: identityUnverified });
      }
      const { canonicalIssueId, canonicalProjectId } = identity.snapshot;
      let candidate;
      try {
        candidate = await adapter.fetchComment({ ...context.remote, canonicalIssueId, canonicalProjectId }, remoteCommentId);
      } catch {
        return reply.code(400).send({ error: "Could not read the remote comment. Check the ID, remote issue and configured credential.", code: "REMOTE_COMMENT_LOOKUP_FAILED" });
      }
      const remoteCreatedAt = normalizeRemoteCreationTime(candidate?.createdAt);
      if (candidate?.remoteCommentId !== remoteCommentId || candidate.bodyMarkdown !== context.bodyMarkdown || !remoteCreatedAt
        || (candidate.updatedAt != null && typeof candidate.updatedAt !== "string")) {
        return reply.code(409).send({ error: "The remote comment ID, destination, body or creation time could not be verified.", code: "REMOTE_COMMENT_NOT_VERIFIED" });
      }
      const state = remoteCommentState(context);
      const token = createHash("sha256").update(JSON.stringify([
        "reconcile-remote-comment", state, identity.destination, canonicalProjectId,
        candidate.remoteCommentId, candidate.bodyMarkdown, remoteCreatedAt, candidate.updatedAt ?? null,
      ])).digest("hex");
      if (confirmationToken === undefined) {
        const latest = db.getRemoteCommentContext(commentId);
        if (!latest || remoteCommentState(latest) !== state) {
          return reply.code(409).send({ error: "The local comment changed. Check it again.", code: reconciliationStale });
        }
        return { status: "preview", remoteCommentId, destination: `${context.remote.instanceUrl} · ${context.remote.displayRef}`,
          remoteCreatedAt, confirmationToken: token };
      }
      if (confirmationToken !== token) {
        return reply.code(409).send({ error: "The remote or local comment changed. Check it again.", code: reconciliationStale });
      }
      const { boardId, comment } = db.reconcileRemoteComment(commentId, {
        expectedState: state, destination: identity.destination, canonicalIssueId, canonicalProjectId,
      }, { remoteCommentId, pushedAt: remoteCreatedAt });
      publishBoardEvent(boardId, undefined, [comment.ticketId]);
      return { status: "applied", comment };
    } catch (error) {
      return sendOperationError(reply, error);
    }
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
      publishBoardEvent(deleted.boardId, undefined, [deleted.ticketId]);
      return reply.code(204).send();
    } catch (error) {
      return sendOperationError(reply, error, true);
    }
  });
}
