# 外部IssueとPR・MR

Issueを取り込むと、外部の依頼内容と手元の作業メモを分けて管理できます。PR・MRはURLだけでも追加できます。例のIDや名前は手元の値に置き換えてください。

<a id="remote-issues"></a>
## 外部Issueを取り込む

1. `GET /api/meta` の `remoteProviders` で連携先を確認します。接続できない場合は、[外部連携の設定](./remote.md)と `/api/remote-diagnostics` を確認します。
2. `POST /api/boards/:boardId/remote-import/preview` で課題と重複の有無を確認し、同じ対象を `POST /api/boards/:boardId/remote-import` で取り込みます。
3. `postBacklinkComment: true` は外部にも投稿します。投稿前にチケットは保存されるため、応答が途切れたらボードと外部Issueの両方を確認してください。

外部のタイトルと本文は `POST /api/tickets/:ticketId/remote-refresh` で更新できます。手元の `bodyMarkdown` は別に保存されます。[外部Issueと手元の作業](./concepts.md#remote-issue-workspace)

<a id="remote-comments"></a>
## 外部コメントの二重投稿を防ぐ

`POST /api/comments/:commentId/push-remote` の結果が分からない場合は、ローカルのコメントと送信先のIssueを確認します。**外部に投稿済みなら再送しません。**

| 状態 | 対応 |
| --- | --- |
| `push_failed` | 照合APIの対象外です。未投稿を確認して再送する場合だけ、409 `REMOTE_COMMENT_OUTCOME_UNKNOWN` の最新の `details.retryToken` を `{"retryToken":"…"}` として同じ送信先に送ります。本文や宛先が変わったら再確認します。 |
| `pushing` | 409 `REMOTE_COMMENT_PUSH_UNRESOLVED` では再送できません。送信処理が終了し、外部Issueとのリンクがあり、該当する外部コメントが見つかった場合は次の手順で照合します。 |

1. `POST /api/comments/:commentId/reconcile-remote` に `{"remoteCommentId":"501"}` を送ります。これは読み取り専用のプレビューです。
2. 送信先、ID、作成日時、Markdownの完全一致を確認します。記録された送信先が変わっている場合は先に元のリンクを確認してください。
3. 同じAPIに同じIDと応答の `confirmationToken` を送ります。`status: "applied"` なら関連付けが保存されています。外部への新規投稿はありません。競合時や応答が届かない場合は、コメントを読み直してください。

## URLでPR・MRを追加・解除する

URLから既存参照を上書きせず追加するには `POST /api/tickets/:ticketId/change-request-links` に `{ "url": "https://github.com/owner/repo/pull/42" }` を送ります。正規化重複は409、外部通信なし、kindは内部生成です。解除は `DELETE /api/tickets/:ticketId/change-request-links/:referenceId` と `{ "expectedRevision": 0 }`。直前GETで得た参照の `revision` を使います。参照の変更・削除・再追加は409で拒否し、外部MR/PR自体は変更しません。従来のkind指定PUT/DELETEは互換のままで、PUTは同値でもrevisionを増やします。

## 種類を指定してPR・MRを登録する

`PUT /api/tickets/:ticketId/external-references/:kind` を使います。PRは `resourceType: "pull_request"`、MRは `resourceType: "merge_request"` とし、`provider`・`instanceUrl`・`projectKey`・`issueKey`・`displayRef`・`url` を指定します。同じチケットの同じ `kind` は置換されるため、複数登録する場合は `pr-main` / `mr-followup` など別のkindを使います。取得はチケットの `externalReferences` を参照します。GitHubのPRとGitLabのMRは `POST /api/tickets/:ticketId/external-references/:kind/refresh` でKanbaloneが既存の認証設定を使って状態を取得します。呼出側から状態値を送る方式ではなく、定期取得も行いません。`changeRequestStatus` は `state`（`open` / `closed` / `merged` / null）、`isDraft`、`fetchedAt`、`attemptedAt`、秘匿化した `error` を返します。snapshotがnullならリンク設定後の取得試行がありません。取得失敗は502を返し前回成功状態を保持するため、GETで確認してください。後続の取得や参照変更で古くなった応答は409です。同じURLでもPUTすると取得状態をリセットします。追跡Issueインポートへ変換することはありません。

```bash
curl -s -X PUT http://127.0.0.1:3000/api/tickets/101/external-references/pr-main \
  -H 'content-type: application/json' --data '{
    "provider":"github", "instanceUrl":"https://github.com", "resourceType":"pull_request",
    "projectKey":"example/project", "issueKey":"123", "displayRef":"example/project#123",
    "url":"https://github.com/example/project/pull/123"
  }'
```

[APIの使用例一覧に戻る](./api-examples.md)
