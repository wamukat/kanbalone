export const positiveIntegerSchema = { type: "integer", minimum: 1 } as const;
export const nullablePositiveIntegerSchema = { anyOf: [positiveIntegerSchema, { type: "null" }] } as const;
export const archiveDeletionQuerySchema = {
  type: "object", additionalProperties: false,
  properties: { expectedArchivedTicketCount: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } },
} as const;

export const ticketPrioritySchema = {
  type: "integer",
  enum: [1, 2, 3, 4],
  description: "Ticket priority. 1 = low, 2 = medium, 3 = high, 4 = urgent.",
} as const;

export const optionalPositiveIntegerArraySchema = {
  type: "array",
  items: positiveIntegerSchema,
} as const;

export const errorSchema = {
  type: "object",
  required: ["error"],
  additionalProperties: false,
  properties: {
    error: { type: "string" },
    code: { type: "string" },
    details: { type: "object", additionalProperties: true },
  },
} as const;

export function idParamsSchema(key: string) {
  return {
    type: "object",
    required: [key],
    additionalProperties: false,
    properties: {
      [key]: positiveIntegerSchema,
    },
  } as const;
}
