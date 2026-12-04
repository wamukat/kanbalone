---
name: kanbalone-api
description: "Operate Kanbalone kanban boards through the HTTP API only. Use when the user asks Codex to inspect, create, update, move, comment on, transition, archive, import/export, or otherwise manage Kanbalone kanban tickets or boards without browser/UI interaction."
---

# Kanbalone API

Use Kanbalone's HTTP API for kanban operations. Do not use browser automation or UI clicks for this skill.

## Base URL

- Prefer a URL explicitly provided by the user, such as `http://127.0.0.1:3000/boards/4`.
- Derive the API base from that URL, for example `http://127.0.0.1:3000`.
- If no URL is provided, use `KANBALONE_URL` when set.
- If neither is available, default to `http://127.0.0.1:3000` and verify with `GET /api/health`.

## Tooling

Prefer the bundled helper for API calls:

```bash
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base http://127.0.0.1:3000 GET /api/boards
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base http://127.0.0.1:3000/boards/4 GET /api/health
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base http://127.0.0.1:3000 POST /api/tickets/95/comments '{"bodyMarkdown":"Started work."}'
```

The helper accepts either an origin URL or a Kanbalone page URL in `--base`; it normalizes page URLs such as `/boards/4` to the API origin. It prints formatted JSON, exits non-zero on HTTP errors, and reads JSON from the final argument or stdin. `curl` is also acceptable for simple calls.

Read [references/api.md](references/api.md) when you need exact endpoints, payload shapes, or examples.

Use `--body-file notes.md` to read UTF-8 Markdown into `bodyMarkdown` without hand-escaping JSON. An optional JSON argument supplies other fields; stdin is not read in this mode. Do not also provide `bodyMarkdown` or `appendMarkdown`.

```bash
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" POST /api/tickets/"$TICKET_ID"/comments --body-file notes.md
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" PATCH /api/tickets/"$TICKET_ID" --body-file body.md
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" POST /api/boards/"$BOARD_ID"/tickets '{"laneId":12,"title":"Task"}' --body-file body.md
```

Use repeatable `--header 'Name: Value'` with a JSON argument, piped JSON, or `--body-file`. The last value for a case-insensitive name wins. This lets you override the default `Accept: application/json` and the `Content-Type: application/json` set for requests with a body. The helper trims spaces around the value and accepts empty values. It rejects invalid names, control characters, and characters outside Latin-1. Custom headers are sent only on the initial request.

## Quick Recipes

### Attribute an operation

On versions that support operation attribution, include an optional top-level `updater` string in the JSON for history-writing operations. For example, use the name the user gave you when posting a comment.

```bash
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" POST /api/tickets/"$TICKET_ID"/comments '{"bodyMarkdown":"Reviewed the change.","updater":"Reviewer"}'
```

