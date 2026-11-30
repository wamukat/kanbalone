# Shared actions and archive CSS ownership

Captured 2026-11-30 in Chromium on macOS, 1280×844, English/light and Japanese/dark, identical synthetic fixtures in isolated temporary databases. Baseline public assets and package metadata: `82e085d97ae163faa1c134aab351a712a3ad45e8`. Candidate fingerprint and original image hashes: [manifest](manifest.json).

Move compact Group/filter action styling to `compact-actions.css`, loaded after dark-mode defaults and before Group-specific variants. Move archived card/row opacity from ticket-detail styling into the respective Kanban/List style files. Declarations and selector specificity stay unchanged. No visual redesign or storage changes are intended.

Reproduce with `test/e2e/completion-archive-filters.spec.ts -g 'a saved completion lane'` and `EVIDENCE_DIR`. The optional capture hooks choose English/light and Japanese/dark, and finish animations for screenshots only. For before captures, run the same instrumented fixture against the baseline public directory with its package metadata; the private runner used the existing test assertions unchanged. Open a saved List completion filter with archived tickets included, switch to Kanban, then Group, show open archived members, and capture each state. The test checks filter persistence after reload, keyboard/selection behavior and unchanged ticket data through the API.

Expected/observed: unchanged controls, archive appearance, geometry and operations. Five of six image pairs are byte-identical. English Kanban differs in 18 pixels confined to search/first-card glyph details (bounds x318–371/y53–250); the rest of the image is identical. Early comparison frames captured unsettled filter transitions; final images finish animations on both sides. Thirteen focused archive/filter tests passed; the two instrumented cases passed again after capture stabilization. CSS token and diff checks and independent code review passed. No existing user data/runtime or external provider was used; these are automated checks, not participant research.

| State | English/light before / after | Japanese/dark before / after |
| --- | --- | --- |
| List | [Before](before/en-US-list.png) / [After](after/en-US-list.png) | [Before](before/ja-JP-list.png) / [After](after/ja-JP-list.png) |
| Kanban | [Before](before/en-US-kanban.png) / [After](after/en-US-kanban.png) | [Before](before/ja-JP-kanban.png) / [After](after/ja-JP-kanban.png) |
| Group | [Before](before/en-US-group.png) / [After](after/en-US-group.png) | [Before](before/ja-JP-group.png) / [After](after/ja-JP-group.png) |
