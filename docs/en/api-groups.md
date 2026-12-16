# Manage Groups

Unarchived parents and children share Group membership. Check whether a change affects tickets outside your selection. The deletion example uses the [Codex Skill API helper](./api-basics.md#install-skill).

Set the board and Group IDs before running the examples. After creating a Group, set `GROUP_ID` to its returned ID. The review steps use `jq`.

```bash
BASE=http://127.0.0.1:3000
BOARD_ID=3
GROUP_ID=7
WORK_DIR=$(mktemp -d)
```

<a id="groups"></a>
## Find or create a Group

```bash
# Include inactive Groups and sort by name.
curl -sS "$BASE/api/boards/$BOARD_ID/groups?status=all&sort=name&order=asc"
```

To create a Group, run the following example.

```bash
curl -sS -X POST "$BASE/api/boards/$BOARD_ID/groups" \
  -H 'content-type: application/json' \
  --data '{"name":"First-use guide","descriptionMarkdown":"## Goal\n\nHelp people create their first ticket."}'
```

Check `GROUP_ID`, then fetch the Group and its tickets.

```bash
curl -sS "$BASE/api/groups/$GROUP_ID"
curl -sS "$BASE/api/boards/$BOARD_ID/tickets?groupId=$GROUP_ID&archived=all"
curl -sS "$BASE/api/boards/$BOARD_ID/tickets?ungrouped=true&q=guide"
```

## Change membership

Replace the literal Group and ticket IDs in the JSON below. Setting `GROUP_ID` does not change those values.

Send one PATCH to add or move the selected ticket to Group 7. Use `groupId:null` to remove membership. Replace the IDs with resources on the target board.

```bash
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

## Create a ticket in a Group

Replace `groupId: 7` and `laneId: 9` in the JSON with the intended Group and lane IDs. This request does not read `GROUP_ID`.

```bash
curl -sS --fail-with-body -X POST "$BASE/api/boards/$BOARD_ID/tickets" \
  -H 'content-type: application/json' \
  --data '{"laneId":9,"title":"Improve first-use guidance","priority":2,"groupId":7}'
```

Creation with `parentTicketId` can also go directly to POST. If it returns `409 GROUP_CONFLICT`, review `details.candidates` and send the original creation body with `groupResolution:{groupId}` and `details.expectedToken` as `expectedToken`. `POST /api/boards/:boardId/tickets/preview` is available to review the candidates in advance.

## Save Parent/Child Changes Atomically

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
## Edit Or Delete A Group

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

[All API examples](./api-examples.md)
