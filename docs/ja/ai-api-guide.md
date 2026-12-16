# Kanbalone AI API ガイド

Kanbaloneはローカルで動作する個人向けのツールです。通常の接続先は `http://127.0.0.1:3000` です。稼働中のAPIの入口は `GET /api/docs`、仕様は `GET /openapi.json` で確認できます。

## 推奨ワークフロー

1. `GET /api/boards` でボードを選び、`GET /api/boards/:boardId` でレーンとタグを確認します。
2. `GET /api/boards/:boardId/tickets` でチケットを探します。本文や最新の状態は `GET /api/tickets/:ticketId` で読み、更新に備えて応答の `ETag` を保持します。
3. 必要に応じてチケットのURLに `/comments`、`/activity`、`/relations` を付け、コメント、履歴、関連チケットを取得します。
4. `PATCH /api/tickets/:ticketId` に変更する項目だけを送り、確認した `ETag` を `If-Match` に指定します。レーン名で移動する場合は `PATCH /api/tickets/:ticketId/transition`、複数件の移動にはボードの一括操作を使います。
5. 変更を継続的に検知するには `GET /api/boards/:boardId/events` を購読します。

[APIの使用例](./api-examples.md)とスキルは利用中のリリースに合わせてください。既存データを更新する前に[バックアップと移行の手順](./migration-guide.md)を確認してください。

<a id="重要な意味論"></a>
## チケットの状態と操作のルール

### 1. 完了状態は所属レーンから決まる

ボード上のチケットは、完了レーンに移すと完了し、通常レーンに戻すと再開します。たとえばレーン11が完了レーンなら、`PATCH /api/tickets/6` に `{"laneId":11}` を送ります。

| 目的 | 使う項目 |
| --- | --- |
| 完了レーンを探す | ボードの `lanes[].isCompletionLane` が `true` のレーンを選びます。名前は自由に変えられます。 |
| 完了状態を読む | チケットの `isResolved` は読み取り専用です。完了なら `true`、未完了なら `false` です。 |
| 一覧を絞り込む | `resolved=true` で完了、`resolved=false` で未完了を取得します。 |

