# APIの使用例

初めての方は[APIガイド](./ai-api-guide.md)で、チケットを1件作って完了するまでを試せます。操作が決まっている方は、以下から目的を選んでください。

例の接続先は `http://127.0.0.1:3000` です。IDと名前は手元の値に置き換え、更新前に[必要な条件](./api-basics.md#write-conditions)を確認してください。

## 接続とボードの準備

- <a id="ヘルスチェック"></a><a id="discover-the-running-api"></a><a id="稼働中のapiの仕様を確認する"></a><a id="本文と-content-type"></a><a id="write-conditions"></a><a id="更新前に必要な条件"></a><a id="install-skill"></a><a id="codex-skill"></a>[接続と更新の準備](./api-basics.md) — 稼働確認、リクエストの形式、更新条件、Codex Skill
- <a id="ボード一覧"></a><a id="ボード-shell-の取得"></a><a id="ボード作成"></a><a id="タグ作成"></a><a id="完了レーンの選択を一括設定"></a><a id="完了レーンの選択を一括設定-1"></a><a id="ボードを-export-する"></a><a id="ボードを-import-する"></a><a id="大きなローカル-seed-data-を-import-する"></a>[ボードとレーンの設定](./api-boards.md) — ボードとタグの作成、完了レーンの設定、書き出しと取り込み

## チケットを操作する

- <a id="先に完了レーンを確認する"></a><a id="チケット作成"></a><a id="本文末尾へ追記する"></a><a id="lane-名で-transition-する"></a><a id="レーン名で移動する"></a><a id="チケットを-done-に移動して-resolved-にする"></a><a id="完了レーンに移してチケットを完了する"></a><a id="チケットを-todo-に戻して-unresolved-にする"></a><a id="通常レーンに戻してチケットを再開する"></a><a id="bulk-transition"></a><a id="複数チケットをまとめて-resolved-にする"></a><a id="lane-名で複数チケットをまとめて移動する"></a><a id="レーン名で複数のチケットをまとめて移動する"></a><a id="archive-ticket"></a><a id="チケットをアーカイブする"></a>[チケットの作成と移動](./api-tickets.md) — 本文の追記、完了と再開、一括移動、アーカイブと復元
- <a id="チケット-summary-を絞り込む"></a><a id="filter-tickets"></a><a id="チケットの一覧を絞り込む"></a><a id="レーン名親で絞り込む"></a><a id="チケット一覧のページング"></a><a id="チケット一覧のページング-1"></a><a id="レーン内で1件のチケットを並べ替える"></a><a id="レーン内を一括並べ替えする"></a><a id="apiでの絞り込み一括並べ替え本文追記"></a>[検索と並べ替え](./api-search.md) — 絞り込み、ページング、レーン内の表示順
- <a id="ticket-tasks"></a><a id="チケット内のtask"></a><a id="コメント一覧"></a><a id="コメントを必要な件数だけ読む"></a><a id="add-comment"></a><a id="コメント追加"></a><a id="コメント編集"></a><a id="コメント削除"></a>[Taskとコメント](./api-comments.md) — 確認項目の管理、コメントの取得・追加・編集・削除
- <a id="relations-の取得"></a><a id="関連チケットの候補一覧"></a><a id="blocker-設定"></a><a id="parent-設定"></a>[チケット同士の関連付け](./api-relations.md) — 関連候補の検索、ブロッカーと親チケットの設定
- <a id="groups"></a><a id="group"></a><a id="group所属を指定"></a><a id="groupに所属するチケットを新規作成"></a><a id="親子関係の変更を一括保存"></a><a id="groupの編集削除"></a><a id="groupの編集削除-1"></a>[グループと所属の変更](./api-groups.md) — 所属先の変更、親子関係の一括保存、グループの編集と削除

## ボードをまたぐ作業と外部連携

- <a id="保存した横断ビュー"></a><a id="レーン条件と並び順v150"></a><a id="インボックスの定型アクション"></a>[インボックスの操作](./api-inbox.md) — 複数ボードの抽出条件、並び順、定型アクション
- <a id="remote-issues"></a><a id="外部issueを取り込む"></a><a id="remote-comments"></a><a id="外部コメントの二重投稿を防ぐ"></a><a id="mrpr-urlの追加と安全な解除"></a><a id="mrprを外部参照として登録する"></a>[外部IssueとPR・MR](./api-remote.md) — Issueの取り込み、コメントの送信と照合、PR・MRの登録と解除
- <a id="更新者を記録する"></a><a id="activity-の一覧取得"></a><a id="チケットの表示時点を比較する"></a><a id="sse-でボード更新を購読"></a><a id="implementation-records"></a><a id="実装記録"></a>[履歴と実装記録](./api-history.md) — 更新者の記録、変更履歴、更新通知の購読、パッチの投稿
