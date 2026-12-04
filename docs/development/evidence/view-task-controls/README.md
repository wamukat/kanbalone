# Custom view and Task controls

Captured on 2026-12-04 from the actual desktop UI, using synthetic data at 1440 × 1000 in light appearance. Baseline: `59bcf58f73e109f77445e1c928b118bc16865712`. Candidate runtime source hashes and original image hashes are recorded in [manifest.json](manifest.json). Production data was not used. The paired states use identical initial fixture data, locale and viewport; subsequent interaction frames intentionally show changed data.

## Custom views

Open the saved “Release checks” view and its edit action. Before, the footer shows Save, Cancel and a separate text deletion action; the filter explanation is always visible. After, deletion is a separated trash icon, Cancel precedes Save visually and in keyboard order, the edit action is a pencil beside the heading, and the filter explanation opens from the information icon. The matching count remains visible.

| State | Before | After |
| --- | --- | --- |
| Editor, Japanese | [Before](before-view-edit-ja.png) | [After](after-view-edit-ja.png) |
| Editor, English | [Before](before-view-edit-en.png) | [After](after-view-edit-en.png) |
| Saved view, Japanese | [Before](before-view-list-ja.png) | [After](after-view-list-ja.png) |
| Saved view, English | [Before](before-view-list-en.png) | [After](after-view-list-en.png) |

[Expanded filter help](after-view-help-ja.png) is available by pointer or keyboard; Escape closes it and returns focus. Automated coverage checks new/edit forms, Cancel → Save keyboard order, an unconfigured selection showing zero matches, cancelled navigation preserving the draft, and failed saves retaining input. In the captured sequence, a simulated HTTP 500 leaves the [edited name and error visible](after-view-failure-ja.png); retry succeeds and the [reloaded saved view](after-view-saved-ja.png) agrees with the API result in [interactions.json](interactions.json).

## Tasks

Open the ticket containing three Tasks (one complete), then the empty ticket. Before, Add Task has a persistent text label and search is always present, including for an empty ticket. After, the heading contains open-only, search and plus controls when Tasks exist; a genuinely empty list has only its heading and plus. Adding and editing remain inline.

| State | Before | After |
| --- | --- | --- |
| Three Tasks, Japanese | [Before](before-task-ja.png) | [After](after-task-ja.png) |
| Three Tasks, English | [Before](before-task-en.png) | [After](after-task-en.png) |
| Empty, Japanese | [Before](before-task-empty-ja.png) | [After](after-task-empty-ja.png) |
| Empty, English | [Before](before-task-empty-en.png) | [After](after-task-empty-en.png) |

The search icon opens and focuses the [search field](after-task-search-ja.png). [Zero matching results](after-task-no-match-ja.png) retain filter controls. Closing search clears its query but keeps open-only selected. Pressing plus opens the [inline draft](after-task-inline-ja.png); pressing it again preserves the draft. Ctrl/Cmd+Enter saves it; the [reloaded result](after-task-saved-ja.png) is also checked through the API. Automated coverage adds failure/retry, concurrent edits, completion, attachments and last-Task deletion checks.

## Validation and limitations

- Related Chromium suites: custom views, view lane ordering and Tasks, 16 passed; two final failure/retention tests passed after their additional assertions.
- Public JavaScript types, build and CSS token checks passed. Final full checks and independent review are recorded in the PR.
- Source UI only; no schema, storage format, API contract, release or production runtime changes. No human usability study was performed. Narrow layouts were not an expanded test target for this desktop change.
- Initial capture automation sometimes observed the page before async data settled. The paired originals above were replaced with fresh-context captures that wait for the expected controls and result count. An initial persisted-Task locator targeted the hidden current panel after the comparison tab became selected; verification explicitly selected Current ticket and then checked the saved API result.

## 日本語の確認概要

同じ合成データ・画面サイズ・テーマで日本語と英語の前後を比較。カスタムビューは削除を分離し、キャンセル→保存の順、見出し横の編集アイコン、条件説明のi開閉を確認しました。Taskは0件時の操作領域を縮小し、検索の開閉・解除と未完了条件の独立性、インライン追加・下書き保持を確認しています。保存失敗は評価ブラウザーだけで注入し、再試行・再読込・APIの保存結果まで確認しました。画像だけを永続化の証明とは扱っていません。
