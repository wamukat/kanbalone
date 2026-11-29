# Desktop UX evaluation playbook

Routine evaluation belongs to the implementing agent and one independent reviewer. Users can report problems during ordinary use; they do not need to test every feature. This playbook complements the [UI/UX review rules](ui-ux-review.md), including their required before/after image evidence for product UI changes.

## Plan only the affected task

Before implementation, write one sentence describing what the person wants to accomplish, then define observable success. For example, “read the ticket immediately” requires showing the body when there is no meaningful comparison, not merely replacing a missing-baseline warning. “Add a relation without losing my place” requires stable adjacent controls, not merely a small total height.

Select the affected primary PC workflow and the smallest relevant alternative state: first use, empty data, cancellation, failure, or reopening. Include both pointer and keyboard access where affected. Reuse shared component contracts and established icon meanings, avoid additional permanent labels, and prefer existing interaction patterns. New mockups are useful only when they resolve a design question; routine decisions do not wait for user approval.

## Execute and judge

1. Use an isolated instance with synthetic fixtures. Never mutate normal or user validation data to conduct a test. Record the commit, viewport, language, theme, fixture and command or operation sequence.
2. Perform the task in the browser and inspect what is visible and actionable. Check extra actions, unclear feedback, disappearing input, focus recovery and movement of adjacent controls. Automated assertions alone do not establish that the task is understandable.
3. Verify the result by reopening and reading stored state when the action writes data. Exercise relevant cancellation/failure paths and check that they preserve drafts and target identity. Measure coordinates for layout stability; a screenshot alone cannot prove timing, persistence or absence of a small shift.
4. Run existing focused regressions. Add a test only for a meaningful uncovered failure, not a copy of implementation details. Use comparable before/after screenshots for product UI changes; do not replace baseline images merely to make a visual test pass.
5. Record observations separately from interpretation. An issue with a clear reproduction becomes a correction or a follow-up with severity and user impact. Lost data, wrong-target writes or inability to complete the primary task block completion. Unrelated narrow-width issues are low-priority follow-ups.
6. After the change is stable, one independent reviewer checks the diff and evidence against the intended outcome. Resolve actionable findings and rerun only affected checks. Passing Required checks plus this review permits merge without per-feature chat acceptance. Publication still requires release authorization.

For an unchanged workflow, reuse existing evidence with its original revision and date; do not describe it as newly executed. A documentation-only process change has no product UI before/after state: record that distinction rather than fabricating images.

## Compact evaluation record

Use this record in the PR or a linked report. Keep local tracker references and private data out of public records.

- **Task and success:** user purpose and observable outcome.
- **Environment and scope:** revision, fixture isolation, viewport/language/theme, affected states; exclusions and why.
- **Observed:** actual sequence, visible result, stored result, evidence paths; separate automated from exploratory checks.
- **Judgment:** accept / reject / defer, reason, remaining uncertainty and any follow-up.
- **Verification:** exact commands and results; independent review and Required checks before merge.

Do not produce persona scores, invented participant remarks, or estimated task times presented as measurements. Report unexecuted checks explicitly.

## When human input is useful

Ask a focused product question only when consequential alternatives cannot be resolved from the user's goals or established patterns. Consider a targeted human study for persistent reports of misunderstanding or a substantially new interaction whose comprehensibility remains uncertain. This is separate from routine merge acceptance and does not require the owner to become the universal test participant. Do not contact or recruit participants without authorization.

A human study remains unperformed until people actually participate. Agent exploration, regression tests and accessibility scans can narrow its questions but do not substitute for participant observations. Continue other actionable work while a study is deferred.

## Starting regression map

Choose from these existing suites according to the changed behavior; this is not a mandatory all-feature matrix. Tests launch their own isolated application and database.

| User outcome | Existing suite in `test/e2e/` | Additional judgment |
| --- | --- | --- |
| Read useful content immediately | `ticket-meaningful-default.spec.ts` | Is another action needed just to reach readable content? |
| Open relation controls without shifting nearby actions | `relation-toggle-stability.spec.ts` | Compare whole controls and neighboring positions. |
| Find cancel and submit consistently | `dialog-action-order.spec.ts` | Check visual order and keyboard order together. |
| Keep unfinished work after cancellation or failure | `unsaved-edits.spec.ts` | Reopen and distinguish saved values from drafts. |
| Save once with the intended shortcut | `save-search-shortcuts.spec.ts` | Confirm persisted content and no accidental submission. |

Example focused invocation after dependency setup and `pnpm build`:

```sh
pnpm exec playwright test test/e2e/ticket-meaningful-default.spec.ts test/e2e/relation-toggle-stability.spec.ts --project=chromium --workers=1
```

Expand this map only when an actual change or finding warrants it. Required CI continues independently of the local selection.
