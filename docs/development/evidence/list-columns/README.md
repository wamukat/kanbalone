# List column readability

List gives more width to titles and labels its supporting-information column “Tags / References”. All references remain visible, with wrapping and variable row heights. The existing tag-based sort, hierarchy selection and bulk-operation rules are retained.

## Original comparison images

Captured on 2026-12-03 JST in Chromium, 1440×1000, using the same isolated synthetic ten-ticket board as the Group layout evaluation. The fixture includes parents, children, a long title/lane, three tags, two change-request references, and open/resolved/archived blockers. Portable import does not carry the change-request links, so the two identical URLs were restored through the API before after-state captures. API reads confirmed their displayed references and URLs match. No user data was used.

Before source: `09e60e6bba3435e8d15c48d0fb84bf44b82a4e69`, identical tree to merged `c23cef698ee25421eb74546f47ff29f487e56f79`. Desktop after captures use that base plus these blobs (the subsequent narrow-width correction described below does not change these desktop states):

- List CSS: `c97d7af85792c177a5cfa06ab3f860d8db6b979b`
- List controller: `2d8b5f57a34a2113509db1d51be11c6bb9d05ffe`
- Metadata: `8b9dfac020ca77050b2f4cb6d41c1f4d9b037228`
- Japanese strings: `485d904a6a219f691ec174441534137c571668d8`

| Reproduction state | Before | After |
| --- | --- | --- |
| Japanese/light, List, default filters | ![Before List](before-list.png) | ![After List](after-list.png) |
| Search List for `検索` | ![Before List search](before-list-search.png) | ![After List search](after-list-search.png) |
| Switch that search to Group | ![Before Group](before-group-search.png) | ![After Group](after-group-search.png) |
| English/dark, default List filters; focus the first parent icon and press Enter | ![Before selected family](before-list-en-dark.png) | ![After selected family](after-list-en-dark.png) |

Expected and observed: title width increases from 284.9375px to 461.6875px; the tag/reference column decreases from 258.094px to 181.391px. The final columns are 20/461.688/131.922/181.391/80/88/48px. Existing spacing tokens give 12px gaps and 12×16px padding. Priority uses 80px so English “Medium” stays readable. These are deliberate adaptations of the layout guidelines rather than new spacing tokens. Minimum row height and the virtual-window estimate are 76px.

Both views retain child icon/ID/title offsets of 20/44/79.984375px relative to the title cell. Long titles wrap from their text origin; all tags/references remain visible in their narrower column. The resulting taller rows introduce vertical scrolling in the default List image. The parent icon selects exactly the three visible family members in the unfiltered fixture and retains keyboard focus. Filtered reference parents remain inert. Group layout is unchanged.

Independent review found that the first candidate could reduce the title width to zero at a 930px desktop viewport with the sidebar open. The existing compact query used a rem threshold equivalent to only 525px of available space. The correction names the List container and applies its existing compact arrangement at 760px of available List width, before the fixed columns starve the title. Group retains its separate responsive rules. The Japanese/English regression checks a readable title, both references, selection and focus through 1440→930→1440 resizing. The final narrow-width source is included in the accompanying PR.

## Verification

- The Japanese/English Group–List regression checks header/body column alignment, minimum row height, wider title column, shared hierarchy geometry and the new label. It also exercises dependency navigation and whole-family Group removal with API reads and reload.
- The complex-row regression retains all eight tags, measures wrapping without clipping, preserves a deep scroll anchor after an API update, and retains selected-row focus on resize. It scrolls through measured rows rather than assuming fixed heights in the compact layout.
- Existing List and shared-filter regressions verify parent/child selection, exact filtered bulk IDs including offscreen rows, pruning excluded selections, stale confirmation protection, persisted archive results and view/filter restoration. Screenshots establish appearance; request assertions and API/reload checks establish stored results.

The local verification and independent-review results are recorded in the PR. No database or API contract changed. These are agent checks, not a human usability study.
