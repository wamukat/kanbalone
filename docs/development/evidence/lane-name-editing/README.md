# Lane name editing

Rename a lane with Enter, or discard the uncommitted name by clicking outside, pressing Escape or moving focus with Tab. The existing ellipsis menu and small input remain in place. Editing also survives a board redraw while a save is pending.

## Environment and comparison

Captured on 2026-12-03 in Chromium at 1440×1000, using isolated synthetic data: board `名前編集の評価` and empty lanes `未着手`, `進行中`, `完了`. The comparison uses Japanese/light; English/dark checks the added error feedback. No user data was used.

Baseline: `56cd14d60d353fa095321ba7eed974e3a3402cd6` (product sources identical to `4a39a8556ff4643e7ba33e04ba65539a54c9374e`). After captures use base `3d4c626eea219f1a47c61804620665f11a05f040` and these changed source blobs:

- `public/app-kanban-lane.js`: `cffe5900b31ae5d45b0e29a5f35b8b866c774df7`
- `public/app-kanban-board.js`: `ba19e1b39b749b0d12182e597e6d9074f4604232`
- `public/styles/lanes.css`: `5607bcd27c88c45182fa06a4ee1e85e05a3083c7`

| Action/state | Before | After |
| --- | --- | --- |
| Ellipsis → Rename lane → enter `評価用の変更名` | ![Before: draft](before-lane-draft.png) | ![After: draft](after-lane-draft.png) |
| Click the top search input | ![Before: draft remains](before-lane-outside.png) | ![After: original name restored](after-lane-outside.png) |

The unrelated shortcut tip is visible in the baseline and may differ in the later captures. The board data, viewport, theme and affected interaction are comparable. All images are unaltered original captures.

## Interaction and stored results

- Clicking search closes the editor and leaves focus in search. The cancellation HAR contains no writes; API GET and reload retain `未着手`. Escape returns focus to the ellipsis button.
- Abort the lane PATCH with browser interception, then press Enter: the input and a visible failure reason remain. This is an injected communication failure. Remove interception and retry: one PATCH returns 200, and API GET plus reload retain the changed name. The original fixture name was then restored through the UI.
- While editing the first lane, rename the second through the evaluation API. After the real SSE redraw, the same draft remains in one input with focus intact. Cancel and restore the evaluation fixture.
- English/dark feedback wraps within the lane header and remains readable.

![After: injected save failure](after-lane-save-failure.png)

![After: saved name after reload](after-lane-reopened.png)

![After: English/dark failure feedback](after-lane-error-en-dark.png)

## Verification and limits

`test/e2e/lane-name-edit.spec.ts` verifies outside cancellation for nonempty/empty/whitespace values, Escape/Tab, IME composition, view changes, one confirmed write and persisted values. It also exercises real API redraws with input identity/selection preservation, pending-save duplicate prevention, failure after switching boards, recovery of the initiating draft, retry, and a failed read after a successful write. The latter reports a refresh failure without offering to resend the completed save.

Both new Chromium tests, 434 unit tests and TypeScript checks passed. Final full verification, existing regression checks, independent review and Required CI results are recorded in the accompanying PR. Screenshots show visible states; request records, API reads and tests establish saving and timing.

IME verification uses synthesized composition/key events, not an OS-level candidate window. The existing lane API has no revision precondition; this change preserves that contract. Creation, reordering, deletion and lane collapse are separate behaviors. No database or API migration is introduced.
