# API Examples

The examples use `http://127.0.0.1:3000`. Each write is a separate example. Check your board first and substitute its actual IDs and names.

[First API calls](./ai-api-guide.md) · [Write conditions](#write-conditions) · [Remote comments](#remote-comments) · [Implementation records](#implementation-records) · [Groups](#groups) · [Codex Skill](#install-skill)

## Find the completion lane first

```bash
curl -sS --fail-with-body http://127.0.0.1:3000/api/boards/3 \
  | jq '.lanes[] | {id, name, isCompletionLane}'
```

Here, lane 11 (Done) is a completion lane and lane 9 (Todo) is a normal lane. Complete a ticket by moving it to the completion lane. Check `isResolved` in the response. See the [migration table](./migration-guide.md#deprecated-api-removal) for the retired `isCompleted` alias.

To change how a lane works, [review the completion lane selection](#replace-the-completion-lane-selection) first. Changing a lane setting affects all unarchived tickets in that lane.

## Discover the running API

Read `GET /api/docs` for a JSON index with links and pagination guidance. Import `GET /openapi.json` into OpenAPI tools for the running server's operations and schemas. Its version matches `GET /api/meta`, which also exposes both URLs under `api`. On older instances without these endpoints, use the OpenAPI file from the matching release tag.

For a board ticket list, include a `limit` between 1 and 200 on every page. Pass `page.nextCursor` as `cursor` to continue with the same board, filters and order. The limit may change between pages. For comment lists, a `limit` between 1 and 100 caps the results.

Schema validation returns HTTP 400 with `code: "VALIDATION_ERROR"`. Read `details.location` for the request part and `details.issues` for JSON Pointer paths and failed rules. For example, a board ticket list with `limit=500` returns a query issue with `path: "/limit"`, `keyword: "maximum"` and `expected: { "maximum": 200 }`. Correct the input before retrying. JSON parsing errors use `INVALID_JSON`. Existing operation errors can still contain only `error` or use a different code.

## Record the updater

Include an optional `updater` in the JSON of an operation that writes ticket or Group activity. Omission records `API`. Supply 1–80 valid Unicode characters with at least one non-whitespace character and no control characters. Valid names are recorded as supplied. `null`, an empty string, or any other invalid value returns HTTP 400.

```bash
curl -fsS -X PATCH http://127.0.0.1:3000/api/tickets/42 \
  -H 'content-type: application/json' \
  --data '{"bodyMarkdown":"Reviewed and verified.","updater":"Reviewer"}'

curl -fsS http://127.0.0.1:3000/api/tickets/42/activity
```

For a history-writing operation that can run without a body, such as deleting a comment or refreshing a remote issue, send an optional JSON object containing just `updater`. Existing parameters and headers still apply. For bulk changes, each resulting activity entry records the same updater. A comment's `updater` records its creation value. The ticket activity records the updater of each edit separately. Historical records without an updater return `null`. See [OpenAPI](https://github.com/wamukat/kanbalone/blob/main/docs/openapi.yaml) for the supported operations.

<a id="ticket-tasks"></a>
## Ticket Tasks

Create a Task under a ticket, then search that ticket's unfinished Tasks. The response includes the Task number and revision. The example uses a Task that was assigned number 1.

```bash
TASKS=http://127.0.0.1:3000/api/tickets/42/tasks
curl -fsS -X POST "$TASKS" -H 'content-type: application/json' \
  --data '{"bodyMarkdown":"Verify: run the **restore** rehearsal.","updater":"Reviewer"}'
curl -fsS --get "$TASKS" --data-urlencode 'q=Verify:' --data-urlencode 'done=false'
```

Each successful POST creates a Task with a new number. After a lost response, check the Task list before deciding whether to create another. Matching Markdown alone is insufficient to identify the original request.

Set completion with one PATCH. The response includes the current revision. Use the revision you reviewed when editing the body or deleting the Task.

```bash
curl -fsS -X PATCH "$TASKS/1" -H 'content-type: application/json' \
  --data '{"done":true,"updater":"Reviewer"}'
curl -fsS -X DELETE "$TASKS/1" -H 'content-type: application/json' \
  --data '{"expectedRevision":2,"updater":"Reviewer"}'
curl -fsS http://127.0.0.1:3000/api/tickets/42/activity
```

A 409 means the Task changed. Fetch `"$TASKS/1"` and review its current body and completion before making another change.

<a id="paged-ticket-lists"></a>
## Paged ticket lists

Pagination is available starting with v1.1.0-rc.1. Existing requests without `limit` and `cursor` still return the full list in the existing order and response shape. Use documentation matching your running release.

Use `limit=1..200` and repeat the returned `page.nextCursor` to get the next page. Keep the same board, filters and `order`; only `limit` may change. `page.total` is the number of all matching tickets; `nextCursor: null` marks the end. There is no page number or `hasMore` field.

```bash
# First five tickets in the same order as a completion lane.
curl -fsS --get http://127.0.0.1:3000/api/boards/3/tickets \
  --data-urlencode 'lane_id=11' --data-urlencode 'order=completed_desc' \
  --data-urlencode 'limit=5'

# Copy page.nextCursor from that response. Keep all original filters/order.
CURSOR='paste-the-returned-nextCursor-here'
curl -fsS --get http://127.0.0.1:3000/api/boards/3/tickets \
  --data-urlencode 'lane_id=11' --data-urlencode 'order=completed_desc' \
  --data-urlencode 'limit=50' --data-urlencode "cursor=$CURSOR"
```

`order` accepts `id_asc` (paged default), `position_asc` (legacy lane/archive/position/ID order), and `completed_desc` (completion time descending, position ascending, ID descending; unknown completion times last). Explicit `order` also works without pagination. `priority=1,3` matches low OR high priority; filtering happens before page boundaries and total counting.

Malformed cursors, changed query conditions, invalid arguments or cursor without limit return 400. Continue after the last returned sort key using current data, even after edits. Each response reads its rows, count and revision in one transaction. Between requests, inserts and deletes can change the count, and tickets that move or change matching status can repeat or be skipped. Deduplicate by ID when combining pages. Start a fresh read to see the new ordering or filters applied to the whole list. A parent and child may appear on different pages, so verify any unfetched relation before acting on it.

Paged responses also include `X-Kanbalone-Ticket-Revision` as change metadata for that response. Use `nextCursor` for continuation regardless of changes in the revision or count. Group ticket rows and List references follow the same live paging contract.

For automation that modifies tickets, verify current targets when a decision depends on the entire matching set. Use the write endpoint's preconditions and track already-processed IDs if the operation can be retried.

## Relation picker candidates

`GET /api/boards/3/relation-candidates?limit=200` includes active and archived tickets in ascending ID order. Each ticket contains `id`, `title`, `parentTicketId`, `priority`, `blockerIds`, and `isResolved`.

Supply `limit=1..200` on every request. The order is always `id_asc`, which you may supply explicitly. Follow `page.nextCursor` until it is null, using the same board and endpoint. Each page includes `X-Kanbalone-Ticket-Revision` and `page.total`, the full board ticket count at the time of that read.

<a id="write-conditions"></a>
## Preconditions for writes

Read the data you intend to edit and send its quoted `ETag` as `If-Match` with the write. Ticket, Task, Group, Custom View and comment lists expose the same write validator in each item's `etag`. Ticket tags cover editable fields, relation IDs, board and archive generation. Comments, Tasks and activity can change independently.

| Condition | Operations |
| --- | --- |
| Required | Ticket archive/restore and full child-set replacement, Task body edit and delete, Group edit and delete, Custom View replace and delete, completion and progress-excluded lane selections |
| Optional for compatibility | Other ticket PATCH, transition and delete, completion-only Task PATCH, comment PATCH and delete |

A stale `If-Match` returns 412. Missing required conditions return 428. Stale legacy fields such as `expectedRevision` can return 409 depending on the operation. `If-Match: *` cannot verify a version. Send any required confirmation tokens for Group or parent changes separately.

## Health Check

```bash
curl -s http://127.0.0.1:3000/api/health
```

## List Boards

```bash
curl -s http://127.0.0.1:3000/api/boards
```

## Get Board Shell

```bash
curl -s http://127.0.0.1:3000/api/boards/3
```

## Create Board

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards \
  -H 'content-type: application/json' \
  --data '{
    "name": "Agent Tasks",
    "defaultLaneLanguage": "en"
  }'
```

This creates four default lanes with Done as the completion lane. If you supply custom names in `laneNames`, [set the completion lane separately](#replace-the-completion-lane-selection).

## Create Tag

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/3/tags \
  -H 'content-type: application/json' \
  --data '{
    "name": "frontend",
    "color": "#2563eb"
  }'
```

## Create Ticket

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/3/tickets \
  -H 'content-type: application/json' \
  --data '{
    "laneId": 9,
    "title": "Draft API usage guide",
    "bodyMarkdown": "Document the most common ticket operations.",
    "priority": 4,
    "tagIds": [3],
    "blockerIds": []
  }'
```

<a id="move-ticket-to-done-and-mark-resolved"></a>
## Complete a ticket by moving it to a completion lane

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/6 \
  -H 'content-type: application/json' \
  --data '{
    "laneId": 11
  }'
```

<a id="move-ticket-back-to-todo-and-reopen"></a>
## Reopen a ticket by moving it to a normal lane

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/6 \
  -H 'content-type: application/json' \
  --data '{
    "laneId": 9
  }'
