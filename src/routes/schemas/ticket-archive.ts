import { nullablePositiveIntegerSchema, optionalPositiveIntegerArraySchema, positiveIntegerSchema } from "./common.js";
import { groupReferenceSchema } from "./group.js";

export const archiveOriginSchema = { anyOf: [{ type: "null" }, {
  type: "object", additionalProperties: false,
  properties: {
    lane: groupReferenceSchema,
    group: groupReferenceSchema,
    parentTicketId: nullablePositiveIntegerSchema,
    childTicketIds: optionalPositiveIntegerArraySchema,
    blockerIds: optionalPositiveIntegerArraySchema,
    blockedTicketIds: optionalPositiveIntegerArraySchema,
    relatedIds: optionalPositiveIntegerArraySchema,
  },
}] } as const;

export const restoreOptionsSchema = {
  type: "object", additionalProperties: false,
  properties: {
    destinations: { type: "array", items: {
      type: "object", required: ["ticketId", "laneId"], additionalProperties: false,
      properties: { ticketId: positiveIntegerSchema, laneId: positiveIntegerSchema },
    } },
    expectedToken: { type: "string", minLength: 1 },
    detachConflicts: { type: "boolean" },
  },
} as const;
