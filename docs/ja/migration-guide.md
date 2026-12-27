# バージョン間の移行ガイド

起動中のバージョンはサイドバー下部または `GET /api/meta` の `version` で確認できます。`/api/meta` がない旧版では起動中のイメージタグかソースのタグを確認します。更新先は、使用する[リリース](https://github.com/wamukat/kanbalone/releases)のタグで確認してください。

## 自分の更新経路を選ぶ

以下は **v1.14.1までの安定版** が対象です。表は新しい順です。矢印の右側が **現在の版より新しく、更新先以下** の行を選びます。末尾の2行は複数の版をまとめています。更新区間と重なる場合はリンク先で該当する版を確認してください。

次に[共通の更新手順](#upgrade-steps)を実行してください。表は各版で変わる点を示しています。複数の版をまたぐ場合は、復元したコピーで更新を試してください。

| 更新元 → 更新先 | 確認すること |
| --- | --- |
| v1.14.0 → v1.14.1 | データ移行は不要です。既存の API との互換性は保たれます。 |
| v1.13.0 → v1.14.0 | データ移行は不要です。既存の API との互換性は保たれます。 |
| v1.12.1 → v1.13.0 | 起動時にアクティビティ検索用のインデックスが自動作成されます。手動の移行は不要です。 |
| v1.12.0 → v1.12.1 | 追加の移行作業はありません。共通手順だけで更新できます。 |
| v1.11.1 → v1.12.0 | データ移行はありません。別ボードへの一括移動では移動先レーンを明示します。 |
| v1.11.0 → v1.11.1 | [保存済みの一覧がインボックスに切り替わります](#upgrade-v1-11)。並び順を確認してください。 |
| v1.10.0 → v1.11.0 | [インボックス用のテーブルを自動追加](#upgrade-v1-11)します。 |
| v1.9.3 → v1.10.0 | [アーカイブの復元と進捗の扱い](#upgrade-v1-10)が変わります。DBの自動移行があります。 |
| v1.9.2 → v1.9.3 | [APIの競合応答と一覧取得](#upgrade-v1-9-3)を確認します。 |
| v1.9.1 → v1.9.2 | [実装記録の保存とボードの書き出し形式](#implementation-record-migration)が変わります。 |
| v1.9.0 → v1.9.1 | 追加の移行作業はありません。 |
| v1.8.0 → v1.9.0 | [APIの入力、プロキシ設定、外部送信の再試行](#upgrade-v1-9)を確認します。 |
| v1.0.0 → v1.8.0の各版 | [画像、保存ビュー、Taskなどの版別一覧](#early-v1)で、更新先までの変更を確認します。 |
| v0.9.x以前 → v1.0.0の各版 | [完了レーン、グループ、旧APIの廃止](#legacy)を確認します。 |

**例：v1.9.2からv1.12.1へ**　v1.9.3のAPI変更、v1.10.0のアーカイブ、v1.11.0とv1.11.1のインボックス、v1.12.0の移動先指定が対象です。すでに導入済みの実装記録の移行は繰り返しません。

**v2.0.0をお使いの場合**　[版番号の訂正](https://github.com/wamukat/kanbalone/releases/tag/v1.9.3)により、公開済みのv2.0.0はv1.9.3と同じ動作です。v1.10.0以降へ進むときは、表のv1.9.3を更新元として読みます。

<a id="upgrade-steps"></a>
## 共通の更新手順

**旧SoloBoardから更新する場合**　`SOLOBOARD_DB_FILE` が `/app/data/soloboard.sqlite` なら、以下のバックアップ例でもそのファイルを指定し、Kanbaloneの起動時に `KANBALONE_DB_FILE=/app/data/soloboard.sqlite` を設定してください。同じボリュームでも既定のファイル名が違うと空のDBが作られます。

1. **更新前の状態を記録します。** 編集を保存して画面・AI・スクリプトからの書き込みを止め、現在の版、再利用できる旧イメージ、DBの場所、ボリューム、ポート、起動設定を控えます。ボードごとに画面かAPI（対応版では `GET /api/boards/:boardId/tickets?archived=all`）で件数、ID、レーン、完了・アーカイブ状態を記録し、代表的なチケットと添付画像を選びます。
2. **復旧に備えます。** [DBと画像を一緒にバックアップ](#database-and-image-backup)し、別の場所へ復元できることを確認します。
3. **更新先の版を起動します。** 旧版を停止し、保存先と設定を維持してイメージまたはアプリを切り替えます。同じDBで新旧版を同時に起動しないでください。必要なDB移行は初回起動時に行われます。ボードの再インポートは不要です。
4. **書き込みを再開する前に照合します。** `GET /api/health` の `ok`、更新先の版、更新前の一覧、本文・コメント・親子関係・画像を確認します。版別の変更を除き、件数と状態が一致することを確かめます。ブラウザを再読み込みし、隔離した復元環境で保存と再起動後の保持も確認してください。
5. **問題があれば停止します。** 想定外の差がある場合は更新後のデータを保全し、[旧版に戻す手順](#rollback)に進んでください。照合できたら、APIクライアントやスキルを対象版に合わせて書き込みを再開します。

<a id="upgrade-v1-11"></a>
<a id="インボックスへの更新"></a>
## v1.10.0 → v1.11.0 → v1.11.1　インボックス

- **v1.11.0へ**　初回起動時にインボックス用のテーブルとトリガーが追加されます。既存のカスタムビューは一覧のまま開き、新規作成時はインボックスが初期値です。この版では表示を切り替えられます。
- **v1.11.1へ**　DB移行はありません。ボード横断のカスタムビューはすべてインボックスで開きます。ボード内の一覧は引き続き使えます。以前のブックマーク（例：`/views/123`）から同じ設定の `/inbox/123` が開くことを確認してください。

保存済みの並び順が適用されます。v1.11.0のインボックスと同じ順序にしたい場合は、インボックス設定で「コメントが古い順」を選んで保存します。プリセットとアクションはDBに、下書きはブラウザに保存されます。ボードJSONでは移せません。

<a id="upgrade-v1-10"></a>
## v1.9.3 → v1.10.0　アーカイブと進捗

初回起動時に、アーカイブ済みチケットの復元用情報（`archiveOrigin`）が作られます。**既存の完了状態は更新直前の値**です。過去のアーカイブ時点の値を再現するものではありません。更新後はアーカイブ時の完了状態が保たれ、復元すると復元先レーンの現在の設定に従います。

- **進捗を照合する**　グループの進捗から、アーカイブ済みのチケットと進捗対象外レーンのチケットが外れます。完了レーンは進捗対象外にできません。
- **連携先を見直す**　未アーカイブのチケットがなければレーンやグループを削除できます。残ったアーカイブの `laneId` やグループの所属は `null` になり得ます。ボード削除ではアーカイブも消えます。
- **書き出し先を確認する**　アーカイブまたは進捗対象外レーンを含むボードは形式6になります。v1.9.3には取り込めません。取り込み後の参照にはチケット直下のIDを使います。`archiveOrigin` 内のIDは元のボードの記録です。

### 復元APIで409が返った場合

1. `RESTORE_DESTINATION_REQUIRED` なら、`details.lanes` から復元先を選び、`restore.destinations: [{ticketId, laneId}]` を送ります。
2. `RESTORE_CONFIRMATION_REQUIRED` または `STALE_RESTORE_CONTEXT` なら、`details.tickets`、`conflicts`、`reblocked` で関係の競合や再ブロックを確認します。
3. 影響に同意したら、選んだ `restore.destinations` を保持したまま、最新の `details.expectedToken` を `restore.expectedToken` に指定します。競合する関係の解除にも同意した場合だけ `restore.detachConflicts: true` を加えます。拒否された一括操作では全件が変更されずに残ります。

<a id="upgrade-v1-9-3"></a>
## v1.9.2 → v1.9.3　APIの競合と一覧取得

DBと書き出し形式に変更はありません。[APIクライアント](./api-examples.md)を使っている場合は、次の3点を確認します。

- グループ削除の `If-Match` が古いと、数値形式でも `412 PRECONDITION_FAILED` が返ります。最新の内容と変更を照合してください。従来の本文・クエリによる条件の不一致は引き続き409です。
- グループ所属変更の古いプレビュートークンを破棄します。直接送信で未選択のチケットにも影響する場合は `409 GROUP_CONFIRMATION_REQUIRED` の内容を確認します。
- 一覧は `nextCursor` が `null` になるまで取得します。途中のデータ変更で通常のカーソルは失効しません。重複はIDで除き、取りこぼしを防ぐには書き込みを止めて最初から取得します。

<a id="implementation-record-migration"></a>
## v1.9.1 → v1.9.2　実装記録

初回起動時に実装記録と再試行キーのテーブルが追加されます。実装記録を含むボードの書き出しは形式5です。取り込み後は記録とコメントのIDが変わります。元のID、履歴、再試行キーの保持にはDBと画像のバックアップを使います。

<a id="upgrade-v1-9"></a>
## v1.8.0 → v1.9.0　外部連携とAPIの入力

初回起動時に外部連携の識別情報を保存する列とインデックスが追加されます。

- **更新リクエスト**　書き込み可能な項目だけを指定のJSON型で送ります。未知の項目や型違いは400です。既存チケットのPATCHと変更プレビューから `groupId`（`null` も含む）を外し、[グループ所属変更API](./api-groups.md#groups)に切り替えてください。
- **プロキシ**　別オリジンからのブラウザ書き込みは403になります。TLS終端プロキシでは `KANBALONE_PUBLIC_ORIGIN` に公開オリジンをパス・末尾スラッシュなしで指定します。
- **応答が途切れた場合**　自動再送を止め、保存先と外部Issueを確認します。`push_failed` で投稿済みなら再送しません。未投稿と確認して再送する場合だけ最新の `retryToken` を使います。送信終了後も `pushing` のままなら、[外部コメントの照合手順](./api-remote.md#remote-comments)に従ってください。

<a id="comment-preconditions-migration"></a>
### コメントの編集と削除

`If-Match` は任意です。競合を検知する場合は、コメント取得時の `ETag` を引用符ごとPATCHまたはDELETEに送ります。`412 COMMENT_PRECONDITION_FAILED` なら最新の内容を読み直し、変更を調整します。

<a id="early-v1"></a>
## v1.0.0 → v1.8.0　保存データの変更

| 更新先 | 更新後に確認すること |
| --- | --- |
| v1.1.0 | 画像を含むボードの書き出しは形式3です。DBと同じ場所の `attachments/` も永続化し、画像を表示できることを確認します。 |
| v1.2.0 | 起動時にインデックスとトリガーが追加されます。手作業はありません。 |
| v1.3.0 | 追加の移行作業はありません。 |
| v1.4.0 | 保存ビュー用のテーブルが追加されます。ビューはDBに保存され、ボードJSONには含まれません。 |
| v1.5.0 | 内容更新順を確認します。過去の本文編集時刻は復元できないため、初期値には作成日時と記録済みのコメント日時が使われます。 |
| v1.6.0 | カンバンと一覧の旧完了フィルターが解除されます。アーカイブ、レーン、タグの絞り込みを確認します。 |
| v1.7.0 | [Taskの件数と書き出し形式](#ticket-task-migration)を確認します。既存データの更新者は不明のままです。 |
| v1.7.1〜v1.7.3、v1.8.0 | 追加の移行作業はありません。v1.7.2でグループ一覧の応答項目が増えます。 |

<a id="ticket-task-migration"></a>
### v1.6.0 → v1.7.0　チケット内のTask

初回起動時にTask、操作元、前回表示との差分に使う識別情報、PR/MR用の保存領域が追加されます。v1.7.0からv1.10.0の手前までは、レーン削除前にアーカイブ済みを含む全チケットを移動してください。

既存チケットはTaskが0件で始まります。Taskをすべて削除していても、採番済みなら形式4で書き出します。現在の内容、リビジョン、最大採番値、参照画像が含まれます。削除済みの内容や更新者を含む履歴を残すにはDBと画像をバックアップします。

<a id="legacy"></a>
## v0.9.x以前 → v1.0.0　完了状態と旧API

### v0.9.x以前 → v0.10.0　完了レーン

更新前にチケットの完了状態、レーン、位置を記録します。既存レーンは通常レーンになります。完了済みのチケットがあるボードだけ、末尾に `Completed (migration)` が追加されます。同名のレーンがある場合は連番が付きます。アーカイブ済みも含め、完了済みのチケットだけが新しいレーンへ移ったことを確認してください。

<a id="group-migration"></a>
### v0.10.0 → v0.11.0　グループ

初回起動時にグループ用のテーブルが追加されます。既存チケットはすべて未所属です。グループを含むボードの書き出しには形式2を使います。

<a id="deprecated-api-removal"></a>
### v0.11.0 → v1.0.0　旧APIの廃止

v0.10.0以降の完了レーンはそのまま使えます。過去の完了日時は不明（`resolvedAt: null`）です。チケットが見当たらない場合は、分離された完了状態とアーカイブの表示条件を確認してください。旧クライアントでは次の項目を置き換えてください。

| 削除対象 | 置き換え先 | 削除後の動作 |
| --- | --- | --- |
| チケット・一覧・関連チケット・新規ボードExportの `isCompleted` | `isResolved` を読む | 旧項目は返さない |
| クエリ `completed=true/false` | `resolved=true/false` | `resolved` と併記していても400 |
| 作成・更新・移動・一括移動・作成／変更プレビューのリクエスト `isResolved`／`isCompleted` | `laneId` または `laneName` を指定し、両フラグを省略 | レーンと一致する値でも、無変更で400 |
| `POST /api/boards/:boardId/tickets/bulk-complete` | `POST /api/boards/:boardId/tickets/bulk-transition` | 404 |
| `POST /api/boards/:boardId/tickets/reorder` | 1件は `PATCH /api/tickets/:ticketId/position`、レーン内の複数件は `POST /api/lanes/:laneId/tickets/reorder` | 404 |

古いボードのバックアップを取り込むときは、互換性のため旧形式の `isCompleted` を読み取れます。`isResolved` と両方ある場合は値が一致している必要があります。通常のチケット作成・更新にはどちらも送らないでください。

<a id="database-and-image-backup"></a>
## DBと添付画像のバックアップ

Dockerの既定の保存先は `/app/data/kanbalone.sqlite` と `/app/data/attachments/` です。`KANBALONE_DB_FILE` を変更した場合、`attachments/` は指定したDBファイルと同じディレクトリに作成されます。両方を永続ストレージに置いてください。

バックアップツールはSQLiteのスナップショットを取得し、そこに記録された画像をコピーします。DBの整合性、アプリが受け付ける画像形式とサイズ上限に照らしたメタデータ、各画像ファイルのサイズとSHA-256を検証します。`manifest.json`・`database.sqlite`・画像がある場合の `attachments/` を含むバックアップディレクトリ全体を、アプリのデータボリュームとは別の非公開の場所に保存してください。添付画像機能が追加される前のDBにも使用できます。

入力元には既存のパスを、出力先にはまだ存在しないディレクトリを指定します。親ディレクトリは先に作成してください。ボードJSONではインスタンス全体を復元できません。

### 直接起動・ソースからの起動

依存関係をインストール済みのチェックアウトで実行します。パスは実際の保存先に置き換えてください。

```bash
node scripts/kanbalone-backup.mjs backup /path/to/data/kanbalone.sqlite /private/backups/kanbalone-1
node scripts/kanbalone-backup.mjs restore /private/backups/kanbalone-1 /path/to/recovered-data
```

復元した環境の起動時は、実際に復元されたファイル名を使って `KANBALONE_DB_FILE=/path/to/recovered-data/kanbalone.sqlite` を指定します。

### Docker

バックアップツールを含むイメージを使います。元のコンテナ名と実際のパスを設定してください。`--volumes-from` には元のコンテナが必要です。`--rm` で起動した場合は、書き込みを止め、コンテナを停止する前にバックアップしてください。この例では元コンテナのvolumeまたはbind mountを `/app/data` で参照します。ホスト側の2つの親ディレクトリを作成し、作業用コンテナの実行ユーザーに書き込み権限を付けてください。標準イメージではUIDは1000です。

```bash
KANBALONE_CONTAINER='replace-with-your-container'
KANBALONE_BACKUP_IMAGE='replace-with-image-that-includes-the-backup-tool'
BACKUP_PARENT='/absolute/private/backup-parent'
RECOVERY_PARENT='/absolute/private/recovery-parent'

docker run --rm --network none --volumes-from "$KANBALONE_CONTAINER" \
  --mount "type=bind,source=$BACKUP_PARENT,target=/backup" \
  "$KANBALONE_BACKUP_IMAGE" node scripts/kanbalone-backup.mjs \
  backup /app/data/kanbalone.sqlite /backup/kanbalone-1

docker run --rm --network none \
  --mount "type=bind,source=$BACKUP_PARENT,target=/backup,readonly" \
  --mount "type=bind,source=$RECOVERY_PARENT,target=/recovery" \
  "$KANBALONE_BACKUP_IMAGE" node scripts/kanbalone-backup.mjs \
  restore /backup/kanbalone-1 /recovery/kanbalone-1
```

復元したデータで起動する場合は、ホストの `$RECOVERY_PARENT/kanbalone-1` をアプリの `/app/data` にマウントします。named volumeへ復元するには、新しいvolumeを作業用コンテナの `/app/data` にマウントして `/app/data/kanbalone-1` へ復元します。そのvolumeをアプリにマウントし、`KANBALONE_DB_FILE=/app/data/kanbalone-1/kanbalone.sqlite` を指定します。

<a id="rollback"></a>
## 旧版に戻すには

1. 書き込みを止め、更新後のアプリを停止します。更新後のDBと画像も別途保全してください。更新前のバックアップには、それ以降の変更は含まれません。
2. [復元コマンド](#database-and-image-backup)で更新前のバックアップを別の場所に展開します。更新済みのDBを旧版で開かないでください。
3. 保存しておいた旧版と設定で復元先を隔離起動します。版、件数、チケットの内容と画像を更新前の記録と照合し、合致したら接続先を切り替えます。

<a id="automated-upgrade-verification"></a>
## 更新・復元の自動検証

CIとリリースワークフローでは、公開済みのv0.9.35・v0.10.0・v0.11.0・v1.9.3から候補イメージへの更新をLinux/amd64で検証します。各版についてDocker volumeとbind mountの両方を確認します。チケットや外部参照はすべて検証専用データです。既存の利用者DBをマウントしたり、Issueプロバイダーへアクセスしたりしません。

開発者が候補版をローカルで検証する場合は、変更のないチェックアウトで次を実行します。

```bash
revision=$(git rev-parse HEAD)
version=$(node -p 'JSON.parse(require("fs").readFileSync("package.json", "utf8")).version')
docker build --platform linux/amd64 \
  --label "org.opencontainers.image.revision=$revision" \
  --label "org.opencontainers.image.version=$version" \
  -t kanbalone:upgrade-check .
RELEASE_SHA="$revision" RELEASE_VERSION="$version" \
  node scripts/verify-upgrade-restore.mjs kanbalone:upgrade-check
```

SHAで候補版を特定できるよう、変更のないチェックアウトを使用してください。Dockerと公開イメージを取得できるネットワークが必要です。bind mountでは実行者のUID/GID、volumeではイメージ既定のユーザーで起動します。一時コンテナと検証用ストレージは削除されます。結果・検証用データの全スナップショット・意図的な失敗のログは`coverage/upgrade-restore/`に残り、CIでは`upgrade-restore-RUN_ATTEMPT`として30日間保存します。