```

<a id="bulk-transition"></a>
<a id="bulk-mark-resolved"></a>
<a id="bulk-transition-by-lane-name"></a>
## Move several tickets by lane name

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/3/tickets/bulk-transition \
  -H 'content-type: application/json' \
  --data '{
    "ticketIds": [4, 5, 6],
    "laneName": "Done"
  }'
```

## Set Blocker

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/7 \
  -H 'content-type: application/json' \
  --data '{
    "blockerIds": [6]
  }'
```

## Set Parent

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/5 \
  -H 'content-type: application/json' \
  --data '{
    "parentTicketId": 4
  }'
```

## Add Comment

```bash
curl -s -X POST http://127.0.0.1:3000/api/tickets/6/comments \
  -H 'content-type: application/json' \
  --data '{
    "bodyMarkdown": "Confirmed on local UI and API."
  }'
```

## Edit Comment

Read the single comment and review its body. Keep the `ETag` exactly as returned, including its quotes.

```bash
curl -i http://127.0.0.1:3000/api/comments/12
COMMENT_ETAG='"paste-the-reviewed-tag-here"'
```

Then send the reviewed tag with the edit. After a 412, re-read the comment and review the changes before writing again.

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/comments/12 \
  -H "If-Match: $COMMENT_ETAG" \
  -H 'content-type: application/json' \
  --data '{
    "bodyMarkdown": "Confirmed on local UI, API, and archive flow."
  }'
