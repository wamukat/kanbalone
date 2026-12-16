# Kanbalone ユーザーガイド

Kanbaloneは、ひとりで、またはAIと開発するときに使うローカルの作業ボードです。調査メモや実装方針をチケットに残すと、人は画面から、AIはAPIから同じ作業を続けられます。

[初めて使う方はDockerで起動](#docker) · [最初のチケットを完了する](./first-ticket.md) · [更新前にDBと添付画像をバックアップする](./migration-guide.md#database-and-image-backup)

## 操作を探す

- <a id="5-チケットを読む"></a>[チケットを編集する](./tickets.md) — 本文・Task・コメント・変更履歴
- <a id="キーボードで探して開く"></a>[探す・まとめて移動する](./organize.md) — 検索・タグ・リスト・一括操作・復元
- <a id="13-グループで作業をまとめる"></a>[グループとフロー](./planning.md) — 目的別の進捗と作業の順序
- [インボックスで回答する](./inbox.md) — 複数ボードの確認依頼と定型アクション
- [外部Issueと連携する](./remote.md) — GitHub・GitLab・Redmine、PR・MR
- <a id="implementation-records"></a>[実装記録を残す](./records.md) — パッチの添付とGitからの投稿
- [ボードと表示の設定](./settings.md) — レーン・完了条件・言語・外観

<a id="docker"></a>
## Dockerで起動する

Kanbaloneに認証機能はありません。下の例ではこのPCからだけ接続できます。

```bash
docker run --rm \
  -p 127.0.0.1:3000:3000 \
  -v kanbalone-data:/app/data \
  ghcr.io/wamukat/kanbalone:v1.12.1
```

ブラウザで [Kanbaloneを開く](http://127.0.0.1:3000)。データは `kanbalone-data` に残ります。

- [最初のチケットを完了する](./first-ticket.md) — ボードを作り、カードを動かす

## AIやスクリプトから操作する

[APIガイド](./ai-api-guide.md) · [APIの使用例](./api-examples.md) · [データモデル](./concepts.md)
