# Preserve and explicitly repair legacy tag membership

## Task and outcome

Edit a ticket's body without losing an existing tag or its reason. If a legacy ticket contains tags from another board, show those names and let the user explicitly stage their removal, undo that selection, and save. Same-board tags and reasons must remain.

The isolated baseline ordinary body save removed the foreign tag and its reason. The changed UI preserved both reasons during the same body edit. Staging and undoing repair made no database change. An injected storage failure preserved the exact ticket and reasons; retrying after removing the fault removed only the foreign membership/reason. Reopening and API readback confirmed the result.

## Environment and versions

- Captured 2026-12-03 JST with agent-browser/Chromium, 1440 × 1000, light theme. Main comparison is Japanese; English captures check the added labels and repair state.
- Baseline: `9bafac5c43a47ddcb53381a8aab3fdb5b7b70a95`. The changed branch starts at squash commit `99576f58768734e94a14518a8c678e072c3b3d55`; their `src`, `public`, package manifest and lockfile are identical.
- Changed capture source/static fingerprints are in [runtime.json](runtime.json). Captures precede the later CSS-only long-name wrapping fix; short-name controls are unchanged by that rule. The E2E regression additionally checks a 120-character unbroken foreign tag at this desktop viewport.
- New temporary SQLite databases and synthetic boards/tickets only. Real remote adapters and credential scopes were disabled. No normal-instance data was used. Fixture IDs shown in images are synthetic, not project tracking references.

The comparable edit pair has dialog left/top 360/48 and width 720. The added warning naturally increases its height. Two supplemental captures, `after-saved-ja.png` and `after-save-failure-ja.png`, have left 280 because their dialog was initialized before viewport setup; they are sequence evidence, not pixel-aligned comparisons. The final comparable pair sets the viewport before navigation. The synthetic ticket was reset to its original memberships after the completed repair scenario for that comparison; the original saved-result JSON is retained. The English and reopened Current ticket captures have left 360. English uses a second equivalent fixture ticket, visible behind the final dialog.

## Original images

| State | Evidence |
| --- | --- |
| Before: body edit silently omits the foreign tag | ![Before edit](before-edit-ja.png) |
| After: same body content, foreign tag and retention explanation visible | ![After comparable edit](after-comparable-body-ja.png) |
| Before: ordinary save has removed the foreign tag | ![Before saved](before-saved-ja.png) |
| After: ordinary save preserves it | ![After saved](after-saved-ja.png) |
| After: explicit removal staged with reason-deletion warning | ![Repair staged](after-comparable-staged-ja.png) |
| After: injected storage failure leaves the staged choice and draft available | ![Save failure](after-save-failure-ja.png) |
| After: successful repair, reopened Current ticket tab | ![Repaired current ticket](after-repaired-current-ja.png) |
| English: existing membership retained | ![English edit](after-edit-en.png) |
| English: explicit removal staged | ![English staged repair](after-repair-staged-en.png) |

These are unaltered captures. [SHA256SUMS](SHA256SUMS) fingerprints the images and JSON evidence.

## Reproduction and stored results

Run [server.mjs](server.mjs) from a checkout using the supported Node version, with `node --import tsx /absolute/path/to/server.mjs` and `FIXTURE_DIR` pointing to a new temporary directory. It refuses to reuse a database. The legacy membership/reason is deliberately seeded directly because the fixed API correctly rejects its creation.

1. Open the printed origin at `/tickets/1`; set language to Japanese and viewport to 1440 × 1000 before navigation. Enter edit mode and append ` Body revision.` to the body. Save and fetch `/api/tickets/1` and `/api/tickets/1/tag-reasons`.
2. Open edit again, choose removal, then choose retention. Read the reasons after each choice: both remain stored. Stage removal again.
3. For the failure scenario only, add a SQLite `BEFORE INSERT ON activity_logs` trigger that calls `RAISE(ABORT, 'Synthetic evaluation save failure')`. Save and verify the stored ticket/reasons are unchanged. Drop the trigger, then retry the staged save.
4. Reopen the ticket and select Current ticket if the existing change-comparison tab opens by default. The local `Release` tag/reason remains, while `External review` and its reason are gone.

[results.json](results.json) retains initial and post-action API values for both revisions, the failure result, the successful repair, and the explicitly reset comparison/English fixtures. The first baseline setup attempt used the wrong timestamp column and failed before server startup; a fresh database using `attached_at` produced the recorded scenario.

## Checks and limitations

`test/app-ticket-tag-boundary.test.ts` checks create/update and both previews, direct DB callers, missing/foreign IDs, deletion after preview, all-table/sequence rollback, reopening, explicit repair, import and move compatibility. `test/e2e/ticket-tag-drafts.spec.ts` checks retention, stage/undo, blocked tag edits before repair, failed save, retry, focus and long-name layout. The delayed-preview case closes the dialog directly from the test because ordinary navigation is locked while saving; it verifies no stale PATCH, not an ordinary user route around that lock.

Independent Chromium measurements confirmed that the wrapping rule leaves the short-name dialog, repair container, button and label rectangles unchanged. For the unbroken long name, horizontal overflow fell from 758 pixels to zero. The affected three Chromium scenarios passed after the CSS change.

Unexpected SQL errors in general ticket writes still use their existing error classification; the injected failure is not evidence that this separate error-contract issue is fixed. Existing inconsistent data is not migrated automatically. Portable export can contain a foreign tag reference missing from the board catalog; import retains the existing name-based catalog mapping and skips undefined names. Use deliberate membership repair before transfer when that difference matters.

The observed desktop task is acceptable after independent review of the wrapping fix and final evidence. These checks are agent execution and regression tests, not a human usability study. Narrow layouts, unrelated workflows and the remaining whole-API audit axes are unverified here. Required CI must pass before merge; normal-runtime update and release are excluded.
