# Group drafts and tag save shortcuts — 2026-11-29

Baseline: `fcbcedf75fb4031a7ad5e0c0514e30a920a19545` (v1.7.0 plus desktop consistency fixes). Candidate source and original image hashes are recorded in [manifest.json](manifest.json). Both versions use Chromium on macOS, a 1440 × 900 viewport, light theme, Japanese and English, and identical synthetic fixtures in separate temporary databases. Existing user data is not used.

## Group draft retention

Create a Group named Release, edit its description to `Draft release instructions`, select Ungrouped, then return to Release.

| State | Before | After |
| --- | --- | --- |
| Editing | [Image](before/ja-group-draft.png) | [Image](after/ja-group-draft.png) |
| Return to Group | [Image](before/ja-group-return.png) | [Image](after/ja-group-return.png) |

Before: returning closes the editor; reopening it shows an empty description. After: returning restores the editor and its draft automatically. The API remains unchanged until explicit Save. Drafts are keyed by Group ID and retain the revision from the start of editing.

The regression also switches between two independently edited Groups, list/Group views and boards; saves and verifies the description through the API; cancels a second draft and verifies it does not return; and restores then saves a renamed Group. An external update while away causes the original draft's save to return HTTP 409: the local text remains editable and the remote text is not overwritten. Both languages are tested.

## Tag save shortcut

Edit a ticket named Review notes, search for Reviewed, select that tag with ordinary Enter, then press Ctrl+Enter with focus in the closed tag picker.

| State | Before | After |
| --- | --- | --- |
| Tag selected | [Image](before/ja-tag-selected.png) | [Image](after/ja-tag-selected.png) |
| Save shortcut result | [Image](before/ja-tag-result.png) | [Image](after/ja-tag-result.png) |

Before: the editor stays open and the API has no saved tags. After: the editor closes and the API contains Reviewed. A second interaction creates New label and saves with Cmd+Enter; each shortcut produces exactly one PATCH and both tags remain after reload. Open candidates do not select or save on modified Enter; normal Enter still selects. Composition, keyCode 229, repeat, Alt and Shift guards prevent saving. The paired images show the first interaction in both versions; English equivalents are included.

## Reproduction and limits

Run `test/e2e/group-drafts-tag-save.spec.ts` with `EVIDENCE_DIR` to capture images. Set `EVIDENCE_BASELINE_PUBLIC` to a baseline public directory for observation mode. Baseline observation passed four cases. All 15 candidate cases passed: those four cases plus existing Group partial-render, tag and save-shortcut regressions. Build, public JavaScript types and documentation build also passed.

Draft retention lasts within the current page session. It does not survive a browser reload or restart and does not silently save to the server. These are automated browser interactions and stored-state checks, not participant research. Mobile layouts and real assistive technology are outside this desktop-focused change. Release and runtime updates are separate operations.
