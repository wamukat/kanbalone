# チケットの作成と移動

完了や再開はレーン移動で行います。作業の状態を変えずに通常の一覧から外すには、アーカイブを使います。例のIDを手元の値に置き換えます。応答から値を取り出す例では `jq` を使います。

## 先に完了レーンを確認する

```bash
curl -sS --fail-with-body http://127.0.0.1:3000/api/boards/3 \
  | jq '.lanes[] | {id, name, isCompletionLane}'
```

ここではレーン11（Done）が完了レーン、レーン9（Todo）が通常レーンとします。チケットを完了するには、完了レーンへ移動します。応答の `isResolved` で結果を確認できます。旧項目 `isCompleted` は[移行一覧](./migration-guide.md#deprecated-api-removal)を参照してください。

**レーン自体の設定を変える場合**は、[完了レーンの一括設定](./api-boards.md#完了レーンの選択を一括設定)で影響件数を確認してください。設定変更はレーン内のアーカイブしていない全チケットに適用されます。

## チケットを作る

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

チケットの作成・更新bodyに `"newTagNames":["手順確認"]` を含めると、同じ保存処理でタグの作成と関連付けが行われます。名前の前後の空白を除き、同じボード上の既存タグと照合します。完全一致が優先されます。更新で `tagIds` を省略すると既存の関連付けに追加され、指定すると指定IDと新しいタグの組み合わせに置き換わります。保存が失敗した場合は、タグの作成と関連付けも取り消されます。

## 本文末尾へ追記する

`PATCH /api/tickets/:ticketId` に `{ "appendMarkdown": "\n\n- 追加の作業" }` を送ります。最新本文への追記をトランザクション内で行います。改行などの区切りは自動挿入しません。空文字や `bodyMarkdown` との同時指定は400です。追記後の本文上限はUTF-8で64 MiBです。繰り返すと二重追記になるため、応答が不明な場合は本文を確認してから再試行してください。別クライアントによる全文置換との競合を防ぐ機能ではありません。

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/101 \
  -H 'content-type: application/json' --data '{"appendMarkdown":"\n\n- Additional task"}'
```

<a id="lane-名で-transition-する"></a>
## レーン名で移動する

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/6/transition \
  -H 'content-type: application/json' \
  --data '{
    "laneName": "Done"
  }'
```

<a id="チケットを-done-に移動して-resolved-にする"></a>
## 完了レーンに移す

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/6 \
  -H 'content-type: application/json' \
  --data '{
    "laneId": 11
  }'
```

<a id="チケットを-todo-に戻して-unresolved-にする"></a>
## 通常レーンに戻して再開する

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/6 \
  -H 'content-type: application/json' \
  --data '{
    "laneId": 9
  }'
```

<a id="bulk-transition"></a>
<a id="複数チケットをまとめて-resolved-にする"></a>
<a id="lane-名で複数チケットをまとめて移動する"></a>
## レーン名で複数のチケットをまとめて移動する

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/3/tickets/bulk-transition \
  -H 'content-type: application/json' \
  --data '{
    "ticketIds": [4, 5, 6],
    "laneName": "Done"
  }'
```

## 複数チケットの優先度を変更する

チケットを取得し、IDと現在の優先度を指定します。対象が別ボードに移動・削除されたか、優先度が変わった場合は `409 STALE_BULK_PRIORITY` が返り、全件の変更が見送られます。再試行の前に現在の選択を確認してください。成功時には `tickets` と `changedTicketIds` が返ります。

```bash
curl -sS -X POST http://127.0.0.1:3000/api/boards/3/tickets/bulk-priority \
  -H 'content-type: application/json' \
  --data '{"tickets":[{"id":4,"expectedPriority":1},{"id":5,"expectedPriority":2}],"priority":3}'
```

<a id="archive-ticket"></a>
## アーカイブと復元

まず対象チケットと応答の `ETag` を取得します。

```bash
URL=http://127.0.0.1:3000/api/tickets/6
REVIEW_DIR=$(mktemp -d)
curl -sS --fail-with-body -D "$REVIEW_DIR/headers" "$URL" -o "$REVIEW_DIR/data.json"
jq . "$REVIEW_DIR/data.json"
ETAG=$(awk 'tolower($1) == "etag:" { sub(/\r$/, "", $2); print $2 }' "$REVIEW_DIR/headers")
```

番号、タイトル、現在の状態を確認してからアーカイブします。

```bash
curl -sS --fail-with-body -X PATCH "$URL/archive" \
  -H "If-Match: $ETAG" -H 'content-type: application/json' \
  --data '{"isArchived":true}'
```

アーカイブしても `isResolved` は変わりません。復元するときはチケットを再取得し、新しい `ETag` で `{"isArchived":false}` を送ります。412の場合は状態を読み直して、意図した操作か確認してください。

元のレーンが削除されていれば復元先の指定が必要です。完了状態が変わる場合やブロッカーが再び有効になる場合は、復元前に影響を確認します。409の詳細と `restore` の各項目は[復元時の契約](./migration-guide.md#upgrade-v1-10)に従い、競合する関係を自動的に解除しないでください。

[APIの使用例一覧に戻る](./api-examples.md)