```

## Delete Comment

Fetch and review the comment again before deleting it, then set `COMMENT_ETAG` to that response's quoted `ETag`.

```bash
curl -s -X DELETE http://127.0.0.1:3000/api/comments/12 -H "If-Match: $COMMENT_ETAG"
```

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

## Archive Ticket

Read the ticket and capture its response `ETag` first.

```bash
URL=http://127.0.0.1:3000/api/tickets/6
REVIEW_DIR=$(mktemp -d)
curl -sS --fail-with-body -D "$REVIEW_DIR/headers" "$URL" -o "$REVIEW_DIR/data.json"
jq . "$REVIEW_DIR/data.json"
ETAG=$(awk 'tolower($1) == "etag:" { sub(/\r$/, "", $2); print $2 }' "$REVIEW_DIR/headers")
```

Review the ID, title and current state before archiving.

```bash
curl -sS --fail-with-body -X PATCH "$URL/archive" \
  -H "If-Match: $ETAG" -H 'content-type: application/json' \
  --data '{"isArchived":true}'
```

Archiving preserves `isResolved`. To restore, read the ticket again and send `{"isArchived":false}` with the new `ETag`. After a 412, fetch the current state and review the change again.

Choose a destination if the original lane was deleted. Review the effects before confirming a restore that changes completion or reactivates blockers. Follow the [restoration contract](./migration-guide.md#upgrade-v1-10) for the 409 response details and `restore` fields; do not automatically detach conflicting relationships.

<a id="filter-tickets"></a>
## Filter Ticket Summaries

```bash
curl -s 'http://127.0.0.1:3000/api/boards/3/tickets?resolved=false'
curl -s 'http://127.0.0.1:3000/api/boards/3/tickets?lane_id=11'
curl -s 'http://127.0.0.1:3000/api/boards/3/tickets?tag=frontend'
curl -s 'http://127.0.0.1:3000/api/boards/3/tickets?archived=all'
curl -s 'http://127.0.0.1:3000/api/boards/3/tickets?archived=true&resolved=false'
curl -s 'http://127.0.0.1:3000/api/boards/3/tickets?q=sidebar'
curl -s 'http://127.0.0.1:3000/api/boards/3/tickets?q=%23123'
```

## Reorder One Ticket Within A Lane

If ticket 4 is in lane 9, specify the same `laneId` and a zero-based `position` to move it to the start. `laneId` is required. Specify another lane on the same board to move lanes and set the position in one request.

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/4/position \
  -H 'content-type: application/json' \
  --data '{ "laneId": 9, "position": 0 }'
```

