# ボードとレーンの設定

新しいボードを作るか、既存のボードからレーンとタグのIDを調べます。ボードのJSONにはインスタンス全体の履歴は含まれません。復旧には[DBと画像のバックアップ](./migration-guide.md#database-and-image-backup)を使います。例のIDを手元の値に置き換えます。応答から値を取り出す例では `jq` を使います。

## ボード一覧

```bash
curl -s http://127.0.0.1:3000/api/boards
```

## レーンとタグを確認する

```bash
curl -s http://127.0.0.1:3000/api/boards/3
```

## ボード作成

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards \
  -H 'content-type: application/json' \
  --data '{
    "name": "Agent Tasks",
    "defaultLaneLanguage": "ja"
  }'
```

この例では既定の4レーンが作られ、最後の「完了」が完了レーンになります。`laneNames` で独自の名前を指定した場合は、[完了レーンを別途設定](#完了レーンの選択を一括設定)します。

## タグを作る

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/3/tags \
  -H 'content-type: application/json' \
  --data '{
    "name": "frontend",
    "color": "#2563eb"
  }'
```

<a id="完了レーンの選択を一括設定"></a>

## 完了レーンの選択を一括設定

現在の選択と影響件数を取得し、確認したタグで変更を適用します。以下はレーン12のみを完了にする例です。

```bash
URL=http://127.0.0.1:3000/api/boards/4/completion-lanes
REVIEW_DIR=$(mktemp -d)
curl -sS --fail-with-body -D "$REVIEW_DIR/headers" "$URL" -o "$REVIEW_DIR/settings.json"
jq . "$REVIEW_DIR/settings.json"
ETAG=$(awk 'tolower($1) == "etag:" { sub(/\r$/, "", $2); print $2 }' "$REVIEW_DIR/headers")
```

完了・未完了に変わる件数を確認してから実行します。

```bash
curl -sS --fail-with-body -X PUT "$URL" \
  -H "If-Match: $ETAG" -H 'content-type: application/json' \
  --data '{"laneIds":[12]}'
```

空配列は完了レーンをすべて解除します。`ticketCount` は確認・競合検知のためアーカイブ票も含み、`liveTicketCount` は設定変更の対象になる非アーカイブ票の件数です。レーン集合、完了属性、件数の不一致は無変更で412です。

## ボードを書き出す

```bash
curl -s http://127.0.0.1:3000/api/boards/3/export > board-3.json
```

## ボードを取り込む

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/import \
  -H 'content-type: application/json' \
  --data @board-3.json
```

## 大きなJSONを取り込む

ファイル名は手元のJSONに置き換えます。

```bash
curl -s -X POST http://127.0.0.1:3000/api/boards/import \
  -H 'content-type: application/json' \
  --data @perf-5000-board.json
```

取り込み後は、作成されたボードとレーンのIDでチケットを確認します。

```bash
curl -s 'http://127.0.0.1:3000/api/boards/6/tickets?resolved=false'
curl -s 'http://127.0.0.1:3000/api/boards/6/tickets?lane_id=20'
```

[APIの使用例一覧に戻る](./api-examples.md)
