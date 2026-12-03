# Single-line name editing: board adoption

## Task and environment

Rename a board once, cancel an uncommitted name without writing, and recover from a failed save without losing the input. This change provides an explicit shared name-editing mode and adopts it for board names. Lane and Group name adoption remain separate work; creation forms keep their existing mode.

Captured on 2026-12-03 in Chromium at 1440×1000. The main comparison uses Japanese and the light theme; an English/dark failure view checks the added feedback. Separate local instances use synthetic data, not user boards: one board named `名前編集の評価`, three empty lanes named `未着手`, `進行中`, and `完了`. Group fixtures exist but are not displayed in these captures.

Baseline: `56cd14d60d353fa095321ba7eed974e3a3402cd6` (product sources identical to `4a39a8556ff4643e7ba33e04ba65539a54c9374e`). The final after captures use these Git blobs from the changed working tree:

- `public/app-board-settings.js`: `b57bab36ae07ce53ba3eb599181ecc95793991d5`
- `public/app-inline-text-form.js`: `4d4827c6b2ac0155e230c634f5fbc5889f74aeae`
- `public/app.js`: `c9d5ea436cfe71f24182432c337a34a5f55b15bf`

## Observed interaction and stored results

1. Open Board settings and Rename board. The name is replaced by an input in the same position. Enter `評価用の変更名`.
2. Abort the board API request using the browser's network interception, then press Enter. This is an injected communication failure, not an actual server outage. Before: the draft remains without a visible failure reason. After: the draft remains and a reason appears directly below it. A separate API GET still returns the original stored name.
3. Remove the interception and press Enter again. The sidebar, page heading and settings display agree on the saved name. API GET and a page reload both retain it. Restore the original name through the UI for subsequent checks.
4. Enter a different draft and click the search input. Editing closes, search keeps focus, and the original name remains. Repeat with Escape: focus returns to Rename board. The browser HAR for these cancellations contains two GET requests and no writes; API GET and reload retain the original name.
5. Switch to English/dark and inject the same failure with `Draft name`. The feedback wraps within the sidebar and is readable. Escape cancels the draft.

| State | Before | After |
| --- | --- | --- |
| Editing starts | ![Before: board name input](before-board-name.png) | ![After: board name input](final-after-board-name.png) |
| Draft entered | ![Before: entered draft](before-board-draft.png) | ![After: entered draft](final-after-board-draft.png) |
| Injected save failure | ![Before: no failure reason](before-board-save-failure.png) | ![After: retained draft and reason](final-after-board-save-failure.png) |

![After: saved name after reload](final-after-board-reopened.png)

![After: English and dark failure feedback](final-after-board-error-en-dark.png)

These are unaltered browser captures. Screenshots establish visible states; the request records, API reads and tests establish writes and timing.

## Automated verification and review

`test/e2e/board-name-edit.spec.ts` covers cancellation with no writes, Tab/Escape focus, stale focusout, IME composition, duplicate submission, language changes during saving, failure/retry, post-save read failure, and a delayed save while another board has an active draft. It also covers delayed PATCH and GET responses with an intervening API rename and same-timestamp A→B→A observations. The displayed heading, settings and sidebar must agree with the stored name.

The final four tests passed, along with `pnpm test` (434 tests), TypeScript checking and `git diff --check`. Existing board, required-name and language tests (18), plus lane/tag creation regressions (2), passed during component adoption. Full verification and Required CI are recorded in the accompanying PR for its final commit.

An independent reviewer inspected the implementation, screenshots and cancellation HAR. The reviewer independently reproduced a stale-save-response display regression in the first candidate, then reran the real API/browser sequence after the fix: heading, sidebar, settings and stored value all retained the later API name. The corrected candidate had no unresolved review findings.

## Judgment and limits

Accept the board adoption after final full verification and Required CI. Saving and subsequent display refresh have separate outcomes: a failed read after a successful write reports that distinction and does not reopen a save for resubmission. Response handling updates name metadata only and preserves newly observed values and other editing targets.

IME verification dispatches composition/key events in Chromium; OS-level IME candidate interaction was not performed. Board rename has no revision precondition in the existing API; this change preserves that API contract. Group revision handling belongs to its later adoption. No mobile redesign, database migration, release publication or normal-runtime update is included.