Omitting `updater` records `API`. Use up to 80 Unicode characters with at least one non-whitespace character and no control characters. A supplied value is stored as written. `GET /api/tickets/:ticketId/activity` shows who made each recorded change. The `updater` on a comment is its creation value, and edits have separate entries in activity. Historical records without an updater return `null`. See the [API reference](references/api.md#operation-updater) for writes that accept the field.

### Record a Task

Use a Task for an individual correction or check within a ticket.

```bash
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" \
  POST /api/tickets/"$TICKET_ID"/tasks --body-file check.md
```

Use the returned Task `number` to identify it. Set completion with `{done:true}` or `{done:false}` in one PATCH. Send the reviewed `revision` as `expectedRevision` when editing the body or deleting a Task. On a conflict, fetch the current Task and reconcile before retrying. See [Task endpoints](references/api.md#ticket-tasks).

Create a Markdown ticket:

```bash
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" POST /api/boards/"$BOARD_ID"/tickets '{
  "laneId": 12,
  "title": "Implement webhook settings",
  "bodyMarkdown": "# Goal\n\nAdd webhook settings.\n\n## Acceptance\n\n- [ ] Save endpoint URL\n- [ ] Send test notification",
  "priority": 2,
  "tagIds": [],
  "blockerIds": [],
  "parentTicketId": null,
  "isArchived": false
}'
```

Add a Markdown comment:

```bash
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" POST /api/tickets/"$TICKET_ID"/comments '{
  "bodyMarkdown": "Implemented in `abc1234`.\n\nVerification:\n\n- `pnpm check` passed"
}'
```

Change priority:

```bash
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" PATCH /api/tickets/"$TICKET_ID" '{"priority":4}'
```

Move within a board:

```bash
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" PATCH /api/tickets/"$TICKET_ID"/transition '{"laneName":"doing"}'
```

Reorder within the current lane (example: lane 12, move to the start):

```bash
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" PATCH /api/tickets/"$TICKET_ID"/position '{"laneId":12,"position":0}'
```

Resolve the current `laneId` first; `position` is zero-based. For placement before or after another ticket, use `beforeTicketId` or `afterTicketId` as described in [references/api.md](references/api.md).

Move to another board:

```bash
python3 ~/.codex/skills/kanbalone-api/scripts/kanbalone_api.py --base "$BASE" POST /api/tickets/"$TICKET_ID"/move '{"boardId":4,"laneId":12}'
```

## Completion And Acceptance

Completion comes from the lane's `isCompletionLane`, not its name. Read the board lanes before choosing a destination. Move tickets to resolve or reopen them; do not PATCH completion flags independently. Ticket writes reject `isResolved` / `isCompleted` with 400 even when the value matches the lane. Read the canonical `isResolved` response and use the `resolved` query filter; the `isCompleted` response and `completed` query aliases have been removed.

For a human acceptance workflow, hand completed AI work off to the normal `Acceptance` lane. The human moves accepted work to a completion lane. Changing a lane's completion attribute affects every ticket in it, including archived tickets; it is not a shortcut for resolving one ticket. Archive remains independent.

For board-wide completion configuration, use the atomic `PUT /api/boards/:boardId/completion-lanes` endpoint with the full desired selection and reviewed expectations for every lane. Read the [completion contract and example](references/api.md#lane-completion) before doing so. On 409, re-read and reassess the impact; do not blindly retry or fall back to individual PATCH calls to bypass the check.

## Paged ticket lists

On versions supporting pagination, use `GET /api/boards/:boardId/tickets?limit=200&order=id_asc` for bounded requests. Follow `page.nextCursor` until null, repeating the same filters/order and providing limit on every request (1..200; may change between pages). `page.total` is the full matching count, not the page length. Existing calls without limit/cursor retain full-list behavior.

`order` accepts `id_asc`, `position_asc`, `completed_desc`; `priority=1,3` is an optional OR filter applied before paging. Invalid arguments or mismatched cursor conditions return 400. On a ticket-list 409, discard partial results and restart without cursor; retry at most twice, then report the conflict. Do not interpret an unfetched parent/child as absent. Finish collecting a complete list before whole-set decisions or writes, or track processed IDs and make mutation retries safe. Never blindly replay writes after a read retry. See [API reference](references/api.md#paged-ticket-lists).

## Operating Workflow

1. Verify the instance:
   - `GET /api/health`
   - `GET /api/meta`

2. Resolve IDs before mutation:
   - List boards with `GET /api/boards`.
   - Read the board shell with `GET /api/boards/:boardId` to map lane and tag names to IDs.
   - Find tickets with `GET /api/boards/:boardId/tickets?q=...` or `GET /api/tickets/:ticketId`.
   - If the user did not specify a board for a test operation, prefer a clearly disposable board such as `empty`, `test`, or `sandbox`. If no safe board is obvious, ask before writing.

3. Mutate with the smallest specific API call:
   - Create tickets with `POST /api/boards/:boardId/tickets`.
   - Add work logs with `POST /api/tickets/:ticketId/comments`.
   - Reorder multiple tickets within one lane with `POST /api/lanes/:laneId/tickets/reorder` and a `ticketIds` prefix. Omitted unarchived tickets retain relative order after the prefix.
   - Append text with `PATCH /api/tickets/:ticketId` and `appendMarkdown`; include your own newlines, and verify before retrying after an ambiguous failure.
   - Filter summaries with `lane` (exact name), `parent` (direct parent ID or `none`), and `resolved`; use `limit` / `order` for recent comments. See [references/api.md](references/api.md) for contracts and examples.
   - Reorder within a lane or move to a specific position with `PATCH /api/tickets/:ticketId/position`.
   - Move between lanes by lane name with `PATCH /api/tickets/:ticketId/transition`.
   - Move between boards with `POST /api/tickets/:ticketId/move` after resolving the target `boardId` and `laneId`.
   - Archive or restore one ticket with the guarded `PATCH /api/tickets/:ticketId/archive` using the current archive version and board ID. Resolve or reopen by moving to the appropriate lane.

4. Verify after mutation:
   - Re-read the ticket or board.
   - After an ambiguous command response, confirm current state before resending. An already-applied transition or bulk action can write activity again.
   - Confirm the expected lane, board, priority, tags, comments, and resolved/archived state.
   - For reordering, list the target lane tickets and check their `position` fields.
   - For comment creation, read both `GET /api/tickets/:ticketId` and `GET /api/tickets/:ticketId/comments` when practical.

5. Report exact IDs, refs, and API result summaries to the user.

## Safety Rules

- Ask before destructive or high-impact operations unless the user explicitly requested them: deleting boards, lanes, tags, tickets, comments, bulk complete, bulk transition, bulk archive, or import into a production board.
- Do not mutate an arbitrary existing ticket for a smoke test. If the user asks to "try" an update without naming a target ticket, create a disposable test ticket first and update that ticket.
- Remember that `POST /api/boards/import` creates a new board from an export payload; it does not merge into an existing board.
- Use priority values only in the Kanbalone range: `1` low, `2` medium, `3` high, `4` urgent.
- Preserve existing fields when updating a ticket unless the API supports a partial change for the field you need.
- Prefer comments for audit trails when doing project work: record start, commit SHA, verification, review, release, or blockers.
- Avoid parallel writes to the same board or ticket when ordering matters. Sequentially add comments or apply dependent mutations in one thread of control.

## Common Comment Templates

Work start:

```text
Started work. Scope: <short scope>.
```

Commit/update:

```text
Implemented in `<sha>`.
Verification: `<command>` passed; `<command>` passed.
```

Release:

```text
Released as `<version>`.
Release: <url>
Verification: <short verification summary>.
```

Blocked:

```text
Blocked: <reason>.
Next needed: <specific action or decision>.
```

## Group Operations

Read the Group section of [references/api.md](references/api.md) before changing membership or parent/child links involving Groups.

- A ticket has at most one board-local Group. Parent/child membership is shared, including archived tickets; a child ID can therefore affect its parent and siblings.
- Use membership PATCH to set a destination Group or clear membership. When it returns `GROUP_CONFIRMATION_REQUIRED`, review the affected tickets and include `details.expectedToken` in the same request. Membership preview is also available.
- Preserve the original `editToken` from ticket detail when replacing the child set. Save the body and parent/child changes atomically; do not issue sequential child PATCH calls. Resolve a Group conflict only to a returned candidate consistent with the user's intent.
- Empty Groups are active. Nonempty Groups are active only while a member is unresolved and unarchived. There is no Group completion/archive action. `status=all` and ticket `archived=all` solve different filtering needs.
- On a stale expectation, read and reconcile current state rather than refreshing only the token and blindly retrying. Board moves clear membership only on moved tickets.