To insert before or after ticket 5 (independent examples):

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/4/position \
  -H 'content-type: application/json' \
  --data '{ "laneId": 9, "beforeTicketId": 5 }'

curl -s -X PATCH http://127.0.0.1:3000/api/tickets/4/position \
  -H 'content-type: application/json' \
  --data '{ "laneId": 9, "afterTicketId": 5 }'
```

Anchor ticket 5 must belong to target lane 9 and must not be the moving ticket itself. Use these anchors instead of an index in a filtered view when some tickets are hidden. Precedence is `beforeTicketId`, then `afterTicketId`, then `position`. Success returns the updated ticket, and the server reindexes the other tickets.

Verify the resulting order using each ticket's `position`:

```bash
curl -s 'http://127.0.0.1:3000/api/boards/3/tickets?lane_id=9'
```

## Export Board

```bash
curl -s http://127.0.0.1:3000/api/boards/3/export > board-3.json
```

## Import Board

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/import \
  -H 'content-type: application/json' \
  --data @board-3.json
```

## Import Large Local Seed Data

`/api/boards/import` can also handle larger local-only payloads.

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/import \
  -H 'content-type: application/json' \
  --data @perf-5000-board.json
```

After import, check the list through the lightweight summary route.

```bash
curl -s 'http://127.0.0.1:3000/api/boards/6/tickets?resolved=false'
curl -s 'http://127.0.0.1:3000/api/boards/6/tickets?lane_id=20'
```

## Subscribe To Board Updates With SSE

```bash
curl -N http://127.0.0.1:3000/api/boards/3/events
```

```text
data: {"boardId":3,"event":"board_updated","sentAt":"2026-04-10T00:00:00.000Z"}
```

## List Comments

```bash
curl -s http://127.0.0.1:3000/api/tickets/6/comments
```

## List Activity

```bash
curl -s http://127.0.0.1:3000/api/tickets/6/activity
```

The list is newest first, with higher activity IDs first when timestamps match. New ticket edits store `details.changeVersion: 1` and changed fields in `details.changes`. Each recorded field has `before` and `after` values. Read array membership by ID. A label is the name at the time of the operation. Earlier activity can lack fields, while an explicit null or empty value is known.

Use `GET /api/tickets/6/activity?compact=true` to omit large recorded text from the list. When `details.bodyDetailsDeferred` is true, read the full entry from `GET /api/tickets/6/activity/:activityId` using its returned ID.

### Compare ticket views

`GET /api/tickets/6/change-snapshot` returns comparable field values and the committed `activityThrough` watermark from the same SQLite read transaction. Keep a prior snapshot to compare the values in `state`. Compare snapshots within the same `series`. The pair `revision`, `activityThrough` orders observations within that series. `?metadataOnly=true` returns only the series and the ticket's fingerprint for an update check.

`GET /api/tickets/6/activity?compact=true&after=20&through=34` returns recorded operations where `20 < id <= 34`, in descending ID order. Check that its series matches your snapshots before using the records. `historyPossiblyIncomplete` warns that a deleted operation may overlap the interval. Equal endpoint values can have operations between them, and old operations may have missing details. For a deferred bounded entry, include `?series=...` on the single-entry GET to reject data from a different series.

## Get Relations

```bash
curl -s http://127.0.0.1:3000/api/tickets/6/relations
```

## Transition By Lane Name

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/6/transition \
  -H 'content-type: application/json' \
  --data '{
    "laneName": "Done"
  }'
```

## Request Bodies And Content-Type

Send `Content-Type: application/json` when sending a JSON body. Omit it for bodyless GET / DELETE requests. DELETE endpoints that do not require a body also accept an empty body with this header. Empty bodies on POST / PATCH endpoints that require a body, and malformed JSON bodies, return 400.

## API Filtering, Lane Reordering, And Body Appends

### Filter By Lane Name Or Parent

`GET /api/boards/:boardId/tickets?lane=Doing&resolved=false&parent=101` combines an exact lane name with a direct parent filter. `parent=none` selects root tickets. Unknown lane names or unmatched parent IDs return an empty list. Choose one of `lane`, `lane_id`, and `lane_ids`.

`GET /api/boards/:boardId/tickets?lane_ids=11,12&tag_ids=3,4` matches tickets in one of the selected lanes that have at least one of the selected tags. Omit either list to include all values for that field. Use `tag` to filter by one exact tag name.

### Read Recent Comments

