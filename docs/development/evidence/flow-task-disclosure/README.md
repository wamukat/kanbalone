# Compact Flow and expandable Task branches

Captured 2026-12-07 at 1440 × 1000, light theme, Japanese and English, using the same isolated synthetic board and unfinished-only filter. The baseline is the intermediate local interaction implementation (product diff fingerprint `f0ca6c054f4d8f977ae620d7be3c06986d756bd09de4b01ae29113b29dc0dc21`); the final product diff against `a37f020` is `2693d37da7b5454c533a769218a6612d5dc5ead94fb742cbb203e46dd9ab9f6b`, before adding these evidence files. The initial PR's [read-only/exclusion comparison](../flow-read-only/README.md) remains available separately.

The fixture has 16 tickets, five completed children, one progress-excluded child, a dependent waiting for that excluded ticket, and sibling branches converging on a parent. Ticket #7 has three Tasks, including one completed Task. The same Task data is present in the before and after captures.

| Language | Before: tall cards and Task count only | After: compact cards, Tasks collapsed |
| --- | --- | --- |
| Japanese | [Before](before-ja.png) | [After](after-ja.png) |
| English | [Before](before-en.png) | [After](after-en.png) |

[Expanded Tasks in Japanese](expanded-ja.png) shows three independent branches from #7. Task numbers identify records; they do not specify execution order. Each small node shows a body excerpt and completion mark, rather than an invented Task title. No Task-to-Task edges are created.

Reproduction and observed results:

1. Open Flow. Ticket cards contain their number, title and, when applicable, a Task-count disclosure button. Task branches start collapsed, with no reserved Task column and no Task-body requests.
2. Expand #7. Three parallel Task nodes appear. Close it: nodes, branch lines and their reserved space disappear. The button retains keyboard focus. Refreshing Flow and changing its filter preserve expansion; reloading starts collapsed. Tickets without Tasks have no disclosure control.
3. Open a ticket title or Task node, then dismiss the existing details dialog. Focus returns to the initiating element. There is no lower detail panel or separate open-ticket button. Hover/focus emphasizes direct connections only.
4. Expand a ticket at the right edge of the graph. Horizontal scrolling reveals its Task column while preserving the ticket's vertical position. The regression test keeps a 500px graph viewport across redraws to exercise this case.
5. Exercise delayed Task responses, collapsing during requests, board changes, errors/retry and saved Task-body updates. At most four Task reads run concurrently; hidden/excluded Tasks are not fetched and stale responses do not reopen a stack.
6. Compare exports before and after viewing, filtering, disclosure and detail navigation: stored ticket and Task data is unchanged. A private, consistent copy of a larger existing board was also checked; its data and images are not published.

Validation: Chromium Flow suite 4/4 plus the final right-edge regression rerun; 470/470 unit/API tests and lint; build, public types and docs passed after correcting a test-only DOM type error. Independent code and image review has no unresolved findings. The Task disclosure changes no storage, completion or scheduling contracts. This record covers desktop workflows, not a human usability study or dedicated mobile evaluation.
