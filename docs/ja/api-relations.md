# チケット同士の関連付け

先に終える必要がある作業をブロッカーに設定します。作業を分割するときは親子関係を使います。親子は1階層です。所属にも影響する場合は[グループの変更](./api-groups.md#groups)を確認してください。例のIDや名前は手元の値に置き換えてください。

## 関連チケットを確認する

```bash
curl -s http://127.0.0.1:3000/api/tickets/6/relations
```

## 関連チケットの候補一覧

`GET /api/boards/3/relation-candidates?limit=200`は、アーカイブ済みを含むボード内のチケットをIDの昇順で返します。各チケットの項目は`id`、`title`、`parentTicketId`、`priority`、`blockerIds`、`isResolved`です。

すべてのリクエストに`limit=1..200`が必要です。並び順は`id_asc`に固定されており、明示的に指定することもできます。`page.nextCursor`がnullになるまで、同じボードとエンドポイントで続きを取得します。各ページは`X-Kanbalone-Ticket-Revision`ヘッダと、その読み取り時点のボード内の全チケット数を示す`page.total`を返します。

## ブロッカーを設定する

チケット7を進める前にチケット6を終える例です。`blockerIds` は一覧を置き換えるので、残すブロッカーも含めます。

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/7 \
  -H 'content-type: application/json' \
  --data '{
    "blockerIds": [6]
  }'
```

## 親チケットを設定する

チケット5の親を4に設定します。解除する場合は `parentTicketId` に `null` を指定します。

```bash
curl -s -X PATCH http://127.0.0.1:3000/api/tickets/5 \
  -H 'content-type: application/json' \
  --data '{
    "parentTicketId": 4
  }'
```

[APIの使用例一覧に戻る](./api-examples.md)
