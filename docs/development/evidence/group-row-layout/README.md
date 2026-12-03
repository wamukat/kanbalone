# Group row layout

Group rows use four columns: title and supporting information, lane/status, priority, and membership action. Tags, all external references and blockers follow the title. Empty supporting rows are omitted. The shared List hierarchy geometry and metadata semantics remain intact.

## Comparable captures

Original Chromium captures on 2026-12-03 JST at 1440×1000 use an isolated ten-ticket fixture, with parent/child families, long titles and lane names, three tags, two change-request references, and open/resolved/archived blockers. No user data was used. Baseline: `93114d997b6b50161af2a4a587a6fd7396fe5866` (unreleased source, displayed version 1.8.0). After captures use that baseline plus these blobs:

- Group view: `492473e553f2b89484dde6f38c6c4fe6e1154d7a`
- Shared metadata: `c5202aee1c5f1f531e63491bed475c41d8027a3f`
- Group CSS: `8485883ce0bcd5a84766db0d85a58f08e1240388`
- Virtual window: `9ec6c63475584e0ff2e3dcd4fb5a0dd3abb5e37e`

| Steps and state | Before | After |
| --- | --- | --- |
| Japanese/light, open first Group with default filters | ![Before Group](before-group-row.png) | ![After Group](after-group-row.png) |
| Search for `検索`: one matching child and an inert reference parent | ![Before search](before-group-row-search.png) | ![After search](after-group-row-search.png) |
| Switch to List with the same search | ![Before List](before-group-row-list-search.png) | ![After List](after-group-row-list-search.png) |
| English/dark, default Group filters, keyboard focus on parent membership action | ![Before English](before-group-row-en-dark.png) | ![After English](after-group-row-en-dark.png) |

The title cell grows from 293.8125px to 575px in the Japanese default state. Columns measure 575/86/62/34px; English priority uses 80px to keep “Medium” on one line. The child icon/ID/title offsets remain 20/44/79.984375px relative to the title cell, matching List. Supporting information aligns with the title, with a 6px gap. Rows are at least 76px and grow with their content; the Group panel can scroll. List column allocation is unchanged in this change.

Expected and observed: long titles wrap from their own text origin; all tags and references remain visible; blockers distinguish waiting, resolved and archived states; empty rows have no placeholder metadata. Reference parents remain inert and do not expose membership actions. The comparison board's parsed JSON export was unchanged before and after view, filter and locale checks. The default-state images differ in search-field focus and vertical scrollbar visibility; those differences are not evidence of a focus behavior change.

## Interaction and stored results

`test/e2e/group-list-layout.spec.ts` verifies both Japanese and English flows against isolated databases:

- Keyboard activation of a blocker opens its ticket; dismissal returns focus. External API updates retain focus and refresh references.
- Filter to a parent with two hidden children. The action names all three tickets. Hover does not move the action or row. Cancel leaves membership unchanged and returns focus.
- Confirm removal: preview reports all three IDs; the PATCH carries the preview token and parent ID. API reads and browser reload verify all three memberships are cleared, child-parent links remain, and the search stays applied.
- Long metadata stays readable, headers and cells align, and the English priority label occupies one line. Archived completed state retains both status indicators. An inert context parent has no supporting metadata or actions.

Missing blocker summaries and a linked issue are supplied through a synthetic GET projection in the dedicated metadata test; this does not modify stored records and is not claimed as naturally occurring fixture data. Existing external-reference badges retain their noninteractive behavior. The screenshot set establishes layout; request assertions, API reads and reload establish persistence. Related Group, filtering and virtual-window regressions passed locally; full checks and independent review are recorded in the PR. These are agent checks, not human usability-study results.
