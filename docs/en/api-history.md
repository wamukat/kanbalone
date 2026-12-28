# Track activity and patches

Record who made a change, compare activity since your last read, or attach a code patch to a ticket. Substitute your own IDs and names in these examples.

## Record the updater

Include an optional `updater` in the JSON of an operation that writes ticket or Group activity. Omission records `API`. Supply 1–80 valid Unicode characters with at least one non-whitespace character and no control characters. Valid names are recorded as supplied. `null`, an empty string, or any other invalid value returns HTTP 400.

```bash
curl -fsS -X PATCH http://127.0.0.1:3000/api/tickets/42 \
  -H 'content-type: application/json' \
  --data '{"bodyMarkdown":"Reviewed and verified.","updater":"Reviewer"}'

curl -fsS http://127.0.0.1:3000/api/tickets/42/activity
```

For a history-writing operation that can run without a body, such as deleting a comment or refreshing a remote issue, send an optional JSON object containing just `updater`. Existing parameters and headers still apply. For bulk changes, each resulting activity entry records the same updater. A comment's `updater` records its creation value. The ticket activity records the updater of each edit separately. Historical records without an updater return `null`. See [OpenAPI](https://github.com/wamukat/kanbalone/blob/main/docs/openapi.yaml) for the supported operations.

## Read activity across tickets

```bash
curl -fsSG http://127.0.0.1:3000/api/activity \
  --data-urlencode 'boardId=3' \
  --data-urlencode 'updater=Reviewer' \
  --data-urlencode 'kind=comment' \
  --data-urlencode 'limit=50'
```

Each filter is optional. The board is the one recorded on the entry, even if the ticket later moves. The updater filter matches the recorded name exactly. The `kind` filter accepts `group` for Group membership changes, `task` for Task operations, `comment` for comment operations, and `ticket` for other ticket operations. The response includes compact activity entries ordered newest first, the available updater names, and a `nextCursor` for older entries. Pass that cursor as `cursor` with the same filters. A null cursor means you reached the end. For an entry with deferred text, use the single-entry endpoint with its `subjectTicketId` and activity `id`.

## Read ticket activity

```bash
curl -s http://127.0.0.1:3000/api/tickets/6/activity
```

The list is newest first, with higher activity IDs first when timestamps match. New ticket edits store `details.changeVersion: 1` and changed fields in `details.changes`. Each recorded field has `before` and `after` values. Read array membership by ID. A label is the name at the time of the operation. Earlier activity can lack fields, while an explicit null or empty value is known.

Use `GET /api/tickets/6/activity?compact=true` to omit large recorded text from the list. When `details.bodyDetailsDeferred` is true, read the full entry from `GET /api/tickets/6/activity/:activityId` using its returned ID.

New `ticket_created` and `task_created` entries with text keep the original body in `details.bodyMarkdown` on the full entry. Compact entries retain `details.bodyExcerpt` and set `details.bodyDetailsDeferred` when the original text can be retrieved. When the excerpt was shortened or flattened from multiple lines, `details.bodyExcerptShortened` is true. Earlier ticket creation entries may lack a recorded body, and older Task creation entries may contain only an excerpt.

## Compare ticket views

`GET /api/tickets/6/change-snapshot` returns comparable field values and the committed `activityThrough` watermark from the same SQLite read transaction. Keep a prior snapshot to compare the values in `state`. Compare snapshots within the same `series`. The pair `revision`, `activityThrough` orders observations within that series. `?metadataOnly=true` returns only the series and the ticket's fingerprint for an update check.

`GET /api/tickets/6/activity?compact=true&after=20&through=34` returns recorded operations where `20 < id <= 34`, in descending ID order. Check that its series matches your snapshots before using the records. `historyPossiblyIncomplete` warns that a deleted operation may overlap the interval. Equal endpoint values can have operations between them, and old operations may have missing details. For a deferred bounded entry, include `?series=...` on the single-entry GET to reject data from a different series.

## Subscribe to board updates with SSE

```bash
curl -N http://127.0.0.1:3000/api/boards/3/events
```

```text
data: {"boardId":3,"event":"board_updated","sentAt":"2026-04-10T00:00:00.000Z"}
```

By default the stream covers only the requested board. Append `?additions=true` to receive a `board_created` message on the same connection when another client creates a board with `POST /api/boards`. Its `boardId` identifies the new board. Read `GET /api/boards` for the current order on connection, reconnection and creation. The stream does not replay missed events.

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

[All API examples](./api-examples.md)