**旧APIから移行する場合**　v1.0.0で応答の `isCompleted` と検索条件の `completed` は廃止されました。チケットの作成・更新・移動時に `isResolved` や `isCompleted` を送ると、HTTP 400で拒否されます。[旧APIとの対応表](./migration-guide.md#deprecated-api-removal)

#### 完了日時とレーン設定

- `resolvedAt` は読み取り専用の完了日時です。通常の移動では、完了レーンに入るたびに更新され、通常レーンに戻すと `null` になります。通常編集・同じレーンでの並べ替えでは更新しません。既存データなどで日時が不明な場合も `null` です。チケットの作成・更新入力には含めないでください。Kanbanの完了レーンはこの日時の降順（不明分は既存位置順）で表示しますが、APIの `position` 契約は変わりません。
- 言語指定なしのAPI作成では `todo`、`doing`、`Acceptance`（通常）、`done`（完了）です。任意の `defaultLaneLanguage: "en" | "ja"` で新規の初期名を選べます。UIは現在の表示言語を指定します。明示した `laneNames` は優先され、通常レーンになるため完了属性を明示設定してください。既存レーン名は翻訳しません。
- 受け入れ確認の運用では、そのボードの確認用レーンへ引き継ぎ、確認後に完了レーンへ移動します。固定の英語名を仮定せず、実際のレーン名・IDを取得して使ってください。
- `PATCH /api/lanes/:laneId` で完了属性を変更すると、ボード上のチケットに適用されます。属性変更時は完了レーン設定から取得した ETag を `If-Match` に指定します。

`GET /api/boards/:boardId/completion-lanes` で選択ID、保存上の `ticketCount`、実際に影響する `liveTicketCount` を取得します。影響を確認し、応答の ETag を `If-Match` に、変更後の全選択 `{laneIds}` を本文に指定して同じURLにPUTします。空配列は全解除です。

進捗対象外は `/api/boards/:boardId/progress-excluded-lanes` を同じGET・PUTと `If-Match` の手順で操作します。完了と進捗対象外は排他です。元の指定を解除保存してから別の属性を指定してください。進捗対象外設定のETagはレーンの集合と両属性が条件なので、通常のチケット移動では変わりません。

設定と影響を受けるチケットの状態は1トランザクションで変更します。不正な選択IDは400、ボード不存在は404です。レーン集合・完了属性・件数が変わった場合は無変更で412です。412の場合は設定を再取得し、影響を確認してから再試行します。[API例](./api-examples.md#完了レーンの選択を一括設定)も参照してください。

<a id="2-blocker-はこのチケットが依存している相手"></a>
### 2. 作業の前提となるチケット（ブロッカー）

- `ticket.blockerIds = [6]` は「このチケットは `#6` の完了を待つ」を意味します。
- チケット一覧の `unresolvedBlockerCount` は、アーカイブされていない未完了のブロッカー数です。片方をアーカイブすると作用は休止します。進捗対象外レーンの未完了票はブロッカーとして引き続き作用します。
- 自分自身はブロッカーにできません。
- 互いをブロッカーにすることはできません。たとえば `#1` が `#2` に依存している場合、`#2` のブロッカーに `#1` は指定できません。

### 3. 親子関係は 1 階層だけ

- 親は複数の子を持てます。
- 孫は不可です。
- 子チケットは親になれません。
- 子を持つチケットは、別の親の子にはできません。

<a id="4-タグは-board-単位"></a>
### 4. タグの適用範囲

- タグはボードごとに独立しています。
- チケット更新時は `tagIds` に、そのボード内のタグ ID を指定してください。

### 5. コメントは一覧取得・追記・編集・削除ができる

- `GET /api/tickets/:ticketId/comments` で一覧取得できます。返却順は新しいコメントが先です。
- `GET /api/comments/:commentId` で既知のIDから単件取得できます。一覧・編集応答と同じ表現を返し、不存在・削除後は404です。
- `POST /api/tickets/:ticketId/comments` で追記し、正規の相対URIを`Location`に返します。
- `PATCH /api/comments/:commentId` で編集できます。
- `DELETE /api/comments/:commentId` で削除できます。
- remote tracked ticket では comment に `sync` metadata が付きます。
- `POST /api/comments/:commentId/push-remote` で remote issue に comment を反映できます。
- 失敗しても外部では作成済みの可能性があります。再要求は409 `REMOTE_COMMENT_OUTCOME_UNKNOWN` と `details.retryToken` を返し、送信しません。外部の課題を確認し、コメントがあれば再送しないでください。確認後に限り `{ "retryToken": "<現在のtoken>" }` を明示して再送できます。tokenは本文・送信先・同期状態に対応し、変更後は再確認が必要です。従来の `push_failed` の無条件再送からの互換性変更であり、重複が絶対に起きない保証ではありません。
- 古い `pushing` や、外部では成功したもののローカル保存に失敗した記録は未確定のまま保持します。送信を再要求しても、再送せず409 `REMOTE_COMMENT_PUSH_UNRESOLVED` が返ります。外部サービスの成功応答を正常に読み取れても、有効なコメントIDがない場合や、応答が示す親課題が宛先と矛盾する場合は、最初の要求でもこの409を返します。RedmineのPUTが受理されてジャーナルIDを得られない場合も同じです。インポート後のバックリンクは引き続き別に一度だけ送信します。
- 照合できるのは、進行中の送信が終了し、外部課題とのリンクがあるコメントが未確定の `pushing` 状態に残っている場合だけです。`push_failed` のコメントが外部に見つかった場合は再送しないでください。この状態は照合対象ではありません。照合可能な `pushing` の既存コメントを見つけたら、`POST /api/comments/:commentId/reconcile-remote` に `{ "remoteCommentId": "501" }` を送ります。設定済みの認証情報で連携先の課題にある指定IDを取得し、現在のMarkdownと完全一致するかを照合します。プレビューは読み取り専用で、`status: "preview"`、送信先、外部での作成時刻、`confirmationToken` を返します。
- 送信先とIDを確認してから、同じIDと `confirmationToken` を送ります。外部を再取得し、ローカルの状態が一致する場合に関連付けと履歴を同時に保存します。成功時は `status: "applied"` と保存済みコメントが返ります。`pushedAt` は外部コメントの作成時刻です。関連付けを確定しても、どの送信で作られたかは不明のままです。
- 外部本文の変更やローカル状態の競合があれば、コメントを読み直してから再照合してください。重複判定では、関連付け時に確認した課題IDを使い、GitLabのパスと数値IDのような別表記も照合します。課題IDを記録していない旧関連付けがあると、同じprovider・instance・resource typeで同じコメントIDの再利用が拒否されることがあります。確定の応答が届かなければ、次の操作の前にコメントを読み直し、保存済みの関連付けを確認してください。取得失敗時はローカル状態を保持します。確認トークンは変更を検出するもので、権限は付与しません。再起動後も照合できます。この操作では外部送信や再送可能な状態へのリセットは行いません。
- 送信時の宛先が記録されている試行は、その宛先でのみ照合できます。リンクが変わった場合は元のリンクを復元し、宛先を確認してから照合してください。宛先の記録がない旧試行では、現在の課題で明示的に選んだコメントを関連付けられます。その一致だけでは過去の送信先や結果は確定できません。

コメントの編集・削除では、単件取得の `ETag` または一覧の項目にある `etag` を引用符ごと `If-Match` に指定します。不一致は412 `COMMENT_PRECONDITION_FAILED` です。タグは同期状態を含む現在のJSONを表し、同一のJSONなら値を保持します。外部送信済みコメントなどの編集・削除制約も適用されます。

### チケット内のTask

チケット内の修正・指摘・確認を個別に記録するときはTaskを使います。TaskにはMarkdown本文と完了状態があり、番号はチケット内で自動採番します。チケットの完了は引き続きレーンで決まります。レーンや優先度を別々に管理する作業には子チケットを使います。

- `/api/tickets/:ticketId/tasks` で一覧取得・作成します。応答の `{tasks, taskCount, doneTaskCount}` の件数は絞り込み前の合計です。`q` はMarkdownの部分一致、`done=true` または `done=false` は完了状態での絞り込みです。検索ではASCII英字の大文字と小文字を区別せず、その他の文字と空白はそのまま照合します。
- `/api/tickets/:ticketId/tasks/:taskNumber` で個別取得・編集・削除します。作成時に `bodyMarkdown` と任意の `done`（省略するとfalse）を送ります。本文には空白以外の文字が必要で、有効なUnicode文字10万文字までです。応答にサニタイズ済みの `bodyHtml` と `revision` が含まれます。
- POSTが成功するたびに、新しい番号のTaskが作成されます。応答を受け取れなかった場合は、一覧で保存状態を確認してから再作成するか判断してください。本文の一致だけでは、元の要求で作成されたTaskか判断できません。
- 完了状態だけを変える場合は、`{done:true}` または `{done:false}` のPATCHを1回送ります。本文の編集とDELETEでは、確認したTaskのタグを `If-Match` に指定します。完了状態だけのPATCHでは条件を省略できます。削除済みTaskへのDELETEは404です。
- チケット履歴の `task_created`、`task_updated`、`task_deleted` で番号・抜粋・完了状態・更新者を確認できます。本文変更では前後のMarkdown、削除時は削除されたMarkdownも記録します。値が変わらないPATCHでは、履歴・revision・ボード通知を更新しません。

チケット詳細と一覧のサマリーは `taskCount`、`doneTaskCount` を返します。Taskを変更してもチケットの更新日時や本文・コメントの最終活動順は変わりません。Taskはチケットと一緒に移動し、アーカイブ後も参照できます。チケットを削除するとTaskも削除されます。移動前の履歴の保存期間は、他の操作と同じく記録元ボードの扱いに従います。

[APIの使用例](./api-examples.md#ticket-tasks) と [バックアップ・移行の互換性](./migration-guide.md#ticket-task-migration) を参照してください。

<a id="6-archive-はresolved-状態と独立"></a>
### 6. 完了とアーカイブの違い

完了は作業が終わったかどうかを表します。アーカイブはチケットを通常の一覧から外す操作です。たとえば、着手を見送ったチケットは未完了のままアーカイブできます。このとき `isResolved: false`、`isArchived: true` になります。

- **アーカイブ時**に完了状態を保存します。後からレーン設定を変更したり元のレーンを削除したりしても、保存した状態は変わりません。
- **復元時**に復元先レーンの設定で完了状態が決まります。元のレーンが削除されていれば復元先を選びます。
- **復元後の `resolvedAt`** は、完了のままなら以前の値（不明なら `null`）、未完了から完了に変われば復元日時、復元後に未完了なら `null` です。
- **一覧取得時**は既定でアーカイブ済みを除きます。`archived=true` でアーカイブ済みだけを、`archived=all` で両方を取得します。たとえば `GET /api/boards/3/tickets?archived=true&resolved=false` はアーカイブ済みの未完了チケットを返します。

<a id="7-正規参照が返る"></a>
### 7. チケット番号の参照形式

- チケットの詳細には `ref` と `shortRef` が含まれます。
- 形式は `BoardName#TicketId` と `#TicketId` です。

<a id="8-remote-tracked-ticket-では-title-と-body-の意味が分かれる"></a>
### 8. 外部Issueのタイトルと本文

- `title` は 外部Issueのタイトルで、読み取り専用 です。
- `bodyMarkdown` は 手元で編集できる本文です。
- `remote.bodyMarkdown` / `remote.bodyHtml` は 外部Issueから取得した本文です。
- `POST /api/boards/:boardId/remote-import/preview` で取り込み前に外部Issueを取得し、重複を確認します。
- `POST /api/boards/:boardId/remote-import` で外部Issueに紐づくチケットを作成します。
- インポート時は、別表記のリンクも外部サービスが返す現在の課題IDで照合します。同じ課題番号の旧リンクを確認できない場合や、一致するリンクが複数ある場合は、該当チケットIDを `details.ticketIds` に含む409を返します。再試行前に対象チケットと外部サービスへのアクセスを確認してください。既存リンクは保持されます。移動によって番号が変わった旧課題は、この照合の対象外になることがあります。
- remote import で `postBacklinkComment: true` を指定した場合だけ、Kanbalone は remote issue へ backlink comment を 1 回投稿します。Kanbalone に public URL がない場合があるため `backlinkUrl` は任意です。指定する場合は absolute `http` / `https` URL が必要です。provider token には comment/write permission が必要です。
- インポートと事前確認では、外部課題の取得失敗は従来の情報を伏せた400、予期しないローカル保存障害は一般化した500を返します。ローカルの取り込みと最終読み戻しは同じトランザクションですが、任意のbacklink送信はその確定後です。その後の履歴保存や応答で失敗すると、チケットや外部への書き込みが残る場合があります。再試行前にpreviewと既存チケットを確認してください。重複インポートは409となり、backlinkを再送しません。backlink履歴は外部呼び出しの受理・失敗を記録するもので、特定の外部コメントや外部への書き込みが無かったことを証明しません。
- importの201本文はローカル作成時点のチケットです。同時編集・移動後の現在状態は返されたIDでGETしてください。backlink結果の履歴は別トランザクションで現在のボードを確認して保存し、取り込み元と、異なる場合は履歴保存先のボードへ更新を通知します。外部呼び出しの待機中に削除された場合、履歴保存は確定後の500となり、復元や再送は行いません。過去の履歴を遡って付け替える変更はありません。
- `POST /api/tickets/:ticketId/remote-refresh` で外部Issueの情報を再取得します。
- 成功・失敗の履歴を保存する際に、現在のチケットとリンク世代を確認します。取得中にボード移動した場合は移動先へ履歴を記録します。削除済みは履歴を追加せず404、リンクが変わっていれば古い取得結果を保存せず409となります。成功時の更新通知先も現在のボードです。
- 外部課題を取得できない場合は詳細を伏せた400を返します。アダプターの例外に明示的な `statusCode: 409` がある場合は409を維持しますが、組み込みアダプターは外部HTTPステータスをそのまま転送しません。確認した課題が一致しない場合は400、取得中にローカルのリンクが変わると409、予期しないローカル障害では汎用メッセージの500を返します。500や応答消失時は、再試行を判断する前にチケットと履歴を読み直してください。
- 更新時は保存済みの参照先を保持して現在の課題IDを記録し、確認済みリンクが別の課題に解決された場合は拒否します。コメント送信前にも現在の課題を確認します。新しいリンクを明示的に保存して確認した後、先の送信失敗を再試行する場合は、新しい宛先を確認し直して新しい再送トークンを取得してください。

<a id="9-external-references-は-tracking-しない-provenance"></a>
### 9. 外部リンクとIssue取り込みの違い

元の要件へのリンクだけを残すには、`PUT /api/tickets/:ticketId/external-references/:kind` で `source` などの参照を登録します。同じ種類の参照は置き換わります。Issueの取り込み件数には数えず、本文の同期やコメントの送信も行いません。

GitHubのPRとGitLabのMRは、`POST /api/tickets/:ticketId/external-references/:kind/refresh` で状態を取得できます。自動更新はありません。取得に失敗すると、前回取得できた状態が残ります。

<a id="10-apimeta-で-remote-provider-の利用可否を返す"></a>
### 10. 利用できる外部サービスを調べる

- `GET /api/meta` は `remoteProviders` を返します。
- 各要素の `id` がサービス名、`hasCredential` が認証情報の設定有無を表します。
- 画面では、認証情報を設定したサービスだけが取り込み先の候補になります。

<a id="11-apiremote-diagnostics-で-remote-credential-を診断する"></a>
### 11. 外部サービスの接続を診断する

- `GET /api/remote-diagnostics` は サービスごとの認証情報の設定有無を返します。
- `POST /api/remote-diagnostics` は サービスと外部Issueの情報を受け取り、設定済みの認証情報でそのIssue を読めるか確認します。
- 診断結果はトークンを含まず、`reachable`、`auth_failed`、`permission_failed`、`not_found`、`missing_credential` などの状態 を返します。
- JSON解析またはスキーマ検証で拒否された入力は、プロバイダーへ通信する前にHTTP 400と `{error,code,details}` を返します。診断ルートが処理する失敗は `{provider,hasCredential,status,message?}` 形式です。JSON本文の項目には宣言された型を指定します。
- 接続診断には対象のサービスに一致する認証情報が必要です。指定された診断用URLにはワイルドカードの認証情報を使いません。
- 認証情報の適用範囲は、GitHubとGitLabではURLのオリジン単位です。Redmineではパスも区別するため、`https://redmine.example.test/redmine` のようなサブパスに別の認証情報 を割り当てられます。
- GitHubとGitLabではワイルドカードの認証情報は使えません。GitHub Enterpriseや自前で運用するGitLabも、オリジンごとに認証情報を設定します。

## ブラウザOriginの方針

APIの`POST`・`PUT`・`PATCH`・`DELETE`では、`Origin`ヘッダーがある場合、サーバへの要求のscheme・host・portとの完全一致を要求します。異なるOrigin、不透明な`null`、不正形式はDB・外部サービス処理の前に403と`code: ORIGIN_NOT_ALLOWED`を返します。`Sec-Fetch-Site: cross-site`と`same-site`も拒否します。same-siteも別Originを示すためです。GET/HEADの参照は維持し、CORSを許可する変更は行いません。

通常のCLI・APIヘルパーはOriginを送らず、引き続き利用できます。自動化要求に別ブラウザのOriginを付けないでください。拒否された要求は未実行です。URL・配備設定を修正してから再試行してください。

TLS終端プロキシなどでは`KANBALONE_PUBLIC_ORIGIN`に外部の正確なHTTP(S) Originを設定します。例は`https://kanbalone.example`や`http://192.168.1.20:3457`です。末尾の`/`、path、query、資格情報は指定できません。設定時は要求先Originの比較を置き換え、そのOrigin以外のブラウザ要求を拒否します。同梱の両Composeファイルはこの環境変数をサーバへ渡します。プロキシはブラウザのOriginを保持してください。Forwarded・X-Forwarded系ヘッダーは判定に使いません。要求先とOriginが一致するLANへの直接アクセスは追加設定不要です。

この制約はブラウザの異Origin書込み境界であり、認証やDNS rebinding全体の対策ではありません。信頼できるネットワーク内で使用してください。異Originを送っていた既存クライアントや外部Originが変わるプロキシ構成では、導入時に設定の更新が必要です。

## チケット一覧のページング

v1.1.0-rc.1からページングを利用できます。`limit`と`cursor`を指定しない既存の呼び出しは、全件取得・並び順・応答形式を維持します。稼働中のリリースに対応するドキュメントを利用してください。

`limit=1..200`で取得件数を指定し、返された`page.nextCursor`を渡して続きを取得します。ボード・実効の検索条件・`order`は維持し、取得件数は変更できます。`page.total`は条件に一致する全件数、`nextCursor: null`は最後のページです。ページ番号や`hasMore`はありません。

ページ間の変更で件数が変わり、表示順や一致条件の変化によりチケットが重複したり読み飛ばされたりします。ページをまとめるときはIDで重複を除き、全件を前提とする判断や書き込みの前には現在の対象を確認してください。親子が別のページに分かれる場合もあります。[ページングの使用例](./api-examples.md#チケット一覧のページング)を参照してください。

## 外部要求のタイムアウト

外部プロバイダーAPIへの要求は、同一Originを含めリダイレクトを追跡しません。正規のプロバイダーインスタンスURLを指定してください。従来リダイレクトに依存していた設定は明示的に失敗します。転送先への資格情報・コメント本文の送信を防ぐためです。リダイレクトの拒否は元の送信先で書込みがなかったことを保証しません。再送前に外部Issueを確認してください。

外部プロバイダーへのHTTP要求は、応答本文の読取りを含めて1試行15秒の期限を適用します。既存の再試行回数制限は維持し、コメントPOSTを自動再送しません。タイムアウトでも外部書込みの失敗が確定するわけではありません。成否不明のコメントを再送する前に外部Issueを確認してください。

## Codex Skill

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

同梱のAPIヘルパーでは `--header 'Name: Value'` を繰り返し指定でき、JSON引数、標準入力のJSON、Markdownの `--body-file` と併用できます。ヘッダ名では大文字と小文字を区別せず、最後の指定がそれ以前の値や既定値を上書きします。既定値は `Accept: application/json` と、本文がある場合の `Content-Type: application/json` です。指定したヘッダは最初のリクエストで送信します。`If-Match` の使い方は [Group削除の例](./api-examples.md#groupの編集削除) を参照してください。

## よくある操作パターン

### 要求の検証と互換性

`GET /api/docs` はJSONの案内を返し、`GET /openapi.json` で稼働中のサーバーのスキーマを取得できます。スキーマの入力検証やJSON解析の失敗は、従来の `error` メッセージと `VALIDATION_ERROR` または `INVALID_JSON` を返します。該当箇所と制約は `details.issues` を確認してください。[APIの利用例](./api-examples.md#discover-the-running-api)を参照してください。

チケット更新と変更previewには、少なくとも1つの書込み項目が必要です。updaterや競合確認・解決用の情報だけでは変更要求になりません。Custom Viewのqueryには定義項目だけを送り、保存済み応答の `id` と `version` は含めないでください。

JSON本文は文書で定義した型で送信してください。数値・真偽値・nullを文字列に変換したり、数値の文字列を数値に変換したりしません。nullableと定義した項目のnullは引き続き有効です。チケット本文の消去はnullではなく `bodyMarkdown: ""` を指定します。要求スキーマが `additionalProperties: false` を指定する箇所では、入れ子のオブジェクトや厳密なクエリスキーマを含め、未知の項目をHTTP 400で拒否します。空の変更要求にも、各操作の必須項目・項目数の制約を適用します。

送信前に各操作のOpenAPIにある値の範囲を確認してください。最小値が1のIDに0は指定できません。Custom ViewのIDや版の照合値、TaskのチケットIDやリビジョンには、`9007199254740991` 以下の正の整数を使います。最小長が1の名前やコメント本文に空文字は指定できません。チケットの位置には0を指定できます。いずれも従来のサーバーの挙動を文書化したものです。

従来の項目黙殺や本文の型変換に依存したクライアントは修正が必要です。GET表現を丸ごと送り返さず書込み可能な項目だけを送信し、クエリ名の誤記を直し、正しい型のJSONを指定してください。URLのpath/query値はテキストで届くため従来の型変換を維持します。対応する `updater` 項目も操作スキーマの検証前に引き続き検証します。ボードのportable importは別の版管理されたパーサーと互換性規則を維持し、追加項目を許すスキーマも維持します。

ボードの取り込みでは、レーンの `isCompletionLane` を省略できます。省略した元のレーンは通常レーンになり、完了済みチケットは別の完了レーンに移ります。ただし形式6のアーカイブ済みチケットは保存された完了状態を保持します。明示する場合は真偽値を指定してください。ボード・レーンの応答とエクスポートにはこの項目が含まれます。

### ボード内のチケットを検索したい

`GET /api/boards/:boardId/tickets` に query を付けます。

- この endpoint は軽量 summary 用です。
- 大きい board の描画、filter、検索、automation scan ではまずこの endpoint を使います。
- `bodyHtml`, `comments`, `parent`, `children`, 展開済み `blockers` は含みません。
- 詳細が必要なら `GET /api/tickets/:ticketId` を使います。
- レーン1件を指定するには `lane_id` または完全一致のレーン名を指定する `lane` を使います。タグ1件を完全一致の名前で指定するには `tag` を使います。
- `lane_ids=11,12&tag_ids=3,4` は、いずれかの対象レーンにあり、いずれかの対象タグが付いたチケットに一致します。すべてのレーンやタグを対象にするには、対応するリストを省略します。レーンとタグのパラメータは、それぞれ1種類を指定できます。
- `resolved=true|false` はチケットの `isResolved` で絞り込みます。削除済みの `completed` クエリは400を返します。
- `archived=false` は未アーカイブのみ（既定）、`archived=true` はアーカイブ済みのみ、`archived=all` は両方を返します。`archived` を省略した場合、旧形式の `includeArchived=true` は `archived=all`、`includeArchived=false` は `archived=false` と同じです。明示した `archived` が優先され、同時指定した `includeArchived` が不正なら400を返します。この一覧では同じアーカイブ条件になる現行・旧形式でカーソルを引き継げます。
- クエリ名は `lane_id`、`lane_ids`、`lane`、`tag_ids`、`tag`、`resolved`、`archived` を使います。`groupId` は従来の表記です。チケットの書き込みには `laneId`、`tagIds`、`isArchived` などを使い、`isResolved` は応答の読み取り専用項目です。参照用一覧、Group向けの一覧、カスタムビューにはそれぞれの絞り込み条件があります。
- `include_blocker_references` も従来の表記を維持します。`include_blocker_references=true` と `limit` を指定すると、各要約の `blockerReferences` に既存のブロッカー参照を含めます。参照は一覧の絞り込み条件とは独立です。
- `q`
  - title / body Markdown / ticket ID / `#ticketId` / tracked remote ref / external reference を検索します。
  - `gh#123`, `github#123`, `gl#123`, `gitlab#123`, `rm#123`, `redmine#123` のような provider prefix 付き短縮形では、その provider の tracked remote link と external reference を検索できます。
  - `ext#123` / `external#123` は external reference のみ、`remote#123` は tracked remote link のみを検索します。

### チケットの移動・アーカイブ・並べ替え

| 操作 | メソッドとパス | 入力 | 成功時の応答と条件 |
| --- | --- | --- | --- |
| 単件遷移 | `PATCH /api/tickets/:ticketId/transition` | 同じボードの `laneName` | 更新済みチケット。チケット不在は404、レーン不在は400。 |
| 単件の位置変更 | `PATCH /api/tickets/:ticketId/position` | `laneId`、任意の位置・アンカーと事前条件 | 更新済みチケット。チケット不在は移動元の事前条件ありで409、省略時は404。 |
| 単件アーカイブ・復元 | `PATCH /api/tickets/:ticketId/archive` | `{isArchived}` とチケットの `ETag` を指定した `If-Match` | 更新済みチケット。現在の `ETag` で同じ状態を指定すると無変更で成功します。 |
| 単件移動 | `POST /api/tickets/:ticketId/move` | 移動先の `boardId`、`laneId` | 更新済みチケット。移動先ボード不在は404。 |
| 一括遷移 | `POST /api/boards/:boardId/tickets/bulk-transition` | `ticketIds`、元ボードの `laneName` | `{tickets}` のサマリー。元ボード不在は404、レーン不在は400。 |
| 一括移動 | `POST /api/boards/:boardId/tickets/bulk-move` | `ticketIds`、移動先の `boardId`、`laneId` | 移動先の `{tickets}` サマリー。元ボード不在は404、移動先ボード不在は400。 |
| 一括アーカイブ・復元 | `POST /api/boards/:boardId/tickets/bulk-archive` | `ticketIds`、`isArchived` | `{tickets}` のサマリー。チケットごとのアーカイブ事前条件はありません。 |
| レーン内の並べ替え | `POST /api/lanes/:laneId/tickets/reorder` | 先頭へ並べる `ticketIds`、空配列も有効 | レーン内の未アーカイブ全件の `{tickets}` サマリー。レーン不在は404。 |

通常のチケットPATCHでは、同じボード内への移動に `laneId` を使えます。互換性のため `isArchived` も引き続き有効です。新しい呼び出し元は、事前条件付きの単件アーカイブを使ってください。完了や再開には完了レーンまたは通常レーンを指定します。書き込みで完了フラグを渡すと400になり、削除済みの `bulk-complete` は404を返します。

一括操作には元ボードに属する重複のない `ticketIds` を1件以上指定し、応答は入力順で返ります。すでに指定状態のチケットはそのままです。応答が失われたときは現在の保存状態を取得してから再試行を判断してください。

アーカイブするとチケットID・内容・アーカイブ時の完了状態が保持されます。元レーンを削除すると `laneId` は `null` になります。`archiveOrigin` は元のボードで記録された履歴です。現在の復元先や関連はトップレベルのレーン・Group・関連IDを使います。

チケットのサマリーとList用参照の `parentTicketId` は現役の親を示します。チケット詳細とボードexportは休止中の親IDを保存値として返します。休止中の関連の維持と解除はできます。アーカイブ済みのチケットへ新しい関連を追加する場合は、そのチケットを復元してください。

ボード上のチケットの `parent` 検索は現役の親子を対象とします。アーカイブを明示した検索では、アーカイブ済みの子を保存上の親IDで検索できます。そのサマリーの現役の親は引き続き `null` です。

復元にはその時点のレーン属性が適用されます。完了レーンに戻る完了票は、日時不明を含めて元の完了日時を保持します。未完了へ戻ると日時が消え、復元で完了となる場合は復元時刻を記録します。

409 `RESTORE_DESTINATION_REQUIRED` では `details.lanes` から新しい復元先を選び、`restore.destinations: [{ticketId, laneId}]` を指定します。`RESTORE_CONFIRMATION_REQUIRED` または `STALE_RESTORE_CONTEXT` では `details.tickets`、`conflicts`、`reblocked` を確認し、`details.expectedToken` を `restore.expectedToken` に指定します。影響する関連の解除に同意した場合だけ `restore.detachConflicts` を指定します。一括復元が拒否された場合は選択した全チケットが変わりません。

レーン・Groupを削除するときは、確認したアーカイブ件数をクエリ `expectedArchivedTicketCount` に指定できます。件数が変わると409になり削除せず、削除に成功した場合もアーカイブチケットを保持します。

### レーン内でチケットを並べ替えたい

`PATCH /api/tickets/:ticketId/position` を使います。`laneId` は必須で、現在と同じ ID を指定すればレーン内の並べ替えになります。同じボードの別レーンへの移動にも使えます。

チケット4を現在のレーン9の先頭へ移動する例:

```http
PATCH /api/tickets/4/position
Content-Type: application/json

{ "laneId": 9, "position": 0 }
```

- `position` は0始まりです。他のチケットの並び順はサーバーが振り直します。全チケットの送信は不要です。
- チケット5の直前なら `{ "laneId": 9, "beforeTicketId": 5 }`、直後なら `{ "laneId": 9, "afterTicketId": 5 }` を送ります。指定するチケットは移動先レーンに属し、移動対象自身とは異なる必要があります。
- 絞り込みで一部のチケットだけ見えている場合は、表示上のインデックスではなく `beforeTicketId` / `afterTicketId` を使います。指定の優先順位は `beforeTicketId` → `afterTicketId` → `position` です。
- 読み取った時点の並び順を前提に移動する場合は、移動元チケットの `expectedSourceLaneId` と `expectedSourcePosition` を両方送ります。この前提と併せて2件の異なるアンカーを指定するときは、移動先レーンのアーカイブ状態、位置、IDの順で比較した `expectedAnchorOrder`（`after-before` または `before-after`）も必要です。アンカーの間に別のチケットがあっても指定できます。移動元の位置、移動先レーン、または指定したアンカーの所属や順序が変わっていた場合、保存せず409を返します。再試行前にボードを取得し直してください。タイトルだけの編集は位置の前提に影響しません。
- 成功時は更新後のチケットが返ります。`GET /api/boards/:boardId/tickets?lane_id=9` で各チケットの `position` を確認できます。
- 1件の並べ替えには `position`、同じレーン内の複数件には `POST /api/lanes/:laneId/tickets/reorder` を使います。削除済みのボード全体の並べ替えAPIは404を返します。

<a id="relation-を取得したい"></a>
### チケットの関係を調べる

- `GET /api/tickets/:ticketId/relations`
- `parent`, `children`, `blockers`, `blockedBy` が返る
- `blockers` は「このチケットが待っている相手」
- `blockedBy` は「このチケットの完了を待つ相手」
- `GET /api/tickets/:ticketId` の詳細にも同じ関係が含まれます

<a id="activity-を取得したい"></a>
### 履歴を取得する

- `GET /api/tickets/:ticketId/activity`
- comment 追加/更新/削除、ticket 更新、transition、archive などの履歴が返る
- 返却順は新しい履歴が先です。

<a id="チケットを-resolved-にしたい"></a>
### チケットを完了する・再開する

- `PATCH /api/tickets/:ticketId`
- `isCompletionLane: true` のレーンを `laneId` に指定します。再開する場合は通常レーンへ移します。

### 外部 API 更新を UI に反映したい

- `GET /api/boards/:boardId/events` を `SSE` で購読する
- 更新時には短い `data: {...}` イベントが流れる
- UI 側はイベント受信後に `GET /api/boards/:boardId` と `GET /api/boards/:boardId/tickets` を再取得する

<a id="大量データを-board-ごと投入したい"></a>
### ボードを一括で取り込む

- `POST /api/boards/import` を使う
- 64 MiBまでのJSONを受け付けます。base64フィールドの長さ超過など、不正なポータブルデータは400です。要求本文またはデコード済み画像のバイト数が上限を超えると413、未対応のメディアタイプは415です。
- 予期しない保存・読み戻し障害は汎用メッセージの500を返します。DBの書き込みと最後のボード読み戻しは同じトランザクションに含まれます。添付メタデータをロールバックした後も、保存済みの画像ファイルが残る場合があります。
- インポートが成功するたびに新しいボードを作成します。500や応答消失時は、一覧と該当ボードの内容を確認してから再試行を判断してください。
- 大量データの一括投入後は、一覧確認に `GET /api/boards/:boardId/tickets`、個票確認に `GET /api/tickets/:ticketId` を使い分ける

## エラーハンドリング

エラー時は基本的に次の形式です。

```json
{ "error": "message" }
```

典型例:

- `400`: 入力不正
- `404`: 対象が存在しない
- `409`: 状態競合

## APIでの絞り込み・一括並べ替え・本文追記

### レーン名・親で絞り込む

`GET /api/boards/:boardId/tickets?lane=進行中&resolved=false&parent=101` はレーン名の完全一致と直接の親で絞ります。`parent=none` は親なしです。未知のレーン名や該当しない親IDは空一覧になります。`lane`、`lane_id`、`lane_ids` のうち1つを指定できます。

### コメントを必要な件数だけ読む

`GET /api/tickets/:ticketId/comments?limit=2&order=desc` で最新2件を取得します。`limit` は1〜100、省略時は全件です。`order` は `asc` / `desc`、既定は従来どおり `desc`。同時刻の場合はIDも同じ方向にソートします。

### レーン内を一括並べ替えする

`POST /api/lanes/:laneId/tickets/reorder` に `{ "ticketIds": [103, 101] }` を送ると、指定した未アーカイブチケットを先頭に並べます。省略した未アーカイブチケットは元の相対順で続き、アーカイブ済みは最後に相対順を維持します。空配列では保存済みの行が変わりません。同じ空でない配列の再送では履歴は増えず、日時が更新されることがあります。別レーン・不存在・重複・アーカイブ済みIDは書き込みせず400を返します。並べ替えが重なると、後の操作はその時点の順序に適用されます。

### 本文末尾へ追記する

`PATCH /api/tickets/:ticketId` に `{ "appendMarkdown": "\n\n- 追加の作業" }` を送ります。最新本文への追記をトランザクション内で行います。改行などの区切りは自動挿入しません。空文字や `bodyMarkdown` との同時指定は400です。追記後の本文上限はUTF-8で64 MiBです。繰り返すと二重追記になるため、応答が不明な場合は本文を確認してから再試行してください。別クライアントによる全文置換との競合を防ぐ機能ではありません。

### MR/PRを外部参照として登録する

`PUT /api/tickets/:ticketId/external-references/:kind` を使います。PRは `resourceType: "pull_request"`、MRは `resourceType: "merge_request"` とし、`provider`・`instanceUrl`・`projectKey`・`issueKey`・`displayRef`・`url` を指定します。同じチケットの同じ `kind` は置換されるため、複数登録する場合は `pr-main` / `mr-followup` など別のkindを使います。取得はチケットの `externalReferences` を参照します。GitHubのPRとGitLabのMRは `POST /api/tickets/:ticketId/external-references/:kind/refresh` でKanbaloneが既存の認証設定を使って状態を取得します。呼出側から状態値を送る方式ではなく、定期取得も行いません。`changeRequestStatus` は `state`（`open` / `closed` / `merged` / null）、`isDraft`、`fetchedAt`、`attemptedAt`、秘匿化した `error` を返します。snapshotがnullならリンク設定後の取得試行がありません。取得失敗は502を返し前回成功状態を保持するため、GETで確認してください。後続の取得や参照変更で古くなった応答は409です。同じURLでもPUTすると取得状態をリセットします。追跡Issueインポートへ変換することはありません。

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

## Group: 単一所属と親子関係の一括保存

Groupは1つのボードに属し、チケットの所属は最大1つです。ボード上の親子チケットは同じGroupに所属します。片方をアーカイブするとこの制約は休止します。重ね合わせる分類にはタグを使います。

`groupId`はチケット作成時の入力です。既存チケットのPATCHとchange-previewでは、`null`を含め指定自体を400 `GROUP_MEMBERSHIP_API_REQUIRED`で拒否し、他の項目も保存しません。既存チケットの所属変更は所属変更用のPATCHを使います。親子変更のGroup競合を解消するときは`groupResolution`を使います。

| 操作 | API |
| --- | --- |
| activeなGroup一覧 | `GET /api/boards/:boardId/groups` |
| inactiveも含める | `GET /api/boards/:boardId/groups?status=all` |
| 一覧・並び順 | `status=active\|inactive\|all`、`sort=createdAt\|name`、`order=asc\|desc` |
| Group作成 | `POST /api/boards/:boardId/groups` に `{name,descriptionMarkdown?}` |
| Group取得・編集 | `GET` / `PATCH /api/groups/:groupId`。確認時の `ETag` を `If-Match` に指定します。 |
| 非アーカイブのチケットがないGroupを削除 | `DELETE /api/groups/:groupId`。GETで受け取った `ETag` を `If-Match` に指定 |
| 所属チケット取得 | `GET /api/boards/:boardId/tickets?groupId=7&archived=all` |
| 未所属チケット検索 | `GET /api/boards/:boardId/tickets?ungrouped=true&q=guide` |
| 所属変更preview | `POST /api/boards/:boardId/group-memberships/preview` |
| 所属変更確定 | `PATCH /api/boards/:boardId/group-memberships` |
| 新規作成preview | `POST /api/boards/:boardId/tickets/preview` |
| 編集preview | `POST /api/tickets/:ticketId/change-preview` |

所属の追加・解除・別Groupへの移動は、所属変更用のPATCH 1回で指定できます。変更するチケットIDと移動先のGroup IDを指定し、解除には `groupId:null` を使います。`PUT` は同じ部分更新を行う互換エイリアスです。所属が変わらない再送は履歴を増やさず、ボード更新時刻と通常の通知は更新します。

グループが空の場合、または進捗対象レーンにアーカイブされていない未完了チケットがある場合は `active` です。進捗には `progressTicketCount`、`progressResolvedTicketCount`、`progressOpenTicketCount`、`progressExcludedTicketCount` を使います。既存の保存上の件数も応答に含まれます。`status=all` はinactiveを含む指定です。チケットのアーカイブ状態の絞り込みは各取得リクエストで指定します。

**所属変更。** `{ticketIds:[...],groupId:7}` を所属変更用のPATCHに送ります。ボード上の子を選ぶと、つながっている現役の親・兄弟にも変更が及ぶ場合があります。選択外の所属が変わる場合は `409 GROUP_CONFIRMATION_REQUIRED` と対象一覧、`details.expectedToken` が返ります。対象を確認して同じ本文にtokenを加えます。事前のpreviewも使えます。古いtokenでは全件の所属を保ち、`409 STALE_GROUP_CONTEXT` を返します。

**親子関係の編集。** 子1件の追加・解除は、子の `If-Match` とともにその子の `parentTicketId` をPATCHします。解除は `null` です。子集合の全置換は親の取得時のタグ、最終集合 `childTicketIds`、新たに選択する各子の `{ticketId,parentTicketId}` を持つ `expectedSelectedParents` を指定します。本文と親子関係は1回のPATCHで送ります。`409 GROUP_CONFLICT` では `details.candidates` を確認し、元の編集とタグに `groupResolution:{groupId}` と `expectedToken` を加えます。全置換を任意の `change-preview` で事前確認する場合は、親の取得時の `editToken` を `expectedEditToken` としてpreviewと適用時の両方の本文に含めます。

変更後の親子の非null Groupが1種類なら、未所属側をそこへ自動で揃えます。異なるGroupが混在する場合、候補を選ぶまで書き込みません。子を分離しても所属は保持し、別の親に付ける場合、元の親・兄弟のGroupは変えません。`groupId` と `parentTicketId` を指定した新規作成も、同じ競合と解決の手順を使います。

Group対応のエラーには人向けの `error` と機械判定用の `code` が含まれます。古い編集・確認・revisionのエラーでは現状を読み直し、差分を検討してください。期待値だけ新しい値に差し替えて無条件に再送しません。必須の事前条件がない場合は428、不正入力は400、対象不存在は404、競合は409です。成功させるために所属先を勝手に変更したり、アーカイブ済みの対象を除外しないでください。[GroupのAPI例](./api-examples.md#groups)と[移行ガイド](./migration-guide.md#group-migration)も参照してください。

新規作成のpreviewでは作成予定チケットを `id: 0, clientRef: "new"` で表します。親変更や候補の変更IDも0を参照する場合があります。preview専用の値であり、既存チケットIDとして送信しません。所属変更の成功レスポンスは `{changedTickets, affectedGroups}` です。`GET /api/boards/:boardId/group-activity?groupId=7` で削除後も保持されるGroup履歴を新しい順に取得できます。`POST /api/markdown/preview` に `{bodyMarkdown}` を送ると、保存せずサニタイズ済みの `{bodyHtml}` を返します。

スキーマ検証エラーは `VALIDATION_ERROR`、必須の書込み条件がない場合は428です。

Groupのエラーコード（スキーマ検証や汎用エラーでは `code` が付かない場合があります）:

| HTTP | code | 対応 |
| --- | --- | --- |
| 400 | `INVALID_GROUP_NAME / INVALID_GROUP_DESCRIPTION` | 名前・説明の制約を満たすよう修正する。 |
| 400 | `INVALID_TICKET_IDS / INVALID_TICKET / INVALID_GROUP` | 同じボードの存在するチケット・Groupを指定する。 |
| 400 | `GROUP_WRITE_ENDPOINT` | 既存チケットの所属は所属変更preview/applyを使う。 |
| 400 | `INVALID_RELATIONS / INVALID_RELATION_EXPECTATIONS / INVALID_GROUP_RESOLUTION` | 親子編集の入力を修正するか、返却された候補を選ぶ。 |
| 404 | `BOARD_NOT_FOUND / GROUP_NOT_FOUND / TICKET_NOT_FOUND` | 対象の存在を再確認する。 |
| 409 | `GROUP_NAME_EXISTS / GROUP_NOT_EMPTY` | 重複しない名前にする。削除するには、完了済みを含め、アーカイブしていないチケットをすべてグループから外す。 |
| 409 | `GROUP_CONFIRMATION_REQUIRED` | 追加の対象を確認し、同じ所属変更に `details.expectedToken` を付けて再送する。 |
| 409 | `GROUP_CONFLICT` | detailsの候補を確認し、同じ編集内容に解決先とtokenを付けて再送する。 |
| 409 | `STALE_GROUP / STALE_GROUP_CONTEXT / STALE_TICKET_EDIT / STALE_RELATIONS` | 現状を読み直し、変化した内容を確認してから再試行する。 |
| 428 | `PRECONDITION_REQUIRED` | 必要な編集・preview token、またはIf-Matchを指定する。 |

保存した横断ビューは専用の定義・取得APIを使い、課題の所属やワークフローを変更しません。明示的な空条件、古いページの扱い、保存競合は[横断ビューAPI](./api-examples.md)を参照してください。

### MR/PR URLの追加と安全な解除

URLから既存参照を上書きせず追加するには `POST /api/tickets/:ticketId/change-request-links` に `{ "url": "https://github.com/owner/repo/pull/42" }` を送ります。正規化重複は409、外部通信なし、kindは内部生成です。解除は `DELETE /api/tickets/:ticketId/change-request-links/:referenceId` と `{ "expectedRevision": 0 }`。直前GETで得た参照の `revision` を使います。参照の変更・削除・再追加は409で拒否し、外部MR/PR自体は変更しません。従来のkind指定PUT/DELETEは互換のままで、PUTは同値でもrevisionを増やします。

### 操作エラーと復旧

ボードの取得・名前変更・削除・並べ替え、レーンの名前変更・削除・並べ替え、タグの作成・変更・削除、コメントの一覧・作成・編集・削除で、従来は対象なしや入力不正としていたDB障害を汎用メッセージの500で返します。タグの重複作成・重複名への変更は409 `TAG_NAME_EXISTS` です。分類済みの業務エラーには `error` に加えて `code` を含む場合がありますが、`error` のみの応答にも対応してください。送信済み・送信中コメントの変更禁止は従来の400を維持し、`COMMENT_READ_ONLY` を追加します。500や応答消失だけでは未保存と断定できません。更新を再試行する前に現在の状態を読み直してください。既存のリビジョン・preview token要件は変更しません。ボードのportable importなど、他の操作には個別のエラー規則が引き続き適用されます。

共通エラーハンドラーを通る5xx応答では内部例外の詳細を除き、`{ "error": "internal server error" }` を返します。503など有効な指定済みステータスは保持し、分類のない例外には500を使います。既存の4xxの入力検証・通信形式エラーは変更しません。各ルート固有のハンドラーには別の規則が残っており、全操作のエラー分類を監査済みとするものではありません。

チケットの作成・更新とプレビュー、削除、遷移、位置変更、ボード間移動、一括遷移・移動・アーカイブ、レーン内の並べ替え、およびGroupの参照・作成・更新・削除・所属・履歴では、想定される業務エラーと予期しない処理障害を区別します。予期しない処理障害には500を返し、本文は `{"error":"internal server error"}` です。既存のGroup競合の詳細や事前条件のステータスと項目は維持します。失敗応答を受け取ったら、特に複数のチケットに関わる操作では、最新の状態を読み直してから再試行を判断してください。

構造化イベントの作成では、イベント挿入・ボード更新日時の変更・結果の読み戻しを同じトランザクションで確定します。イベント作成・一覧と活動履歴一覧は、予期しない障害を汎用500にし、実際のチケット不在は404を維持します。保存済みの活動履歴はチケット削除後も参照できます。イベント作成に冪等性キーはなく、成功した要求を繰り返すと別のイベントを作成します。応答消失やコミット後の障害では保存済みの場合があるため、イベント一覧を読み直して再試行を判断してください。

### 同時変更

編集するデータを取得し、受け取った `ETag` を引用符ごと `If-Match` に指定して書き込みます。チケット、Task、Group、Custom View、コメントの一覧では項目の `etag` を使えます。チケットのタグは編集可能項目、関係ID、所属ボードとアーカイブの世代を保護します。コメント、Task、履歴の変更ではチケットのタグは変わりません。

| 条件 | 操作 |
| --- | --- |
| 必須 | チケットのアーカイブ・復元と子集合の置換、Taskの本文編集・削除、Groupの編集・削除、Custom Viewの置換・削除、完了レーンの設定 |
| 互換性のため任意 | その他のチケットPATCH・transition・削除、完了状態だけのTask PATCH、コメントのPATCH・削除 |

条件の比較と書込みは同じトランザクションで行います。不一致は無変更で `412 PRECONDITION_FAILED` を返します。コメントでは同じ412で `COMMENT_PRECONDITION_FAILED` です。必須の版が不足すると `428 PRECONDITION_REQUIRED`、ヘッダの形式が不正なら `400 INVALID_IF_MATCH` です。タグのリストは強い比較を行うため、弱いタグは一致しません。`If-Match: *` は存在だけを確認します。必須の版には使えません。409や412の後は、最新状態と元の編集内容を照合してから次の書込みを判断してください。

互換入力として、`expectedEditToken`、`expectedArchiveVersion` と `expectedBoardId` の組、TaskやGroup編集の `expectedRevision`、Custom Viewの `expectedVersion`、完了レーンの `expectedLanes` を引き続き使えます。ヘッダと同時に送った場合は両方が照合され、互換入力が古い場合は従来の競合応答を返します。Group削除は旧形式の引用符付きリビジョンも受け付け、不一致は412になります。Group所属・親子関係の影響確認に使う `expectedToken` は引き続き使えます。

### 関係とタグの所属

関係の展開表現は `GET /api/tickets/:id/relations` で取得し、更新はチケットのPATCHへIDを指定します。GETのオブジェクトをそのまま書込み本文にしないでください。

| 取得項目 | 設定・置換 | 解除 |
| --- | --- | --- |
| `parent` | 親のIDを `parentTicketId` に指定 | `parentTicketId: null` |
| `children` | `childTicketIds` に希望する子の全件を指定。編集トークンと新たに選ぶ子の親の期待値を含める | 現在の編集トークンと `childTicketIds: []` |
| `blockers` | このチケットが依存するチケットの全件を `blockerIds` に指定 | `blockerIds: []` または `null` |
| `blockedBy` | 既存のこの項目は、このチケットに依存しているチケットを示す。各チケット側の `blockerIds` を更新 | 相手側の依存先全件からこのIDを除く |
| `related` | `relatedIds` でこのチケットの相互関連を置換。相手側の取得にも反映 | `relatedIds: []` または `null` |
| チケットの `tags` | `tagIds` で所属を全置換。`newTagNames` はその選択へ追加し、`tagIds` 省略時は現在の選択へ追加 | `tagIds: []` で所属と理由情報を解除 |

項目の未指定は既存の関係・タグ選択を保持します。`tagIds` と `childTicketIds` にnullは指定できません。依存・相互関連の重複IDは統合され、自分自身への指定は無視されます。親子には個別の制約があります。対象ボードに属するIDを使い、既存のGroup競合確認や子編集の保護を維持してください。`blockedBy` や展開された関係オブジェクトをPATCHへ書き戻さないでください。

チケットの作成・PATCH・両プレビューで、存在しないタグIDや別ボードのタグIDを指定すると、400 `TAG_BOARD_MISMATCH` が返ります。プレビューが成功しても、保存時に同じトランザクション内で所属を検証します。既存チケットに別ボードのタグが付いている場合は、タグとチケットの `boardId` を比較して確認できます。タグと無関係な更新では `tagIds` を省略し、`newTagNames` を省略するか空配列にすると、所属と理由を保持します。修復するには、同じボードの保持したいタグIDをすべて `tagIds` に指定するか、専用DELETEで該当する所属を解除してください。不整合な所属を置き換えずに名前を追加すると、同じ400が返ります。編集画面では、表示された別ボードのタグを保存時に明示的に解除できます。同じボードのタグとその理由は保持されます。

`GET /api/tickets/:id/tag-reasons` は、理由情報のないタグも含めて現在所属するタグを返します。`POST /api/tickets/:id/tags/:tagId` は同じボードの既存タグを付け、その理由情報を全置換します。`reason`・`details`・`reasonCommentId` の未指定またはnullは各値を消去し、空白だけの理由もnullになります。理由コメントはこのチケットのコメントである必要があります。`{}` を送ると所属を保持して理由情報を消去します。POSTを繰り返すと理由設定の履歴も追加されるため、コマンドとして維持しPUTの別名は増やしません。理由の更新は既存の後勝ち動作で、条件トークンはありません。

`DELETE /api/tickets/:id/tags/:tagId` は所属と理由情報の両方を解除し、ボードのタグ本体は削除しません。既存チケットへの同じ解除の繰り返しは204を返し、解除履歴を追加しません。`tagIds` の全置換では、残すタグの理由を保持し、除外したタグの理由を消去します。応答が不明な場合は、コマンドを繰り返す前に所属と理由を読み直してください。
