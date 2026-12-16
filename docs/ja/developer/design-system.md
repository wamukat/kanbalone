# Kanbalone Design System

Kanbalone の UI は、Plane.so や Linear のような精度の高いプロダクト UI を参考にしながら、ローカルファーストの軽さと個人開発者向けの単純さを優先します。

## Design Intent

- 対象ユーザ: 1 人で開発し、AI と一緒にタスクを整理する開発者。
- 主要行動: ボードを開く、チケットを作る、状態を変える、関係やコメントを確認する。
- 感触: Plane-style refined minimal with soft depth。
- 優先順位: 視認性、速度、密度、迷わない操作、静かな質感。

Kanbalone は派手な SaaS ダッシュボードではなく、毎日開き続けても疲れない作業面です。装飾は控えめにし、境界・余白・タイポグラフィで品質を出します。

## Color Palette

### Light Mode

| Role | Token | Value | Usage |
| --- | --- | --- | --- |
| Canvas | `--surface-canvas` | `#f7f8f7` | App background |
| Surface | `--surface-1` | `#ffffff` | Dialogs, cards, controls |
| Raised surface | `--surface-2` | `#fbfcfb` | Hovered cards, popovers |
| Inset surface | `--surface-inset` | `#f1f4f2` | Inputs, recessed controls |
| Text | `--text-strong` | `#15201c` | Main text |
| Muted text | `--text-muted` | `#66736d` | Secondary labels |
| Subtle text | `--text-subtle` | `#8a9690` | Metadata |
| Border | `--border-soft` | `rgba(21, 32, 28, 0.10)` | Standard borders |
| Strong border | `--border-strong` | `rgba(21, 32, 28, 0.18)` | Focus and active states |
| Accent | `--accent` | `#1f6f5f` | Primary actions, selected state |
| Accent hover | `--accent-hover` | `#18594d` | Primary hover |
| Accent soft | `--accent-soft` | `#dceee9` | Pills, active filters |
| Danger | `--danger` | `#c43d3d` | Destructive foreground |
| Danger soft | `--danger-soft` | `#fae7e7` | Destructive confirmation |
| Success | `--success` | `#257a57` | Saved state, positive toast |
| Warning | `--warning` | `#a86616` | Risk or attention |

### Dark Mode

外観は初期設定で `prefers-color-scheme` に連動し、OS やブラウザの外観設定に従います。設定パネルではライトまたはダークも選べます。配色とネイティブの入力部品には同じ外観を適用します。

配色は濃い青や紫に寄せず、墨色に近いニュートラルと teal を使います。

| Role | Token | Value |
| --- | --- | --- |
| Canvas | `--surface-canvas` | `#111613` |
| Surface | `--surface-1` | `#171d19` |
| Raised surface | `--surface-2` | `#1d2520` |
| Inset surface | `--surface-inset` | `#101511` |
| Text | `--text-strong` | `#eef4f1` |
| Muted text | `--text-muted` | `#a7b3ad` |
| Subtle text | `--text-subtle` | `#7e8a84` |
| Border | `--border-soft` | `rgba(238, 244, 241, 0.10)` |
| Strong border | `--border-strong` | `rgba(238, 244, 241, 0.20)` |
| Accent | `--accent` | `#54b89f` |
| Accent hover | `--accent-hover` | `#71c9b4` |
| Accent soft | `rgba(84, 184, 159, 0.16)` |

## Typography

推奨 font stack:

```css
font-family: Inter, "SF Pro Text", "Noto Sans JP", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
```

方針:

- UI 全体は 14px を基準にする。
- 日本語が混じっても読みやすいように `Noto Sans JP` を fallback に入れる。
- 見出しは太くしすぎず、`600` を上限の基本にする。
- ラベルは小さくしすぎない。フォームラベルは 12-13px、本文は 14px。
- letter-spacing は原則 `0`。大文字ラベルなど限定的に `0.01em` まで。

Scale:

| Role | Size | Weight |
| --- | --- | --- |
| App title | 18px | 650 |
| Section title | 15px | 650 |
| Card title | 14px | 600 |
| Body | 14px | 400 |
| Label | 12px | 600 |
| Metadata | 12px | 400 |
| Tiny counter | 11px | 600 |

