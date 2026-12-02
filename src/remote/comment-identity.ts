import type { TicketRemoteLinkView } from "../types.js";

export type RemoteLocator = Pick<TicketRemoteLinkView, "provider" | "instanceUrl" | "resourceType" | "projectKey" | "issueKey" | "canonicalIssueId" | "canonicalProjectId">;

export function effectiveRemoteInstance(provider: string, instanceUrl: string): string {
  const instance = new URL(instanceUrl);
  if (provider === "github" && (instance.host === "github.com" || instance.host === "api.github.com")) {
    return "https://api.github.com";
  }
  if (provider === "redmine") return instance.origin + instance.pathname.replace(/\/+$/, "");
  return instance.origin;
}

export function remoteIssueScope(link: Pick<RemoteLocator, "provider" | "instanceUrl" | "resourceType">) {
  return [link.provider, effectiveRemoteInstance(link.provider, link.instanceUrl), link.resourceType] as const;
}

export function decimalRemoteId(value: string): string | null {
  if (!/^\d+$/.test(value)) return null;
  return value.replace(/^0+/, "") || null;
}

function decodeGithubSegment(raw: string): string | null {
  try {
    const value = decodeURIComponent(raw);
    return value && value !== "." && value !== ".." && !/[\/\\\u0000-\u001f\u007f]/u.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function githubProjectSegments(project: string): [string, string] | null {
  const parts = project.split("/");
  if (parts.length !== 2) return null;
  const owner = decodeGithubSegment(parts[0]);
  const repository = decodeGithubSegment(parts[1]);
  return owner && repository ? [owner, repository] : null;
}

export function remoteIssueNumber(provider: string, issueKey: string): string | null {
  const value = provider === "github" ? decodeGithubSegment(issueKey) : issueKey;
  return value === null ? null : decimalRemoteId(value);
}

export function readProviderId(value: unknown): string | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? String(value) : null;
}

export function remoteIssueLocator(link: RemoteLocator) {
  const project = link.provider === "github" ? (githubProjectSegments(link.projectKey)?.join("/") ?? link.projectKey).toLowerCase()
    : link.provider === "gitlab" ? decimalRemoteId(link.projectKey) ?? link.projectKey
    : link.provider === "redmine" ? null : link.projectKey;
  return [...remoteIssueScope(link), project, remoteIssueNumber(link.provider, link.issueKey) ?? link.issueKey] as const;
}

export function canonicalRemoteIssue(link: RemoteLocator): string | null {
  const id = link.canonicalIssueId;
  if (!id || decimalRemoteId(id) !== id) return null;
  if (link.provider === "gitlab" &&
      (!link.canonicalProjectId || decimalRemoteId(link.canonicalProjectId) !== link.canonicalProjectId)) return null;
  return JSON.stringify([...remoteIssueScope(link), id]);
}

// Reject imprecise JSON numbers rather than accidentally associating the adjacent ID.
export function matchesRemoteCommentId(value: unknown, id: string): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && String(value) === id;
}
