import { groupReferenceSchema, nullableGroupIdSchema } from "./group.js";
import { nullablePositiveIntegerSchema, positiveIntegerSchema, ticketPrioritySchema } from "./common.js";

export const ticketRelationSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "title", "laneId", "isResolved", "priority", "ref", "shortRef"],
  properties: {
    groupId: nullableGroupIdSchema,
    group: groupReferenceSchema,
    id: positiveIntegerSchema,
    title: { type: "string" },
    laneId: nullablePositiveIntegerSchema,
    isArchived: { type: "boolean" },
    isResolved: { type: "boolean" },
    priority: ticketPrioritySchema,
    ref: { type: "string" },
    shortRef: { type: "string" },
  },
} as const;

export const ticketRelationsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["parent", "children", "blockers", "blockedBy", "related"],
  properties: {
    parent: { anyOf: [ticketRelationSchema, { type: "null" }] },
    children: {
      type: "array",
      items: ticketRelationSchema,
    },
    blockers: {
      type: "array",
      items: ticketRelationSchema,
    },
    blockedBy: {
      type: "array",
      items: ticketRelationSchema,
    },
    related: {
      type: "array",
      items: ticketRelationSchema,
    },
  },
} as const;
