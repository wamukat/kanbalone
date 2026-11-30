# Group draft session extraction

Captured 2026-11-30, Chromium on macOS, 1440×900, light theme, Japanese/English, identical synthetic data in temporary databases. Baseline capture: `ec0d5d4f8e5f654efccbe6f447605b290fdc72e3`. Later shared-row identity changes do not change the captured empty-Group form. Candidate fingerprint and original hashes: [manifest](manifest.json).

Move rename/description draft maps, original revision targets and successful-save cleanup into `app-group-drafts.js`. The board retains rendering, busy state, navigation and focus. Reproduce with `test/e2e/group-drafts-tag-save.spec.ts -g 'Group drafts'` and `EVIDENCE_DIR` for before/after. Type a description, switch Group/board and return, save and verify through API, then exercise a conflicting remote revision and confirm the original draft remains available. Rename, explicit cancellation and a later save are also checked by this test.

Expected/observed: initial and returned drafts retain identical values and layout; all four corresponding images are byte-identical. Stored description and conflict protection are verified through API assertions, not inferred from images. Focused Group drafts/tag-save and partial-render tests passed, including retained nodes and disabled actions during a pending description save. Public type checks and independent code review passed. No existing user data or runtime was used; these are automated checks, not participant research.

| Language | Draft before / after | Return before / after |
| --- | --- | --- |
| Japanese | [Before](before/ja-group-draft.png) / [After](after/ja-group-draft.png) | [Before](before/ja-group-return.png) / [After](after/ja-group-return.png) |
| English | [Before](before/en-group-draft.png) / [After](after/en-group-draft.png) | [Before](before/en-group-return.png) / [After](after/en-group-return.png) |

The after-only tag-selected/tag-result images are supplementary captures from the existing tag-picker regression in the same suite; they are not part of the four draft before/after comparisons. All nine focused tests passed.
