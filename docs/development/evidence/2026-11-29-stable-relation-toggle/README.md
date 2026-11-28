# Stable relationship menu geometry

The user's task is to open and close relationship choices without the plus button or nearby content shifting. The previous empty-space fix still changed the row from 25.19px closed to 27.78px open. The menu now retains its natural layout dimensions while hidden; opening changes only visibility. Hidden options remain unavailable to pointer, keyboard and accessibility navigation. Their width is never collapsed to zero, avoiding the old invisible vertical stack.

Captured 2026-11-29, Chromium, 1440 × 900, Japanese/light, identical isolated fixtures. Baseline `ceb7ade2ee2c72b3861ded9d95f5a1175dce49dd`; candidate CSS and originals are fingerprinted in [sha256.json](sha256.json). Existing user data was not used.

| State | Before | After |
| --- | --- | --- |
| Closed menu | [Before](originals/before-closed.png) | [After](originals/after-closed.png) |
| Open menu | [Before](originals/before-open.png) | [After](originals/after-open.png) |

The after row stays at 27.78px in both states. [Japanese](originals/after-ja-geometry.json) and [English](originals/after-en-geometry.json) measurements assert exact equality (no pixel tolerance) for x, y, width and height of the row, plus button, subsequent relation-content area and Save button. Before measurements are retained for comparison.

Sequence: open ticket → edit → capture closed state → Tab past hidden options → focus Plus and press Enter → capture open state → click Plus to close → repeat two click cycles. Assert closed choices are hidden, open choices are visible, all measured bounds remain identical, and the API ticket record is unchanged. Existing relationship tests also cover parent/child/blocker/related selection and removal; the empty-state regression verifies relation persistence.

Validation: two baseline and four candidate Chromium cases, CSS token lint and production build passed. Images show the context; numeric geometry is the evidence for eliminating the small shift. No narrow/mobile matrix, dark-mode matrix or human usability study is claimed. Natural wrapping remains responsive; this change does not fix heights or clip text to force equality.
