# History action in the previous-visit comparison

Actual UI captured on 2026-12-04 at 1440 × 1000, light appearance, Japanese and English. Baseline: `69f0d1216d8dd4668b91b56eeb7a06b0182c2fc6`. Candidate source and original image hashes are in [manifest.json](manifest.json). Both versions use equivalent synthetic boards and tickets; no production data was used.

1. Open a ticket with body “Review the draft notes.” and wait for its browser comparison point to be stored.
2. Update its body through the API to “Review the final notes.”, reload, and open the previous-visit comparison.
3. Before: the range row contains the text action “Open activity” / “履歴を開く”. After: the existing history icon and standard icon-button style replace the persistent text. The same translated name remains as its tooltip and accessible label.
4. Activate the action with Enter. Both versions open the All history tab, focus it and retain the comparison interval. The existing regression scenario also verifies showing all activity and switching back to ordinary history. Reading history does not change the ticket body.

| Locale | Before | After |
| --- | --- | --- |
| Japanese | [Before](before-ja.png) | [After](after-ja.png) |
| English | [Before](before-en.png) | [After](after-en.png) |

The existing comparison E2E scenario passed with keyboard activation replacing one pointer activation. The same scenario retains its second pointer activation and its comparison-point, period-filter and saved-data assertions. Primary UI observations are in [verification.json](verification.json). Full checks and independent review are recorded in the PR.

Retained text: tab names distinguish current and compared views; Before/After and timestamps identify compared states; Diff details / Show full text / Show previous text distinguish expandable content. Loading, errors and retry labels carry state or recovery meaning. The explanatory guidance remains unchanged in this narrowly scoped correction. No new dialog, API, storage or theme behavior was introduced; human usability studies and an expanded mobile matrix were not performed.

日本語：比較範囲横の「履歴を開く」を既存の履歴アイコンへ変更。tooltipと読み上げ名を維持し、Enter操作・履歴タブへのフォーカス・比較期間の絞込み・保存済み本文の不変を確認しました。前回の棚卸しで漏れたこの操作のみを修正し、説明文整理とは分けています。
