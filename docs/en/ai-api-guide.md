# Kanbalone AI API Guide

Kanbalone runs locally for one user. The default base URL is `http://127.0.0.1:3000`. Read `GET /api/docs` for an index and `GET /openapi.json` for the running server’s schema.

## Recommended Workflow

1. Choose a board with `GET /api/boards`. Read its lanes and tags with `GET /api/boards/:boardId`.
2. Find a ticket with `GET /api/boards/:boardId/tickets`. Read the full ticket with `GET /api/tickets/:ticketId` and keep the response’s `ETag` for updates.
3. Append `/comments`, `/activity` or `/relations` to the ticket URL to read comments, history or related tickets.
4. Send only changed fields to `PATCH /api/tickets/:ticketId` with the reviewed `ETag` in `If-Match`. Use `PATCH /api/tickets/:ticketId/transition` to move by lane name, or board-level bulk operations for multiple tickets.
5. Subscribe to `GET /api/boards/:boardId/events` for ongoing change notifications.

Use the [API examples](./api-examples.md) and skill for your release. Before upgrading, review the [backup and migration guide](./migration-guide.md).

<a id="important-semantics"></a>
## Ticket states and operations

### 1. Completion Comes From The Lane

Move a ticket to a completion lane to finish it, or to a normal lane to reopen it. For example, if lane 11 is a completion lane, send `{"laneId":11}` to `PATCH /api/tickets/6`.

| Goal | Field |
| --- | --- |
| Find a completion lane | Look for `lanes[].isCompletionLane: true` on the board. Lane names can change. |
| Check a ticket | Read-only `isResolved` is `true` for completed work and `false` for open work. |
| Filter a list | Use `resolved=true` for completed tickets or `resolved=false` for open tickets. |

