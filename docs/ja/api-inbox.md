# インボックスの操作

複数ボードのチケットをまとめて確認します。APIではインボックスの抽出条件を `custom-views` で扱います。

## 抽出条件を保存する

`GET /api/custom-views/catalog` でボード・タグ ID を取得します。以下のIDは実際の値に置き換えてください。

`POST /api/custom-views` で定義を作成します。

```json
{
  "name": "Review queue",
  "scope": "selected",
  "boardIds": [1, 2],
  "rules": [
    {"boardId": 1, "mode": "tags", "tagIds": [3, 4]},
    {"boardId": 2, "mode": "all", "tagIds": []}
  ],
  "completion": "open",
  "showBody": true,
  "showLatestComment": true
}
```

`GET /api/custom-views` は `id`、`name`、`version`、`etag` を含む一覧を返します。単件GETで全定義と `ETag` を取得し、置換は `If-Match` と変更後の全定義をPUTします。削除は確認した一覧または単件のタグを `If-Match` に指定してDELETEします。412の場合は保存済み定義と下書きを照合します。

`scope: "all"` は現在と将来追加される全ボードを対象としますが、タグ条件はボードごとに必要です。ルールなしは未設定で0件、`mode: "tags"` かつ `tagIds: []` も0件です。明示的な `mode: "all"` だけがタグで絞りません。タグは所属ボード内のOR条件です。削除された参照は `warnings` に示し、条件を広げません。同名のボード・タグを作り直してもIDは別です。`completion` は `open`・`done`・`all`、アーカイブ済みは対象外です。

## 結果をページごとに取得する

保存せずに試すには `POST /api/custom-views/query` に `{definition, limit: 50}` を送ります。`limit` の既定値は50、最大は100です。応答の `tickets` にそのページのチケット、`total` と `boardCounts` に全体とボード別の件数が入ります。

続きは同じ定義のまま、前回の `nextCursor` を `cursor` に指定して取得します。並べ替えや条件を変えたら先頭から取得します。

- **最新コメントが古い順**では、取得中に `revision` が変わると409 `stale_cursor` が返ります。旧形式のカーソルで同じエラーが出た場合も、`cursor` を外して先頭から取得します。
- **その他の順序**では、データが更新されても続きから取得できます。表示順や対象が変わると重複や取りこぼしが起こり得ます。不正なカーソルや別の条件のカーソルは400です。

抜粋は最大360文字です。`showBody` と `showLatestComment` で表示を指定します。`latest_comment_asc` では `showLatestComment: false` でも最新コメントの抜粋が返ります。原文は `GET /api/custom-views/tickets/:ticketId/text?field=body` または `field=comment&commentId=N` で取得します。

`GET /api/custom-views/events` は更新を知らせる `views_updated`・`board_updated` を配信します。永続イベントログではないため、再接続時や詳細からの復帰時は再取得します。ビュー設定の変更・削除で課題を変更しません。DB全体のバックアップには定義が含まれますが、単一ボードのJSONでは移しません。

## レーンで絞り込む・並べ替える

catalog は各ボードの `lanes` もレーン順に返します。各ruleに `laneMode: "all" | "selected"` と `laneIds` を指定できます。全レーンは `all` と `[]`、レーン指定は `selected` とそのボードのIDを使います。レーン内はOR、タグ・レーン・完了条件間はANDです。選択0件は0結果です。削除済みレーンは `missing_lane` 警告となり、同名IDに置換しません。保存時には他ボードのレーンIDを拒否します。未保存queryでは対象ボードに存在しないレーンとして警告し、有効な選択レーンだけが一致対象になります。

| 定義の `sort` | 並び順 |
| --- | --- |
| `position_asc` | ボード順、レーン順、チケットの位置順（既定） |
| `content_activity_desc` | ボードごとに本文・コメントの更新が新しい順 |
| `priority_desc` | ボードごとに優先度が高い順 |
| `latest_comment_asc` | 全ボードを通して最新コメントの投稿が古い順。コメントのないチケットは最後 |

たとえばruleを `{"boardId":1,"mode":"all","tagIds":[],"laneMode":"selected","laneIds":[11,12]}` とし、定義に `"sort":"priority_desc"` を指定します。これらは合成IDです。実際のIDはcatalogで取得してください。

旧定義と新規作成/queryで項目を省略した場合は、全レーン・`position_asc` が既定です。更新で `sort` を省略すると保存値を保ち、両レーン項目を省略すると同じボードの保存済み条件を保ちます。解除は `laneMode: "all", laneIds: []` を明示し、レーン項目は2つをセットで指定してください。

内容の更新時刻を進めるのは本文の実変更とコメント投稿・内容編集です。タイトル・タグ・レーン・優先度の変更やコメント削除では進めません。抜粋の表示状態や「最終コメント」として表示するコメントの選択とも独立です。過去の本文編集時刻は不明なので、移行時は記録済みの作成/コメント時刻を使い、移行日時や一般的な課題更新日時で代用しません。DB全体の復元では履歴を保ち、ボードJSONのインポートでは課題/コメントを新規作成し、取り込み時刻から開始します。

## インボックスの定型アクション

`presentation` が `classic` でも `inbox` でも、画面ではインボックスが開きます。`latest_comment_asc` では各チケットの `actionToken` が返ります。他の並び順でも取得するには、クエリで `definition` と同じ階層に `includeActionToken: true` を指定します。

`GET /api/boards/7/inbox-actions` で取得したバージョンと操作一覧全体を同じURLにPUTします。次の例はボード7の初期バージョンが0、移動先のレーンが12の場合です。

```json
{"expectedVersion":0,"actions":[{"id":"approve","name":"承認","commentMarkdown":"OK","laneId":12,"removeTagIds":[],"requiresSupplement":false}]}
```

`/api/tickets/42/inbox-actions` に新しいリクエストID、クエリで取得した課題のトークン、確認済みの定型アクションとそのバージョンをPOSTします。ID、トークン、バージョンは実際の値に置き換えます。

```json
{"requestId":"review-42-1","expectedActionToken":"42:3","actionId":"approve","expectedActionsVersion":1}
```

補足必須のときだけ `supplement` を指定します。手動なら `actionId` と `expectedActionsVersion` の代わりに `commentMarkdown`、`laneId`、`removeTagIds` のいずれかを指定し、組み合わせて実行できます。変更はまとめて確定します。通信障害で結果が不明なら同じリクエストIDと同じ内容で再送します。競合時は最新の状態を再確認してください。訂正時は `/api/tickets/42/inbox-actions/review-42-1/undo` に `{}` をPOSTします。後続の変更や回答の外部同期があると取り消せない場合があります。

[APIの使用例一覧に戻る](./api-examples.md)
