# グループと所属の変更

アーカイブしていない親子のチケットは同じグループに所属します。所属を変更するときは、選択していないチケットへの影響も確認します。削除の例には[Codex SkillのAPIヘルパー](./api-basics.md#install-skill)を使います。

各例の前に、作業するボードとグループのIDを指定します。新しく作る場合は、作成後に返されたIDで `GROUP_ID` を更新します。応答の確認には `jq` を使います。

```bash
BASE=http://127.0.0.1:3000
BOARD_ID=3
GROUP_ID=7
WORK_DIR=$(mktemp -d)
```

<a id="groups"></a>
## グループを探す・作る

```bash
# 非アクティブなグループも含め、名前順に取得します。
curl -sS "$BASE/api/boards/$BOARD_ID/groups?status=all&sort=name&order=asc"
```

新しいグループを作成する場合は、次の例を実行します。

```bash
curl -sS -X POST "$BASE/api/boards/$BOARD_ID/groups" \
  -H 'content-type: application/json' \
  --data '{"name":"First-use guide","descriptionMarkdown":"## Goal\n\nHelp people create their first ticket."}'
```

対象の `GROUP_ID` を確認して、グループの詳細と所属チケットを取得します。

```bash
curl -sS "$BASE/api/groups/$GROUP_ID"
curl -sS "$BASE/api/boards/$BOARD_ID/tickets?groupId=$GROUP_ID&archived=all"
curl -sS "$BASE/api/boards/$BOARD_ID/tickets?ungrouped=true&q=guide"
```

## 所属先を変更する

以下のJSONにある `groupId` とチケットIDは例です。シェル変数 `GROUP_ID` を変更してもJSONの値は変わりません。

指定したチケットをGroup 7へ追加・移動するには、PATCHを1回送ります。解除には `groupId:null` を使います。IDは対象ボードの実際の値に置き換えてください。

```bash
printf '%s\n' '{"ticketIds":[101],"groupId":7}' > "$WORK_DIR/membership.json"
curl -sS -X PATCH "$BASE/api/boards/$BOARD_ID/group-memberships" \
  -H 'content-type: application/json' --data-binary @"$WORK_DIR/membership.json" \
  -o "$WORK_DIR/membership-result.json" -w '%{http_code}\n'
cat "$WORK_DIR/membership-result.json"
```

`409 GROUP_CONFIRMATION_REQUIRED` が返ったら、`details.changedTicketIds` と `details.tickets` を確認します。非アーカイブ票の選択を親子へ広げる際、アーカイブ済みの親子は対象外です。アーカイブ票を直接指定すると `TICKET_ARCHIVED` になるため、所属を変えるには先に復元してください。影響対象を確認した後、`jq` で同じ要求に `details.expectedToken` を加えます。

```bash
jq --slurpfile result "$WORK_DIR/membership-result.json" \
  '. + {expectedToken:$result[0].details.expectedToken}' \
  "$WORK_DIR/membership.json" > "$WORK_DIR/apply.json"
curl -sS --fail-with-body -X PATCH "$BASE/api/boards/$BOARD_ID/group-memberships" \
  -H 'content-type: application/json' --data-binary @"$WORK_DIR/apply.json"
```

更新前に `POST /api/boards/:boardId/group-memberships/preview` を呼び、応答の `expectedToken` を使うこともできます。tokenは所属と親子関係の変化を検出します。古いtokenで `409 STALE_GROUP_CONTEXT` が返った場合は現在の状態を確認してからやり直します。

## 所属先を指定してチケットを作る

次のJSONの `groupId: 7` と `laneId: 9` は、作成先のグループとレーンのIDに置き換えてください。`GROUP_ID` の値は自動では反映されません。

```bash
curl -sS --fail-with-body -X POST "$BASE/api/boards/$BOARD_ID/tickets" \
  -H 'content-type: application/json' \
  --data '{"laneId":9,"title":"Improve first-use guidance","priority":2,"groupId":7}'
```

`parentTicketId` を指定する場合も、直接POSTできます。`409 GROUP_CONFLICT` が返ったら `details.candidates` から候補を確認し、同じ作成bodyに `groupResolution:{groupId}` と `details.expectedToken` の値を `expectedToken` として加えます。事前に候補を確認するには `POST /api/boards/:boardId/tickets/preview` を使います。

## 親子関係の変更を一括保存

子1件の追加・解除は子の `parentTicketId` を子の `If-Match` を指定してPATCHします。以下は親101の子集合を102と303で置き換える例です。新たに選んだ子303の親を `expectedSelectedParents` に指定します。

```bash
curl -sS --fail-with-body "$BASE/api/tickets/101" > "$WORK_DIR/ticket.json"
TICKET_ETAG=$(jq -r '.etag' "$WORK_DIR/ticket.json")
curl -sS --fail-with-body "$BASE/api/tickets/303" > "$WORK_DIR/selected-child.json"
jq --slurpfile child "$WORK_DIR/selected-child.json" \
  '{childTicketIds:[102,303],
    expectedSelectedParents:[{ticketId:$child[0].id,parentTicketId:$child[0].parentTicketId}]}' \
  "$WORK_DIR/ticket.json" > "$WORK_DIR/edit.json"
curl -sS -X PATCH "$BASE/api/tickets/101" \
  -H "If-Match: $TICKET_ETAG" -H 'content-type: application/json' --data-binary @"$WORK_DIR/edit.json" \
  -o "$WORK_DIR/edit-result.json" -w '%{http_code}\n'
cat "$WORK_DIR/edit-result.json"
```

`409 GROUP_CONFLICT` の場合は `details.candidates` の変更対象を確認し、意図したGroupを選びます。候補のGroup 7を選ぶ例では、Group IDとtokenを元の編集内容に加えて再送します。

```bash
jq --slurpfile result "$WORK_DIR/edit-result.json" \
  '. + {expectedToken:$result[0].details.expectedToken,groupResolution:{groupId:7}}' \
  "$WORK_DIR/edit.json" > "$WORK_DIR/edit-apply.json"
curl -sS --fail-with-body -X PATCH "$BASE/api/tickets/101" \
  -H "If-Match: $TICKET_ETAG" -H 'content-type: application/json' --data-binary @"$WORK_DIR/edit-apply.json"
```

Groupが競合しなければ最初のPATCHで編集全体が保存されます。子集合の全置換を `POST /api/tickets/101/change-preview` で事前確認する場合は、親の取得時の `editToken` を `expectedEditToken` としてpreviewと適用時の両方の本文に含めます。古い状態を指すエラーの場合は、現在の内容と編集内容を照合してから再試行します。

<a id="groupの編集削除"></a>
## Groupの編集・削除

```bash
curl -sS --fail-with-body "$BASE/api/groups/$GROUP_ID" > "$WORK_DIR/group.json"
GROUP_ETAG=$(jq -r '.etag' "$WORK_DIR/group.json")
curl -sS --fail-with-body -X PATCH "$BASE/api/groups/$GROUP_ID" \
  -H "If-Match: $GROUP_ETAG" -H 'content-type: application/json' \
  --data '{"name":"First-use improvements"}'
```

完了票も含め、非アーカイブの所属票が0件であることを確認して削除します。アーカイブ票だけのGroupは削除でき、その票はアーカイブのまま所属なしになります。編集後は新しい応答のタグを使うか、Groupを読み直して削除を判断します。確認したアーカイブ件数も送ると、削除前の件数変化を検知できます。

```bash
curl -sS --fail-with-body "$BASE/api/groups/$GROUP_ID" > "$WORK_DIR/group.json"
GROUP_ETAG=$(jq -r '.etag' "$WORK_DIR/group.json")
python3 "${CODEX_HOME:-$HOME/.codex}/skills/kanbalone-api/scripts/kanbalone_api.py" \
  --base "$BASE" DELETE "/api/groups/$GROUP_ID?expectedArchivedTicketCount=$(jq -r '.archivedTicketCount' "$WORK_DIR/group.json")" --header "If-Match: $GROUP_ETAG"
```

[APIの使用例一覧に戻る](./api-examples.md)
