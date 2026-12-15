# 共通UI部品の利用契約

画面に操作や情報を加えるときは、先に利用者の目的を決め、対応する既存部品と用途差を選びます。部品の内側の文字・色・枠・フォーカスは共通の定義元が持ち、画面側は置く場所・幅・折返し・保存など、画面固有の条件を持ちます。[UI/UXレビュー規則](ui-ux-review.md)

同じ版の製品ソースで確認した共有定義と用途差を記録します。画面別の消費先と代表回帰、再検討する条件も確認できます。カタログの基準 `2ff8489d889706a6dc6392fd28aeff073e0b515c` の原画像・実測は、その版の証拠です。この契約は、製品の変更を受け入れるたびに影響する行だけ更新します。[利用先と回帰確認](ui-component-adoption.md) · [基準版のカタログ](ui-component-catalog/README.md) · [実施計画](ui-component-catalog/semantics/implementation-plan.md)

初版の製品基準は、[PR #73](https://github.com/wamukat/kanbalone/pull/73) を取り込んだ `main` の `1b2588380e764e9c31fa99c7bf6a4103826a0c9e` です。製品コード・テスト・依存定義は監査基準SHAと一致しています。個別の実装では、その変更で採用した基準と変更後の結果を記録します。

## 定義元・利用先・確認

ここでいう定義元は、指定の責務を持つ既存ソースです。表の利用先は今回の整備範囲と、該当変更の代表確認先です。

新機能では同じ目的の既存操作を先に照合し、見た目と操作を揃えます。直接編集を使う場面では表示内容と同じ場所を入力に置き換えます。編集の入口は利用頻度に合わせ、短い名前の管理操作には下記の契約を適用します。行の削除にはゴミ箱アイコンを使う場面と揃えます。違いが必要な場合は、理由と変更点を実装前に利用者へ説明し、合意を得ます。

## 単一行の名前編集

以下はボード名・レーン名・グループ名に適用する決定済みの契約です。文書の追加だけで製品挙動が揃ったことにはしません。[現状と採用予定、代表回帰](ui-component-adoption.md#inline-name-editing)を実装と一緒に更新します。

- 名前の表示位置を小さい入力欄に置き換え、周囲の説明・一覧・隣接操作をなるべく動かしません。低頻度の名前変更は既存の「…」等の控えめな入口にまとめ、操作名とキーボード到達性を保ちます。表示文字の直接クリックを全画面に強制する規則ではありません。ボード名を設定内に置く用途差は維持します。
- Enterは一度だけ確定、Escは取消です。日本語IMEの変換中・変換確定のキーを名前の確定や取消として扱いません。空名・空白だけの確定は明示的な検証エラーとし、編集を残します。
- 外側クリック、Tab／Shift+Tabによる編集領域外への移動は、未確定の変更を破棄して保存済み名へ戻します。保存APIを送りません。同じ編集領域内のフォーカス移動では取消しません。Escでは有効な編集開始位置へフォーカスを戻し、外側クリックやTabでは移動先のフォーカスを奪いません。
- 言語選択へ移動した場合は既存の未保存変更確認を優先し、その判断前にfocusoutで破棄しません。言語変更を取消した場合は入力を維持し、破棄に同意した場合のみ破棄して切り替えます。名前の保存中は言語変更による再読込を抑止し、結果が確定してから改めて操作できるようにします。
- 保存中は入力変更・再送・取消を抑止します。フォーカス離脱を保存の取消とみなさず、開始時の対象に結果を適用します。遅延focusoutや保存応答が後から開始した別の編集を閉じてはいけません。画面移動で表示先が変わっても別対象へ書き込みません。
- 保存失敗・競合では入力と理由を残し、再試行または明示的な取消を可能にします。成功した保存と、その後の再取得失敗を区別し、保存済みの操作を重複送信させません。
- 共通の確定・取消・IME・フォーカス処理は既存の `public/app-inline-text-form.js` を拡張・再利用します。保存API、対象ID、競合トークン、画面の通知・再描画は利用先が担当します。共通関数の既定値を一律変更して全利用先へ適用しません。

長文本文・説明・コメント、複数項目フォーム、新規ボード・レーン・タグ作成、名前と色を扱うタグ編集はこの適用範囲外です。各用途の下書き・取消・保存契約を維持します。

## 完了状態と操作列の確認

`pnpm docs:ui-catalog` で生成される `dist/ui-catalog/preview.html` は現在の優先度描画関数と製品CSSを使います。明暗を切り替え、未完了と完了の4段階、主操作・無効状態、表示条件のオン・オフを比較できます。画面別の原画像は撮影時点の記録です。

- リスト・グループの行と詳細はチケットを `renderPriorityBadge` に渡します。カンバンは省スペースのアイコンを維持します。完了時の優先度だけを無彩色にします。回帰確認は `list-readable-rows.spec.ts` と `card-readable-icons.spec.ts`。
- 列幅切替と表示フィルターは `filter-text-action` と `aria-pressed` を使います。操作列の枠と押下状態は `compact-actions.css`、間隔と高さは [デザインシステム](../ja/developer/design-system.md) に従います。

## 共通部品の一覧

| 部品と役割 | 現行の定義元と代表利用先 | 維持する用途差 | 実装と主な回帰確認 |
| --- | --- | --- | --- |
| ボタン | `public/styles/components.css` の基礎定義と `.primary-action`、`.ghost`、`.danger`、`.danger-confirm-action`、`.icon-button`。出力とJSON取り込みは標準アイコンボタンを使用し、配置は `sidebar-board-settings.css` で共用。チケット・設定・確認・一括操作もボタン下地を使用。 | 通常、主操作、危険な操作への入口、破壊的な確定、アイコン専用。ツールバー・表のコンパクトな寸法、余白と並び方は利用先の条件。`font: inherit` はボタン専用。取り込みはボタンのクリック・Enterから非表示のファイル入力を開く。 | 基礎宣言を共用する変更は `layout-visual-system.spec.ts` と `board.spec.ts` で出力と取り込みの外観、ネイティブファイル選択、通常・危険・キーボード状態を確認する。主ボタンの無効状態は `lane-completion.spec.ts` と `ticket-editor-remote-import.spec.ts` で確認する。 |
| 表示条件のオン・オフ | Kanban・List・Groupの「アーカイブを含める」とList・Groupの「未完了のみ」は、固定ラベルと `aria-pressed` を持つネイティブボタンを使用する。コンパクトな寸法と通常・hoverの枠は `public/styles/compact-actions.css`、選択色とフォーカスは共通のボタンスタイルを使用する。 | アイコンは条件に対応する。ListとGroupはボードに保存した条件を共有する。 | `completion-archive-filters.spec.ts` と `shared-list-group-filters.spec.ts` でキーボード操作、再読み込み、旧設定の移行を確認する。 |
| 文字・検索・複数行入力 | `public/styles/forms.css` と `dark-mode.css` の面・枠・文字・フォーカス。ツールバーとGroup検索では検索入力、チケット編集・取り込み・共通操作欄では型なしテキスト、`text`、`search`、`url` が対象。対応する `select` と `textarea` もそれぞれの入力定義を使う。ボード改名とタグ作成は `forms.css` で小型入力の面・枠・余白とフォーカスの枠・影を共有し、確定・取消は `public/app-inline-text-form.js`。 | 単一行と複数行、外側の枠と入力の組み合わせでフォーカスを示す検索・ピッカー。タグ作成の最小高さと常時アウトラインの指定、改名のフォーカス時のアウトライン、初回ボード新規作成の強調はそれぞれの表示定義が持つ。 | 代表は `layout-visual-system.spec.ts` と `layout-toolbar.spec.ts` の入力・配置・フォーカス、ボード改名とタグ作成の既存E2E。コメントの投稿と編集は上下 `0.65rem`、左右 `0.8rem` の内側余白を使い、編集欄の面と枠は `comments-activity.css` で管理する。添付・取消・保存の代表は `image-attachments.spec.ts`。 |
| ネイティブselect | `public/styles/forms.css` と `custom-views.css` のネイティブ選択。利用先はレーン・タグの条件、チケット入力、移動先、カスタムビューの条件と並び順。 | 選択値の文字とラベルの強調、用途別の幅・候補。無効、空候補、値欠損、読み直し、一時変更と保存は利用操作に従う。 | カスタムビュー一覧と設定の並び順selectは `custom-views.css` で値を400に揃える。設定ラベルは600で表示する。代表は `layout-toolbar.spec.ts` と `custom-view-lanes-order.spec.ts`。 |
| 複数選択の表示条件 | List・GroupのレーンとKanban・List・Groupのタグは `public/app-board-filter-pickers.js` の共通チェックボックスパネルを使う。選択中も開いた状態を保ち、Escapeで閉じて元のボタンにフォーカスを返す。 | 空選択は全対象、同一条件内はいずれか、条件間はすべてに一致。先頭2名と残数を表示し、全名をボタンのアクセシブル名とツールチップに含める。 | `board-multiselect.spec.ts` で操作・保存・削除と、フィルターの組み合わせを確認する。 |
| チェックとラジオ | Listの行・全選択、完了レーン、カスタムビュー、取り込みにネイティブのチェック入力を使用。カスタムビューの対象範囲はネイティブのラジオ、取り込みのプロバイダー選択はボタンとARIAのラジオ。任意色の既存スイッチは `public/styles/toggles.css` と `app-ux-color-field.js`。 | チェック、部分選択、プロバイダーのボタン型ラジオ、任意色のスイッチ。操作可能な入力、読み取り専用の記号、内部のhidden入力を区別。 | 取り込みのリンク投稿欄は専用の横並びラベルと自然幅のネイティブチェックを使用する。チェック・ラジオ・色・ファイル・hiddenは文字入力の面と寸法の適用範囲から外れる。ネイティブのタグ色入力の面・枠・フォーカスは `public/styles/tag-color-dialog.css` が持つ。無効状態と配置は `public/styles/sidebar-tags.css` が定義する。色スイッチの左右に余白を取り、色のオン・オフにかかわらず `#RRGGBB` の7文字が入力欄を操作せず読める幅を確保する。狭い表示ではスイッチの下で16進入力とピッカーを並べる。通常幅・狭幅のスイッチの余白、狭い表示での文字の収まり、色の操作・保存は `test/e2e/tags.spec.ts` で確認。`ticket-editor-remote-import.spec.ts` と `test/app-remote-import-api.test.ts` を利用して選択・送信値・保存と、模擬連携で投稿回数を確認。 |
| ダイアログ | `public/styles/dialog-shell.css` と `app-dialogs.js`。チケットは `app-editor.js`、確認・移動は `app-ux.js`。両方の枠が、それぞれ枠線・背景・影を指定する。チケット枠は `color: var(--text)` で本文の前景も持つ。 | チケット編集の `show()` と、確認の `showModal()`。独自背景・ネイティブbackdrop、ドラッグ、リサイズ、閉じる操作とフォーカス復帰。 | 取消→確定（左→右）のDOM順・視覚順を共有し、確定は操作列の右端に置く。取り込みのプレビューは取消と確定の間に置く。ダイアログ内の本文・コメント・Task編集にも同じ順序を適用し、Ctrl/Cmd+Enterで表示中・有効な確定を実行。削除確認の初期focusはCancel、通知とGroup競合の非表示submitは対象外。Mの同ボードレーン移動は共通UXフォームを利用。`keyboard-lane-dialogs.spec.ts` が保存・focus・失敗・競合・確認キーを検証する。チケット枠の前景をテーマの本文色に統一済み。明暗の本文・補足・警告、Esc、取消、保存中、フォーカスを確認。代表は `layout-visual-system.spec.ts` と `ticket-view-styles.spec.ts`。 |
| 文字・メタ情報・面 | `public/styles/tokens.css` の文字階層と `.muted` を使用。`ticket-detail.css` でチケット本文・コメント一覧・アクティビティ一覧の枠、角丸、背景、余白を共用。`comments-activity.css` でコメントとアクティビティの日時・補足行の配置を共用。 | 主題・値・補足・状態の文字階層、本文の行高、各一覧の項目間の区切り、本文・コメントの閲覧と編集の配置は利用先で定義。 | 明暗の本文・コメント・活動、入力と切替時の周辺位置・スクロール・フォーカスと保存後を比較する。代表は `layout-visual-system.spec.ts`、`ticket-detail-inline.spec.ts` と `ui-smoke.spec.ts`。 |
| タグ・状態・優先度 | `public/app-tags.js`、`app-ticket-status.js`、`app-priority.js` が値、色、記号を描く。Kanban、List、Group、カスタムビューの一覧とチケット詳細で、役割に応じた共通描画を使用。 | 読取タグと解除チップ、一覧の状態記号と詳細で復元できる状態ピル。優先度バッジ・コンパクトなアイコン、指定色、長い名前、完了とアーカイブの区別。チケット入力欄の新規タグは、保存まで未保存ラベル付きの解除チップで表示する。 | 仮想行、親子、移動は各画面が扱う。タグ下書きの破棄・保存・保存失敗は `ticket-tag-drafts.spec.ts` で確認する。他の代表は `ticket-view-styles.spec.ts` と `group-presentation.spec.ts`。[画面ごとの利用先](ui-component-adoption.md#tag-status-priority) |
| リンク・タブ・フィードバック | リッチテキストは `public/styles/content-markdown.css`、共通のMarkdownリンク色・hover・フォーカスも同ファイルが持つ。Group固有のメタリンクは `groups.css`。詳細タブは `.detail-tab`、保存状態は `.editor-save-state`、短い通知は `app-toast.js`、単票アーカイブの回復通知は `app-archive-recovery.js` と `styles/toast.css`。 | 本文中のリンク、チケットを開くタイトル、所属Groupへの移動を区別。タブの選択、フィールド近くのエラー、送信中、短命のトーストは各状態の作用範囲に置く。 | Groupと同じリンク語彙を本文・コメント・リモート本文・説明プレビューへ適用済み。`group-presentation.spec.ts` のリンク検査と、Group以外の代表利用先の回帰を使う。初回ボード案内の可視文言は `sidebar-boards.css` の `attr(aria-label)` で既存の翻訳済み操作名を使用する。 単票アーカイブの回復通知は対象を固定し、最大3件・20秒の表示（hover・focus・画面非表示中は停止）を管理する。通常の通知と分離し、確認ダイアログ中は操作させない。失敗時の再試行、競合時の確認、下書きとフォーカスの保持を回帰確認する。 |

新しい定義を足す際は、同じ役割の既存の利用先を一つ選び、必要な用途差と適用条件を説明します。既存の文字・色・角丸・間隔のトークンを使い、広い親セレクターで配下の全ボタンや全入力の型を巻き込まないようにします。共用するのは役割が一致する部位です。保存、取消、消去、ドラッグ、一覧の仮想化、候補検索の挙動はそれぞれの契約を保ちます。[視覚語彙と用途差](ui-component-catalog/semantics/design-consistency.md)

## 状態の確認

| 状態 | 適用する規則 |
| --- | --- |
| サイドバーのスクロール | デスクトップの `app-shell.css` はスクロールバーの領域を確保し、タグ編集の開閉時に周囲の幅を保つ。`sidebar-boards.css` はボード追加ボタンの高さを保つ。編集でスクロールが必要になる場合の表示幅・配置・取消後の復帰は `test/e2e/sidebar-layout.spec.ts` で確認する。 |
| 通常・hover | 意味に合う既存の面・色・枠を使う。ポインター位置の反応と押せる範囲を確認する。 |
| フォーカス | キーボードで到達した要素を識別できる。入力の外枠を使う場合も、選択状態と見分けられる。変更が関係する強制カラーでは既存の識別手段を保つ。 |
| 無効・読み取り専用 | 操作の可否を入力自身と表示に反映する。読み取りやコピーが可能な場面は残す。完了レーンの保存、外部Issueの取り込み、Groupフォームなどの `.primary-action:disabled` は `components.css` で `--surface-inset`、`--border-strong`、`--text-muted` と `not-allowed` カーソルを使う。ラベルの不透明度を保ち、主ボタンの強調色は有効時のhoverに適用する。Groupの他の無効ボタンは `groups.css` が管理する。 |
| 読込中・保存中 | 状態ラベルと、その間に抑止する操作を合わせる。位置、入力、結果を必要な間保つ。 |
| エラー | エラー本文・記号は既存の危険色を使う。取消・再試行は操作自体に応じた外観とし、原因の近くに説明を置く。 |
| 選択・現在地 | 選択値、現在の画面、矢印で指す候補、DOMフォーカスを区別する。既存の `checked`、`indeterminate`、ARIA値を実際の操作に合わせる。 |

## 変更と一緒に更新するもの

1. 対象の行に、定義元・実際に使う画面・残す用途差・影響する状態とテストを記録する。追加や変更は、定義を使う側の実装と同じPRで照合する。
2. 同じ条件の変更前後を比較し、意図した表示差と維持する動作を区別する。日英と明暗のうち影響する条件、PC基準幅、必要な狭幅とキーボードを確認する。値を変更する操作は再表示と保存結果を追う。未検証の項目は理由を添える。
3. 固定版の画像・計測・分類はその版の記録として残す。現在の規則や検証先はこの契約で更新し、変更版の結果は実際に測った版に結び付ける。利用先や保留条件が変わったら[利用先の記録](ui-component-adoption.md)も更新する。

画像の添付、受け入れ前の確認、既存のPRルールは引き続き[UI/UXレビュー規則](ui-ux-review.md#per-ticket-image-evidence-required)に従います。

## ダイアログ前景とMarkdownリンクの確認

[変更前後の原画像・計測・操作記録](https://github.com/wamukat/kanbalone/blob/33b995856b350c5b17a6150d932cd193308fccc7/docs/development/evidence/2026-11-24-content-contrast/README.md)で6種類のMarkdown領域とダークの履歴を確認しました。補助色とGroup固有の表示は維持し、内部参照へのTab・Enter、長文編集の破棄取消、保存済みデータの再取得を確認しています。関連Chromium E2E 28件が成功しています。

## リモート取り込みのチェック欄

`public/styles/ticket-editor.css` の `.editor-remote-import-form .editor-remote-backlink-toggle` がラベルを横並びにし、その直下のcheckboxのみ幅・余白を指定します。他のテキスト、URL、プロバイダー選択の表示は共通化の対象に含めません。ラベルクリックとSpace、チェック解除時の任意URLの消去・無効化、取消後の再開、送信値と保存を既存の操作契約として維持します。

[同条件の変更前後と操作・保存結果](https://github.com/wamukat/kanbalone/blob/33b995856b350c5b17a6150d932cd193308fccc7/docs/development/evidence/2026-11-24-remote-check-layout/README.md)。回帰検証は `test/e2e/ticket-editor-remote-import.spec.ts` と `test/app-remote-import-api.test.ts` です。

## 初回ボード作成の案内

可視案内とアクセシブルな操作名は、既存の翻訳を共有します。[日英・明暗の原画像と操作記録](https://github.com/wamukat/kanbalone/blob/33b995856b350c5b17a6150d932cd193308fccc7/docs/development/evidence/2026-11-24-home-guidance/README.md)で、位置・寸法・色の維持、取消時の空状態、作成後の保存結果と再読込、案内の消去を確認しました。関連Chromium E2E 16件が成功しています。

## CSSカスタムプロパティの参照

`pnpm lint:css-tokens` は、`public/styles.css` からバンドルされるローカルCSSの `var()` を検査します。`pnpm lint` と `pnpm check` にも含まれます。名前の供給元は同じバンドルのカスタムプロパティ宣言、`@property` 登録、検査に明記したJavaScriptの供給元です。現在のJavaScript供給元は `public/app-filters.js` が実測する `--shared-toolbar-height` です。

供給元が見つからない名前にはフォールバックが必要です。そのフォールバック内にある `var()` も同じ順序で調べます。エラーには参照元のファイルと行番号が出ます。検査は名前の存在を扱います。セレクターやメディア条件ごとの到達性、循環参照、値の型、最終的な描画は実際の利用先で確認します。[検査の実装](https://github.com/wamukat/kanbalone/blob/33b995856b350c5b17a6150d932cd193308fccc7/scripts/check-css-tokens.mjs)・[回帰テスト](https://github.com/wamukat/kanbalone/blob/33b995856b350c5b17a6150d932cd193308fccc7/test/css-token-guard.test.ts)

チケットの本文差分は、外枠と各行の記号・背景色で変更箇所を示します。行の下辺と記号欄の右辺には追加の線を表示しません。[明暗の変更前後](https://github.com/wamukat/kanbalone/blob/33b995856b350c5b17a6150d932cd193308fccc7/docs/development/evidence/2026-11-24-diff-token-guard/README.md)

### Kanban の左右スクロール

横スクロールが必要な場合のみ既存ツールバーに左右アイコンを表示する。左端は左、右端は右を native disabled にし、淡い色・背景と通常カーソルで非活性を示す。disabled の hover で枠を強調しない。中間では両方向を有効にする。端の判定には、縦スクロールを隠したボードの予約スクロールバー領域も含む実際の表示幅を使う。`kanban-scroll-controls.spec.ts` で明暗の両端・中間、キーボード、幅変更、ボード切替、スクロール不要時を確認する。

左右ボタンの移動はブラウザー標準のsmoothスクロールを使う。`prefers-reduced-motion: reduce` は起動時ではなく操作時に確認し、その場合は即時移動にする。通常のホイールやドラッグには全体CSSでアニメーションを強制しない。`kanban-smooth-scroll.spec.ts` が途中位置・停止・左右端・設定変更後の即時移動を確認する。

### Ticket detail without previous observations and empty relation menus

After comparison readiness, `app-ticket-visit.js` shows the current ticket with an independent marker column. The report button requires a validated previous observation. A failed snapshot request with a valid baseline opens the error report and preserves the previous point. The current observation is saved after display, independently of marker actions. Update and storage notices follow the active view.

`editor-fields.css` preserves the natural dimensions of relation-type options while toggling their visibility. The closed options remain unavailable to focus and accessibility navigation. Never collapse their width to zero: that stacks invisible buttons and reserves excessive height. On desktop, opening or closing the plus button must preserve the exact bounds of the row, plus button and subsequent controls. Shared parent, child, blocker and related pickers keep their selection and persistence behavior. Regression coverage: `ticket-detail-empty-states.spec.ts`, `ticket-previous-visit.spec.ts`, `ticket-editor-relations.spec.ts`, and `relation-toggle-stability.spec.ts`.

Keep the current ticket visible during inline comparisons. First visits, expired observations and reverted edits have no markers. Match Tasks and comments by stable ID even when filtered. Inspecting a marker must preserve row geometry and scroll position. Escape dismisses the preview and returns focus to the marker. The report retains the original pair after an external update. See `ticket-meaningful-default.spec.ts` and `ticket-previous-visit.spec.ts`.

### Shared List/Group row identity

`app-ticket-row-metadata.js` owns the shared tag, reference, blocker, lane, and priority rendering. `.ticket-table-row` owns shared row presentation, with `.list-row` identifying List rows and `.group-ticket-row` identifying Group rows. Keep actions and queries scoped to their view, including retained hidden panels. Group places lane and status in one column and displays tags, references, and blocker states below the title. Only existing blocker links and membership actions are interactive in those areas.

`app-ticket-hierarchy-title.js` and `styles/ticket-hierarchy-title.css` share the title layout, hierarchy marks, and reference labels. The hierarchy icon is 16px, both gaps are 8px, and ID width follows the board's longest ID. Child content starts 20px to the right of its parent. Wrapped text and notes start at the title's text edge. List retains the family selection action for matched rows. Group uses display-only hierarchy icons.

`app-filters.js` owns the toolbar and its board-local settings. List filters the whole board. Group filters tickets in the selected Group or No Group while keeping membership and progress counts. Collections resolve matching IDs separately from the reference parents used to explain child rows. A reference parent has no ticket actions. List bulk selection uses matching IDs, including rows outside the window, and rechecks the selection before confirming a write. Group membership operations retain the full parent and child set.

Shared compact Group/filter actions are owned by `styles/compact-actions.css`; archived-card and archived-List opacity stays with `ticket-cards.css` and `list-table.css`, respectively. Ticket detail styling does not own board row presentation.

## Keyboard help and character shortcuts

`app-shortcut-policy.js` owns shared text-entry, IME, modifier/repeat and open-dialog guards for N, / and ?. `app-board-keyboard.js` owns creation destinations and origin restoration. `app-shortcut-help.js` / `styles/shortcut-help.css` own the read-only native help dialog, sidebar ? button and browser-local introductory tip. Help retains three fixed action groups, closes with Escape and returns focus; it does not nest inside another dialog. `shortcut-help.spec.ts` covers keyboard/pointer entry, focus, persisted hint dismissal, saved creation results and Custom View isolation.
