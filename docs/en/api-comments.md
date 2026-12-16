# Tasks and comments

Use Tasks for individual checks and comments for discussion. For external issues, see [sending and reconciling comments](./api-remote.md#remote-comments). Substitute your own IDs and names in these examples.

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

## List comments

```bash
curl -s http://127.0.0.1:3000/api/tickets/6/comments
```

## Read Recent Comments

`GET /api/tickets/:ticketId/comments?limit=2&order=desc` returns the latest two comments. `limit` accepts 1–100; omit it for all comments. `order` accepts `asc` / `desc`, defaulting to the existing newest-first `desc` order. Equal timestamps use comment ID in the same direction as a tie breaker.

```bash
curl -s 'http://127.0.0.1:3000/api/tickets/101/comments?limit=2&order=desc'
```

## Add Comment

```bash
curl -s -X POST http://127.0.0.1:3000/api/tickets/6/comments \
  -H 'content-type: application/json' \
  --data '{
    "bodyMarkdown": "Confirmed on local UI and API."
  }'
```

## Edit a comment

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

## Delete a comment

Fetch and review the comment again before deleting it, then set `COMMENT_ETAG` to that response's quoted `ETag`.

```bash
curl -s -X DELETE http://127.0.0.1:3000/api/comments/12 -H "If-Match: $COMMENT_ETAG"
```

[All API examples](./api-examples.md)
