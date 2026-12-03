# Group name editing in place

The Group heading now uses an ellipsis entry and the shared single-line name editor. Enter saves once; Escape, Tab or an outside action cancel an uncommitted name. Description editing keeps its separate draft behavior.

## Environment and images

Captured on 2026-12-03 in Chromium at 1440×1000, Japanese/light, with an additional English/dark failure check. Isolated synthetic data contains board `名前編集の評価`, Group `リリース準備` with a short description, and another Group `次の作業`. No user data was used.

Baseline: `56cd14d60d353fa095321ba7eed974e3a3402cd6`, whose product sources match `4a39a8556ff4643e7ba33e04ba65539a54c9374e`. After images use base `89bfdd0e2e18ad6063b120c1763c1a2022a1561f` (the same tree as merged `65e668bd73d5f302c5e30248ab3ec6b6ada10daf`) plus changed sources:

- Group view: `59b65d5b6dc4e19e66cf693d6cfa20d9809ffed9`
- Group styles: `512f72f466adfef71b39b52cd32f5bae1fa862c6`
- Shared form: `f9d71e01bc111e71dc143c371c8b5f97e8fbb8b5`
- Group controller at capture: `2e2f51085d059abc73029eaf5b628309499033d1`

Subsequent controller changes guard departure to a custom view and superseded post-save reads, and remove one redundant assignment. They do not change the captured markup, style or geometry; their behavior is covered by the final checks and review.

| State | Before | After |
| --- | --- | --- |
| Display and edit entry | ![Before: heading](before-group-display.png) | ![After: ellipsis entry](after-group-display.png) |
| Enter `評価用の変更名` | ![Before: large form](before-group-draft.png) | ![After: inline input](after-group-draft.png) |
| Press Escape | ![Before: editor remains](before-group-escape.png) | ![After: cancelled](after-group-escape.png) |

All images are original, unaltered browser captures. Before editing moved the description button and table down by 96.97px. After, both display and editing put the description button at y=171.53125 and the table at y=272.53125, with a 32px heading: movement is 0px. Error feedback adds a necessary line when a save fails.

## Observed behavior and persistence

- Escape closes the editor and returns focus to the ellipsis entry. The cancellation HAR contains no writes; API GET and reload retain the original name/revision. Switching to another Group and back discards an unsubmitted name.
- Abort the name PATCH through browser interception: the draft and failure reason remain. This is an injected communication failure. Remove the interception and retry: one PATCH returns 200, and the heading, Group choice, API GET and reload agree on the saved name. Restore the fixture through the UI afterward.
- Change the same Group through the real API during editing. The SSE redraw retains input and focus. Enter uses the original revision and receives 409; the external name remains stored and the draft remains editable. Cancel and reopen to edit the latest revision.
- A description draft survives switching to the other Group and back. The name entry is disabled during description editing. Cancelling the description leaves its stored text unchanged.

![After: failed save retains input and reason](after-group-save-failure.png)

![After: saved name after reload](after-group-reopened.png)

![After: English/dark failure feedback](after-group-error-en-dark.png)

## Verification and limits

The new Group-name tests cover keyboard entry, geometry, IME composition, empty/long names, cancellation, revision conflict, duplicate submission, delayed failure across Group selection, retry, a failed read after a successful write, target deletion, and delayed success while another board has a draft. A regression test holds a real post-save response, selects another Group, then releases the older response: an expected cancellation must not report a refresh failure. SSE is disabled only in this test to isolate that ordering; other tests exercise real SSE updates. A pending display confirmation follows newer reads of the same Group, so a real read failure still distinguishes a completed save from a failed save. Leaving that Group clears the confirmation.

Existing Group operations and description-draft checks remain covered. Board/lane name tests verify the shared form after its type and DOM guards were added. Full verification, exact test results and Required CI are recorded in the accompanying PR.

An independent reviewer reproduced the superseded-read false notification and requested the guard before acceptance. Final review must confirm that correction. Screenshots establish visible states; API reads, request records and tests establish writes and timing. IME checks synthesize events rather than using an OS candidate window. The existing Group revision API is preserved; no database migration is needed.