`GET /api/tickets/:ticketId/comments?limit=2&order=desc` returns the latest two comments. `limit` accepts 1–100; omit it for all comments. `order` accepts `asc` / `desc`, defaulting to the existing newest-first `desc` order. Equal timestamps use comment ID in the same direction as a tie breaker.

### Reorder A Lane In One Request

Send `{ "ticketIds": [103, 101] }` to `POST /api/lanes/:laneId/tickets/reorder` to place those non-archived tickets first. Omitted tickets follow in their original relative order; archived tickets remain last in their relative order. An empty array is a no-op. Other-lane, missing, duplicate, or archived IDs reject the entire operation with 400. A missing lane returns 404. Validation and writes share one transaction; concurrent requests serialize, with the later request applied to the latest order. The response contains non-archived lane ticket summaries.

### Append To A Ticket Body

Send `{ "appendMarkdown": "\n\n- Additional task" }` to `PATCH /api/tickets/:ticketId`. The latest body is read and appended within a transaction. No separator is inserted automatically. Empty text or combining with `bodyMarkdown` returns 400. The resulting body is limited to 64 MiB UTF-8. This is not idempotent: verify the body after an ambiguous failure before retrying. It does not protect against another client replacing the entire body.

### Register MR/PR External References

Use `PUT /api/tickets/:ticketId/external-references/:kind` with `resourceType: "pull_request"` for a PR or `resourceType: "merge_request"` for an MR, along with `provider`, `instanceUrl`, `projectKey`, `issueKey`, `displayRef`, and `url`. The same ticket/kind is replaced on PUT; use distinct kinds such as `pr-main` / `mr-followup` for multiple references. Read them through the ticket's `externalReferences`. For GitHub pull requests and GitLab merge requests, call `POST /api/tickets/:ticketId/external-references/:kind/refresh` to let Kanbalone fetch status with its configured provider credentials. No state value is supplied by the caller and no periodic fetch runs. `changeRequestStatus` returns `state` (`open`, `closed`, `merged`, or null), `isDraft`, `fetchedAt`, `attemptedAt`, and a sanitized `error`. A null snapshot means no attempt since the link was set. A failed attempt returns 502 and retains the last successful state; GET the ticket to inspect it. A superseded refresh or changed reference returns 409. PUT resets that reference’s cached status, including when replacing it with the same URL. These references never become tracked Issue imports.

```bash
curl -sG http://127.0.0.1:3000/api/boards/3/tickets \
  --data-urlencode 'lane=Doing' --data-urlencode 'parent=101' --data-urlencode 'resolved=false'
curl -s 'http://127.0.0.1:3000/api/tickets/101/comments?limit=2&order=desc'
curl -s -X POST http://127.0.0.1:3000/api/lanes/9/tickets/reorder \
  -H 'content-type: application/json' --data '{"ticketIds":[103,101]}'
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/101 \
  -H 'content-type: application/json' --data '{"appendMarkdown":"\n\n- Additional task"}'
curl -s -X PUT http://127.0.0.1:3000/api/tickets/101/external-references/pr-main \
  -H 'content-type: application/json' --data '{
    "provider":"github", "instanceUrl":"https://github.com", "resourceType":"pull_request",
    "projectKey":"example/project", "issueKey":"123", "displayRef":"example/project#123",
    "url":"https://github.com/example/project/pull/123"
  }'
```

### Add and safely unlink MR/PR URLs

For additive URL linking use `POST /api/tickets/:ticketId/change-request-links` with `{ "url": "https://github.com/owner/repo/pull/42" }`. The server generates a kind, rejects normalized duplicates with 409, and makes no external request. To unlink, send `DELETE /api/tickets/:ticketId/change-request-links/:referenceId` with `{ "expectedRevision": 0 }`, using the reference revision from your latest GET. Changed, deleted or re-added references return 409; the external MR/PR is unchanged. Legacy kind-based PUT/DELETE remain compatible; every PUT increments revision, including identical replacements.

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

<a id="replace-the-completion-lane-selection"></a>

## Replace The Completion Lane Selection

Read the current selection and impact counts, then apply the desired settings with the tag you reviewed. This example selects only lane 12.

```bash
URL=http://127.0.0.1:3000/api/boards/4/completion-lanes
REVIEW_DIR=$(mktemp -d)
curl -sS --fail-with-body -D "$REVIEW_DIR/headers" "$URL" -o "$REVIEW_DIR/settings.json"
jq . "$REVIEW_DIR/settings.json"
ETAG=$(awk 'tolower($1) == "etag:" { sub(/\r$/, "", $2); print $2 }' "$REVIEW_DIR/headers")
```

