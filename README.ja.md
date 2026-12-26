# <img src="public/app-icon.svg" alt="アプリアイコン" width="64" height="64" align="absmiddle" hspace="6">Kanbalone

[English](README.md) · [ユーザーガイド](https://wamukat.github.io/kanbalone/ja/user-guide/) · [APIガイド](https://wamukat.github.io/kanbalone/ja/api/) · [更新と移行](https://wamukat.github.io/kanbalone/ja/migration/)

Kanbaloneは、手元のPCで動く個人開発向けのカンバンボードです。調査メモや実装方針をチケットに残し、自分はブラウザから、AIはAPIから同じ作業を続けられます。

[GitHub・GitLab・RedmineのIssueを取り込む](https://wamukat.github.io/kanbalone/ja/user-guide/remote/)と、元の依頼と手元のメモを分けて管理し、選んだコメントだけを送り返せます。

![開発者向け勉強会の準備を4つのレーンで管理するカンバン](docs/assets/user-guide/ja-kanban.png)

[操作デモを見る（約22秒）](https://wamukat.github.io/kanbalone/assets/user-guide/ja-demo.webp) · [Kanbaloneが役立つ場面](docs/ja/product-positioning.md)

## Quick Start

Dockerで起動します。Kanbaloneには認証機能がないため、下の例ではこのPCからだけ接続できます。既存の環境を更新する場合は、[先にDBと添付画像をバックアップ](https://wamukat.github.io/kanbalone/ja/migration/#database-and-image-backup)してください。

```bash
docker run --rm \
  -p 127.0.0.1:3000:3000 \
  -v kanbalone-data:/app/data \
  ghcr.io/wamukat/kanbalone:v1.13.0
```

ブラウザで[Kanbalone](http://127.0.0.1:3000)を開き、ボードを作成します。コンテナを停止してもデータは `kanbalone-data` に残ります。

[最初のチケットを完了する](https://wamukat.github.io/kanbalone/ja/user-guide/first-ticket/) · [Docker Composeで起動する](https://wamukat.github.io/kanbalone/ja/user-guide/#docker-compose) · [Codex Skillを導入する](https://wamukat.github.io/kanbalone/ja/api-examples/basics/#install-skill)

---

[開発ガイド](docs/ja/developer/development.md) · [MITライセンス](LICENSE)
