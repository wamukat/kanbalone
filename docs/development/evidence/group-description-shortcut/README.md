# Group description save shortcut

Baseline: `e0d30ef68dd305234de0f6da5c51ca2f0996d94b`. Captured 2026-12-04 in Chromium, Japanese/light, 1440 × 1000. `manifest.json` records candidate source and original screenshot hashes. The two isolated synthetic databases have the same displayed starting description; the candidate revision is higher because its fixture was reset between verification runs. Existing user data was not used.

## Reproduction and result

Open Description review in Group mode, edit Review group's description and enter `## Updated scope`, a blank line, then `Saved with Cmd+Enter.`. The input pair shows the same draft. Press Meta+Enter: the baseline leaves the form open and sends no PATCH; the candidate sends one PATCH, closes the form and returns focus to its edit pencil. The command-enter pair captures those results. API reads and reload verify that the baseline retains Original description and the candidate stores the complete Markdown, as recorded in `verification.json`.

The description form now uses the existing shared Ctrl/Cmd+Enter guard. Ordinary Enter remains a newline; composition lifetime, `isComposing`, keyCode 229, repeat, Alt and Shift prevent shortcut submission. The save button exposes the shortcut through its tooltip and `aria-keyshortcuts`.

## Save integrity and limits

The existing revision-checked save path is retained. The textarea becomes read-only immediately while a save is pending and remains so across renders, preventing later typing from being discarded by the eventual successful save. Pending shortcut presses do not send duplicate requests. A failed save restores editability and preserves the draft. Successful completion returns focus only when the same Group's description form still owns it; unrelated focus is preserved.

Three focused E2E cases cover the existing click-save flow, Meta and Control saving with API/reload verification, a held PATCH with repeated shortcut and attempted typing, injected 500 with draft-preserving retry, cancellation, and an outdated revision rejected after a live update. Screenshots alone do not establish timing or persistence. Synthetic held/failed requests supplement the real local API persistence checks; no remote provider is involved.
