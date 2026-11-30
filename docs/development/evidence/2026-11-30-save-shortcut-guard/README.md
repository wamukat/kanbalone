# Shared save shortcut and IME guard

Captured 2026-11-30 in Chromium on macOS, 1440×900, light theme, Japanese/English, identical synthetic fixtures in isolated temporary databases. Baseline: `82e085d97ae163faa1c134aab351a712a3ad45e8`. Candidate fingerprint and original hashes: [manifest](manifest.json).

`app-save-shortcut.js` owns composition tracking and the Ctrl/Cmd+Enter modifier policy. Editor/UX consumers retain save eligibility, repeat/busy/disabled guards, nested-dialog handling and their submission behavior. Existing picker and Task consumers continue using the editor predicate.

Reproduce with `test/e2e/dialog-action-order.spec.ts`, `EVIDENCE_DIR`, and for the baseline `EVIDENCE_BASELINE_PUBLIC` pointing to that commit's public directory. The capture hook sets the background sidebar scroll to zero so the same dialog state is compared; it does not alter the product or image pixels. The baseline switch skips the action-order assertion, but still performs the same save/delete sequence and API checks. Candidate tests check DOM order, visible position and Tab order as well.

Open a ticket editor, capture, save a new title with Ctrl+Enter and verify it through the API. Open board deletion, capture, cancel and verify the ticket still exists. Reopen, enter the confirmation and use Cmd+Enter; verify deletion through the API. Expected/observed: same layout and operations; all four image pairs are byte-identical after normalizing the background. Seven focused shortcut/dialog/in-flight tests passed; the two dialog tests also passed after the evidence hook adjustment. Existing shortcut cases cover IME, repeat, modifiers, disabled/nested dialogs and comments. Build passed. No existing runtime/user data was used. Images demonstrate presentation; request/API assertions establish submission behavior. No participant study was performed.

| Language | Editor before / after | Confirmation before / after |
| --- | --- | --- |
| Japanese | [Before](before/ja-edit.png) / [After](after/ja-edit.png) | [Before](before/ja-delete.png) / [After](after/ja-delete.png) |
| English | [Before](before/en-edit.png) / [After](after/en-edit.png) | [Before](before/en-delete.png) / [After](after/en-delete.png) |
