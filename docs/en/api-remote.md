# Connect issues and PRs or MRs

Import an issue to keep its original description separate from local notes. To link a PR or MR, you can start with just its URL. Substitute your own IDs and names in these examples.

<a id="remote-issues"></a>
## Import an external issue

1. Check `remoteProviders` in `GET /api/meta`. For connection problems, check [integration settings](./remote.md) and `/api/remote-diagnostics`.
2. Check the issue and possible duplicates with `POST /api/boards/:boardId/remote-import/preview`. Import the same issue with `POST /api/boards/:boardId/remote-import`.
3. Setting `postBacklinkComment: true` also posts to the external issue. The ticket is saved first. If the response is lost, check both the board and the issue before retrying.

Use `POST /api/tickets/:ticketId/remote-refresh` to refresh the external title and body. The local `bodyMarkdown` is stored separately. [External issues and local work](./concepts.md#remote-issue-workspace)

<a id="remote-comments"></a>
## Avoid duplicate remote comments

If the outcome of `POST /api/comments/:commentId/push-remote` is unclear, check the local comment and the destination issue. **Never resend a comment that already appears there.**

| State | Action |
| --- | --- |
| `push_failed` | Reconciliation is unavailable. Only after verifying the post is absent, retry the same destination with `{"retryToken":"…"}` using the latest `details.retryToken` from 409 `REMOTE_COMMENT_OUTCOME_UNKNOWN`. Recheck if the body or destination changes. |
| `pushing` | A 409 `REMOTE_COMMENT_PUSH_UNRESOLVED` blocks retries. Once sending has stopped, if the ticket is still linked and you found the remote comment, reconcile it below. |

1. Send `{"remoteCommentId":"501"}` to `POST /api/comments/:commentId/reconcile-remote` for a read-only preview.
2. Verify the destination, ID, creation time and exact Markdown match. Check the original link first if the recorded destination has changed.
3. Send the same ID and the returned `confirmationToken` to the same endpoint. A response with `status: "applied"` confirms the link without another external post. On conflict or a lost response, re-read the comment.

## Link or unlink a PR or MR by URL

For additive URL linking use `POST /api/tickets/:ticketId/change-request-links` with `{ "url": "https://github.com/owner/repo/pull/42" }`. The server generates a kind, rejects normalized duplicates with 409, and makes no external request. To unlink, send `DELETE /api/tickets/:ticketId/change-request-links/:referenceId` with `{ "expectedRevision": 0 }`, using the reference revision from your latest GET. Changed, deleted or re-added references return 409; the external MR/PR is unchanged. Legacy kind-based PUT/DELETE remain compatible; every PUT increments revision, including identical replacements.

## Register a PR or MR by kind

Use `PUT /api/tickets/:ticketId/external-references/:kind` with `resourceType: "pull_request"` for a PR or `resourceType: "merge_request"` for an MR, along with `provider`, `instanceUrl`, `projectKey`, `issueKey`, `displayRef`, and `url`. The same ticket/kind is replaced on PUT; use distinct kinds such as `pr-main` / `mr-followup` for multiple references. Read them through the ticket's `externalReferences`. For GitHub pull requests and GitLab merge requests, call `POST /api/tickets/:ticketId/external-references/:kind/refresh` to let Kanbalone fetch status with its configured provider credentials. No state value is supplied by the caller and no periodic fetch runs. `changeRequestStatus` returns `state` (`open`, `closed`, `merged`, or null), `isDraft`, `fetchedAt`, `attemptedAt`, and a sanitized `error`. A null snapshot means no attempt since the link was set. A failed attempt returns 502 and retains the last successful state; GET the ticket to inspect it. A superseded refresh or changed reference returns 409. PUT resets that reference’s cached status, including when replacing it with the same URL. These references never become tracked Issue imports.

```bash
curl -s -X PUT http://127.0.0.1:3000/api/tickets/101/external-references/pr-main \
  -H 'content-type: application/json' --data '{
    "provider":"github", "instanceUrl":"https://github.com", "resourceType":"pull_request",
    "projectKey":"example/project", "issueKey":"123", "displayRef":"example/project#123",
    "url":"https://github.com/example/project/pull/123"
  }'
```

[All API examples](./api-examples.md)
