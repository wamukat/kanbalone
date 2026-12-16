# Kanbalone APIガイド

ボードを選び、チケットを1件作って完了するまでを `curl` で試します。既存のボードを使う場合、手順2までは読み取りだけです。

<a id="推奨ワークフロー"></a>
## 1. 接続を確かめる

Kanbaloneを起動し、ターミナルで次のコマンドを実行します。接続先が異なる場合は `BASE` を変更してください。

```bash
BASE=http://127.0.0.1:3000
curl -fsS "$BASE/api/meta"
curl -fsS "$BASE/api/boards"
```

最初の応答で `version` を確認し、次の応答の `boards` から作業するボードの `id` を選びます。以下のIDは例です。実際の値に置き換えてください。

`boards` が空なら、先に[ボードを作成](./api-examples.md#ボード作成)してから一覧を取り直します。

## 2. レーンとチケットを確認する

```bash
BOARD=3
curl -fsS "$BASE/api/boards/$BOARD"
curl -fsS "$BASE/api/boards/$BOARD/tickets?resolved=false"
```

ボードの `lanes` で、作業を始めるレーンと `isCompletionLane: true` のレーンのIDを確認します。2つ目のコマンドで、同じ作業の未完了チケットがすでにないか確認できます。

完了レーンがなければ、手順4に進む前に[レーン設定](./api-examples.md#完了レーンの選択を一括設定)を確認してください。

## 3. チケットを作る

ここからはデータが変わります。例ではレーン9に「会場を予約する」を作成します。返されたチケットの `id` を控えます。

```bash
curl -sS --fail-with-body "$BASE/api/boards/$BOARD/tickets" \
  -H 'Content-Type: application/json' \
  --data '{"laneId":9,"title":"会場を予約する"}'
```

<a id="重要な意味論"></a><a id="チケットの状態と操作のルール"></a><a id="1-完了状態は所属レーンから決まる"></a>
## 4. チケットを完了する

例ではチケット42を完了レーン11へ移します。まず詳細を取得し、タイトルと現在のレーンを確認します。

```bash
TICKET=42
curl -i "$BASE/api/tickets/$TICKET"
```

応答ヘッダーの `ETag` を引用符ごとコピーし、次の `"ETAG"` と置き換えます。更新する項目だけを送ってください。

```bash
curl -sS --fail-with-body -X PATCH "$BASE/api/tickets/$TICKET" \
  -H 'If-Match: "ETAG"' \
  -H 'Content-Type: application/json' \
  --data '{"laneId":11}'
```

<a id="6-archive-はresolved-状態と独立"></a><a id="6-完了とアーカイブの違い"></a>
### 完了とアーカイブの違い

- **完了**はレーンで決まります。応答の `isResolved` が `true` なら完了です。この項目は読み取り専用です。再開するには通常レーンへ戻します。
- **アーカイブ**すると通常の一覧から外れ、完了状態はその時点のまま保存されます。復元後は復元先のレーンに従います。[アーカイブと復元の例](./api-examples.md#archive-ticket)

<a id="エラーハンドリング"></a><a id="同時変更"></a>
## 更新できなかったとき

| 応答 | 次にすること |
| --- | --- |
| 409 | 競合や確認が必要な変更です。`code` と `details` を確認します。 |
| 412 | 取得後に状態が変わっています。最新の内容を読み直し、変更を調整します。 |
| 428 | 必要な更新条件がありません。[操作別の条件](./api-examples.md#write-conditions)を確認します。 |
| 5xx・応答なし | 保存済みの可能性があります。作成や追記を繰り返す前に、一覧や本文を確認します。 |

外部Issueへの投稿結果が分からないときは、自動再送を止めて[送信先のコメントを照合](./api-examples.md#remote-comments)してください。

<a id="よくある操作パターン"></a>
<a id="実装記録"></a><a id="チケット内のtask"></a><a id="チケット一覧のページング"></a><a id="codex-skill"></a>
## 目的別の参照先

- [ページング](./api-examples.md#チケット一覧のページング)・[チケットの検索](./api-examples.md#filter-tickets)・[一括移動](./api-examples.md#bulk-transition)・[コメント](./api-examples.md#add-comment)・[Task](./api-examples.md#ticket-tasks)・[グループ](./api-examples.md#groups)
- [外部Issueの取り込み](./api-examples.md#remote-issues)・[実装記録](./api-examples.md#implementation-records)・[Codex Skillの導入](./api-examples.md#install-skill)
- 稼働中の仕様は `GET /api/docs` と `GET /openapi.json`、旧APIからの変更は[移行ガイド](./migration-guide.md#deprecated-api-removal)で確認できます。

<a id="ブラウザoriginの方針"></a>
### ブラウザから接続する場合

ブラウザからの書き込みは同一オリジンに限ります。プロキシで公開URLが変わる場合は、サーバーの `KANBALONE_PUBLIC_ORIGIN` に公開オリジンを指定します（例：`https://kanbalone.example`）。Kanbaloneに認証機能はありません。信頼できないネットワークに直接公開しないでください。
