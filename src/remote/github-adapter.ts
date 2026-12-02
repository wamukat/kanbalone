import type { ChangeRequestSnapshot, RemoteCommentPushResult, RemoteCommentSnapshot, RemoteIssueAdapter, RemoteIssueLookup, RemoteIssueSnapshot } from "./adapters.js";
import { effectiveRemoteInstance, githubProjectSegments, matchesRemoteCommentId, readProviderId, remoteIssueNumber } from "./comment-identity.js";
import { EnvRemoteCredentialResolver, type RemoteCredentialResolver } from "./credentials.js";
import { fetchRemoteJson } from "./http.js";
import type { TicketRemoteLinkView, TicketExternalReferenceView } from "../types.js";

type GithubIssueResponse = {
  id: number;
  number: number;
  html_url: string;
  title: string;
  body: string | null;
  state: string;
  updated_at: string;
};

type GithubCommentResponse = {
  id: number;
  created_at: string;
  updated_at?: string | null;
  body?: string;
  issue_url?: string;
};

export class GithubIssueAdapter implements RemoteIssueAdapter {
  readonly provider = "github";

  constructor(private readonly credentialResolver: RemoteCredentialResolver = new EnvRemoteCredentialResolver()) {}

  async fetchIssue(input: RemoteIssueLookup): Promise<RemoteIssueSnapshot> {
    const parsed = parseGithubLookup(input);
    const { project, number } = githubIssuePath(parsed);
    const issue = await this.fetchJson<GithubIssueResponse>(
      `${parsed.apiBase}/repos/${project}/issues/${number}`,
      parsed.instanceUrl,
    );
    const canonicalIssueId = readProviderId(issue?.id);
    if (!canonicalIssueId || readProviderId(issue.number) !== number) throw new Error("Invalid GitHub issue identity");
    return {
      provider: this.provider,
      instanceUrl: parsed.instanceUrl,
      resourceType: "issue",
      projectKey: parsed.projectKey,
      issueKey: number,
      canonicalIssueId,
      displayRef: `${parsed.projectKey}#${number}`,
      url: issue.html_url,
      title: issue.title,
      bodyMarkdown: issue.body ?? "",
      state: issue.state,
      updatedAt: issue.updated_at,
    };
  }

  async fetchChangeRequest(reference: TicketExternalReferenceView): Promise<ChangeRequestSnapshot> {
    if (!/^[^/]+\/[^/]+$/.test(reference.projectKey) || !/^[1-9]\d*$/.test(reference.issueKey)) throw new Error("Invalid pull request reference");
    const project = reference.projectKey.split("/").map(encodeURIComponent).join("/");
    const result = await this.fetchJson<{ state: string; merged: boolean; draft?: boolean }>(
      `${normalizeGithubApiBase(reference.instanceUrl)}/repos/${project}/pulls/${reference.issueKey}`,
      reference.instanceUrl, { redirect: "error" }, { maxRetries: 0 });
    if (!["open", "closed"].includes(result.state) || typeof result.merged !== "boolean") throw new Error("Invalid pull request response");
    return { state: result.merged ? "merged" : result.state as "open" | "closed", isDraft: result.draft === true };
  }

  refreshIssue(link: TicketRemoteLinkView): Promise<RemoteIssueSnapshot> {
    return this.fetchIssue({
      provider: this.provider,
      instanceUrl: link.instanceUrl,
      projectKey: link.projectKey,
      issueKey: link.issueKey,
    });
  }

  async postComment(link: TicketRemoteLinkView, bodyMarkdown: string): Promise<RemoteCommentPushResult> {
    const issueUrl = githubLinkedIssueUrl(link);
    const response = await this.fetchJson<GithubCommentResponse>(
      `${issueUrl}/comments`,
      link.instanceUrl,
      {
        method: "POST",
        body: JSON.stringify({ body: bodyMarkdown }),
      },
      { maxRetries: 0 },
    );
    const remoteCommentId = readProviderId(response?.id);
    if (!remoteCommentId || (response.issue_url != null && !matchesGithubIssueUrl(response.issue_url, issueUrl))) {
      return { status: "accepted" };
    }
    return {
      remoteCommentId,
      pushedAt: response.created_at,
    };
  }

