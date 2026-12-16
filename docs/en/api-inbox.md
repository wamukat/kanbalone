# Work with inboxes

Review tickets across boards. The API uses `custom-views` for inbox filters and saved views.

## Save a cross-board view

Discover board and tag IDs with `GET /api/custom-views/catalog`. The examples use synthetic IDs.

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

## Filter by lane and sort

The catalog also returns each board's `lanes` in lane order. Each rule accepts `laneMode: "all" | "selected"` and `laneIds`. Use `all` with `[]` for unrestricted lanes, or `selected` with IDs from that board. Selected lanes match with OR, together with the tag and completion predicates using AND. An empty selected set matches nothing. Deleted lane references produce `missing_lane` warnings; IDs are not rebound by name. Creating or updating a saved view rejects a lane belonging to another board. An unsaved query reports it as a missing lane in that board; only valid selected lanes can match.

The definition accepts `sort: "position_asc" | "content_activity_desc" | "priority_desc"`. Board order is unchanged. Within each board, the latter two sort by recorded body/comment activity or priority descending, then use existing lane/ticket order for ties. Sorting precedes pagination. Reset the cursor when changing the definition.

For example, a rule can be `{"boardId":1,"mode":"all","tagIds":[],"laneMode":"selected","laneIds":[11,12]}`, with `"sort":"priority_desc"` on the definition. These are synthetic IDs; discover your own with the catalog.

Old definitions and create/query requests without these fields default to all lanes and `position_asc`. On update, omitting `sort` retains its saved value; omitting both lane fields retains the saved lane condition for the same board. To remove a restriction, explicitly send `laneMode: "all", laneIds: []`. Send both lane fields together.

Content activity advances for an actual body change or comment post/content edit, not title, tag, lane or priority changes or comment deletion. It is independent of excerpt visibility and of which comment is displayed as the latest. Historical body-edit times are unknown; migration uses recorded creation/comment times rather than the upgrade time or general ticket update time. Full DB backup restores the history; board JSON import creates new tickets/comments and starts their activity at import time.

## Inbox actions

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

[All API examples](./api-examples.md)