Review the counts for the lanes that will resolve or reopen before sending the write.

```bash
curl -sS --fail-with-body -X PUT "$URL" \
  -H "If-Match: $ETAG" -H 'content-type: application/json' \
  --data '{"laneIds":[12]}'
```

An empty selection clears all completion lanes. `ticketCount` includes archived tickets for review and concurrency checks; `liveTicketCount` counts the unarchived tickets affected by the setting. A changed lane set, completion flags or counts returns 412 without writes.

<a id="groups"></a>
## Groups

```bash
BASE=http://127.0.0.1:3000
BOARD_ID=3

# Active is the default. Include inactive Groups and sort by name.
curl -sS "$BASE/api/boards/$BOARD_ID/groups?status=all&sort=name&order=asc"

# Create a Group. Keep the returned id and revision.
curl -sS -X POST "$BASE/api/boards/$BOARD_ID/groups" \
  -H 'content-type: application/json' \
  --data '{"name":"First-use guide","descriptionMarkdown":"## Goal\n\nHelp people create their first ticket."}'

GROUP_ID=7
curl -sS "$BASE/api/groups/$GROUP_ID"
curl -sS "$BASE/api/boards/$BOARD_ID/tickets?groupId=$GROUP_ID&archived=all"
curl -sS "$BASE/api/boards/$BOARD_ID/tickets?ungrouped=true&q=guide"
```

### Set Group Membership

Send one PATCH to add or move the selected ticket to Group 7. Use `groupId:null` to remove membership. Replace the IDs with resources on the target board.

```bash
WORK_DIR=$(mktemp -d)
printf '%s\n' '{"ticketIds":[101],"groupId":7}' > "$WORK_DIR/membership.json"
curl -sS -X PATCH "$BASE/api/boards/$BOARD_ID/group-memberships" \
  -H 'content-type: application/json' --data-binary @"$WORK_DIR/membership.json" \
  -o "$WORK_DIR/membership-result.json" -w '%{http_code}\n'
cat "$WORK_DIR/membership-result.json"
```

If the response is `409 GROUP_CONFIRMATION_REQUIRED`, review `details.changedTicketIds` and `details.tickets`. Related archived parent/child tickets are excluded when expanding a live selection. Explicitly selecting an archived ticket returns `TICKET_ARCHIVED`; restore it before changing its membership. After confirming the impact, use `jq` to attach `details.expectedToken` to the same request.

```bash
jq --slurpfile result "$WORK_DIR/membership-result.json" \
  '. + {expectedToken:$result[0].details.expectedToken}' \
  "$WORK_DIR/membership.json" > "$WORK_DIR/apply.json"
curl -sS --fail-with-body -X PATCH "$BASE/api/boards/$BOARD_ID/group-memberships" \
  -H 'content-type: application/json' --data-binary @"$WORK_DIR/apply.json"
```

You can also call `POST /api/boards/:boardId/group-memberships/preview` before any update and use its top-level `expectedToken`. The token covers membership and parent/child changes. A stale token returns `409 STALE_GROUP_CONTEXT`. Review the updated state before trying again.

### Create A Ticket In A Group

```bash
curl -sS --fail-with-body -X POST "$BASE/api/boards/$BOARD_ID/tickets" \
  -H 'content-type: application/json' \
  --data '{"laneId":9,"title":"Improve first-use guidance","priority":2,"groupId":7}'
```

Creation with `parentTicketId` can also go directly to POST. If it returns `409 GROUP_CONFLICT`, review `details.candidates` and send the original creation body with `groupResolution:{groupId}` and `details.expectedToken` as `expectedToken`. `POST /api/boards/:boardId/tickets/preview` is available to review the candidates in advance.

Include `"newTagNames":["Review notes"]` in a ticket create or update body to resolve the names and assign the tags in the same write. Names are trimmed and matched against tags on that board, with exact names preferred. An update that omits `tagIds` keeps the current selection and adds the resolved tags. When `tagIds` is supplied, the new selection contains those IDs plus the resolved tags. A failed write rolls back tag creation and assignment together.

### Save Parent/Child Changes Atomically

For a single attach or detach, PATCH the child's `parentTicketId` with the child's `If-Match`. This example replaces the parent's full child set with 102 and 303. Supply the previously observed parent of every newly selected child, here 303.