## チケットの状態と操作の優先順位

一覧を走査するときは、まだ対応が必要なチケットの優先度が先に目に入るようにします。

- カンバン・リスト・グループ・詳細の優先度は `isResolved` で切り替えます。完了時は無彩色にし、段階ごとの形と読み上げ名、バッジの文字を残します。再開時は元の色に戻します。アーカイブだけでは完了扱いにしません。
- 完了チェックは状態、タグは分類を伝えるため、それぞれの色を保ちます。編集用の選択肢と操作可能なボタンは無効表示にしません。
- 検索・絞り込みの高さは `--control-height-toolbar`、一覧の補助操作は `--control-height-compact`（最小32px）。アイコンと文字は4px、隣り合う操作は8px、操作列の左右は12pxを基本にします。選択中の表示条件は背景と下線、キーボードフォーカスは輪郭で区別します。
- 同じ操作には同じ部品を使い、画面側は配置と折返しを決めます。例外は目的を部品契約に記録し、変更時は明暗両方で通常・完了・選択状態とキーボード操作を比較します。

## Spacing, Radius, Shadows

Spacing は 4px ベースで設計します。

| Token | Value | Usage |
| --- | --- | --- |
| `--space-1` | 4px | Icon/text gaps |
| `--space-2` | 8px | Compact controls |
| `--space-3` | 12px | Form rows, card inner gaps |
| `--space-4` | 16px | Card padding, sidebar groups |
| `--space-5` | 20px | Dialog sections |
| `--space-6` | 24px | Main content spacing |

Radius:

- Small controls: 6px
- Cards and dialogs: 8px
- Pills and tags: 6px
- Buttons: 6px

Kanbalone ではカードとボタンの radius は 8px 以下にします。丸みは控えめにし、Plane/Linear 系の精密さを保ちます。

Shadow:

```css
--shadow-card: 0 1px 2px rgba(21, 32, 28, 0.06);
--shadow-popover: 0 12px 32px rgba(21, 32, 28, 0.16);
--shadow-dialog: 0 24px 64px rgba(21, 32, 28, 0.22);
```

基本は border で構造を作り、shadow は浮いている要素だけに使います。

## Components

### Cards

- 背景は `--surface-1`。
- 枠線は `--border-soft`。
- hover で `--surface-2`、`--border-strong`、わずかな shadow。
- Resolved/Archived の状態は小さなアイコンで示し、文字情報を増やしすぎない。
- カード内カード、大きな色面、強すぎる影、長いテキストによる幅崩れを避ける。

### Board And Columns

- レーンは薄い境界で分ける。
- レーン背景は Canvas からわずかに持ち上げる程度にする。
- レーン見出しはコンパクトにし、チケット数を横に置く。
- 空レーンの表示は控えめにし、不要な空状態メッセージを増やさない。
- 横スクロールは kanban 領域に限定し、画面全体に二重スクロールを出さない。

### Sidebar

- 背景は canvas と同系色にする。
- 境界は右 border だけで十分。
- Board/Tag は密度を保ちつつ、選択状態を明確にする。
- アイコンは Lucide-style の 16px を基本にする。
- 低頻度操作は常時目立たせない。

### Dialogs

- Overlay は維持する。
- Dialog 下部には viewport との余白を残す。
- 外側クリックと Escape で閉じる。
- コメント一覧は内部スクロールさせず全件表示する。
- Save feedback は操作したボタンの近くに表示する。
- Ticket created などユーザが文脈を失ってもよい通知は toast にする。

### Buttons And Actions

同じ操作には画面をまたいで同じ記号を使います。作成先や対象の違いはラベルや周囲の文脈で示します。

| 操作 | 記号 | 使用箇所と例外 |
| --- | --- | --- |
| チケットを作成 | `file-plus-2` | カンバン、リスト、グループで共通。レーン内の通常表示はアイコンのみで、ボタン名は維持。空の一覧では主操作として強調。 |
| 既存チケットを追加 | `list-plus` | グループへ所属させる操作。汎用の追加には `plus`。 |
| 移動 | `arrow-right` | 編集と一括操作。別ボードへの移動に限定する場合はラベルで明示。 |
| 検索語だけをクリア | `x` | 検索欄と0件表示。検索以外の条件を残す。 |
| 条件をすべて解除 | `rotate-ccw` | ツールバーと0件表示。検索語と条件を両方解除する。 |

