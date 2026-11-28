# Prefer readable content when no changes exist

The task is to read the relevant ticket content without an extra action. The previous implementation treated every valid comparison point as a reason to select the changes view, including identical endpoints. The new default selects changes only when the comparison actually contains body, attribute/relationship, comment or task differences. Otherwise it selects the ticket body. The changes tab remains available for explicit inspection when a valid comparison exists; without a baseline it remains hidden.

Captured 2026-11-29, Chromium, Japanese/light, 1440 × 900, identical isolated fixtures. Baseline `3ebf4597dfed39a26de2ede572c20d9e3ce75a48`; candidate sources and original captures are fingerprinted in [sha256.json](sha256.json). Existing user data was not used.

| State | Before | After |
| --- | --- | --- |
| Reopen without a change | [No-change notice](originals/before-unchanged.png) | [Body immediately visible](originals/after-unchanged.png) |
| Reopen after a body change | Existing comparison behavior retained | [Actual change selected](originals/after-changed.png) |

Sequence: open and wait for the IndexedDB observation → reopen unchanged and capture → explicitly inspect the changes tab → change and restore the body before reopening → confirm body default → change the body and reopen → capture and confirm changes → reopen unchanged → confirm body → add a comment, then a task, verifying each selects changes → reopen unchanged → simulate an IndexedDB write failure and confirm the warning remains visible with the body. API readback verifies the stored text. Delayed-snapshot, concurrent-tab, failed-read/write, checklist and PR/MR-link regressions also run.

The renderer reports whether its actual difference sections are nonempty; selection does not use timestamps, event counts, or a separate approximation of the diff. Comparison readiness still precedes body interaction. This avoids both the empty initial view and the late-switch race. No new permanent label or control was added.

Validation: baseline capture and thirteen focused Chromium cases passed. Notice placement was then adjusted to keep storage/update feedback with the selected initial view, followed by six affected cases. Renderer/API unit tests, public types and production build passed. Screenshots establish visible states; API/IndexedDB checks cover saved observations. No mobile/dark matrix or human usability study is claimed.
