import type { TicketRemoteLinkView } from "../types.js";
import type { RemoteCommentPushResult, RemoteCommentSnapshot, RemoteIssueAdapter, RemoteIssueLookup, RemoteIssueSnapshot } from "./adapters.js";
import { decimalRemoteId, matchesRemoteCommentId, readProviderId } from "./comment-identity.js";
import { EnvRemoteCredentialResolver, type RemoteCredentialResolver } from "./credentials.js";
import { fetchRemoteJson } from "./http.js";

type RedmineIssueResponse = {
  issue: {
    id: number;
    subject: string;
    description?: string | null;
    status?: {
      name?: string;
    };
    updated_on?: string | null;
    project?: {
      id: number;
      name?: string;
    };
    journals?: Array<{
      id: number;
      notes?: string | null;
      created_on?: string | null;
      updated_on?: string | null;
    }>;
  };
};

export class RedmineIssueAdapter implements RemoteIssueAdapter {
  readonly provider = "redmine";

  constructor(private readonly credentialResolver: RemoteCredentialResolver = new EnvRemoteCredentialResolver()) {}

  async fetchIssue(input: RemoteIssueLookup): Promise<RemoteIssueSnapshot> {
    const parsed = parseRedmineLookup(input);
    const issueId = decimalRemoteId(parsed.issueKey);
    if (!issueId) throw new Error("Invalid Redmine issue number");
    const issue = await this.fetchIssueJson(parsed.instanceUrl, issueId);
    if (readProviderId(issue?.id) !== issueId) throw new Error("Invalid Redmine issue identity");
    return mapRedmineIssue(parsed.instanceUrl, issue, issueId);
  }

  refreshIssue(link: TicketRemoteLinkView): Promise<RemoteIssueSnapshot> {
    return this.fetchIssue({
      provider: this.provider,
      instanceUrl: link.instanceUrl,
      issueKey: link.issueKey,
    });
  }

  async postComment(link: TicketRemoteLinkView, bodyMarkdown: string): Promise<RemoteCommentPushResult> {
    const issueKey = decimalRemoteId(link.issueKey) ?? link.issueKey;
    await this.fetchJson<void>(
      `${normalizeRedmineApiBase(link.instanceUrl)}/issues/${encodeURIComponent(issueKey)}.json`,
      link.instanceUrl,
      {
        method: "PUT",
        body: JSON.stringify({
          issue: {
            notes: bodyMarkdown,
          },
        }),
      },
      { maxRetries: 0 },
    );
    return { status: "accepted" };
  }

  async fetchComment(link: TicketRemoteLinkView, remoteCommentId: string): Promise<RemoteCommentSnapshot | null> {
    const issueKey = decimalRemoteId(link.issueKey) ?? link.issueKey;
    const issue = await this.fetchIssueJson(link.instanceUrl, issueKey, { includeJournals: true });
    if (!issue || !matchesRemoteCommentId(issue.id, issueKey) || !Array.isArray(issue.journals)) return null;
    const matches = issue.journals.filter(journal => journal && matchesRemoteCommentId(journal.id, remoteCommentId));
    const journal = matches.length === 1 ? matches[0] : null;
    if (typeof journal?.notes !== "string" || typeof journal.created_on !== "string") return null;
    return { remoteCommentId, bodyMarkdown: journal.notes, createdAt: journal.created_on, updatedAt: journal.updated_on };
  }

  private async fetchIssueJson(instanceUrl: string, issueKey: string, options: { includeJournals?: boolean } = {}) {
    const query = options.includeJournals ? "?include=journals" : "";
    const response = await this.fetchJson<RedmineIssueResponse>(
      `${normalizeRedmineApiBase(instanceUrl)}/issues/${encodeURIComponent(issueKey)}.json${query}`,
      instanceUrl, {}, { requireCredential: options.includeJournals },
    );
    return response.issue;
  }

  private async fetchJson<T>(url: string, instanceUrl: string, init: RequestInit = {}, options: { maxRetries?: number; requireCredential?: boolean } = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("accept", "application/json");
    if (init.body && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    const credential = await this.credentialResolver.getCredential({ provider: this.provider, instanceUrl });
    if (options.requireCredential && credential?.type !== "token") throw new Error("Redmine journal lookup requires a credential");
    if (credential?.type === "token") {
      headers.set("x-redmine-api-key", credential.token);
    }
    return fetchRemoteJson<T>(url, { ...init, headers }, { providerLabel: "Redmine", maxRetries: options.maxRetries });
  }
}

function parseRedmineLookup(input: RemoteIssueLookup): { instanceUrl: string; issueKey: string } {
  if (input.url) {
    const url = new URL(input.url);
    const match = url.pathname.match(/^(?<basePath>.*)\/issues\/(?<issueKey>[^/.]+)(?:\.[a-z0-9]+)?\/?$/i);
    const basePath = match?.groups?.basePath ?? "";
    const issueKey = match?.groups?.issueKey;
    if (!issueKey) {
      throw new Error("Invalid Redmine issue URL");
    }
    return {
      instanceUrl: joinOriginAndPath(url.origin, basePath),
      issueKey,
    };
  }
  if (!input.issueKey) {
    throw new Error("Redmine issue lookup requires issueKey");
  }
  if (!input.instanceUrl) {
    throw new Error("Redmine issue lookup requires instanceUrl when URL is omitted");
  }
  return {
    instanceUrl: input.instanceUrl,
    issueKey: input.issueKey,
  };
}

function normalizeRedmineApiBase(instanceUrl: string): string {
  return joinOriginAndPath(new URL(instanceUrl).origin, new URL(instanceUrl).pathname);
}

function mapRedmineIssue(instanceUrl: string, issue: RedmineIssueResponse["issue"], issueKey: string): RemoteIssueSnapshot {
  const projectName = issue.project?.name?.trim();
  return {
    provider: "redmine",
    instanceUrl,
    resourceType: "issue",
    projectKey: String(issue.project?.id ?? "0"),
    issueKey,
    canonicalIssueId: issueKey,
    displayRef: projectName ? `${projectName} #${issueKey}` : `#${issueKey}`,
    url: `${normalizeRedmineApiBase(instanceUrl)}/issues/${issueKey}`,
    title: issue.subject,
    bodyMarkdown: issue.description ?? "",
    state: issue.status?.name ?? null,
    updatedAt: issue.updated_on ?? null,
  };
}

function joinOriginAndPath(origin: string, pathname: string): string {
  const normalizedPath = pathname === "/" ? "" : pathname.replace(/\/+$/, "");
  return `${origin}${normalizedPath}`;
}
