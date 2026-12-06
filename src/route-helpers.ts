import type { FastifyError, FastifyInstance, FastifyReply, FastifySchemaValidationError } from "fastify";
import { OperationError } from "./db-modules/operation-error.js";

import type { TicketMutationBody } from "./routes/ticket-route-context.js";
import type { Id } from "./types.js";
import { apiDocumentationLinks } from "./routes/api-discovery.js";

const validationBounds = new Set([
  "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum",
  "minLength", "maxLength", "minItems", "maxItems", "minProperties", "maxProperties",
]);

function validationIssue({ instancePath, keyword, params }: FastifySchemaValidationError) {
  const field = keyword === "required" ? params.missingProperty
    : keyword === "additionalProperties" ? params.additionalProperty : undefined;
  const path = typeof field === "string"
    ? instancePath + "/" + field.replaceAll("~", "~0").replaceAll("/", "~1")
    : instancePath;
  // Report only the field name and schema constraints, never the submitted value.
  const expected = validationBounds.has(keyword) && typeof params.limit === "number" ? { [keyword]: params.limit }
    : keyword === "type" && typeof params.type === "string" ? { type: params.type }
    : keyword === "enum" && Array.isArray(params.allowedValues) ? { values: params.allowedValues }
    : undefined;
  return { path, keyword, ...(expected === undefined ? {} : { expected }) };
}

export function setErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler<FastifyError>((error, _request, reply) => {
    if (reply.sent) {
      return;
    }
    if (error instanceof Error && error.validation && error.validationContext) {
      const location = { querystring: "query", params: "path", headers: "header", body: "body" }[error.validationContext];
      reply.code(400).send({
        error: error.message,
        code: "VALIDATION_ERROR",
        details: { location, issues: error.validation.map(validationIssue), openapi: apiDocumentationLinks.openapi },
      });
      return;
    }
    if (error instanceof Error && (error.code === "FST_ERR_CTP_INVALID_JSON_BODY" || error.code === "FST_ERR_CTP_EMPTY_JSON_BODY")) {
      reply.code(400).send({
        error: error.message,
        code: "INVALID_JSON",
        details: {
          location: "body",
          issues: [{ path: "", keyword: error.code === "FST_ERR_CTP_EMPTY_JSON_BODY" ? "required" : "invalidJson" }],
          openapi: apiDocumentationLinks.openapi,
        },
      });
      return;
    }
    const message = error instanceof Error ? error.message : "internal server error";
    const status = error instanceof Error && "statusCode" in error ? error.statusCode : undefined;
    const statusCode = typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
    if (statusCode >= 500) reply.log.error({ err: error }, "Request failed");
    reply.code(statusCode).send({ error: statusCode >= 500 ? "internal server error" : message });
  });
}

export function sendOperationError(reply: FastifyReply, error: unknown, lowercase = false): unknown {
  if (!(error instanceof OperationError)) {
    reply.log.error({ err: error }, "Operation failed");
    return reply.code(500).send({ error: "internal server error" });
  }
  return reply.code(error.statusCode).send({
    error: lowercase ? error.message.toLowerCase() : error.message,
    ...(error.code ? { code: error.code } : {}),
    ...(error.details ? { details: error.details } : {}),
  });
}

export function getIdParam(params: unknown, key: string): Id {
  const value = (params as Record<string, string | undefined>)[key];
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`invalid ${key}`);
  }
  return parsed;
}

export function sanitizeStringArray(values: unknown): string[] | undefined {
  if (!Array.isArray(values)) {
    return undefined;
  }
  const result = values
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter(Boolean);
  return result.length > 0 ? result : undefined;
}

export function getBodyRecord(body: unknown): Record<string, unknown> {
  return body && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {};
}

export function getBodyString(body: unknown, key: string): string | undefined {
  const value = getBodyRecord(body)[key];
  return typeof value === "string" ? value.trim() : undefined;
}

export function getBodyBoolean(body: unknown, key: string): boolean | undefined {
  const value = getBodyRecord(body)[key];
  return typeof value === "boolean" ? value : undefined;
}

export function getBodyNumber(body: unknown, key: string): number | undefined {
  const value = getBodyRecord(body)[key];
  return typeof value === "number" ? value : undefined;
}

export function getBodyNumberArray(body: unknown, key: string): number[] | undefined {
  const value = getBodyRecord(body)[key];
  return Array.isArray(value) && value.every((item) => typeof item === "number") ? value : undefined;
}

export function parseBooleanQuery(value: string | undefined): boolean | undefined {
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  return undefined;
}

export function parseTicketMutationBody(body: unknown): TicketMutationBody {
  const input = body && typeof body === "object" ? body as TicketMutationBody : {};
  const hasParentTicketId = Object.prototype.hasOwnProperty.call(input, "parentTicketId");
  const hasBlockerIds = Object.prototype.hasOwnProperty.call(input, "blockerIds");
  const hasRelatedIds = Object.prototype.hasOwnProperty.call(input, "relatedIds");
  return {
    groupId: input.groupId,
    childTicketIds: input.childTicketIds,
    groupResolution: input.groupResolution,
    expectedToken: input.expectedToken,
    expectedEditToken: input.expectedEditToken,
    expectedSelectedParents: input.expectedSelectedParents,
    laneId: input.laneId,
    parentTicketId: hasParentTicketId ? input.parentTicketId ?? null : undefined,
    title: typeof input.title === "string" ? input.title.trim() : undefined,
    bodyMarkdown: input.bodyMarkdown,
    appendMarkdown: input.appendMarkdown,
    isArchived: input.isArchived,
    restore: input.restore,
    priority: typeof input.priority === "number" ? input.priority : undefined,
    tagIds: Array.isArray(input.tagIds) ? input.tagIds : undefined,
    newTagNames: input.newTagNames,
    blockerIds: hasBlockerIds ? (Array.isArray(input.blockerIds) ? input.blockerIds : []) : undefined,
    relatedIds: hasRelatedIds ? (Array.isArray(input.relatedIds) ? input.relatedIds : []) : undefined,
  };
}