```bash
curl -sS --fail-with-body "$BASE/api/tickets/101" > "$WORK_DIR/ticket.json"
TICKET_ETAG=$(jq -r '.etag' "$WORK_DIR/ticket.json")
curl -sS --fail-with-body "$BASE/api/tickets/303" > "$WORK_DIR/selected-child.json"
jq --slurpfile child "$WORK_DIR/selected-child.json" \
  '{childTicketIds:[102,303],
    expectedSelectedParents:[{ticketId:$child[0].id,parentTicketId:$child[0].parentTicketId}]}' \
  "$WORK_DIR/ticket.json" > "$WORK_DIR/edit.json"
curl -sS -X PATCH "$BASE/api/tickets/101" \
  -H "If-Match: $TICKET_ETAG" -H 'content-type: application/json' --data-binary @"$WORK_DIR/edit.json" \
  -o "$WORK_DIR/edit-result.json" -w '%{http_code}\n'
cat "$WORK_DIR/edit-result.json"
```

On `409 GROUP_CONFLICT`, review the changes and select an intended Group from `details.candidates`. If Group 7 is the intended candidate, add it with the token and repeat the same edit.

```bash
jq --slurpfile result "$WORK_DIR/edit-result.json" \
  '. + {expectedToken:$result[0].details.expectedToken,groupResolution:{groupId:7}}' \
  "$WORK_DIR/edit.json" > "$WORK_DIR/edit-apply.json"
curl -sS --fail-with-body -X PATCH "$BASE/api/tickets/101" \
  -H "If-Match: $TICKET_ETAG" -H 'content-type: application/json' --data-binary @"$WORK_DIR/edit-apply.json"
```

The first PATCH saves the entire edit when no Group conflict occurs. To preview a full child-set replacement with `POST /api/tickets/101/change-preview`, include the parent's original `editToken` as `expectedEditToken` in both the preview and the applied edit body. On a stale response, read and reconcile the current state before retrying.

<a id="edit-or-delete-a-group"></a>
### Edit Or Delete A Group

```bash
curl -sS --fail-with-body "$BASE/api/groups/$GROUP_ID" > "$WORK_DIR/group.json"
GROUP_ETAG=$(jq -r '.etag' "$WORK_DIR/group.json")
curl -sS --fail-with-body -X PATCH "$BASE/api/groups/$GROUP_ID" \
  -H "If-Match: $GROUP_ETAG" -H 'content-type: application/json' \
  --data '{"name":"First-use improvements"}'
```

Delete only after reviewing that the Group has no unarchived members, including completed tickets. Archived-only Groups can be deleted: their tickets remain archived and become ungrouped. After an edit, use the new tag from the response or re-read the Group for the deletion decision. Pass the reviewed archive count to detect changes before deletion.

```bash
curl -sS --fail-with-body "$BASE/api/groups/$GROUP_ID" > "$WORK_DIR/group.json"
GROUP_ETAG=$(jq -r '.etag' "$WORK_DIR/group.json")
python3 "${CODEX_HOME:-$HOME/.codex}/skills/kanbalone-api/scripts/kanbalone_api.py" \
  --base "$BASE" DELETE "/api/groups/$GROUP_ID?expectedArchivedTicketCount=$(jq -r '.archivedTicketCount' "$WORK_DIR/group.json")" --header "If-Match: $GROUP_ETAG"
```

## Saved cross-board views

This API is available starting in v1.4.0. Discover board and tag IDs with `GET /api/custom-views/catalog`. The examples use synthetic IDs.

Create a definition with `POST /api/custom-views`:

```json
{
  "name": "Review queue",
  "scope": "selected",
  "boardIds": [1, 2],
  "rules": [
    {"boardId": 1, "mode": "tags", "tagIds": [3, 4]},
    {"boardId": 2, "mode": "all", "tagIds": []}
  ],
  "completion": "open",
  "showBody": true,
  "showLatestComment": true
}
```

`GET /api/custom-views` lists each view's `id`, `name`, `version` and `etag`. Read a single view for its full definition and `ETag`, then PUT the desired definition with `If-Match`. Delete with the reviewed list or detail tag in `If-Match`. On 412, reconcile the saved definition and draft before retrying.

`scope: "all"` considers every current board and future additions. Each board still needs its own rule. Missing rules are unset (zero matches), `mode: "tags"` with an empty `tagIds` array also matches nothing, and only explicit `mode: "all"` disables tag filtering. Tags are OR within their own board. Deleted references are reported in `warnings` and never broaden a query. Same-name new boards or tags have different IDs. `completion` is `open`, `done` or `all`; archived tickets are excluded.

