import { optionalPositiveIntegerArraySchema, positiveIntegerSchema, ticketPrioritySchema } from "./common.js";
import { restoreOptionsSchema } from "./ticket-archive.js";

export const bulkTransitionTicketsBodySchema = {
  type: "object",
  required: ["ticketIds", "laneName"],
  additionalProperties: false,
  properties: {
    ticketIds: optionalPositiveIntegerArraySchema,
    laneName: { type: "string", minLength: 1 },
  },
} as const;

export const bulkArchiveTicketsBodySchema = {
  type: "object",
  required: ["ticketIds", "isArchived"],
  additionalProperties: false,
  properties: {
    ticketIds: optionalPositiveIntegerArraySchema,
    isArchived: { type: "boolean" },
    restore: restoreOptionsSchema,
  },
} as const;

export const bulkMoveTicketsBodySchema = {
  type: "object",
  required: ["ticketIds", "boardId", "laneId"],
  additionalProperties: false,
  properties: {
    ticketIds: optionalPositiveIntegerArraySchema,
    boardId: positiveIntegerSchema,
    laneId: positiveIntegerSchema,
  },
} as const;

export const bulkSetTicketPriorityBodySchema = {
  type: "object",
  required: ["tickets", "priority"],
  additionalProperties: false,
  properties: {
    tickets: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["id", "expectedPriority"],
        additionalProperties: false,
        properties: { id: positiveIntegerSchema, expectedPriority: ticketPrioritySchema },
      },
    },
    priority: ticketPrioritySchema,
  },
} as const;