  async fetchComment(link: TicketRemoteLinkView, remoteCommentId: string): Promise<RemoteCommentSnapshot | null> {
    const base = normalizeGithubApiBase(link.instanceUrl);
    const { project, number } = githubIssuePath(link);
    const comment = await this.fetchJson<GithubCommentResponse>(
      `${base}/repos/${project}/issues/comments/${encodeURIComponent(remoteCommentId)}`, link.instanceUrl, {}, { requireCredential: true },
    );
    const issueUrl = `${base}/repos/${project}/issues/${number}`;
    if (!comment || !matchesRemoteCommentId(comment.id, remoteCommentId)
      || !matchesGithubIssueUrl(comment.issue_url, issueUrl)
      || typeof comment.body !== "string") return null;
    return { remoteCommentId, bodyMarkdown: comment.body, createdAt: comment.created_at, updatedAt: comment.updated_at };
  }

  private async fetchJson<T>(url: string, instanceUrl: string, init: RequestInit = {}, options: { maxRetries?: number; requireCredential?: boolean } = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("accept", "application/vnd.github+json");
    if (init.body && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    const credential = await this.credentialResolver.getCredential({ provider: this.provider, instanceUrl });
    if (options.requireCredential && credential?.type !== "token") throw new Error("GitHub comment lookup requires a credential");
    if (credential?.type === "token") {
      headers.set("authorization", `Bearer ${credential.token}`);
    }
    return fetchRemoteJson<T>(url, { ...init, headers }, { providerLabel: "GitHub", maxRetries: options.maxRetries });
  }
}

function parseGithubLookup(input: RemoteIssueLookup): { instanceUrl: string; apiBase: string; projectKey: string; issueKey: string } {
  if (input.url) {
    const url = new URL(input.url);
    const raw = rawGithubPath(input.url);
    const parts = raw?.slice(1).replace(/\/$/, "").split("/");
    if (!parts || parts.length !== 4 || parts[2] !== "issues") {
      throw new Error("Invalid GitHub issue URL");
    }
    return {
      instanceUrl: `${url.protocol}//${url.host}`,
      apiBase: normalizeGithubApiBase(`${url.protocol}//${url.host}`),
      projectKey: `${parts[0]}/${parts[1]}`,
      issueKey: parts[3],
    };
  }
  if (!input.projectKey || !input.issueKey) {
    throw new Error("GitHub issue lookup requires projectKey and issueKey");
  }
  const instanceUrl = input.instanceUrl ?? "https://github.com";
  return {
    instanceUrl,
    apiBase: normalizeGithubApiBase(instanceUrl),
    projectKey: input.projectKey,
    issueKey: input.issueKey,
  };
}

// Keep encoded path segments visible to validation. URL.pathname can remove
// dot segments or interpret backslashes before the adapter sees them.
function rawGithubPath(url: string): string | undefined {
  return /^https?:\/\/[^/?#\\]+(\/[^?#]*)?(?:[?#][\s\S]*)?$/i.exec(url.trim())?.[1];
}

function githubIssuePath(link: { projectKey: string; issueKey: string }) {
  const project = githubProjectSegments(link.projectKey)?.map(encodeURIComponent).join("/");
  const number = remoteIssueNumber("github", link.issueKey);
  if (!project || !number) throw new Error("Invalid GitHub issue URL");
  return { project, number };
}

function githubLinkedIssueUrl(link: TicketRemoteLinkView): string {
  const { project, number } = githubIssuePath(link);
  return `${normalizeGithubApiBase(link.instanceUrl)}/repos/${project}/issues/${number}`;
}

function matchesGithubIssueUrl(value: unknown, expected: string): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    if (url.search || url.hash || url.username || url.password) return false;
    const match = /^(\/(?:api\/v3\/)?repos)\/([^/]+)\/([^/]+)\/issues\/([^/]+)$/i.exec(rawGithubPath(value) ?? "");
    if (!match) return false;
    const { project, number } = githubIssuePath({ projectKey: `${match[2]}/${match[3]}`, issueKey: match[4] });
    return `${url.origin}${match[1]}/${project}/issues/${number}`.toLowerCase() === expected.toLowerCase();
  } catch {
    return false;
  }
}

function normalizeGithubApiBase(instanceUrl: string): string {
  const base = effectiveRemoteInstance("github", instanceUrl);
  return base === "https://api.github.com" ? base : `${base}/api/v3`;
}
