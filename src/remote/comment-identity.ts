import type { TicketRemoteLinkView } from "../types.js";

type CommentDestination = Pick<TicketRemoteLinkView, "provider" | "instanceUrl" | "resourceType" | "projectKey" | "issueKey">;

export function remoteCommentDestination(link: CommentDestination) {
  const instance = new URL(link.instanceUrl);
  let base = instance.origin;
  if (link.provider === "redmine") base += instance.pathname.replace(/\/+$/, "");
  if (link.provider === "github" && instance.host === "github.com") base = "https://api.github.com";
  const project = link.provider === "github" ? link.projectKey.toLowerCase() : link.projectKey;
  return [link.provider, base, link.resourceType, link.provider === "redmine" ? null : project, link.issueKey] as const;
}

// Reject imprecise JSON numbers rather than accidentally associating the adjacent ID.
export function matchesRemoteCommentId(value: unknown, id: string): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && String(value) === id;
}
