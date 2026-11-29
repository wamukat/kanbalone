# Desktop interaction consistency — 2026-11-29

Baseline: `0ad173330d8ed30cc1bf19c96864b1cde01d82a7` (v1.7.0 product code). Candidate source hashes and original PNG hashes are in [manifest.json](manifest.json). Environment: macOS, Chromium, 1440 × 900, Japanese and English, light theme; fresh synthetic board/ticket fixtures and isolated databases. Normal and user validation data were not used. Focus rings reflect the keyboard-order checks. Captures preserve the full viewport; the sidebar can scroll to reveal the completion controls.

## Relation save shortcut

Open a ticket editor, reveal Related tickets, search for `Review`, and press ordinary Enter to select the candidate. With focus still in the closed picker, press Ctrl+Enter or Cmd+Enter.

| State | Before | After |
| --- | --- | --- |
| Candidate selected | [Image](before/ja-relation-selected.png) | [Image](after/ja-relation-selected.png) |
| Save shortcut result | [Image](before/ja-relation-result.png) | [Image](after/ja-relation-result.png) |

Before: the editor remains open and API `relatedIds` stays empty. After: the editor returns to the ticket body, the selected relation is shown, and API `relatedIds` contains exactly the selected ticket. Both modifiers are tested independently, with exactly one PATCH per shortcut and a final reload/API check. Ordinary Enter still selects without saving. Open candidates do not select or save on modified Enter. Composition, keyCode 229, repeat, Alt and Shift guards do not save.

## Inline action order

Create a Group, rename it, save its description and add an existing ticket. Open completion-lane settings, select the populated lane, review its impact, cancel once and then apply.

| State | Before | After |
| --- | --- | --- |
| Group creation | [Image](before/ja-group-create.png) | [Image](after/ja-group-create.png) |
| Existing membership | [Image](before/ja-group-members.png) | [Image](after/ja-group-members.png) |
| Completion settings | [Image](before/ja-completion-edit.png) | [Image](after/ja-completion-edit.png) |
| Completion impact review | [Image](before/ja-completion-review.png) | [Image](after/ja-completion-review.png) |
| English impact review | [Image](before/en-completion-review.png) | [Image](after/en-completion-review.png) |

Before: confirm precedes cancel. After: cancel precedes confirm in DOM/Tab order and is visually left of confirm. Completion review keeps Back above the pair so a long confirmation label cannot wrap to the left of Cancel. Group rename/description follow the same order. Membership is verified through the API; cancelling completion leaves the ticket unresolved, while applying the reviewed change resolves it. Existing light/dark disabled-save checks also pass with the new keyboard order.

## Board-move scope

With two boards present, open an existing ticket editor and its move action.

| State | Before | After |
| --- | --- | --- |
| Japanese entry | [Image](before/ja-move-entry.png) | [Image](after/ja-move-entry.png) |
| Japanese dialog | [Image](before/ja-move-dialog.png) | [Image](after/ja-move-dialog.png) |
| English entry | [Image](before/en-move-entry.png) | [Image](after/en-move-entry.png) |

Before: the entry and dialog use a generic move name. After: both explicitly say “Move to another board” in the selected language. Cancelling leaves the ticket on its original board. The existing cross-board move regression still verifies the actual move and destination data. No additional permanent labels are introduced.

## Verification and limits

Baseline: six cases passed in observation mode; the two inline cases were recaptured after adding rename/description steps to keep fixture state comparable. Candidate: 12 focused cases passed initially. Two inline cases exposed wrapping in completion review, fixed with a two-column grid; two old completion tests expected the previous Tab order and were updated. All six affected inline/completion cases then passed. Build, public types and CSS token lint passed.

Reproduce using `test/e2e/desktop-ux-consistency.spec.ts` with `EVIDENCE_DIR` for captures and `EVIDENCE_BASELINE_PUBLIC` pointing to the baseline public directory for observation mode. The other focused suites were `ticket-editor-relations`, `ticket-editor-crud`, `save-search-shortcuts`, and `lane-completion`.

These are browser interaction/visual and stored-state checks, not participant research. Narrow/mobile layouts, real assistive technology, process-restart persistence and real external-service failures were not evaluated. The relation fix uses the shared relation picker; tags and unrelated pickers are outside this change. Publication and runtime updates are separate from this implementation.