Read without saving by posting `{definition, limit: 50}` to `POST /api/custom-views/query`. The result contains `total`, `boardCounts`, `warnings`, `tickets`, `nextCursor` and `revision`. Counts cover all matches at the time of that read. The default limit is 50 and the maximum is 100. Follow `nextCursor` with the same definition. Edits leave the cursor usable, though tickets that change order or matching status may repeat or be skipped. A malformed cursor or a cursor for different conditions returns 400. A recognized legacy format returns 409 `stale_cursor`; start without a cursor in that case.

By default, rows follow board order, lane order and ticket position, with IDs breaking ties. Body and latest-comment excerpts are returned only when enabled, bounded to 360 Unicode code points. The latest comment is the newest by creation time, then ID. It has a timestamp but no author field. Use `GET /api/custom-views/tickets/:ticketId/text?field=body`, or `field=comment&commentId=N`, to expand exact original Markdown. A comment ID must belong to the ticket.

`GET /api/custom-views/events` emits invalidation events (`views_updated` or `board_updated`); it is not a durable event log. Re-query on reconnect and after returning from ticket details. Changing or deleting a view never changes its matching tickets. Full DB backups retain view definitions; single-board JSON exports do not transfer them.

### Inbox actions

The API accepts both `classic` and `inbox` for `presentation` for compatibility. Both open the inbox. To request action tokens with any sort, pass `includeActionToken: true` alongside `definition` in the query body. Query with `sort: "latest_comment_asc"` to merge boards by latest comment time, oldest first, then tickets without comments. This query always includes the latest comment excerpt and an opaque `actionToken`. When data changes, restart from the beginning on 409 `stale_cursor`.

Read `GET /api/boards/7/inbox-actions`. To replace the board’s presets, PUT the full list to the same URL with the version you read. This example assumes version 0 and lane 12 on board 7.

```json
{"expectedVersion":0,"actions":[{"id":"approve","name":"Approve","commentMarkdown":"OK","laneId":12,"removeTagIds":[],"requiresSupplement":false}]}
```

To apply it, POST to `/api/tickets/42/inbox-actions` with a fresh request ID, the ticket token from the query, and the reviewed settings version. Substitute actual values for the example IDs, token and version.

```json
{"requestId":"review-42-1","expectedActionToken":"42:3","actionId":"approve","expectedActionsVersion":1}
```

Include `supplement` only when required. For a manual answer, replace both preset fields with one or more of `commentMarkdown`, `laneId` and `removeTagIds`. The changes commit together. Retry an uncertain submission with the same request ID and identical payload. On conflict, refresh and review before acting again. To undo, POST `{}` to `/api/tickets/42/inbox-actions/review-42-1/undo`. Later changes or a reply that is no longer local can prevent undo.

### Lane filters and ordering (v1.5.0)

The catalog also returns each board's `lanes` in lane order. Each rule accepts `laneMode: "all" | "selected"` and `laneIds`. Use `all` with `[]` for unrestricted lanes, or `selected` with IDs from that board. Selected lanes match with OR, together with the tag and completion predicates using AND. An empty selected set matches nothing. Deleted lane references produce `missing_lane` warnings; IDs are not rebound by name. Creating or updating a saved view rejects a lane belonging to another board. An unsaved query reports it as a missing lane in that board; only valid selected lanes can match.

The definition accepts `sort: "position_asc" | "content_activity_desc" | "priority_desc"`. Board order is unchanged. Within each board, the latter two sort by recorded body/comment activity or priority descending, then use existing lane/ticket order for ties. Sorting precedes pagination. Reset the cursor when changing the definition.

For example, a rule can be `{"boardId":1,"mode":"all","tagIds":[],"laneMode":"selected","laneIds":[11,12]}`, with `"sort":"priority_desc"` on the definition. These are synthetic IDs; discover your own with the catalog.

Old definitions and create/query requests without these fields default to all lanes and `position_asc`. On update, omitting `sort` retains its saved value; omitting both lane fields retains the saved lane condition for the same board. To remove a restriction, explicitly send `laneMode: "all", laneIds: []`. Send both lane fields together.

Content activity advances for an actual body change or comment post/content edit, not title, tag, lane or priority changes or comment deletion. It is independent of excerpt visibility and of which comment is displayed as the latest. Historical body-edit times are unknown; migration uses recorded creation/comment times rather than the upgrade time or general ticket update time. Full DB backup restores the history; board JSON import creates new tickets/comments and starts their activity at import time.

<a id="install-skill"></a>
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
