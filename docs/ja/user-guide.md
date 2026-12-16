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

WindowsではDocker DesktopまたはWSL2を使うRancher Desktopで、上の名前付きボリュームを利用できます。最新の安定版を指定するタグは `ghcr.io/wamukat/kanbalone:latest` です。

<a id="docker-compose"></a>
## Docker Composeで起動する

リポジトリのルートで `docker-compose.image.yml` の `image` を確認し、使いたい版のタグに合わせます。同梱ファイルは上の起動例と版が異なる場合があります。

**既存データを使う場合**は、[バックアップ](./migration-guide.md#database-and-image-backup)を取り、起動前に保存先を確認してください。Composeは既定でプロジェクト名をボリューム名に付けるため、上の `docker run` で作った `kanbalone-data` は自動で引き継がれません。

次の例は、このPCの [ポート3457](http://127.0.0.1:3457) で起動します。ポートを変えるときも `127.0.0.1:` は残してください。

**Bash / Zsh**

```bash
KANBAN_PORT=127.0.0.1:3457 docker compose -f docker-compose.image.yml up
```

**PowerShell**

```powershell
$env:KANBAN_PORT = '127.0.0.1:3457'
docker compose -f docker-compose.image.yml up
```

リバースプロキシを使う場合は、起動前に[公開オリジンの設定](./ai-api-guide.md#ブラウザoriginの方針)を確認してください。

## AIやスクリプトから操作する

[APIガイド](./ai-api-guide.md) · [APIの使用例](./api-examples.md) · [データモデル](./concepts.md)
