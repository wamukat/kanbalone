# Collapsible Kanban lanes

## Original comparison images

Captured on 2026-12-03 JST in Chromium at 1440×1000 using an isolated synthetic board with five lanes and fourteen tickets (4/3/3/2/2). No user data was used. Filters are at their defaults and horizontal scrolling starts at the left edge.

Before source: `cc595227e161a70683ebc4b7e91bbdf172b7f76a`, whose tree is identical to merged `061de58e54266e71f3768481505bf4a1e3e936fe`. After images use that base with board renderer blob `174d824`, drag controller `55fe43e`, lane renderer `5ee86e5`, lane CSS `ecf752a`, and Japanese strings `4808508`.

| State | Before | After |
| --- | --- | --- |
| Japanese, light theme | ![Before lanes](before-lanes.png) | ![After lanes](after-lanes.png) |
| English, dark theme | ![Before dark lanes](before-lanes-en-dark.png) | ![After dark lanes](after-lanes-en-dark.png) |

Reproduction: open Kanban, then collapse the first two lanes using the new header chevrons. The baseline has no collapse control, so it shows all lanes expanded; the after state deliberately shows the result of the new action. Each folded lane stays in its original position as a 48px-wide full-height strip, with sideways name and count. The remaining three lanes fit within the same viewport. Click the strip, or focus it and press Enter or Space, to expand it. The board export before and after the captures is structurally identical, including ticket contents, positions and timestamps.

## Interaction and stored-result verification

The `lane-collapse.spec.ts` Chromium tests use separate disposable fixtures, not the screenshot board:

- Width, sideways text, lane order, keyboard operation and focus; per-board/per-lane browser storage survives reload and a new tab, while a separate browser context remains independent. Filtering and external refresh retain folded state and correct counts without a collapse API write.
- Native drops into occupied, filtered and empty folded lanes persist at the front, remain folded and show the correct count. API reads, expansion and reload confirm stored order. Completion moves preserve resolution and the existing completion-time order.
- Injected save failures and concurrent source moves do not duplicate or lose tickets. A mixed normal-lane drop with a folded neighbor includes source and anchor preconditions; a deliberately earlier external move causes HTTP 409 and preserves that external result.
- A delayed rejection does not refresh or display an error on a different board. Folding a virtual lane removes its card window; reopening restores its scroll position.
- Existing lane-name keyboard cancellation and normal/virtual drag regressions pass with the additional control. The menu remains before the collapse control to preserve the existing Tab destination.

The implementation-stage unit suite passed 434 tests; the focused Chromium suite passed six feature cases, two name-edit cases and five existing drag cases. After the final test-only type annotation, the folded-drop and mixed-concurrency cases passed again. Independent review then found that a delayed write on one board blocked dragging on another board with folded lanes. Pending writes are now tracked per board; a regression holds writes on both boards and checks that finishing the first does not unlock the second. This drag-only correction does not change the captured appearance. Final full checks, independent review and CI results are recorded in the PR.

## Limits

Archived tickets move to the front of their archived section, not ahead of ordinary tickets. Completion lanes retain completion-time ordering. Folded state is browser-local, not shared account state; storage failures fall back to the current tab. Screenshots demonstrate appearance, while request/API/reload assertions establish interaction and persistence. This is not a human usability study. Group folding and external-update highlighting are separate work.
