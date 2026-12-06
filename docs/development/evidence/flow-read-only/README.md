# Read-only Flow and progress-excluded lanes

Captured 2026-12-06, 1440 × 1000, light theme, Japanese and English. Baseline `9ad14944501ce9c1f628283ed04c9ff0ede66fe4`; candidate is this PR's Flow change. All published images use the same isolated synthetic board, with the unfinished-only filter enabled.

The fixture has 16 tickets: parent #1 with a dependency chain and sibling branch, five completed children, and excluded Backlog child #15. Included ticket #16 depends on #15. Before the change, #15 appears in the graph despite its lane setting, and the screen offers a scope selector and completion trial. After the change, #15 and its incident lines are absent, #16 explains that it waits for an excluded prerequisite, and scope/trial/reset controls are absent. #7 remains the next ready ticket, and its unfinished Task remains visible.

| Language | Before | After |
| --- | --- | --- |
| Japanese | [Baseline](before-ja.png) | [Read-only Flow](after-ja.png) |
| English | [Baseline](before-en.png) | [Read-only Flow](after-en.png) |

Verification:

- Navigate Kanban → List → Group → Flow; open #7 in the existing ticket editor and return. Task details remain available.
- Show all: 15 cards, with #15 excluded. Enable unfinished-only: 10 cards. Reload: the filter stays enabled. Export before and after viewing, filtering and opening details is identical.
- Focused Chromium coverage checks exclusion-setting changes and reload persistence, absence of trial/scope controls after rendering, and catching up after delayed initial event subscription. Model tests cover completed excluded prerequisites, hidden-parent/child cases, forecast ordering, parent Tasks and hidden prerequisites without fabricating completion.
- A read-only check of a larger existing board retrieved all 388 tickets. All 36 progress-excluded tickets and their edges were omitted; the representative parent and two sibling branches converging on a dependent ticket remained present. Its private data and screenshots are not published.

Independent code and image review found no unresolved actionable issues. This feature remains read-only; existing ticket editing is a separate action. No database or API contract changes. Desktop light-theme JA/EN behavior was examined; no dedicated mobile evaluation or human usability study was performed.
