# Agent-owned evaluation pilot — 2026-11-29

## Task and environment

Verify that a person can create a ticket with a keyboard shortcut and read its body immediately on first and unchanged subsequent visits. Trial the [desktop evaluation playbook](../../agent-ux-evaluation.md) without changing product code.

Product revision: `fe6ef47b8c1ab6c9b494bd68815c7b0ab91969d1` (v1.7.0). Local macOS, Node 26.13.1, Chromium via agent-browser; Japanese, light theme, 1440 × 900. A dedicated application, empty SQLite database and synthetic board were used. Normal and user validation data were not used for the trial.

## Browser exploration

1. Open the fixture board, choose New ticket, enter `公開前の確認事項` and body `本文を読み、次の作業を確認します。`.
2. Press Ctrl+Enter. The editor closes and one ticket card appears.
3. Open the card. The body is immediately visible in the selected normal tab, with no comparison tab on first visit. [First visit](first.png).
4. Reload the ticket route. The normal tab remains selected and the body remains visible without an extra action. The comparison tab is now available but does not interrupt reading. [Unchanged revisit](reopened.png).
5. Read the ticket through the API: title and body match the submitted values. Browser error inspection returned no reported errors. Close the browser and stop the dedicated application after the trial.

The screenshots are original captures of two states of the same unchanged build, **not before/after evidence of a product fix**. This PR changes documentation and operating instructions only. Stored title/body were read after the UI sequence; process-restart persistence was not retested here.

## Automated regression trial

After `pnpm build`, ran:

```sh
pnpm exec playwright test test/e2e/ticket-meaningful-default.spec.ts test/e2e/relation-toggle-stability.spec.ts test/e2e/dialog-action-order.spec.ts test/e2e/unsaved-edits.spec.ts test/e2e/save-search-shortcuts.spec.ts --project=chromium --workers=1 --reporter=line
```

Result: **12 passed**, 1.4 minutes as reported by Playwright. Suites create isolated application/database fixtures. They cover meaningful initial content, exact surrounding relation-control geometry in Japanese/English, dialog action order in Japanese/English, unsaved/failing edits, and save/search shortcuts. Other suites use their own existing desktop viewport settings; the 1440 × 900 setting above describes browser exploration, not a uniform test matrix.

`pnpm build` and `pnpm docs:build` also passed. These are existing regressions, not newly added tests or human usability observations.

## Judgment and limits

Accept this bounded pilot: the selected operations met their observable outcomes, with no new actionable finding in this scope. Keep agent evaluation as the default and add targeted regression coverage when a real gap is found. Independent review and Required checks remain merge gates.

This does not establish whole-product usability. Mobile layouts, all languages/themes, real screen-reader use, real authenticated network failures, a full Move/Group exploration and participant studies were not performed. No participant understanding, timing or satisfaction is claimed. Human studies remain optional targeted follow-ups, not an owner acceptance requirement for each feature.
