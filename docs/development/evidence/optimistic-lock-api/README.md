# Optimistic locking in ticket and completion settings workflows

Captured on 2026-12-05. The baseline used commit `2a923ce`. The candidate ran the implementation in this change, captured before the final documentation and test edits. Each run used a separate SQLite database with the same synthetic board and ticket. The browser used Chromium at 1440 × 1000, Japanese and light mode.

| Workflow | Baseline | Candidate | Observed result |
| --- | --- | --- | --- |
| Open the ticket, change `Original body` to `Updated body` and save | [Saved ticket](before-save-ja.png) | [Saved ticket](after-save-ja.png) | Both runs persisted `Updated body`. The baseline called change-preview before PATCH. The candidate sent one PATCH with the tag obtained when opening the editor. |
| Open board settings, select Todo as a completion lane, review the affected ticket count and apply | [Confirmation](before-completion-confirm-ja.png) | [Confirmation](after-completion-confirm-ja.png) | Both runs reported one affected ticket and persisted its resolved state. The baseline fetched the board and the archived-inclusive ticket list for impact review. The candidate fetched completion settings on open and sent one conditional PUT after confirmation. |

The confirmation captures came from separate runs and have identical pixels. Request traces established the number and timing of requests, and independent reads verified the saved body and completion state. API tests cover stale writes, archive round trips and count changes after review. This check used local synthetic data and desktop Chromium.