**Upgrading an older client?** Version 1.0.0 removed the response alias `isCompleted` and the query parameter `completed`. Sending either `isResolved` or `isCompleted` when creating, updating or moving tickets returns HTTP 400 without changes. See the [migration table](./migration-guide.md#deprecated-api-removal).

#### Completion time and lane settings

- Read-only `resolvedAt` records the completion time. Ordinary moves into a completion lane update it, including moves between completion lanes. Reopening clears it to `null`. Ordinary edits and same-lane reordering preserve it. It is also `null` when the historical completion time is unknown. Omit it from ticket create/update inputs. Kanban sorts completion lanes by this time descending, with existing position as the fallback for unknown times; the API `position` contract is unchanged.
- API-created boards without a language option have `todo`, `doing`, `Acceptance` (normal lanes), and `done` (completion lane). Optional `defaultLaneLanguage: "en" | "ja"` localizes newly generated defaults; the UI supplies its current language. Explicit `laneNames` take precedence and default to normal lanes; configure completion explicitly. Existing lane names are never translated.
- For acceptance workflows, hand work off to the board’s review lane and move accepted work to a completion lane. Read the board’s actual lane names and IDs rather than assuming fixed English names.
- `PATCH /api/lanes/:laneId` changes completion for live tickets only. Send the ETag from the completion settings in `If-Match` when changing the flag.

Read `GET /api/boards/:boardId/completion-lanes` for the selected IDs, raw `ticketCount` and `liveTicketCount` affected by completion changes. Review the live count, then PUT the complete `{laneIds}` selection with the response ETag in `If-Match`. An empty array clears the selection.

Read and replace `/api/boards/:boardId/progress-excluded-lanes` with the same GET/PUT and `If-Match` pattern. Both lane flags are mutually exclusive. Clear and save the old flag before setting the other. Its validator covers lane IDs and both flags, so ordinary ticket moves leave the exclusion validator unchanged.

The selection and affected ticket states update in one transaction. Invalid selection IDs return 400. A missing board returns 404. A changed lane set, completion flag or ticket count returns 412 without writes. On 412, read the current settings and review the impact before retrying. See [API examples](./api-examples.md#replace-the-completion-lane-selection).

### 2. Blockers Are Dependencies Of This Ticket

- `ticket.blockerIds = [6]` means this ticket is blocked by `#6`.
- Ticket-list summaries include `unresolvedBlockerCount`, the number of unresolved live blockers of a live ticket. Archived endpoints pause blocking. A progress-excluded live blocker can still block work.
- A ticket cannot block itself.
- Reciprocal blockers are not allowed.
  - If `#1` is blocked by `#2`, then `#2` cannot also be blocked by `#1`.

### 3. Parent/Child Depth Is One Level

- A parent can have multiple children.
- Grandchildren are not allowed.
- A child ticket cannot also be a parent.
- A ticket with children cannot become the child of another parent.

### 4. Tags Are Board-Scoped

- Tags are independent per board.
- When updating a ticket, pass tag IDs from that same board in `tagIds`.

### 5. Comments Can Be Listed, Added, Edited, And Deleted

- `GET /api/tickets/:ticketId/comments` lists comments newest first.
- `GET /api/comments/:commentId` reads one comment using its existing ID, with the same representation as the list and edit response. Missing or deleted comments return 404.
- `POST /api/tickets/:ticketId/comments` adds a comment and returns its canonical relative URI in `Location`.
- `PATCH /api/comments/:commentId` edits a comment.
- `DELETE /api/comments/:commentId` deletes a comment.
- Remote tracked tickets add `sync` metadata to comments.
- Use `POST /api/comments/:commentId/push-remote` to post a local comment to the remote issue.
- A failed send may already have created the remote comment. A repeated request returns 409 `REMOTE_COMMENT_OUTCOME_UNKNOWN` with `details.retryToken` and does not send. Inspect the remote issue first: if the comment is present, do not retry. Only after checking, explicitly send `{ "retryToken": "<current token>" }`. Tokens are tied to the current comment, remote link and sync state; a changed state requires another check. This is a deliberate change from automatic retries of `push_failed`; it does not guarantee exactly-once delivery.
- Older `pushing` records and records left by a local save failure stay unresolved. Repeating their send returns 409 `REMOTE_COMMENT_PUSH_UNRESOLVED` without sending again. A readable success response without a usable comment ID or with a contradictory parent can return this 409 on the first request. This includes Redmine's accepted PUT without a journal ID. The import backlink still makes a separate single attempt after the import.
- Reconciliation is available only for a linked comment left in unresolved `pushing` state after the active send has finished. If a `push_failed` comment is found remotely, do not resend it; that state is not eligible for reconciliation. For an eligible `pushing` comment found remotely, send `{ "remoteCommentId": "501" }` to `POST /api/comments/:commentId/reconcile-remote`. This read-only preview verifies the ID on the linked issue using the configured credential and checks the current Markdown for an exact match. It returns `status: "preview"`, the destination, the remote creation time and a `confirmationToken`.
- Review the destination and ID before sending the same ID with `confirmationToken` to that endpoint. The server reads the provider again and atomically stores the association and history if the local state still matches. Success returns `status: "applied"` and the persisted comment. Its `pushedAt` is the remote comment's creation time. This links an existing comment. Its original send attempt remains unknown.
- If the remote text changes or the local state conflicts, read the comment before requesting another preview. Duplicate checks use the provider issue identity verified for the association, including equivalent GitLab project paths and numeric IDs. Older associations without a recorded issue identity can block reuse of the same comment ID within the stored provider, instance and resource type. If an apply response is lost, read the comment and inspect the saved association before making another request. Lookup errors leave the local state unchanged. The confirmation token detects changes and conveys no permission. A preview can be repeated after restart. Reconciliation sends no remote comment and never resets a record for resending.
- A send attempt with a recorded destination can only be reconciled against that destination. If the link changed, restore and verify the original link to continue reconciliation. A legacy attempt without a recorded destination can be matched to an explicitly selected comment on the current issue. The match cannot establish the destination or outcome of the original send.

Send the quoted comment `ETag` from an item response or `etag` from a list item in `If-Match` on PATCH or DELETE. A failed match returns 412 `COMMENT_PRECONDITION_FAILED`. The tag describes the current JSON including sync state. Identical JSON retains the same tag. Remote edit and delete restrictions still apply.

### Ticket Tasks

Use Tasks for individual review findings, corrections and checks within a ticket. Each Task has its own Markdown and completion flag. The server assigns a strictly increasing number scoped to the ticket. Ticket completion still follows the lane. Use a child ticket for work that needs its own lane or priority.

- List or create Tasks at `/api/tickets/:ticketId/tasks`. The list returns `{tasks, taskCount, doneTaskCount}`, with totals for the whole ticket. Use `q` for a literal Markdown substring and `done=true` or `done=false` for the completion filter. Matching ignores ASCII letter case. Other characters and whitespace match exactly.
- Read, patch or delete a Task at `/api/tickets/:ticketId/tasks/:taskNumber`. Create with `bodyMarkdown` and optional `done`, which defaults to false. Markdown must contain non-whitespace text and fit within 100,000 valid Unicode characters. The response also includes sanitized `bodyHtml` and `revision`.
- Each successful POST creates a Task with a new number. After a lost response, check the Task list before deciding whether to create another. Matching Markdown alone is insufficient to identify the original request.
- Set completion with one PATCH containing `{done:true}` or `{done:false}`. A body edit or DELETE requires the reviewed Task tag in `If-Match`. A completion-only PATCH can omit the condition. Repeating DELETE for a removed Task returns 404.
- Read `task_created`, `task_updated` and `task_deleted` in ticket activity. Each entry records the number, excerpt, completion state and updater. Body edits retain the previous and new Markdown. Deletions retain the deleted Markdown. A matching no-op PATCH leaves activity, revision and board notifications untouched.

Ticket detail and ticket summaries include `taskCount` and `doneTaskCount`. Task changes refresh these counts without changing the ticket's update timestamp or its body-and-comment activity sort. Tasks follow the ticket on moves and remain available when it is archived. Deleting the ticket removes its Tasks. Activity from before a move follows the originating board's existing history retention rules.

See [working examples](./api-examples.md#ticket-tasks) and [backup and transfer compatibility](./migration-guide.md#ticket-task-migration).

<a id="6-archive-state-is-separate-from-completion"></a>
### 6. Completion and archiving

Completion records whether work is finished. Archiving hides a ticket from the default list. For example, you can shelve an unfinished idea with `isResolved: false` and `isArchived: true`.

- **Archiving** saves the current completion state. Changing lane settings or deleting the original lane leaves that snapshot intact.
- **Restoring** sets completion from the destination lane. Choose a destination if the original lane was deleted.
- **Completion time on restore.** If the ticket stays complete, `resolvedAt` keeps its old value, including `null`. If it becomes complete, it gets the restore time. If it is open after restoration, the value is `null`.
- **Listing** omits archived tickets by default. Use `archived=true` for archived tickets alone or `archived=all` for both. For example, `GET /api/boards/3/tickets?archived=true&resolved=false` returns archived tickets that were unfinished.

### 7. Canonical References Are Returned

- Ticket responses include `ref` and `shortRef`.
- Formats are `BoardName#TicketId` and `#TicketId`.

### 8. Remote Tracked Tickets Split Title And Body Semantics

- `title` is the read-only title imported from the remote issue.
- `bodyMarkdown` is the local body.
- `remote.bodyMarkdown` / `remote.bodyHtml` are remote snapshots.
- Use `POST /api/boards/:boardId/remote-import/preview` to resolve and check duplicate status before import.
- Use `POST /api/boards/:boardId/remote-import` to create a remote tracked ticket.
- Import checks the current provider issue ID across equivalent link spellings. If an older link to the same issue number cannot be verified or several existing links match, the operation returns 409 with `details.ticketIds`. Review those tickets and provider access before trying again. Existing links remain available. A legacy issue moved to a different number can fall outside this check.
- Set `postBacklinkComment: true` on remote import only when you want Kanbalone to attempt one remote backlink comment. `backlinkUrl` is optional because Kanbalone may not have a public URL; when supplied it must be an absolute `http` or `https` URL. The provider token needs comment/write permission.
- Import and preview retain sanitized 400 responses for provider lookup failures; unexpected local storage failures return a generic 500. Local import writes and final readback are atomic, but the optional backlink runs after that commit. A later history or response failure can therefore leave the ticket and remote effect in place. Check preview and the existing ticket before retrying; a duplicate import returns 409 without another backlink attempt. Backlink history records whether the provider call was accepted or failed, not proof of a particular remote comment or of no remote effect.
- Import's 201 body is the ticket snapshot at local creation; GET the returned ticket ID for current state after concurrent edits or moves. Backlink outcome history resolves the ticket's current board in its own transaction. Updates notify the import board and, if different, the board where that history was saved. If the ticket is deleted while the provider call waits, history storage returns a post-commit 500 without restoring the ticket or sending again. Existing historical entries are not reattributed.
- Use `POST /api/tickets/:ticketId/remote-refresh` to update the remote snapshot.
- Refresh resolves the current ticket and link generation when saving either success or failure history. A ticket moved during lookup records history on its destination board; a deleted ticket returns 404 without adding refresh history, and a changed link returns 409 without saving the old lookup result. Successful updates notify the ticket's current board.
- A provider lookup failure returns a sanitized 400; an adapter error explicitly carrying `statusCode: 409` retains 409. Built-in adapters do not forward upstream HTTP status codes. An issue identity failure returns 400, and a link that changes during lookup returns 409. Unexpected local failures return a generic 500. After a 500 or lost response, read the ticket and its activity before deciding whether to retry.
- Refresh records the current issue ID while retaining the saved locator. A different issue returned for a previously verified link is rejected. Comment sends check the current issue before sending. After an explicit link change has been saved and verified, review the new destination and obtain a fresh retry token if the failed-send retry is still intended.

<a id="9-external-references-are-non-tracking-provenance"></a>
### 9. External links and imported issues

To link a ticket to its source, use `PUT /api/tickets/:ticketId/external-references/:kind` with a kind such as `source`. Reusing a kind replaces its reference. Links do not count as issue imports, synchronize issue text or send comments.

For a GitHub pull request or GitLab merge request, use `POST /api/tickets/:ticketId/external-references/:kind/refresh` to fetch its status. Refresh is manual. A failed request preserves the last successful status.

### 10. `/api/meta` Exposes Remote Provider Availability

- `GET /api/meta` returns `remoteProviders`.
- Each entry has `id` and `hasCredential`.
- The UI uses this to show remote import only when at least one credential exists and to list configured providers only.
- API clients can use the same metadata to decide which provider workflows to surface.

### 11. `/api/remote-diagnostics` Checks Remote Credentials

- `GET /api/remote-diagnostics` returns configured/missing credential status per provider.
- `POST /api/remote-diagnostics` accepts a provider plus remote issue lookup fields and checks whether the configured credential can read that issue.
- Diagnostic results are token-safe and return statuses such as `reachable`, `auth_failed`, `permission_failed`, `not_found`, or `missing_credential`.
- JSON parsing or schema validation can return HTTP 400 with `{error,code,details}` before contacting a provider. Failures handled by the diagnostic route use `{provider,hasCredential,status,message?}`. JSON body fields use their declared types.
- Diagnostic checks require an exact credential scope for the target instance; wildcard credentials are not used for user-supplied diagnostic URLs.
- Credential scopes are normalized per provider: GitHub and GitLab use the URL origin, while Redmine keeps the path so subpath instances such as `https://redmine.example.test/redmine` can use separate credentials.
- Wildcard credentials are not used for GitHub or GitLab. Configure an explicit origin credential for each GitHub Enterprise or self-hosted GitLab instance.

## Browser origin policy

For `POST`, `PUT`, `PATCH` and `DELETE` API requests, an `Origin` header must exactly match the server request's scheme, host and port. A different, opaque (`null`) or malformed Origin returns 403 with `code: ORIGIN_NOT_ALLOWED` before any database or provider action. Requests marked `Sec-Fetch-Site: cross-site` or `same-site` are also rejected: same-site still identifies a different origin. GET/HEAD remain readable; this does not enable CORS.

CLI and API helpers normally omit Origin and remain supported. Do not add an unrelated browser Origin to automation requests. A rejected request has not run; correct the URL/deployment configuration before retrying.

For a TLS-terminating proxy, set `KANBALONE_PUBLIC_ORIGIN` to the exact external HTTP(S) origin, for example `https://kanbalone.example` or `http://192.168.1.20:3457`. No trailing slash, path, query or credentials are allowed. When set, this replaces the request-origin comparison; other browser origins are rejected. Both supplied Compose files forward the environment variable. The proxy must preserve the browser Origin. Forwarded and X-Forwarded headers are not trusted for this decision. A direct LAN URL whose origin already matches the request does not need this setting.

This is a browser cross-origin write boundary, not authentication or complete DNS-rebinding protection. Keep Kanbalone on trusted networks. Existing clients sending a foreign Origin and proxy deployments whose public origin differs must update their configuration when adopting this behavior.

## Paged ticket lists

Pagination is available starting with v1.1.0-rc.1. Existing requests without `limit` and `cursor` still return the full list in the existing order and response shape. Use documentation matching your running release.

Use `limit=1..200` and repeat the returned `page.nextCursor` to get the next page. Keep the same board, effective filters, and `order`. You can change the page size. `page.total` is the number of all matching tickets; `nextCursor: null` marks the end. There is no page number or `hasMore` field.

Data changes between pages can alter counts, move tickets past the cursor or cause a ticket to appear again. Deduplicate by ID when combining pages and verify current matches before decisions or mutations that require a complete set. Parents and children may appear on different pages. See the [pagination examples](./api-examples.md#paged-ticket-lists).

## Remote request deadlines

Remote provider API requests do not follow redirects, including same-origin redirects. Use the canonical provider instance URL; configurations that previously relied on redirects now fail explicitly. This prevents forwarding credentials or comment bodies to a redirect target. A rejected redirect does not prove that the original endpoint performed no write; inspect the remote issue before retrying.

Remote provider HTTP requests use a 15-second deadline per attempt, including response-body reading. Existing retry limits still apply; comment POSTs are not automatically retried. A timeout does not prove an external write failed: inspect the remote issue before retrying a comment whose outcome is unknown.

## Codex Skill

Kanbalone ships with a Codex skill for API-only kanban operations at `skills/kanbalone-api`.

Install it from a repository checkout:

```bash
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
cp -R skills/kanbalone-api "${CODEX_HOME:-$HOME/.codex}/skills/"
```

If you use only the Docker image, run this on the computer running Codex. It uses `jq` to read the running Kanbalone version and fetch the matching release. Adjust `BASE` for your installation.

```bash
(
  set -eo pipefail
  BASE=http://127.0.0.1:3000
  version=$(curl -fsS "$BASE/api/meta" | jq -er '.version | select(test("^[0-9]+[.][0-9]+[.][0-9]+(-[0-9A-Za-z.-]+)?$"))')
  tmpdir=$(mktemp -d)
  trap 'rm -rf "$tmpdir"' EXIT
  curl -fsSL "https://github.com/wamukat/kanbalone/archive/refs/tags/v$version.tar.gz" \
    | tar -xz -C "$tmpdir" "kanbalone-$version/skills/kanbalone-api"
  mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
  cp -R "$tmpdir/kanbalone-$version/skills/kanbalone-api" "${CODEX_HOME:-$HOME/.codex}/skills/"
)
```

The skill is installed on the host because Codex runs outside the Kanbalone container. It then talks to the running Kanbalone API over HTTP.

The bundled API helper accepts repeatable `--header 'Name: Value'` options alongside a JSON argument, piped JSON, or a Markdown `--body-file`. Names are case-insensitive, and the last value replaces earlier values and any helper default for that name. The defaults are `Accept: application/json` and, when there is a body, `Content-Type: application/json`. Custom headers are sent only on the initial request. See the [Group deletion example](./api-examples.md#edit-or-delete-a-group) for `If-Match`.

## Common Patterns

### Request validation and compatibility

Start with `GET /api/docs` for a JSON index. Use `GET /openapi.json` for the running server's schemas. Schema validation and JSON parsing failures include `VALIDATION_ERROR` or `INVALID_JSON` alongside the existing `error` message. Read `details.issues` for the affected path and constraint. See the [API examples](./api-examples.md#discover-the-running-api).

Ticket updates and change previews require at least one writable mutation field; updater or concurrency/resolution metadata alone is not a mutation. For Custom View queries, send definition fields without the saved response's `id` and `version` metadata.

JSON request bodies must use their documented types: numbers, booleans and null are not converted into strings, and numeric strings are not converted into numbers. An explicitly nullable field still accepts null; clearing a ticket body requires `bodyMarkdown: ""`, not null. Unknown fields are rejected with HTTP 400 wherever the request schema sets `additionalProperties: false`, including nested objects and strict query schemas. Empty mutations must satisfy the operation's existing required fields and property-count constraints.

Check the operation's OpenAPI bounds before sending a request. Identifiers with a minimum of 1 cannot be zero. Custom View IDs and version preconditions, and Task ticket IDs and revisions, use positive integers up to `9007199254740991`. Names and comment bodies with a minimum length of 1 cannot be empty. A ticket's position can be zero. These constraints describe the server's existing behavior.

This changes clients that depended on silent field removal or body type conversion. Send only writable fields rather than copying a GET representation, correct misspelled query parameters, and send properly typed JSON. URL path/query values retain their existing conversion because they arrive as text. The supported `updater` field is still validated before operation-schema validation. Portable board import retains its separate versioned parser and compatibility rules; schemas that permit extra fields remain open.

Portable board import accepts lanes without `isCompletionLane`. The imported original lane is a regular lane, and resolved tickets move to a separate completion lane. Archived tickets in format 6 retain their saved completion state. Supply a Boolean when setting the flag explicitly. Board and lane responses and export payloads always include it.

### Search Tickets In A Board

Add query parameters to `GET /api/boards/:boardId/tickets`.

- This endpoint returns lightweight summaries.
- Use it first for large-board rendering, filtering, search, and automation scans.
- It does not include `bodyHtml`, `comments`, `parent`, `children`, or expanded `blockers`.
- Use `GET /api/tickets/:ticketId` when you need details.
- Filter one lane with `lane_id` or its exact name in `lane`. Filter one tag by its exact name in `tag`.
- `lane_ids=11,12&tag_ids=3,4` matches tickets in one of the selected lanes that have at least one of the selected tags. Omit either comma-separated list to include all values for that field. Use at most one lane parameter and one tag parameter.
- Use `resolved=true|false` to filter by the ticket’s `isResolved` value. The removed `completed` query returns 400.
- Use `archived=false` for unarchived tickets (the default), `archived=true` for archived tickets only, or `archived=all` for both. When `archived` is omitted, the legacy `includeArchived=true` means `archived=all` and `includeArchived=false` means `archived=false`. An explicit `archived` takes precedence, and an invalid supplied `includeArchived` still returns 400. Equivalent canonical and legacy archive filters can continue each other's cursors on this endpoint.
- Use `lane_id`, `lane_ids`, `lane`, `tag_ids`, `tag`, `resolved`, and `archived` as the query names. `groupId` keeps its camel-case spelling. Ticket write bodies use fields such as `laneId`, `tagIds`, and `isArchived`; `isResolved` is a read-only response field. List references, the Group projection, and Custom View queries have separate filter contracts.
- Keep the query name `include_blocker_references` as spelled. With `include_blocker_references=true` and `limit`, each summary includes `blockerReferences` for its existing blockers, independently of the list filters.
- `q` searches title, body Markdown, numeric ticket ID, `#ticketId`, tracked remote refs, and external references.
- Provider-prefixed shorthand such as `gh#123`, `github#123`, `gl#123`, `gitlab#123`, `rm#123`, and `redmine#123` matches tracked remote links and external references for that provider.
- `ext#123` / `external#123` searches external references only. `remote#123` searches tracked remote links only.

### Ticket movement, archive, and order

| Operation | Method and path | Body | Success and conditions |
| --- | --- | --- | --- |
| Transition one | `PATCH /api/tickets/:ticketId/transition` | `laneName` on the ticket's board | Updated ticket. A missing ticket returns 404 and a missing lane returns 400. |
| Position one | `PATCH /api/tickets/:ticketId/position` | `laneId`, optional position or anchors, optional conditions | Updated ticket. A missing ticket returns 409 with the source condition and 404 without it. |
| Archive or restore one | `PATCH /api/tickets/:ticketId/archive` | `{isArchived}` and the ticket tag in `If-Match` | Updated ticket. With a current tag, setting the current state succeeds without writing. |
| Move one | `POST /api/tickets/:ticketId/move` | Destination `boardId` and `laneId` | Updated ticket. A missing destination board returns 404. |
| Bulk transition | `POST /api/boards/:boardId/tickets/bulk-transition` | `ticketIds`, source-board `laneName` | `{tickets}` summaries. A missing source board returns 404 and a missing lane returns 400. |
| Bulk move | `POST /api/boards/:boardId/tickets/bulk-move` | `ticketIds`, destination `boardId` and `laneId` | `{tickets}` destination summaries. A missing source board returns 404 and a missing destination board returns 400. |
| Bulk archive or restore | `POST /api/boards/:boardId/tickets/bulk-archive` | `ticketIds`, `isArchived` | `{tickets}` summaries. There is no per-ticket archive condition. |
| Reorder a lane | `POST /api/lanes/:laneId/tickets/reorder` | `ticketIds` prefix, which may be empty | `{tickets}` summaries of all unarchived tickets in the lane. A missing lane returns 404. |

General ticket PATCH still accepts `laneId` for moves within the board and `isArchived` for compatibility. Use the guarded archive endpoint in new clients. Resolve or reopen by choosing a completion or regular lane. Ticket writes reject completion flags, and the removed `bulk-complete` endpoint returns 404.

Bulk commands require nonempty and unique `ticketIds` from the source board and return summaries in input order. Archive and restore leave tickets already in the requested state unchanged. Read the current state after a lost response before retrying.

An archived ticket keeps its ID, content and completion snapshot. Its `laneId` can be null after the original lane is deleted. `archiveOrigin` contains history from the original board. Use the top-level lane, Group and relationship IDs for current references.

Ticket summaries and List references report the active `parentTicketId`. Ticket detail and board export retain the stored parent ID for a paused relationship. Editing can retain or remove a paused relationship. Restore archived endpoints before adding a new relationship to them.

Live tickets match the `parent` search filter through active relationships. An explicit archive search can still find archived children by their stored parent ID. Their summaries continue to show no active parent.

A restore uses current lane settings. Completed tickets returning to a completion lane retain their completion date, including an unknown date. Restoring to an open lane clears the date. A newly completed ticket gets the restoration time.

On 409 `RESTORE_DESTINATION_REQUIRED`, choose missing destinations from `details.lanes` and send `restore.destinations: [{ticketId, laneId}]`. On `RESTORE_CONFIRMATION_REQUIRED` or `STALE_RESTORE_CONTEXT`, review `details.tickets`, `conflicts` and `reblocked`. Resend `details.expectedToken` as `restore.expectedToken`. Set `restore.detachConflicts` only with agreement to remove those relationships. A rejected batch leaves all selected tickets unchanged.

Pass the reviewed `expectedArchivedTicketCount` query parameter when deleting a lane or Group to guard against a change in archive impact. A mismatch returns 409. A successful deletion preserves archived tickets and clears their current reference to the deleted origin.

### Reorder A Ticket Within A Lane

Use `PATCH /api/tickets/:ticketId/position`. The required `laneId` can be the ticket's current lane ID to reorder within that lane, or another lane on the same board to move between lanes.

Move ticket 4 to the start of its current lane 9:

```http
PATCH /api/tickets/4/position
Content-Type: application/json

{ "laneId": 9, "position": 0 }
```

- `position` is zero-based. The server reindexes the other tickets; you do not need to send every ticket.
- To insert immediately before ticket 5, send `{ "laneId": 9, "beforeTicketId": 5 }`; immediately after it, send `{ "laneId": 9, "afterTicketId": 5 }`. Anchors must belong to the target lane and must not be the moving ticket itself.
- When filters hide some tickets, use `beforeTicketId` / `afterTicketId` instead of an index in the filtered view. Precedence is `beforeTicketId`, then `afterTicketId`, then `position`.
- For a move based on a previously observed order, send both `expectedSourceLaneId` and `expectedSourcePosition` from the moving ticket. When sending two distinct anchors with this precondition, also send `expectedAnchorOrder` (`after-before` or `before-after`) from the target lane's order by archived status, position, and ID. The anchors can have other tickets between them. The server returns 409 without saving if the source position, target lane, or requested anchor membership or order changed. Refetch the board before trying again. A title edit alone leaves this precondition satisfied.
- Success returns the updated ticket. Use `GET /api/boards/:boardId/tickets?lane_id=9` to verify each ticket's `position`.
- Reorder one ticket with `position`, or several tickets in one lane with `POST /api/lanes/:laneId/tickets/reorder`. The removed board-wide reorder endpoint returns 404.

### Fetch Relations

- `GET /api/tickets/:ticketId/relations`
- Returns `parent`, `children`, `blockers`, and `blockedBy`.
- `blockers` are tickets blocking this ticket.
- `blockedBy` are tickets blocked by this ticket.
- `GET /api/tickets/:ticketId` includes the same relation fields.

### Fetch Activity

- `GET /api/tickets/:ticketId/activity`
- Returns comment creation/update/delete, ticket updates, transitions, archive changes, and similar history.
- Activity is returned newest first.

<a id="mark-a-ticket-resolved"></a>
### Complete or reopen a ticket

- `PATCH /api/tickets/:ticketId`
- Set `laneId` to a lane with `isCompletionLane: true`. Reopening requires moving to a normal lane.

### Reflect External API Updates In The UI

- Subscribe to `GET /api/boards/:boardId/events` with SSE.
- Updates emit short `data: {...}` events.
- The UI should refetch `GET /api/boards/:boardId` and `GET /api/boards/:boardId/tickets` after receiving an event.

### Import A Large Board

- Use `POST /api/boards/import`.
- Import accepts up to 64 MiB of JSON. Invalid portable data, including an overlong base64 field, returns 400. A request body or decoded image over its byte limit returns 413. Unsupported media types return 415.
- Unexpected storage and readback failures return a generic 500. Database writes and the final board readback share the import transaction. A complete image file can remain on disk after SQLite rolls back its attachment metadata.
- Each successful import creates a new board. After a 500 or a lost response, check the board list and read the matching board before deciding whether to import again.
- After importing, use `GET /api/boards/:boardId/tickets` for list checks and `GET /api/tickets/:ticketId` for details.

## Error Handling

Errors usually use this shape:

```json
{ "error": "message" }
```

Common cases:

- `400`: invalid input
- `404`: target not found
- `409`: state conflict

## API Filtering, Lane Reordering, And Body Appends

### Filter By Lane Name Or Parent

`GET /api/boards/:boardId/tickets?lane=Doing&resolved=false&parent=101` combines an exact lane name with a direct parent filter. `parent=none` selects root tickets. Unknown lane names or unmatched parent IDs return an empty list. Choose one of `lane`, `lane_id`, and `lane_ids`.

### Read Recent Comments

`GET /api/tickets/:ticketId/comments?limit=2&order=desc` returns the latest two comments. `limit` accepts 1–100; omit it for all comments. `order` accepts `asc` / `desc`, defaulting to the existing newest-first `desc` order. Equal timestamps use comment ID in the same direction as a tie breaker.

### Reorder A Lane In One Request

Send `{ "ticketIds": [103, 101] }` to `POST /api/lanes/:laneId/tickets/reorder` to place those unarchived tickets first. Omitted unarchived tickets follow in their original relative order, and archived tickets stay last in their relative order. An empty array leaves stored rows unchanged. Repeating a nonempty prefix can update timestamps without adding history. Other-lane, missing, duplicate, or archived IDs return 400 without a write. Concurrent changes are applied in sequence against the current order.

### Append To A Ticket Body

Send `{ "appendMarkdown": "\n\n- Additional task" }` to `PATCH /api/tickets/:ticketId`. The latest body is read and appended within a transaction. No separator is inserted automatically. Empty text or combining with `bodyMarkdown` returns 400. The resulting body is limited to 64 MiB UTF-8. This is not idempotent: verify the body after an ambiguous failure before retrying. It does not protect against another client replacing the entire body.

### Register MR/PR External References

Use `PUT /api/tickets/:ticketId/external-references/:kind` with `resourceType: "pull_request"` for a PR or `resourceType: "merge_request"` for an MR, along with `provider`, `instanceUrl`, `projectKey`, `issueKey`, `displayRef`, and `url`. The same ticket/kind is replaced on PUT; use distinct kinds such as `pr-main` / `mr-followup` for multiple references. Read them through the ticket's `externalReferences`. For GitHub pull requests and GitLab merge requests, call `POST /api/tickets/:ticketId/external-references/:kind/refresh` to let Kanbalone fetch status with its configured provider credentials. No state value is supplied by the caller and no periodic fetch runs. `changeRequestStatus` returns `state` (`open`, `closed`, `merged`, or null), `isDraft`, `fetchedAt`, `attemptedAt`, and a sanitized `error`. A null snapshot means no attempt since the link was set. A failed attempt returns 502 and retains the last successful state; GET the ticket to inspect it. A superseded refresh or changed reference returns 409. PUT resets that reference’s cached status, including when replacing it with the same URL. These references never become tracked Issue imports.

## Implementation Records

Save a posted patch alongside an optional new local comment. Open the [user guide](./records.md) for the Git alias and browser workflows.

`POST /api/tickets/:ticketId/implementation-records` accepts JSON or URL-encoded form data. Supply `patch` as one UTF-8 unified diff or one Git format-patch message. The patch limit is 1 MiB, and the encoded request body limit is 8 MiB. Empty or combined merge patches are unsupported. Git binary payloads are kept in the original patch and the browser preview only flags their presence.

For a manually generated Git message with commit prose, use Git's default inline format-patch output with its separator and diffstat. If you used `--no-stat` and the message has prose before the file changes, regenerate the patch with the diffstat or submit the standalone unified diff.

Use optional `repository`, `commitOid`, `baseOid`, `summary` and `commentMarkdown` fields. Git object IDs use their full 40 or 64 hex digits. A format-patch envelope supplies its commit ID when omitted. A supplied conflicting ID is rejected. A simple subject can populate the summary. Without a known repository or base, omit the corresponding field. A comment must be nonblank and at most 64 KiB. The server saves the comment and record together and treats Git metadata as supplied information.

```sh
curl --fail-with-body http://127.0.0.1:3000/api/tickets/123/implementation-records \
  -H 'Idempotency-Key: implementation-example-1' \
  --data-urlencode 'patch@record.patch' \
  --data-urlencode 'repository=my-project' \
  --data-urlencode 'commentMarkdown@report.md'
```

Use a new `Idempotency-Key` for each intended posting. If the response is lost, retry with the original key and identical record and comment content. A new record returns 201. A successful replay returns 200 with the existing record and its current linked comment, preserving the original creator. A changed request or deleted record with a previously used key returns 409. Both successful responses include `{record, comment}` and a `Location` header. The comment is null when absent or removed.

Use `GET /api/tickets/:ticketId/implementation-records` for record metadata, `GET /api/implementation-records/:recordId` for an individual record and its ETag, and `GET /api/implementation-records/:recordId/patch` for the original text. Delete a record with `DELETE /api/implementation-records/:recordId` and that exact ETag in `If-Match`. Read and review the latest result before retrying a 412. Comments and records have separate deletion operations. The explicit remote comment send does not include the patch.

## Groups: Single Membership And Atomic Parent Editing

A Group belongs to one board. A ticket can belong to at most one Group. Live parents and children share a Group. Archiving either endpoint pauses that membership constraint. Use tags for overlapping classifications.

`groupId` is a ticket creation input only. Existing ticket PATCH and change-preview reject it, including `null`, with 400 `GROUP_MEMBERSHIP_API_REQUIRED` before any fields are saved. Use the membership PATCH to change the Group of an existing ticket. Parent/child edits can still supply `groupResolution` when resolving a Group conflict.

| Operation | API |
| --- | --- |
| List active Groups | `GET /api/boards/:boardId/groups` |
| Include inactive Groups | `GET /api/boards/:boardId/groups?status=all` |
| List/sort Groups | `status=active\|inactive\|all`, `sort=createdAt\|name`, `order=asc\|desc` |
| Create Group | `POST /api/boards/:boardId/groups` with `{name,descriptionMarkdown?}` |
| Read/edit Group | `GET` / `PATCH /api/groups/:groupId`. Send the reviewed `ETag` in `If-Match`. |
| Delete a Group with no unarchived tickets | `DELETE /api/groups/:groupId` with the GET response's `ETag` in `If-Match` |
| Read members | `GET /api/boards/:boardId/tickets?groupId=7&archived=all` |
| Find ungrouped tickets | `GET /api/boards/:boardId/tickets?ungrouped=true&q=guide` |
| Preview membership | `POST /api/boards/:boardId/group-memberships/preview` |
| Apply membership | `PATCH /api/boards/:boardId/group-memberships` |
| Preview ticket creation | `POST /api/boards/:boardId/tickets/preview` |
| Preview an edit | `POST /api/tickets/:ticketId/change-preview` |

Membership changes use one PATCH to set the destination Group or remove membership with `groupId:null`. Include all tickets whose membership you intend to change. `PUT` is a compatible alias. A repeat that leaves membership unchanged adds no history and still updates the board timestamp and publishes the usual notification.

A Group is active when it is empty or has an open, live ticket in a progress-included lane. Use `progressTicketCount`, `progressResolvedTicketCount`, `progressOpenTicketCount` and `progressExcludedTicketCount` for live work. Existing raw membership counts remain available. `status=all` includes inactive Groups. Each ticket query has its own archive filter.

**Membership workflow.** Send `{ticketIds:[...],groupId:7}` to the membership PATCH. Selecting a child can also affect its connected live parent and siblings. If an unlisted ticket would change, the server returns `409 GROUP_CONFIRMATION_REQUIRED` with the affected set and `details.expectedToken`. Review the impact before resending with that token. You can preview the change in advance. A stale token returns `409 STALE_GROUP_CONTEXT` and leaves memberships unchanged.

**Parent/child workflow.** PATCH the child's `parentTicketId` with the child's `If-Match` to attach or detach one child. Use `null` to detach. For full replacement, send the parent's original tag, the complete `childTicketIds` and `expectedSelectedParents` containing `{ticketId,parentTicketId}` for every newly selected child. Send all edits in the same PATCH. On `409 GROUP_CONFLICT`, review `details.candidates` and send the same edit and tag with `groupResolution:{groupId}` and `expectedToken`. If using the optional `change-preview` for full replacement, include the original parent's `editToken` as `expectedEditToken` in both the preview and the applied edit body.

When the resulting parent/child set contains one non-null Group, previously ungrouped tickets join it automatically. If it contains different Groups, no writes occur until a candidate is selected. Detaching a child preserves its Group. The old parent and siblings keep theirs when a child is attached elsewhere. Creation with `groupId` and `parentTicketId` follows the same conflict and resolution flow.

Group-aware errors include a machine-readable `code` with the human-readable `error`. On a stale edit/context/revision, re-read and review the new state rather than blindly resending or replacing the original expectation. Missing required preconditions return 428; invalid inputs return 400, missing resources 404, and conflicts 409. Do not change a requested destination or silently strip an archived member to make a request pass. See [Group examples](./api-examples.md#groups) and the [migration guide](./migration-guide.md#group-migration).

Creation previews identify the proposed ticket as `id: 0, clientRef: "new"`; parent changes and candidate changed IDs may refer to 0. It is only a preview sentinel. Never send it as an existing ticket ID. Membership apply returns `{changedTickets, affectedGroups}`. `GET /api/boards/:boardId/group-activity?groupId=7` returns newest-first Group activity, including retained history after deletion. `POST /api/markdown/preview` with `{bodyMarkdown}` returns sanitized `{bodyHtml}` without writing.

Schema validation failures return `VALIDATION_ERROR`. Missing a required write condition returns 428.

Group error codes (schema validation and generic errors may omit `code`):

| HTTP | code | Handling |
| --- | --- | --- |
| 400 | `INVALID_GROUP_NAME / INVALID_GROUP_DESCRIPTION` | Correct the name/description limits. |
| 400 | `INVALID_TICKET_IDS / INVALID_TICKET / INVALID_GROUP` | Use unique existing ticket IDs and a Group on the same board. |
| 400 | `GROUP_WRITE_ENDPOINT` | Use membership preview/apply for existing ticket membership. |
| 400 | `INVALID_RELATIONS / INVALID_RELATION_EXPECTATIONS / INVALID_GROUP_RESOLUTION` | Correct the full relation request or choose a returned candidate. |
| 404 | `BOARD_NOT_FOUND / GROUP_NOT_FOUND / TICKET_NOT_FOUND` | Reload available resources. |
| 409 | `GROUP_NAME_EXISTS / GROUP_NOT_EMPTY` | Choose a distinct name; before deleting a Group, remove all unarchived tickets, including completed ones. |
| 409 | `GROUP_CONFIRMATION_REQUIRED` | Review the additional affected tickets and resubmit the same membership change with `details.expectedToken`. |
| 409 | `GROUP_CONFLICT` | Review details/candidates and resubmit the same edit with resolution and token. |
| 409 | `STALE_GROUP / STALE_GROUP_CONTEXT / STALE_TICKET_EDIT / STALE_RELATIONS` | Reload and review the changed state before retrying. |
| 428 | `PRECONDITION_REQUIRED` | Supply the required runtime edit/preview token or If-Match. |

Saved cross-board views have separate definition and query APIs. The [custom-view contract](./api-examples.md#saved-cross-board-views) describes explicit empty filters, live pagination and optimistic saves.

### Add and safely unlink MR/PR URLs

For additive URL linking use `POST /api/tickets/:ticketId/change-request-links` with `{ "url": "https://github.com/owner/repo/pull/42" }`. The server generates a kind, rejects normalized duplicates with 409, and makes no external request. To unlink, send `DELETE /api/tickets/:ticketId/change-request-links/:referenceId` with `{ "expectedRevision": 0 }`, using the reference revision from your latest GET. Changed, deleted or re-added references return 409; the external MR/PR is unchanged. Legacy kind-based PUT/DELETE remain compatible; every PUT increments revision, including identical replacements.

### Operation errors and recovery

Database failures previously reported as missing resources or invalid input now return a generic 500 in board read/rename/delete/reorder, lane rename/delete/reorder, tag create/rename/delete, and comment list/create/edit/delete. Duplicate tag creation or renaming returns 409 `TAG_NAME_EXISTS`. Classified domain failures can include a `code` alongside `error`; clients must still accept responses containing only `error`. Existing read-only comment restrictions retain 400 and add `COMMENT_READ_ONLY`. A 500 or lost response does not prove that no write occurred: read the current state before retrying a mutation. Existing revision and preview-token requirements are unchanged. Other operation families, including portable import, retain their own error rules.

The common error handler suppresses internal exception text in 5xx responses and returns `{ "error": "internal server error" }`, retaining a valid supplied status such as 503. Unclassified exceptions use 500. Existing 4xx validation and transport responses remain unchanged. Route-specific handlers retain their separate rules; this does not imply that every operation's error classification is audited.

Ticket creation, update and previews, deletion, transition, position, move, bulk transition/move/archive, lane ticket reorder, and Group CRUD, activity and membership distinguish expected domain rejections from unexpected operation failures. Unexpected operation failures in these routes return `500` with `{"error":"internal server error"}`. Existing Group conflict details and preconditions retain their status and fields. Read the current state after a failed response before deciding whether to retry, especially when several tickets may have changed.

Structured event creation commits the event, board timestamp update and result readback together. Event creation/listing and activity listing return a generic 500 for unexpected failures while retaining 404 for genuinely missing tickets. Retained activity remains readable after ticket deletion. Event creation has no idempotency key: repeated successful requests create separate events. A lost response or a failure after commit can leave a saved event; read the event list before deciding whether to retry.

### Concurrent changes

Read the data you intend to edit and send its quoted `ETag` as `If-Match` with the write. Ticket, Task, Group, Custom View and comment lists expose the same write validator in each item's `etag`. Ticket tags cover editable fields, relation IDs, board and archive generation. Comments, Tasks and activity can change independently.

| Condition | Operations |
| --- | --- |
| Required | Ticket archive/restore and full child-set replacement, Task body edit and delete, Group edit and delete, Custom View replace and delete, completion lane selection |
| Optional for compatibility | Other ticket PATCH, transition and delete, completion-only Task PATCH, comment PATCH and delete |

The server compares the condition and writes in one transaction. Stale tags return `412 PRECONDITION_FAILED` without writes. Comments retain the code `COMMENT_PRECONDITION_FAILED` with the same status. Missing required versions return `428 PRECONDITION_REQUIRED`. Malformed headers return `400 INVALID_IF_MATCH`. Tag lists use strong comparison, so weak tags never match. `If-Match: *` checks existence and cannot satisfy a version requirement. After 409 or 412, read the latest state and compare it to the intended change before deciding whether to write again.

Legacy clients can still use `expectedEditToken`, the pair `expectedArchiveVersion` and `expectedBoardId`, `expectedRevision` for Tasks and Group edits, `expectedVersion` for Custom Views, and `expectedLanes` for completion settings. Both conditions are checked when a header and legacy input are supplied. Stale legacy inputs retain their conflict responses. Group DELETE still accepts the old quoted revision and returns 412 when stale. Group membership and relation confirmations retain their operation-specific `expectedToken`.

### Relations and tag membership

Read `GET /api/tickets/:id/relations` for expanded relations and use ticket PATCH with IDs. GET objects are not writable request bodies.

| Read field | Set or replace | Clear |
| --- | --- | --- |
| `parent` | `parentTicketId` with the parent's ID | `parentTicketId: null` |
| `children` | `childTicketIds` is the complete desired set; include the edit token and expectations for newly selected children | `childTicketIds: []` with the current edit token |
| `blockers` | `blockerIds` is the complete set of tickets this ticket depends on | `blockerIds: []` or `null` |
| `blockedBy` | This legacy field lists tickets that depend on this ticket. Edit those tickets' `blockerIds` | Remove this ID from those tickets' complete blocker sets |
| `related` | `relatedIds` replaces this ticket's symmetric links; the other tickets reflect the change | `relatedIds: []` or `null` |
| Ticket `tags` | `tagIds` replaces membership; `newTagNames` adds resolved tag IDs to that selection, or to the current selection if `tagIds` is omitted | `tagIds: []` removes membership and its reason metadata |

Omission preserves each existing relation or tag selection. `tagIds` and `childTicketIds` do not accept null. Duplicate blocker/related IDs are collapsed and self-links are ignored; parent/child validation has its own constraints. Use IDs belonging to the intended board and retain the existing Group conflict and child-edit safeguards. Do not write `blockedBy` or copy the expanded relation objects back into PATCH.

Ticket creation, PATCH and both previews return 400 `TAG_BOARD_MISMATCH` for a missing tag ID or one from another board. Save rechecks ownership inside the write transaction, even after a successful preview. If an older ticket already has cross-board membership, compare each tag's `boardId` with the ticket's `boardId`. Omit `tagIds` and omit or leave `newTagNames` empty to keep all membership and reasons on unrelated edits. To repair the ticket, replace `tagIds` with the complete same-board selection or remove an invalid membership using the dedicated DELETE. Adding names without replacing an invalid selection returns the same 400. The editor can explicitly remove the displayed cross-board membership on save while retaining same-board membership and reasons.

`GET /api/tickets/:id/tag-reasons` lists currently attached tags, including tags without reason metadata. `POST /api/tickets/:id/tags/:tagId` attaches an existing same-board tag and replaces all its reason metadata. Omitted or null `reason`, `details` and `reasonCommentId` clear those values; blank reason text becomes null. A reason comment must belong to this ticket. Sending `{}` retains the membership and clears its reason metadata. Repeating POST records another reason-setting activity, so it remains a command rather than gaining a PUT alias. These reason writes retain their existing last-writer behavior and have no condition token.

`DELETE /api/tickets/:id/tags/:tagId` removes both membership and reason metadata, but never deletes the board's tag. Repeating it for an existing ticket returns 204 without adding removal history. Replacing `tagIds` preserves metadata for retained tags and removes metadata for excluded tags. After an ambiguous response, read the membership and reasons before repeating a command.
