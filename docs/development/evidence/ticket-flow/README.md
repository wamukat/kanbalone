# Ticket Flow evaluation

Captured 2026-12-06 at 1440 × 1000, light theme, Japanese and English. Baseline: `db9f8dbcca98fa112229ffd96709b947bf180a0d`. Candidate: the Flow implementation in this PR, product/test fingerprint `f6fc48c69bfa69d15c46f79f8046eae058c5c429de7ba92390ae7008a6d4fc5a` before adding these evidence files.

## Data and procedure

Both versions used the same isolated synthetic board: parent #1, five completed children #2–6 and eight unfinished children #7–14. The dependency chain runs #7 → #8 → #9 → #10 → #11, branches to #12 and #13, then joins at #14. All thirteen children contribute to parent #1. Parent Task 1 is complete; #7 has an unfinished Task. No user data is included in these images.

1. Open the board in Kanban. The baseline has no Flow view, so its image establishes the original navigation and the same source data.
2. In the candidate, choose Flow. Verify that completed children remain individual cards and the current ticket is visible. Enable Show unfinished only: 14 cards become 9 without changing the processing order.
3. Reload: the filter remains enabled, and the trial starts over. Try completion five times: #12 is current, #13 is ready but waits for the one processing slot, and #14 waits for both.
4. Clear the filter and complete the three remaining steps. Parent #1 is selected at the right edge, with all thirteen children and its Task complete. Re-enable the filter: no unfinished cards remain.
5. Compare exported board data before and after the trial: identical. The simulation does not save ticket, Task or lane changes. Also exercise Kanban → existing ticket details → List → Group → Flow and opening the existing editor from a Flow card.

Observed results matched these expectations. Automated coverage additionally verifies scope boundaries, blocked/excluded/missing prerequisites, archived relationships, recursive joins, unresolved cycles, consistent pagination, source-change reset and catching up after a delayed initial update subscription. Independent code and image review resolved misleading shared connector tracks, hidden current cards, ineffective tag controls, historical cycle labels and the subscription gap.

## Images

| State | Japanese | English |
| --- | --- | --- |
| Baseline Kanban | [Before](before-ja.png) | [Before](before-en.png) |
| Flow, completed cards included | [All cards](final-ja-all.png) | — |
| Unfinished filter | [Filtered](final-ja-active.png) | [Filtered](final-en-active.png) |
| Independent children waiting to join | — | [Branch](final-en-branch.png) |
| All children complete, parent joined | — | [Parent complete](final-en-parent-complete.png) |

## Limits

This is a read-only, single-worker trial, not automatic execution or saved progress. Images show synthetic data; a separate isolated import was used to check a larger existing board without publishing its contents. Desktop light-theme JA/EN interactions were examined; no human usability study or dedicated mobile evaluation was performed. No database schema or API contract changes are introduced.
