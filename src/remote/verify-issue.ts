import type { TicketRemoteLinkView } from "../types.js";
import { OperationError } from "../db-modules/operation-error.js";
import type { RemoteIssueAdapter } from "./adapters.js";
import { canonicalRemoteIssue, remoteIssueLocator, remoteIssueNumber, remoteIssueScope } from "./comment-identity.js";

export async function verifyLinkedRemoteIssue(adapter: RemoteIssueAdapter, link: TicketRemoteLinkView) {
  const snapshot = await adapter.refreshIssue(link);
  const observed = canonicalRemoteIssue(snapshot);
  const expected = canonicalRemoteIssue(link);
  const number = remoteIssueNumber(link.provider, link.issueKey);
  if (!observed || JSON.stringify(remoteIssueScope(snapshot)) !== JSON.stringify(remoteIssueScope(link)) ||
      number === null || remoteIssueNumber(snapshot.provider, snapshot.issueKey) !== number ||
      (expected ? expected !== observed : JSON.stringify(remoteIssueLocator(snapshot)) !== JSON.stringify(remoteIssueLocator(link))) ||
      (link.canonicalProjectId !== undefined && link.canonicalProjectId !== snapshot.canonicalProjectId)) {
    throw new OperationError("The provider did not verify the linked issue.", 409, "REMOTE_ISSUE_IDENTITY_UNVERIFIED");
  }
  return { snapshot, destination: observed };
}
