# Group rows aligned with List — 2026-11-30

Baseline UI: v1.7.1, `a7e5b54d5f4590921cf63c2f619a72a5610b71b4`. Candidate source and original screenshot hashes are in [manifest.json](manifest.json). Chromium on macOS, 1600 × 1000, light theme, Japanese and English. Both use identical synthetic fixtures in temporary databases; existing user data and runtimes are not used.

| Language | Before (actual UI) | After (implemented UI) |
| --- | --- | --- |
| Japanese | [Image](before/ja-group.png) | [Image](after/ja-group.png) |
| English | [Image](before/en-group.png) | [Image](after/en-group.png) |

## Expected and observed behavior

Open a Group containing a parent and two children, three standalone tickets, tags, a blocker and a PR reference. Before: Group rows put tags below titles and only expose the lane beside the title. After: shared List metadata cells align blockers, tags/references, priority, lane and state across every row, with a 64px minimum row height. Long metadata wraps as in List. Group selection, description, counts, add/create controls and family removal remain available. Only titles are indented for children; metadata columns stay aligned.

The approved design is implemented without bulk-selection checkboxes. Column headings are descriptive rather than sortable: Group's existing priority/title family ordering remains, so parent and child rows cannot be separated by a newly introduced column sort. The Group navigation's existing sort controls are unchanged. The layout retains a compact fallback where desktop sidebars leave too little room for columns.

The new Japanese/English browser test verifies aligned metadata, title indentation, blocker navigation by keyboard, API-only blocker and PR-reference updates without reloading, matching Group/List metadata, cancellation preserving membership, and confirmed family removal preserving parent/child relationships. Reload verifies stored membership. Blockers outside the selected Group retain their titles and clickable references. No external provider calls are made by the fixtures.

## Verification

`pnpm check` passed, including 324 unit/API tests, build, public types, lint and docs. An additional Group projection case verifies a blocker outside the Group and a PR reference through the paged API, including response-schema serialization. The focused browser run covered Group completion/archive context, membership focus, drafts, partial refresh, windowed rows/search, narrow layouts, and unchanged List behavior. Four initial browser failures concerned hidden-label text assertions and a hover state in the test; expectations were corrected to distinguish visible text and normal/hover states. Candidate inspection also caught a legacy tag grid rule changing tag/reference order; that rule was corrected and affected checks rerun (seven passed). Independent review identified focus restoration for the new blocker links; normal and windowed rows now retain the specific link across SSE refresh and closing details, with same-row/neighbor fallback if it disappears. Five existing/regular focus checks passed; the added virtual blocker-focus check passed and covers PR-badge updates and Tab to the next row.

Reproduce the paired captures with `test/e2e/group-list-layout.spec.ts`, `EVIDENCE_DIR`, and (for baseline observation) `EVIDENCE_BASELINE_PUBLIC` pointing to the baseline public directory. Baseline observation passed in both languages. These are browser interaction and persisted-state checks, not participant research. Actual assistive-technology usage and external-service failures are outside this change. Full CI also exposed five pre-existing List-count assertions that selected hidden retained Group rows after the CSS class became shared. Those assertions now scope to the List region; the product filtering behavior is unchanged. No release or existing runtime update is included.
