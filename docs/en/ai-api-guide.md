# Kanbalone API guide

Use `curl` to choose a board, create a ticket and mark it complete. With an existing board, the first two steps are read-only.

<a id="recommended-workflow"></a>
## 1. Check the connection

Start Kanbalone and run these commands in a terminal. Adjust `BASE` if your server uses a different address.

```bash
BASE=http://127.0.0.1:3000
curl -fsS "$BASE/api/meta"
curl -fsS "$BASE/api/boards"
```

Check `version` in the first response. Pick a board’s `id` from `boards` in the second. Replace the example IDs below with your own.

If `boards` is empty, [create a board](./api-examples.md#create-board) before listing boards again.

## 2. Check lanes and tickets

```bash
BOARD=3
curl -fsS "$BASE/api/boards/$BOARD"
curl -fsS "$BASE/api/boards/$BOARD/tickets?resolved=false"
```

In the board’s `lanes`, find the ID of your starting lane and a lane with `isCompletionLane: true`. The second command lists open tickets so you can check for existing work.

If there is no completion lane, check the [lane settings](./api-examples.md#replace-the-completion-lane-selection) before step 4.

## 3. Create a ticket

The remaining steps write data. This example creates “Book a room” in lane 9. Keep the returned ticket’s `id`.

```bash
curl -sS --fail-with-body "$BASE/api/boards/$BOARD/tickets" \
  -H 'Content-Type: application/json' \
  --data '{"laneId":9,"title":"Book a room"}'
```

<a id="important-semantics"></a><a id="ticket-states-and-operations"></a><a id="1-completion-comes-from-the-lane"></a><a id="mark-a-ticket-resolved"></a>
## 4. Complete the ticket

This example moves ticket 42 to completion lane 11. Read the ticket first and check its title and current lane.

```bash
TICKET=42
curl -i "$BASE/api/tickets/$TICKET"
```

Copy the `ETag` response header value, including the quotes, and replace `"ETAG"` below. Send only the fields you want to change.

```bash
curl -sS --fail-with-body -X PATCH "$BASE/api/tickets/$TICKET" \
  -H 'If-Match: "ETAG"' \
  -H 'Content-Type: application/json' \
  --data '{"laneId":11}'
```

<a id="6-archive-state-is-separate-from-completion"></a><a id="6-completion-and-archiving"></a>
### Completion and archiving

- **Completion** follows the lane. Check that the response shows `isResolved: true`. This field is read-only. To reopen the ticket, move it to a normal lane.
- **Archiving** hides the ticket from the default list and preserves its completion state. Restoring applies the destination lane’s current setting. [Archive and restore example](./api-examples.md#archive-ticket)

<a id="error-handling"></a><a id="concurrent-changes"></a>
## When a write fails

| Response | Next step |
| --- | --- |
| 409 | Check `code` and `details` for conflicts or changes requiring confirmation. |
| 412 | Read the current state and reconcile your edits before retrying. |
| 428 | Check the [required conditions for this operation](./api-examples.md#write-conditions). |
| 5xx or no response | The change may have been saved. Check the list or body before creating a ticket or appending text again. |

If a comment might have reached an external issue, stop automatic retries and [check the destination](./api-examples.md#remote-comments).

<a id="common-patterns"></a>
<a id="implementation-records"></a><a id="ticket-tasks"></a><a id="paged-ticket-lists"></a><a id="codex-skill"></a>
## Find an example

- [Pagination](./api-examples.md#paged-ticket-lists) · [Search tickets](./api-examples.md#filter-tickets) · [Move several tickets](./api-examples.md#bulk-transition) · [Comments](./api-examples.md#add-comment) · [Tasks](./api-examples.md#ticket-tasks) · [Groups](./api-examples.md#groups)
- [Import issues](./api-examples.md#remote-issues) · [Implementation records](./api-examples.md#implementation-records) · [Install the Codex Skill](./api-examples.md#install-skill)
- Check `GET /api/docs` and `GET /openapi.json` for your running version. See the [migration guide](./migration-guide.md#deprecated-api-removal) for retired APIs.

### Browser origin policy

Browser writes require the same origin. If a reverse proxy changes the public URL, set `KANBALONE_PUBLIC_ORIGIN` on the server to the exact public origin, such as `https://kanbalone.example`. Kanbalone has no built-in authentication. Keep it off untrusted networks.
