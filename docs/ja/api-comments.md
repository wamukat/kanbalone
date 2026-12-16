# Taskとコメント

チケット内の確認項目はTaskに、相談や作業結果はコメントに残します。外部Issueへの投稿は[送信と照合](./api-remote.md#remote-comments)を参照してください。例のIDや名前は手元の値に置き換えてください。

<a id="ticket-tasks"></a>
## チケット内のTask

チケット内にTaskを追加し、そのチケットの未完了Taskを検索します。応答にはTask番号とrevisionが含まれます。例では採番された番号が1です。

```bash
TASKS=http://127.0.0.1:3000/api/tickets/42/tasks
curl -fsS -X POST "$TASKS" -H 'content-type: application/json' \
  --data '{"bodyMarkdown":"確認: **復元**手順を試す","updater":"レビュー担当"}'
curl -fsS --get "$TASKS" --data-urlencode 'q=確認:' --data-urlencode 'done=false'
```

POSTが成功するたびに、新しい番号のTaskが作成されます。応答を受け取れなかった場合は、一覧で保存状態を確認してから再作成するか判断してください。本文の一致だけでは、元の要求で作成されたTaskか判断できません。

完了状態はPATCH 1回で指定できます。応答には現在のrevisionが含まれます。本文を編集したり削除したりする場合は、確認したrevisionを使います。

```bash
curl -fsS -X PATCH "$TASKS/1" -H 'content-type: application/json' \
  --data '{"done":true,"updater":"レビュー担当"}'
curl -fsS -X DELETE "$TASKS/1" -H 'content-type: application/json' \
  --data '{"expectedRevision":2,"updater":"レビュー担当"}'
curl -fsS http://127.0.0.1:3000/api/tickets/42/activity
```

409の場合は `"$TASKS/1"` を取得して、現在の本文・完了状態と変更内容を照合します。

## コメントを一覧で取得する

```bash
curl -s http://127.0.0.1:3000/api/tickets/6/comments
```

## コメントを必要な件数だけ読む

`GET /api/tickets/:ticketId/comments?limit=2&order=desc` で最新2件を取得します。`limit` は1〜100、省略時は全件です。`order` は `asc` / `desc`、既定は従来どおり `desc`。同時刻の場合はIDも同じ方向にソートします。

```bash
curl -s 'http://127.0.0.1:3000/api/tickets/101/comments?limit=2&order=desc'
```

<a id="add-comment"></a>
## コメントを追加する

```bash
curl -s -X POST http://127.0.0.1:3000/api/tickets/6/comments \
  -H 'content-type: application/json' \
  --data '{
    "bodyMarkdown": "Confirmed on local UI and API."
  }'
```

## コメントを編集する

コメントを単件取得して本文を確認し、引用符を含む `ETag` をそのまま保持します。

```bash
curl -i http://127.0.0.1:3000/api/comments/12
COMMENT_ETAG='"paste-the-reviewed-tag-here"'
```

確認したタグを編集時に送ります。412の後はコメントを再取得し、変更内容を確認してから再試行してください。

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/comments/12 \
  -H "If-Match: $COMMENT_ETAG" \
  -H 'content-type: application/json' \
  --data '{
    "bodyMarkdown": "Confirmed on local UI, API, and archive flow."
  }'
```

## コメントを削除する

削除の前にコメントを取得し直して内容を確認し、その応答の引用符付き `ETag` を `COMMENT_ETAG` に設定します。

```bash
curl -s -X DELETE http://127.0.0.1:3000/api/comments/12 -H "If-Match: $COMMENT_ETAG"
```

[APIの使用例一覧に戻る](./api-examples.md)
