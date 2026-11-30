# Keyboard creation and help

## Specification review

The previous N shortcut required a ticket title or one of a small set of buttons to be focused. That restriction selected creation context but unnecessarily prevented capture from blank space or other controls. The reviewed specification uses three stable categories:

- Screen actions: N creates on the current board, / focuses a visible board search field, ? opens help. No particular button needs focus. Custom views have no unambiguous destination board, so creation requires choosing a board first.
- Target actions: arrows, Enter and M act on a focused ticket. Target selection remains necessary; M and board arrow navigation retain their Kanban/List scope.
- Editing: Ctrl/Cmd+Enter submits the current supported editor/confirmation; Escape closes/cancels according to existing unsaved-edit rules. Native control navigation remains intact.

Character shortcuts share text-entry, composition and open-dialog protection. Loading and duplicate-execution guards are internal protections, not additional rules to memorize. N retains the focused Kanban lane or falls back to the first lane; Group creation retains the selected Group. An empty Group board with no selection creates ungrouped work in the first lane. Focus returns to the creation origin, including blank space, so consecutive N operations do not unexpectedly type into search. The user approved this specification before implementation.

The help list has fixed categories rather than hiding or reordering instructions by screen. The sidebar retains only a ? button after the non-modal introductory tip is dismissed or help is opened. Dismissal persists in this browser; blocked storage falls back to session-only dismissal. No API/schema changes.

## Comparable evidence

Captured 2026-11-30 using isolated synthetic data, Chromium, 1440 × 1000, Japanese/English. Baseline is v1.7.3 / `f9046f0bc131fb8eead20b91f7d25dae6958eb0b`; changed source is this PR. PNGs are original browser captures. Production data was not used for evaluation.

| Task | Before | After |
| --- | --- | --- |
| Discover help / introductory tip (Japanese, light) | [Board](before/ja-board.png) | [Board](after/ja-board.png) |
| Press N from blank focus (Japanese, light) | [No editor](before/ja-new.png) | [New editor](after/ja-new.png) |
| Discover help / introductory tip (English, light) | [Board](before/en-board.png) | [Board](after/en-board.png) |
| Press N from blank focus (English, light) | [No editor](before/en-new.png) | [New editor](after/en-new.png) |

Additional new-help views: [Japanese](after/ja-help.png), [English](after/en-help.png), [Japanese dark](after/ja-help-dark.png), [English dark](after/en-help-dark.png). These follow the creation/save sequence and therefore show the additional synthetic ticket in the background. There was no help dialog in the baseline; paired board captures establish its former absence.

## Verification

`shortcut-help.spec.ts` exercises real key presses, unfocused creation, first-lane selection, API verification of the saved ticket, consecutive creation, help via key/button, focus restoration, typing/IME/modifier/repeat protection, hint dismissal across reload, and Custom View isolation. Existing `create-keyboard.spec.ts` covers all three views in Japanese and English, explicit completion lanes/Groups, failed saves, filtered/virtualized return focus and origin restoration. Its old assertion that N ignores an unselected Group choice was updated: N now uses the selected Group regardless of that focus.

Initial test corrections: wait for Custom View form autofocus before moving focus out of its input; update the obsolete Group focus restriction assertion. Product behavior was not weakened to satisfy these tests.

Build, public JS type check, CSS token validation and docs build are required. Independent review checks code and these images; Required CI must pass before merge. Detailed results and reviewed commit are recorded in the PR.

Limitations: desktop scope; no new narrow-screen design or human usability study. Search and target-navigation capabilities are retained, not expanded to every view. Single-key help does not interrupt an open modal. Native input/picker operations are summarized in the expandable input-controls section.

Independent review found and removed the remaining empty-Group selection guard. The regression test verifies first-lane, null-Group persistence. Comparable [before](before/ja-empty-group.png) and [after](after/ja-empty-group.png) captures show N on an empty Group board.

## CI follow-up

The first full CI run exposed two regressions: an N pressed just after saving could be lost while the board refreshed, and the first-use tip made a short desktop sidebar overflow. The tip now floats above its footer anchor instead of increasing layout height. An N during the saved board's refresh is retained until saving/refresh completes; a board/Group change, another key, pointer action or dialog cancels that pending intent. The displayed board identity is checked before using cached context. Deterministic delayed-response tests cover consecutive N and navigation to a different board; the existing 1280 × 510 sidebar-layout regression is retained.

The floating tip is shown only when the footer has enough free space above it; a ResizeObserver tracks sidebar sections so the tip cannot cover navigation on short or crowded desktops. The ? button remains available. A 1280 × 510 regression checks the tip is hidden and the Custom View add button is the hit-test target; [short desktop evidence](after/ja-short-sidebar.png).
