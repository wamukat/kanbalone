import type { CreateTicketInput, UpdateTicketInput } from "../db-modules/ticket-mutations.js";
import type { FastifyRequest, FastifyReply } from "fastify";
import type { TicketMutationBody } from "./ticket-route-context.js";
import { OperationError } from "../db-modules/operation-error.js";

const groupMembershipApiMessage = "Use group-memberships to change Group membership";

// The same normalization is used for preview and commit; otherwise a valid
// confirmation token could fail when defaults are filled only during commit.
export function ticketCreateInput(boardId: number, body: TicketMutationBody): CreateTicketInput {
  return {
    boardId, laneId: body.laneId!, title: body.title!.trim(),
    parentTicketId: body.parentTicketId ?? null,
    bodyMarkdown: body.bodyMarkdown ?? "",
    isArchived: Boolean(body.isArchived), priority: body.priority ?? 2,
    tagIds: body.tagIds ?? [], newTagNames: body.newTagNames, blockerIds: body.blockerIds ?? [], relatedIds: body.relatedIds ?? [],
    groupId: body.groupId, groupResolution: body.groupResolution, expectedToken: body.expectedToken,
  };
}
export function ticketUpdateInput(body: TicketMutationBody): UpdateTicketInput {
  if (body.groupId !== undefined) throw new OperationError(groupMembershipApiMessage, 400, "GROUP_MEMBERSHIP_API_REQUIRED");
  return {
    laneId: body.laneId, parentTicketId: body.parentTicketId, title: body.title?.trim(),
    bodyMarkdown: body.bodyMarkdown, appendMarkdown: body.appendMarkdown,
    isArchived: body.isArchived, restore: body.restore, priority: body.priority,
    tagIds: body.tagIds, newTagNames: body.newTagNames, blockerIds: body.blockerIds ?? undefined, relatedIds: body.relatedIds ?? undefined,
    childTicketIds: body.childTicketIds, groupResolution: body.groupResolution,
    expectedToken: body.expectedToken, expectedEditToken: body.expectedEditToken,
    expectedSelectedParents: body.expectedSelectedParents,
  };
}

export type TicketSelectionQuery = {
  lane_id?: number;
  lane_ids?: string;
  lane?: string;
  tag?: string;
  tag_ids?: string;
};

function invalidSelection(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 400 });
}

function parseIdSelection(value: string | undefined, field: string): number[] | undefined {
  if (value === undefined) return undefined;
  const ids = value.split(",").map(Number);
  if (!ids.every(Number.isSafeInteger)) invalidSelection(`${field} must contain safe positive integers`);
  return [...new Set(ids)].sort((a, b) => a - b);
}

export function ticketSelectionFilters(query: TicketSelectionQuery) {
  const { lane_id, lane_ids, lane, tag, tag_ids } = query;
  if (lane !== undefined && lane_id !== undefined) invalidSelection("lane and lane_id cannot be combined");
  if (lane_ids !== undefined && (lane !== undefined || lane_id !== undefined)) {
    invalidSelection("lane_ids cannot be combined with lane or lane_id");
  }
  if (tag_ids !== undefined && tag !== undefined) invalidSelection("tag and tag_ids cannot be combined");
  const laneIds = parseIdSelection(lane_ids, "lane_ids");
  // Keep the indexed single-lane paging path for a one-lane selection.
  return {
    laneId: laneIds?.length === 1 ? laneIds[0] : lane_id,
    laneIds: laneIds?.length === 1 ? undefined : laneIds,
    laneName: lane,
    tag: tag?.trim() || undefined,
    tagIds: parseIdSelection(tag_ids, "tag_ids"),
  };
}

// Fastify's default validator removes unknown fields. Reject retired completion
// inputs before validation so an obsolete client never appears to succeed.
export async function rejectCompletionFlags(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const body = request.body;
  if (body && typeof body === "object" && (Object.hasOwn(body, "isResolved") || Object.hasOwn(body, "isCompleted"))) {
    reply.code(400).send({ error: "Completion flags are not accepted. Choose a destination lane instead." });
  }
}

export async function rejectCompletedQuery(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.query && typeof request.query === "object" && Object.hasOwn(request.query, "completed")) {
    reply.code(400).send({ error: "The completed filter is not accepted. Use resolved instead." });
  }
}

// Inspect raw input before Fastify removes unsupported fields from an update.
// Creation still accepts groupId; updates use the reviewed membership operation.
export async function rejectTicketGroupIdUpdate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const body = request.body;
  if (body && typeof body === "object" && Object.hasOwn(body, "groupId")) {
    reply.code(400).send({
      error: request.method === "PATCH" ? groupMembershipApiMessage.toLowerCase() : groupMembershipApiMessage,
      code: "GROUP_MEMBERSHIP_API_REQUIRED",
    });
  }
}

export async function rejectInvalidNewTagNames(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const body = request.body as { newTagNames?: unknown } | null | undefined;
  const names = body?.newTagNames;
  // Reject values that Fastify's schema validation would coerce to strings.
  if (names !== undefined && (!Array.isArray(names) || names.some((name) => typeof name !== "string" || !name.trim()))) {
    reply.code(400).send({ error: "newTagNames must be an array of non-blank tag names" });
  }
}
