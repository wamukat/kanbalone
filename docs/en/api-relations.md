# Link tickets

Use blockers for prerequisites and a parent for work that belongs together. Parent and child links are one level deep. Review [Group membership](./api-groups.md#groups) if both tickets belong to Groups. Substitute your own IDs and names in these examples.

## Read ticket relations

```bash
curl -s http://127.0.0.1:3000/api/tickets/6/relations
```

## Relation picker candidates

`GET /api/boards/3/relation-candidates?limit=200` includes active and archived tickets in ascending ID order. Each ticket contains `id`, `title`, `parentTicketId`, `priority`, `blockerIds`, and `isResolved`.

Supply `limit=1..200` on every request. The order is always `id_asc`, which you may supply explicitly. Follow `page.nextCursor` until it is null, using the same board and endpoint. Each page includes `X-Kanbalone-Ticket-Revision` and `page.total`, the full board ticket count at the time of that read.

## Set a blocker

Ticket 7 depends on ticket 6. Include any blockers you want to keep because `blockerIds` replaces the list.

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/7 \
  -H 'content-type: application/json' \
  --data '{
    "blockerIds": [6]
  }'
```

## Set a parent

Set ticket 4 as the parent of ticket 5. Use `null` for `parentTicketId` to remove the parent.

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/5 \
  -H 'content-type: application/json' \
  --data '{
    "parentTicketId": 4
  }'
```

[All API examples](./api-examples.md)
