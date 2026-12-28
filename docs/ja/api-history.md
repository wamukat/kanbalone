# 履歴と実装記録

更新者を指定して操作を記録し、前回取得した状態からの変更を調べます。コードの差分はパッチとしてチケットに添付できます。例のIDや名前は手元の値に置き換えてください。

## 更新者を記録する

チケットやグループの履歴を残す操作では、JSONのトップレベルに任意の `updater` を指定できます。省略時は `API` が記録されます。1〜80文字の有効なUnicode文字列を指定してください。入力した表記のまま保存されます。`null`、空文字、空白のみ、制御文字を含む値などはHTTP 400になります。

```bash
curl -fsS -X PATCH http://127.0.0.1:3000/api/tickets/42 \
  -H 'content-type: application/json' \
  --data '{"bodyMarkdown":"レビューと確認が完了しました。","updater":"レビュー担当"}'

curl -fsS http://127.0.0.1:3000/api/tickets/42/activity
```

コメントの削除や外部Issueの再取得など、本文なしで実行できる操作は、任意で `updater` だけを含むJSONを送れます。既存のパラメーターとヘッダーは引き続き使用します。一括操作で生成される履歴には同じ更新者が記録されます。コメントの `updater` は投稿時の値です。編集時の更新者はチケットの履歴に記録されます。更新者が未記録の過去データでは `null` が返ります。対象操作は [OpenAPI](https://github.com/wamukat/kanbalone/blob/main/docs/openapi.yaml) を参照してください。

## 複数のチケットのアクティビティを取得する

```bash
curl -fsSG http://127.0.0.1:3000/api/activity \
  --data-urlencode 'boardId=3' \
  --data-urlencode 'updater=レビュー担当' \
  --data-urlencode 'kind=comment' \
  --data-urlencode 'limit=50'
```

絞り込みパラメーターは省略できます。チケットが移動した後も、履歴に記録されたボードで絞り込めます。操作者は記録された名前と完全に一致させます。`kind` には、グループの所属変更なら `group`、タスクの操作なら `task`、コメントの操作なら `comment`、その他のチケット操作なら `ticket` を指定します。レスポンスには履歴が新しい順に並び、選べる操作者と、続きがある場合は `nextCursor` が含まれます。続きを取得するときは、同じ絞り込み条件でその値を `cursor` に渡します。省略された本文を読むには、`subjectTicketId` と履歴の `id` を指定して1件分を取得します。

## 操作履歴を取得する

```bash
curl -s http://127.0.0.1:3000/api/tickets/6/activity
```

新しい操作が先に並びます。同時刻では履歴IDの大きい順です。新しいチケット編集では `details.changeVersion: 1` と、変更した項目ごとの `details.changes` の `before` / `after` が保存されます。配列内の所属はIDで比較でき、名前は操作時点のものです。旧履歴では項目が欠けている場合があります。明示的なnullや空の値は記録済みです。

一覧から大きい本文を省くには `GET /api/tickets/6/activity?compact=true` を使います。`details.bodyDetailsDeferred` がtrueなら、返された履歴IDを指定した `GET /api/tickets/6/activity/:activityId` で全文を取得できます。

本文がある新しい `ticket_created` と `task_created` の履歴では、作成時の本文が個別取得の `details.bodyMarkdown` に入ります。コンパクトな一覧には `details.bodyExcerpt` が残り、個別取得で全文を読める場合は `details.bodyDetailsDeferred` がtrueになります。抜粋が短縮されていたり、複数行が1行に整形されていたりする場合は `details.bodyExcerptShortened` がtrueです。古いチケット作成履歴には本文が記録されていない場合があり、古いTask作成履歴には抜粋だけが残っている場合があります。

## チケットの表示時点を比較する

`GET /api/tickets/6/change-snapshot` は、比較対象の値と確定済みの履歴境界 `activityThrough` を同じ SQLite 読み取りトランザクションから返します。前回取得した値を保存し、同じ `series` の `state` を比較します。同じ系列では `revision` と `activityThrough` の組で取得状態を順序付けられます。`?metadataOnly=true` では更新の照合に必要な系列とチケットの指紋だけが返ります。

`GET /api/tickets/6/activity?compact=true&after=20&through=34` は `20 < id <= 34` の操作を履歴IDの降順で返します。取得した `series` が比較する状態と一致することを確認します。`historyPossiblyIncomplete` が true の場合は、削除済み履歴が期間に含まれる可能性があります。両端の値が同じでも途中に操作がある場合や、旧履歴で操作の詳細が欠けている場合があります。省略された本文を個別取得するときは `?series=...` を指定すると別系列を拒否できます。

## ボードの更新を購読する（SSE）

```bash
curl -N http://127.0.0.1:3000/api/boards/3/events
```

```text
data: {"boardId":3,"event":"board_updated","sentAt":"2026-04-10T00:00:00.000Z"}
```

既定では指定したボードの更新だけを受信します。`?additions=true` を付けると、別のクライアントが `POST /api/boards` でボードを作成したときに、同じ接続で `board_created` も受信できます。`boardId` は新しいボードの ID です。切断中のイベントは再送されないため、接続時、再接続時、作成通知の受信時に `GET /api/boards` で現在の並び順を取得してください。

<a id="implementation-records"></a>
## 実装記録

投稿時点のパッチと、任意の新規ローカルコメントをまとめて保存できます。Gitのalias登録やブラウザの操作は[ユーザーガイド](./records.md)を参照してください。

`POST /api/tickets/:ticketId/implementation-records` はJSONとURLエンコードしたフォームに対応します。`patch` にはUTF-8の統一形式diff、またはGitのformat-patchで生成した一件のパッチを指定します。パッチの上限は1 MiB、エンコード後のリクエスト全体の上限は8 MiBです。空のパッチやマージ用のcombined diffは未対応です。Gitのバイナリデータは元のパッチに保持し、ブラウザのプレビューではバイナリ変更があることを表示します。

コミット本文を含むパッチを手動で作る場合は、区切り行と変更統計を含むGitの標準のインライン出力を使ってください。`--no-stat` で生成し、ファイル差分の前に本文が含まれている場合は、変更統計を付けて作り直すか、差分だけを統一形式diffとして投稿してください。

`repository`、`commitOid`、`baseOid`、`summary`、`commentMarkdown` は任意です。GitのオブジェクトIDには40桁または64桁の完全な16進数を使用します。format-patchのヘッダーからコミットIDを読み取り、別途指定したIDと食い違う場合は拒否します。単純な件名は要約として使用できます。リポジトリや比較元が不明な場合は指定を省略してください。コメントは空白以外の内容を含め、64 KiB以下にします。コメントと実装記録は同時に保存し、Gitの情報は投稿された情報として扱います。

```sh
curl --fail-with-body http://127.0.0.1:3000/api/tickets/123/implementation-records \
  -H 'Idempotency-Key: implementation-example-1' \
  --data-urlencode 'patch@record.patch' \
  --data-urlencode 'repository=my-project' \
  --data-urlencode 'commentMarkdown@report.md'
```

意図した投稿ごとに新しい `Idempotency-Key` を使います。応答を受け取れなかった場合は、元のキーと同じ記録・コメント内容で再試行します。保存時は201、保存済みの同じ要求の再送時は200です。再送時は既存の記録と現在の関連コメントを返し、元の作成者を保持します。別の内容に同じキーを使った場合や、関連する記録が削除済みの場合は409です。成功応答には `{record, comment}` と `Location` ヘッダーが含まれます。コメントがない、または削除済みの場合はcommentがnullになります。

一覧は `GET /api/tickets/:ticketId/implementation-records`、記録とETagの単件取得は `GET /api/implementation-records/:recordId`、元のパッチの取得は `GET /api/implementation-records/:recordId/patch` を使います。削除は `DELETE /api/implementation-records/:recordId` にそのETagを `If-Match` で指定します。412の場合は最新の状態を読みレビューしてからやり直してください。コメントと記録は個別に削除でき、外部へのコメント送信にはパッチは含まれません。

[APIの使用例一覧に戻る](./api-examples.md)
