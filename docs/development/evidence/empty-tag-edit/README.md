# Empty sidebar tag editing

Baseline: `1bb3cc19d12c9c0da47f01cdb9a984b52ee7ed1f`. Candidate source and original image hashes are in `manifest.json`. Captured on 2026-12-04 in Chromium, Japanese, 1440 × 1000, with matching synthetic boards in isolated databases. No existing user data was used.

The sidebar's pencil previously remained enabled with no tags, including after deleting the last tag while in edit mode. It now uses native `disabled` with the existing muted disabled-control colors, resets `aria-pressed` to false, and leaves the plus button available. Creating the first tag enables editing again. Removing the final tag restores focus to plus; this also covers an external refresh while the pencil itself or an edit form has focus.

## Reproduction and observations

1. Open the empty Tag review board: `before-empty.png` / `after-empty.png` show the enabled versus disabled pencil. The dark pair checks the same state with the existing dark theme tokens.
2. Use plus, enter Review tag and press Enter: the created pair shows that editing is available in both versions.
3. Enter tag management, select the tag, delete it using the inline confirmation: the deleted pair shows the old selected pencil versus the new disabled pencil, with focus restored to plus.

`verification.json` records the controls' actual states. Reload and an API read confirm that the tag list remains empty after deletion. Switching to a board with a tag enables the pencil; returning to the empty board disables it and clears management mode. The expanded existing inline-tag E2E covers initial emptiness, creation, editing, deletion, focus, reload and recreation. An initial test timeout came from reloading at the test's preceding 240px viewport with the sidebar closed; restoring the desktop viewport before reload fixed the harness without increasing its timeout.

Independent review reproduced external updates with substituted EventSource and GET responses, checking pencil/edit-form focus recovery and re-enabling after a tag returns. This is a simulated external update, not an independent two-client server persistence test. Screenshots establish appearance; DOM assertions, API reads and E2E establish disabled behavior and stored results. All eight attached images were downloaded byte-for-byte and decoded in a browser.
