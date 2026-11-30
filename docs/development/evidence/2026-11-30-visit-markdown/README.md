# Readable Markdown in changes since the previous view

Captured 2026-11-30 with Chromium, Japanese, light theme, 1440 × 1000 desktop viewport and the normal 720px ticket dialog. Baseline: `9c3dff9d1a67f43323ac0e210a80dfdebaebd28f`. Candidate: this PR, with the public-source fingerprint in the accompanying manifest. These are original application screenshots, not the design mock. Both runs use the same isolated synthetic Release work board; existing user data is not used.

## Reproduction and result

1. Open the fixture ticket containing a heading, a numbered list and a Markdown table; verify the browser saves that comparison point.
2. Update the body, add a multiline comment with a list and fenced code, and add a Task with read-only checklist content through the API.
3. Reload and inspect Changes since last view. Capture the body, then scroll to the comments and Tasks.

Expected: read the formatted previous/current text immediately and inspect exact source changes only when needed. Before: the body shows raw source lines, and comments/Tasks collapse their newlines into inline text. After: body versions stack vertically with Markdown headings, lists and tables; comment/Task metadata is separate from formatted content. The source diff remains available behind a disclosure marker. The longer rendered content requires scrolling, so the second frame targets the same comments/Tasks rather than the same numeric scroll offset.

| State | Before | After |
| --- | --- | --- |
| Body | ![Raw body diff](before/body.png) | ![Formatted versions](after/body.png) |
| Comments and Tasks | ![Inline raw text](before/comments-tasks.png) | ![Formatted comments and Tasks](after/comments-tasks.png) |

## Interaction and persisted-state verification

- Expanding Diff details exposes the exact Markdown source changes; it is initially collapsed.
- Reload stores the displayed Markdown snapshot and then opens the unchanged current ticket. The API still returns the exact saved body.
- Edited comments and Tasks display formatted before/after versions; deleted text stays folded and renders on expansion. Historical checklist markers do not expose editable controls.
- A complete code fence longer than 12,000 characters renders before visual clipping. Expand/collapse preserves its contents. A simulated preview failure keeps readable plain text and offers retry; retry uses the same sanitizer, and unsafe scripts, event attributes and link schemes do not execute or enter the rendered preview.
- Text above the existing 100,000-character preview endpoint limit has an explicit plain-text fallback with full-text expansion, without an unusable retry action.
- Delayed Markdown responses after closing a ticket cannot replace the next ticket or its saved comparison point.
- Existing visit tests cover fixed comparison endpoints, failed snapshot reads/writes, multiple-tab ordering and delayed navigation; the meaningful-default test covers initial/no-change behavior.

## Verification and limits

Build, public type checking, CSS token lint, documentation build and three snapshot unit tests passed. Six existing focused Chromium tests and four new Markdown tests passed. The initial new-test run exposed two test-locator mistakes (renamed expansion button and clicking card padding); corrected tests pass. No server schema, preview limit, stored comparison format or release version changes.

Primary visual inspection confirms the before/after difference, readable table/list spacing, disclosure marker, and visible comment/Task content. This is desktop Chromium evidence, not a human participant study or a mobile evaluation. Images establish appearance; API/IndexedDB and interaction assertions establish behavior and storage. Previews use the existing sanitized Markdown API, at most two concurrent requests, and only load as their sections approach the visible scroll area.

Independent review identified a repeated-failure edge case after expanding plain text. The final fix preserves the full expanded text when another preview retry fails; the focused regression and build/public type checks pass. The screenshots and manifest describe the original visual candidate; this follow-up only changes repeated-failure state preservation.
