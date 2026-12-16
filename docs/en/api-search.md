# Find and reorder tickets

Filter a board and change the order within a lane. For moves between lanes, see [Create and move tickets](./api-tickets.md). Substitute your own IDs and names in these examples.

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

## Filter By Lane Name Or Parent

`GET /api/boards/:boardId/tickets?lane=Doing&resolved=false&parent=101` combines an exact lane name with a direct parent filter. `parent=none` selects root tickets. Unknown lane names or unmatched parent IDs return an empty list. Choose one of `lane`, `lane_id`, and `lane_ids`.

`GET /api/boards/:boardId/tickets?lane_ids=11,12&tag_ids=3,4` matches tickets in one of the selected lanes that have at least one of the selected tags. Omit either list to include all values for that field. Use `tag` to filter by one exact tag name.

```bash
curl -sG http://127.0.0.1:3000/api/boards/3/tickets \
  --data-urlencode 'lane=Doing' --data-urlencode 'parent=101' --data-urlencode 'resolved=false'
```

<a id="paged-ticket-lists"></a>
## Paged ticket lists

Existing requests without `limit` and `cursor` still return the full list in the existing order and response shape. Use documentation matching your running release.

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

## Reorder A Lane In One Request

Send `{ "ticketIds": [103, 101] }` to `POST /api/lanes/:laneId/tickets/reorder` to place those non-archived tickets first. Omitted tickets follow in their original relative order; archived tickets remain last in their relative order. An empty array is a no-op. Other-lane, missing, duplicate, or archived IDs reject the entire operation with 400. A missing lane returns 404. Validation and writes share one transaction; concurrent requests serialize, with the later request applied to the latest order. The response contains non-archived lane ticket summaries.

```bash
curl -s -X POST http://127.0.0.1:3000/api/lanes/9/tickets/reorder \
  -H 'content-type: application/json' --data '{"ticketIds":[103,101]}'
```

[All API examples](./api-examples.md)