共通の描画は `public/app-board-actions.js` に集約します。リストとグループの作成操作は `.ticket-toolbar-action` と `.ticket-create-action` を使い、幅に応じて余白を調整しても記号とラベルを残します。

- Primary: Create, Save など確定操作。背景 `--accent`、文字 `--on-accent`。
- Secondary: 標準操作。背景 `--surface-1`、border `--border-soft`。
- Danger: Delete は foreground を `--danger`。削除確認の最終 Delete は背景 `--danger`、前景 `--on-accent`。
- Icon button: 16px icon、通常は透明背景、hover 時だけ薄い背景。
- 常用しない編集/削除操作は、1 action 後に露出する progressive disclosure を基本にする。

### Tags

- 背景色ありの場合、背景色に対して読みやすい前景色を自動選択する。
- 色なしの場合、塗りではなく枠線で表現する。
- 長いタグは表示長を制限し、完全な値は tooltip で補う。
- Tag chip の radius は 6px。
- 編集 affordance は badge 内に収める。

## Toast And Feedback

Toast は成功/失敗の結果通知に限定します。

Toast の色は `--accent` / `--danger` を `color-mix()` で使い、ローカルな固定色を増やしません。

Feedback placement:

- Ticket save: editor header actions の近く。
- Comment add/edit/delete: comment action row の近く。
- Ticket created: toast。

## Motion

- Duration: 120-180ms。
- Easing: `cubic-bezier(0.2, 0, 0, 1)`。
- Sidebar settings や progressive actions は opacity + height/transform の小さな変化。
- Board/card の hover は位置を大きく動かさない。
- 初回操作の案内など、ユーザの注意を誘導する nudge だけは `--motion-attention` / `--ease-attention` を使える。常時の装飾には使わず、`prefers-reduced-motion` では停止する。

## Accessibility

- キーボード操作では `--focus-outline`（通常はテーマ色の1px）を使う。標準ボタンには `--control-focus-ring` の淡い外周を添える。表示領域の端では輪郭を内側に置き、強制カラーモードではシステム色の2px枠を使う。
- 色だけで状態を伝えない。アイコン、テキスト、tooltip を併用する。
- タグやボタンは最小 32px 程度のクリック領域を確保する。
- コントラスト不足になりやすいタグ色は前景色自動選択で補正する。

## 新しい一覧画面の評価基準

- 色tokenの一致だけでなく、既存部品の役割を継承する。チケット一覧はListの枠なしタイトル、控えめなID、親子アイコン、薄い行境界を基準にする。
- 主見出しより説明内の見出しを強くしない。長い説明の初期表示は短い概要とし、展開した本文だけリンクやコード、表を操作できるようにする。
- Group一覧は未選択行を平坦にし、選択中の色面で位置を示す。追加の＋は一覧末尾に置き、通常時の境界を目立たせない。
- Groupからの所属解除は親（単独なら当該チケット）に常時表示する。控えめな行アクションに整え、hover限定や三点メニューには隠さない。確認時に対象を示す。
- チケット一覧の左上に、既存チケット追加・新規作成の2つの枠付きボタンを常時表示する。高さは32pxを基準とし、hover・focusでサイズや位置を変えない。アーカイブ表示の切り替えでも、残るチケット行の高さ・文字配置を保つ。フォームや説明の展開に伴う内容の増減とは区別して検証する。
- 外側の開始位置はKanban/Listと共有し、左右分割に必要な余白だけ内側に置く。
- 完了判定には実画面の目視レビューを含める。通常・空・長文・親だけアーカイブ・編集・追加・解除確認・キーボード・狭い画面・ダーク表示を確認し、操作テストの成功だけでGUI品質を判断しない。

## Implementation Priority

1. CSS custom properties を上記 token に寄せる。
2. Button、input、tag、ticket card、dialog、toast を token ベースにする。
3. Kanban column と sidebar の surface/border を整理する。
4. E2E と agent-browser で、kanban/list/dialog/tag/empty state を確認する。
5. 外観に依存するスタイルは適用中の配色に連動させ、ライトとダークの両方でトークンから外れた固定色を増やさない。
