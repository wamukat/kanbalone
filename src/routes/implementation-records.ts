import type { FastifyInstance } from "fastify";
import type { PublishBoardEvent } from "../board-event-hub.js";
import type { KanbanDb } from "../db.js";
import {
  createImplementationRecord, deleteImplementationRecord, getImplementationRecord,
  getImplementationRecordPatch, implementationRecordETag, listImplementationRecords,
} from "../db-modules/implementation-records.js";
import { readImplementationComment, readImplementationPatch } from "../db-modules/implementation-patch.js";
import { OperationError } from "../db-modules/operation-error.js";
import { getIdParam, sendOperationError } from "../route-helpers.js";
import { commentViewSchema } from "./schemas/ticket-comment.js";

const collection = "/api/tickets/:ticketId/implementation-records";
const item = "/api/implementation-records/:recordId";
const wireByteLimit = 8 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const oid = { type: ["string", "null"], pattern: "^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$" };
const label = { type: ["string", "null"] };
const id = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const metadata = {
  repository: { ...label, maxLength: 250 },
  commitOid: oid,
  baseOid: oid,
  summary: { ...label, maxLength: 500 },
};
const recordProperties = {
  id, ticketId: id, commentId: { ...id, type: ["integer", "null"] }, ...metadata,
  patchBytes: id, createdAt: { type: "string" },
};
const recordSchema = {
  type: "object", required: Object.keys(recordProperties), properties: recordProperties,
};
const createResponseSchema = {
  type: "object", required: ["record", "comment"],
  properties: { record: recordSchema, comment: { anyOf: [commentViewSchema, { type: "null" }] } },
};

function invalidBody(message: string): Error {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function readForm(input: Buffer): Record<string, string> {
  const form: Record<string, string> = Object.create(null);
  const decode = (value: string) => decodeURIComponent(value.replace(/\+/g, " "));
  for (const field of decoder.decode(input).split("&")) {
    const equals = field.indexOf("=");
    if (equals < 1) throw invalidBody("Invalid form field");
    const key = decode(field.slice(0, equals));
    if (Object.hasOwn(form, key)) throw invalidBody("Duplicate form field");
    form[key] = decode(field.slice(equals + 1));
  }
  return form;
}

function requiredHeader(value: unknown, name: string, pattern: RegExp): string {
  if (value === undefined) throw new OperationError(name + " is required", 428, "PRECONDITION_REQUIRED");
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new OperationError("Invalid " + name, 400, "INVALID_IMPLEMENTATION_RECORD_HEADER");
  }
  return value;
}

function paramsSchema(key: string) {
  return { type: "object", required: [key], properties: { [key]: id } };
}

export function registerImplementationRecordRoutes(
  app: FastifyInstance,
  { db, publishBoardEvent }: { db: KanbanDb; publishBoardEvent: PublishBoardEvent },
): void {
  app.register(async scoped => {
    // This form decoder is available only to the implementation record routes.
    scoped.addContentTypeParser<Buffer>("application/x-www-form-urlencoded", { parseAs: "buffer" }, (_request, body, done) => {
      try { done(null, readForm(body)); }
      catch (error) { done(error instanceof URIError || error instanceof TypeError ? invalidBody("Invalid UTF-8 form encoding") : error as Error); }
    });
    const parseJson = scoped.getDefaultJsonParser("error", "error");
    scoped.removeContentTypeParser("application/json");
    scoped.addContentTypeParser<Buffer>("application/json", { parseAs: "buffer" }, (request, body, done) => {
      if (body.length === 0 && request.method === "DELETE") return done(null, undefined);
      let text: string;
      try { text = decoder.decode(body); }
      catch { return done(invalidBody("Invalid UTF-8 JSON encoding")); }
      parseJson(request, text, done);
    });
    const ticketParams = paramsSchema("ticketId");
    const recordParams = paramsSchema("recordId");

    scoped.get(collection, { schema: { params: ticketParams } }, async (request, reply) => {
      try {
        const records = listImplementationRecords(db.sqlite, getIdParam(request.params, "ticketId"));
        return reply.header("Cache-Control", "no-store").send({ records });
      } catch (error) { return sendOperationError(reply, error); }
    });

    scoped.post(collection, { bodyLimit: wireByteLimit, schema: {
      params: ticketParams,
      body: {
        type: "object", required: ["patch"], additionalProperties: false,
        properties: { patch: { type: "string" }, ...metadata, commentMarkdown: { type: "string" } },
      },
      response: { 200: createResponseSchema, 201: createResponseSchema },
    } }, async (request, reply) => {
      try {
        const ticketId = getIdParam(request.params, "ticketId");
        const key = requiredHeader(request.headers["idempotency-key"], "Idempotency-Key", /^[A-Za-z0-9._:-]{1,128}$/);
        const body = request.body as Record<string, unknown>;
        const patch = readImplementationPatch(body);
        const commentMarkdown = readImplementationComment(body.commentMarkdown);
        const { boardId, record, comment, created } = createImplementationRecord(db.sqlite, ticketId, patch, commentMarkdown, key, db.now());
        if (created) publishBoardEvent(boardId, undefined, [ticketId]);
        return reply.code(created ? 201 : 200)
          .header("Location", item.replace(":recordId", String(record.id)))
          .header("Cache-Control", "no-store")
          .send({ record, comment });
      } catch (error) { return sendOperationError(reply, error); }
    });

    scoped.get(item, { schema: { params: recordParams, response: { 200: recordSchema } } }, async (request, reply) => {
      try {
        const record = getImplementationRecord(db.sqlite, getIdParam(request.params, "recordId"));
        return reply.header("ETag", implementationRecordETag(record)).header("Cache-Control", "no-store").send(record);
      } catch (error) { return sendOperationError(reply, error); }
    });

    scoped.get(item + "/patch", { schema: { params: recordParams } }, async (request, reply) => {
      try {
        const recordId = getIdParam(request.params, "recordId");
        const patch = getImplementationRecordPatch(db.sqlite, recordId);
        return reply.type("text/plain; charset=utf-8")
          .header("X-Content-Type-Options", "nosniff")
          .header("Cache-Control", "no-store")
          .header("Content-Disposition", 'attachment; filename="implementation-record-' + recordId + '.patch"')
          .send(patch);
      } catch (error) { return sendOperationError(reply, error); }
    });

    scoped.delete(item, { schema: { params: recordParams } }, async (request, reply) => {
      try {
        if (request.body !== undefined &&
            (request.body === null || typeof request.body !== "object" ||
             Array.isArray(request.body) || Object.keys(request.body).length)) {
          throw new OperationError("Expected an empty object or updater", 400, "INVALID_IMPLEMENTATION_RECORD_INPUT");
        }
        const expected = requiredHeader(request.headers["if-match"], "If-Match", /^"[a-f0-9]{64}"$/);
        const { boardId, ticketId } = deleteImplementationRecord(db.sqlite, getIdParam(request.params, "recordId"), expected, db.now());
        publishBoardEvent(boardId, undefined, [ticketId]);
        return reply.code(204).send();
      } catch (error) { return sendOperationError(reply, error); }
    });
  });
}
