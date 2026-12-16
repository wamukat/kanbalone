# Kanbalone

[English](README.md) · [ユーザーガイド](https://wamukat.github.io/kanbalone/ja/user-guide/) · [API](https://wamukat.github.io/kanbalone/ja/api/) · [更新と移行](https://wamukat.github.io/kanbalone/ja/migration/)

Kanbaloneは、ひとりで、またはAIと開発するときに使うローカルの作業ボードです。調査メモや実装方針をチケットに残すと、人は画面から、AIはAPIから同じ作業を続けられます。

自分のタスクから始められます。GitHub・GitLab・Redmineと連携すると、元のIssueと手元のメモを分けて管理し、選んだコメントだけを送り返せます。

![開発者向け勉強会の準備を4つのレーンで管理するカンバン](docs/assets/user-guide/ja-kanban.png)

## Quick Start

Kanbaloneに認証機能はありません。下の例ではこのPCからだけ接続できます。 [更新前にDBと添付画像をバックアップする](docs/ja/migration-guide.md#database-and-image-backup)

```bash
docker run --rm \
  -p 127.0.0.1:3000:3000 \
  -v kanbalone-data:/app/data \
  ghcr.io/wamukat/kanbalone:v1.12.1
```

ブラウザで [Kanbaloneを開く](http://127.0.0.1:3000)。データは `kanbalone-data` に残ります。 [最初のチケットを完了する](https://wamukat.github.io/kanbalone/ja/user-guide/first-ticket/)

安定版の最新版を使うには `ghcr.io/wamukat/kanbalone:latest` を指定してください。

## 使い方を選ぶ

- [チケットを編集する](docs/ja/tickets.md) — 本文・Task・コメント・変更履歴
- [探す・まとめて移動する](docs/ja/organize.md) — 検索・タグ・リスト・一括操作・復元
- [グループとフロー](docs/ja/planning.md) — 目的別の進捗と作業の順序
- [インボックスで回答する](docs/ja/inbox.md) — 複数ボードの確認依頼と定型アクション
- [外部Issueと連携する](docs/ja/remote.md) — GitHub・GitLab・Redmine、PR・MR
- [実装記録を残す](docs/ja/records.md) — パッチの添付とGitからの投稿
- [Kanbaloneが役立つ場面](docs/ja/product-positioning.md)

<details>
<summary>Docker Compose・データ保存先・プロキシ設定</summary>

## Docker Compose

公開済み Image を Compose で起動します。

```bash
docker compose -f docker-compose.image.yml up
```

ホスト側のポートを変更する場合:

```bash
KANBAN_PORT=3457 docker compose -f docker-compose.image.yml up
```

アプリはSQLiteデータベースと添付画像を以下に保存します。

```text
/app/data/kanbalone.sqlite
/app/data/attachments/
```

同梱の Compose ファイルでは、永続化のために `kanbalone-data` という Docker named volume を使います。
バックアップと復元ではDBと画像をまとめて扱います。[バックアップと復元の手順](docs/ja/migration-guide.md#database-and-image-backup)を参照してください。

Windows では、Docker Desktop または Rancher Desktop with WSL2 を使い、named volume の構成を維持してください。

ブラウザからのAPI変更要求は同一Originに限定します。リバースプロキシで外部のscheme・host・portが変わる場合は、サーバ環境（Composeでは起動前の環境変数）に`KANBALONE_PUBLIC_ORIGIN=https://kanbalone.example`を設定してください。末尾の`/`を付けない正確なOriginを指定します。[ブラウザ要求の方針](docs/ja/ai-api-guide.md#ブラウザoriginの方針)を参照してください。OriginヘッダーのないCLI要求は引き続き利用できます。認証機能ではないため、信頼できないネットワークへ直接公開しないでください。

</details>

<details>
<summary>ローカル開発と連携テスト</summary>

## Local Development

```bash
pnpm install
pnpm dev
```

デフォルト URL:

```text
http://127.0.0.1:3000
```

GitLab / Redmine 用 remote provider sandbox:

```bash
docker compose -f docker-compose.remote-providers.yml up -d
pnpm sandbox:remote-providers
```

Kanbalone は remote provider credential が 1 つ以上設定されている場合だけ、remote issue import の導線を表示します。import panel には設定済み provider だけが表示されます。

詳細は [Remote provider sandbox](docs/ja/developer/remote-provider-sandbox.md) を参照してください。

</details>

## Codex Skill

利用者向けには、APIでKanbanを操作する `kanbalone-api` スキルを配布しています。

```bash
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
cp -R skills/kanbalone-api "${CODEX_HOME:-$HOME/.codex}/skills/"
```

Docker image だけを使う場合は、GitHub release tag から skill を取得して Codex が動くホスト側へコピーします。

```bash
tmpdir=$(mktemp -d)
curl -L https://github.com/wamukat/kanbalone/archive/refs/tags/v1.12.1.tar.gz \
  | tar -xz -C "$tmpdir" kanbalone-1.12.1/skills/kanbalone-api
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
cp -R "$tmpdir"/kanbalone-1.12.1/skills/kanbalone-api "${CODEX_HOME:-$HOME/.codex}/skills/"
rm -rf "$tmpdir"
```

skill はホスト側で実行され、`http://127.0.0.1:3000` などの Kanbalone HTTP API に接続します。

## Documentation

利用者・API クライアント向け:

- [ユーザーガイド](docs/ja/user-guide.md)
- [更新・移行ガイド（ユーザー・AI向け）](docs/ja/migration-guide.md)
- [データモデルと概念](docs/ja/concepts.md)
- [AI API ガイド](docs/ja/ai-api-guide.md)
- [API 例](docs/ja/api-examples.md)
- [OpenAPI](docs/openapi.yaml)

開発者・メンテナ向け:

- [開発ガイド](docs/ja/developer/development.md)
- [Remote provider sandbox](docs/ja/developer/remote-provider-sandbox.md)
- [Docker Image 配布](docs/ja/developer/docker-image-distribution.md)
- [リリース手順](docs/ja/developer/release.md)
- [パフォーマンスツール](docs/ja/developer/performance.md)
- [ダイアログボタンポリシー](docs/ja/developer/dialog-button-policy.md)
- [デザインシステム](docs/ja/developer/design-system.md)

## Tech Stack

- Node.js 26.13.1 LTS
- Fastify
- SQLite via `better-sqlite3`
- TypeScript
- Vanilla HTML/CSS/JavaScript
- Lucide-style SVG icons

## License

[MIT](LICENSE)
