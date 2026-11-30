# Kanban drag controller extraction

Captured 2026-11-30 in Chromium on macOS, 1280×844, light theme, Japanese and English, identical synthetic fixtures in isolated temporary databases. Baseline product: `8da02a2d3d68b846c7d84d8043526a1605f0ebd4` (same tree as merged `82e085d97ae163faa1c134aab351a712a3ad45e8`). Candidate fingerprint and original image hashes: [manifest](manifest.json).

The board now delegates gesture lifetime, drop validation, drag scrolling, previews and position writes to `app-kanban-drag.js`. Rendering, caches, lane creation/deletion and keyboard navigation stay in the board. No drag algorithm or persistence contract is changed.

Reproduce with `test/e2e/kanban-native-drag.spec.ts -g 'native card drag persists'`, setting `EVIDENCE_DIR` and `EVIDENCE_LOCALE=en` or `ja`. The initial state has one ticket in Todo and two in Doing. Drag the Todo ticket before the first Doing ticket; verify its lane through API and reload. Then drag the last Doing ticket first; verify stored position and reload before the saved-state capture. Before captures used the same test with these optional capture hooks in a private runner; after captures use the committed hooks.

Expected/observed: unchanged lane/card layout and the same persisted order. English saved-state images are byte-identical; initial images differ in 11 pixels confined to the search icon (x318–320/y73–84), with no card/layout difference. Images support presentation only; API/reload assertions establish saved results. The 14 focused native/virtual tests passed, including rejected/cancelled drops, stale anchors, concurrent writes, drag auto-scroll, lane preview/cancellation and focus/SSE behavior. Build and independent code review passed. No user data or running installation was modified for tests. No external service or participant study was used.

| Language | Initial before / after | Saved before / after |
| --- | --- | --- |
| English | [Before](before/en-initial.png) / [After](after/en-initial.png) | [Before](before/en-saved.png) / [After](after/en-saved.png) |
| Japanese | [Before](before/ja-initial.png) / [After](after/ja-initial.png) | [Before](before/ja-saved.png) / [After](after/ja-saved.png) |
