# Set up a board

Create a board or look up lane and tag IDs on an existing one. Board exports omit instance history. For recovery, [back up the database and images](./migration-guide.md#database-and-image-backup). Use your own IDs. Examples that extract response fields use `jq`.

## List Boards

```bash
curl -s http://127.0.0.1:3000/api/boards
```

## Get lanes and tags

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

## Create a tag

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/3/tags \
  -H 'content-type: application/json' \
  --data '{
    "name": "frontend",
    "color": "#2563eb"
  }'
```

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

## Export a board

```bash
curl -s http://127.0.0.1:3000/api/boards/3/export > board-3.json
```

## Import a board

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/import \
  -H 'content-type: application/json' \
  --data @board-3.json
```

## Import a large JSON file

Replace the file name with the path to your JSON file.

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

[All API examples](./api-examples.md)
