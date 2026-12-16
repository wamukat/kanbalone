# 接続と更新の準備

最初にサーバーの応答を確認します。更新に失敗したときは、入力と更新条件を確認してから再試行してください。

接続先とIDは手元の環境に合わせてください。

## 稼働状況を確認する

```bash
curl -s http://127.0.0.1:3000/api/health
```

<a id="discover-the-running-api"></a>
## 稼働中のAPIの仕様を確認する

`GET /api/docs` は仕様へのリンクとページング方法をJSONで返します。`GET /openapi.json` は稼働中のサーバーの操作とスキーマを収めたOpenAPI JSONです。`GET /api/meta` のバージョンと一致し、同エンドポイントの `api` にも両方のURLが含まれます。これらのエンドポイントがない旧版は、対応するリリースタグのOpenAPIを参照してください。

スキーマの入力検証に失敗するとHTTP 400と `code: "VALIDATION_ERROR"` が返ります。`details.location` はリクエストのどの部分かを示し、`details.issues` にはJSON Pointer形式のパスと違反したルールが入ります。例えばチケット一覧で `limit=500` を指定すると、クエリの `path: "/limit"` に対し `keyword: "maximum"` と `expected: { "maximum": 200 }` が返ります。入力を修正してから再試行してください。JSON解析の失敗は `INVALID_JSON` です。操作固有のエラーには引き続き `error` のみ、または別のコードを返すものがあります。

## 本文の形式を指定する

本文を送る場合は `Content-Type: application/json` を指定します。本文のない GET / DELETE では省略できます。本文を要求しない DELETE は、このヘッダーが付いていても空本文を受け付けます。本文必須の POST / PATCH に空本文を送った場合や、JSON が壊れている場合は400を返します。

<a id="write-conditions"></a>
## 更新前に必要な条件

編集するデータを取得し、受け取った `ETag` を引用符ごと `If-Match` に指定して書き込みます。チケット、Task、Group、Custom View、コメントの一覧では項目の `etag` を使えます。チケットのタグは編集可能項目、関係ID、所属ボードとアーカイブの世代を保護します。コメント、Task、履歴の変更ではチケットのタグは変わりません。

| 条件 | 操作 |
| --- | --- |
| 必須 | チケットのアーカイブ・復元と子集合の置換、Taskの本文編集・削除、Groupの編集・削除、Custom Viewの置換・削除、完了レーン・進捗対象外レーンの一括設定 |
| 互換性のため任意 | その他のチケットPATCH・transition・削除、完了状態だけのTask PATCH、コメントのPATCH・削除 |

`If-Match` が古いと412、必須の条件がないと428になります。`expectedRevision` などの互換入力が古い場合は、操作によって409が返ります。`If-Match: *` は版の確認には使えません。グループや親子関係の変更で求められる確認トークンは別に指定します。

<a id="install-skill"></a>
## Codex Skillを導入する

Kanbalone には、API だけで Kanban を操作するための Codex skill を `skills/kanbalone-api` に同梱しています。

リポジトリを手元に取得している場合は、ルートディレクトリで実行します。

```bash
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
cp -R skills/kanbalone-api "${CODEX_HOME:-$HOME/.codex}/skills/"
```

Dockerイメージだけを使う場合は、Codexを使うPCで次の例を実行します。`jq` で稼働中のKanbaloneのバージョンを読み、同じリリースのスキルを取得します。接続先が異なる場合は `BASE` を変更してください。

```bash
(
  set -eo pipefail
  BASE=http://127.0.0.1:3000
  version=$(curl -fsS "$BASE/api/meta" | jq -er '.version | select(test("^[0-9]+[.][0-9]+[.][0-9]+(-[0-9A-Za-z.-]+)?$"))')
  tmpdir=$(mktemp -d)
  trap 'rm -rf "$tmpdir"' EXIT
  curl -fsSL "https://github.com/wamukat/kanbalone/archive/refs/tags/v$version.tar.gz" \
    | tar -xz -C "$tmpdir" "kanbalone-$version/skills/kanbalone-api"
  mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
  cp -R "$tmpdir/kanbalone-$version/skills/kanbalone-api" "${CODEX_HOME:-$HOME/.codex}/skills/"
)
```

インストールしたスキルは起動中のKanbalone APIにHTTPで接続します。

同梱のAPIヘルパーでは `--header 'Name: Value'` を繰り返し指定でき、JSON引数、標準入力のJSON、Markdownの `--body-file` と併用できます。ヘッダ名では大文字と小文字を区別せず、最後の指定がそれ以前の値や既定値を上書きします。既定値は `Accept: application/json` と、本文がある場合の `Content-Type: application/json` です。指定したヘッダは最初のリクエストで送信します。`If-Match` の使い方は [Group削除の例](./api-groups.md#groupの編集削除) を参照してください。

[APIの使用例一覧に戻る](./api-examples.md)
