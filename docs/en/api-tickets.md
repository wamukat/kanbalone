# Create and move tickets

Move a ticket between lanes to complete or reopen it. Archive it to hide it from the default list while preserving its current completion state. Use your own IDs. Examples that extract response fields use `jq`.

## Find the completion lane first

```bash
curl -sS --fail-with-body http://127.0.0.1:3000/api/boards/3 \
  | jq '.lanes[] | {id, name, isCompletionLane}'
```

Here, lane 11 (Done) is a completion lane and lane 9 (Todo) is a normal lane. Complete a ticket by moving it to the completion lane. Check `isResolved` in the response. See the [migration table](./migration-guide.md#deprecated-api-removal) for the retired `isCompleted` alias.

To change how a lane works, [review the completion lane selection](./api-boards.md#replace-the-completion-lane-selection) first. Changing a lane setting affects all unarchived tickets in that lane.

## Create a ticket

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

Include `"newTagNames":["Review notes"]` in a ticket create or update body to resolve the names and assign the tags in the same write. Names are trimmed and matched against tags on that board, with exact names preferred. An update that omits `tagIds` keeps the current selection and adds the resolved tags. When `tagIds` is supplied, the new selection contains those IDs plus the resolved tags. A failed write rolls back tag creation and assignment together.

## Append To A Ticket Body

Send `{ "appendMarkdown": "\n\n- Additional task" }` to `PATCH /api/tickets/:ticketId`. The latest body is read and appended within a transaction. No separator is inserted automatically. Empty text or combining with `bodyMarkdown` returns 400. The resulting body is limited to 64 MiB UTF-8. This is not idempotent: verify the body after an ambiguous failure before retrying. It does not protect against another client replacing the entire body.

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/101 \
  -H 'content-type: application/json' --data '{"appendMarkdown":"\n\n- Additional task"}'
```

## Transition By Lane Name

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/6/transition \
  -H 'content-type: application/json' \
  --data '{
    "laneName": "Done"
  }'
```

<a id="move-ticket-to-done-and-mark-resolved"></a>
## Complete a ticket

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/6 \
  -H 'content-type: application/json' \
  --data '{
    "laneId": 11
  }'
```

<a id="move-ticket-back-to-todo-and-reopen"></a>
## Reopen a ticket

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

## Change the priority of several tickets

Read the current priorities, then send each ticket ID with its observed priority. A `409 STALE_BULK_PRIORITY` means at least one selected ticket has moved, been deleted, or changed priority. Review the current selection before retrying. Successful responses include `tickets` and `changedTicketIds`.

```bash
curl -sS -X POST http://127.0.0.1:3000/api/boards/3/tickets/bulk-priority \
  -H 'content-type: application/json' \
  --data '{"tickets":[{"id":4,"expectedPriority":1},{"id":5,"expectedPriority":2}],"priority":3}'
```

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

[All API examples](./api-examples.md)
