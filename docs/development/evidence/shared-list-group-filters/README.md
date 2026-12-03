# Shared List and Group filters

List and Group now share the board's search, lane, priority, tag, open-only and archive conditions. The toolbar states the search scope. A matching child can show its nonmatching parent as an inert reference row. List selection and bulk writes include only matching tickets, while Group membership removal retains its existing whole-family behavior.

## Comparable images

Captured on 2026-12-03 in Chromium at 1440×1000, Japanese/light. The isolated synthetic board contains ten tickets: parent/child families, a long title, tags, a blocker, resolved and archived tickets, another Group and an ungrouped ticket. No user data was used.

The baseline is `23e3f98c60c581bdcfd29a7eee844218264e3bed`, whose tree matches merged `986d77f24096ab09fbeb7b3e07879ae0e079fb11`. After captures use that baseline plus these source blobs:

- Common title: `7108f9b5dace78fe87af70b15c231fc992b3a78b`
- Common title styles: `f3b206bb03a29a9d6c2e4cbdc33256dc3f1ee8ce`
- Group view: `58f7628d43d7a5b736324a342dd112e42202e27a`
- Group styles: `28f69d93c8cb8ae937ec8a7289dc4175b3955c11`
- Toolbar styles: `aaac7d268c80ed0d1e370517a7bf4d2e4d9b3946`
- List controller: `db3e5f24dee6c376f75a5e2e39208800f54b5ef2`
- Group controller: `4c288ba08287fe1360bcad8fde42f49df4976d8b`

The final virtual-window correction preserves the bottom position while newly mounted rows are measured. It does not alter these small-fixture images. Its scrolling, resize, keyboard and SSE behavior is covered separately.

| State and steps | Before | After |
| --- | --- | --- |
| Open List with default filters | ![Before List](before-list.png) | ![After List](after-list.png) |
| Open the first Group with default filters | ![Before Group](before-group.png) | ![After Group](after-group.png) |
| Search List for `検索` | ![Before List search](before-list-search.png) | ![After List search](after-list-search.png) |
| Switch from that List search to Group | ![Before Group ignores List search](before-group-after-list-search.png) | ![After Group retains List search](after-group-after-list-search.png) |

These are original, unaltered captures. Before, Group shows seven rows after switching from a one-result List search. After, both views show one match and one reference parent; the nonmatching sibling is absent. The reference parent has no checkbox, detail link or membership action. Group choices and whole-Group progress remain unchanged. A different Group shows zero matches, and resetting filters retains that Group selection. The comparison board's export remains identical after these filter-only operations.

## Geometry and keyboard checks

The search and reset controls have identical rectangles in List and Group. Relative to the title cell, parent icon/ID/title x positions are 0/24/59.984375px; child positions are 20/44/79.984375px. Icons are 16×16px, ID width is 27.984375px, and titles use 14px, weight 600 and 21px line height. The child guide is 8px from the cell edge and 1px wide. Reference notes use weight 400 and start at the title's x coordinate.

English/dark checks retain readable reference labels. `/` focuses the shared search. Tab and Shift+Tab reach the family icon; Enter selects only the matching parent and retains focus.

![English/dark Group reference](after-group-en-dark.png)

![English/dark List family keyboard focus](after-list-en-dark-keyboard.png)

## Stored results and failure scenarios

- In a separate disposable fixture, search for a parent only, select its family and archive. The browser sends one successful bulk request containing only that parent's ID. API reads and reload confirm that its two hidden children remain unarchived.
- Select a child, then change the search to exclude it: a one-ticket deselection notice appears. Resetting filters does not restore that selection. An archived parent can still appear as an inert reference for its matching child.
- Switching from List to Kanban or Group clears bulk selection. Browser back/forward and changing/resetting filters in Group cannot revive the old selection. Same-List filtering retains only matching selected IDs. An all-archived Group offers an effective include-archived action instead of a disabled reset proxy; viewing those tickets leaves their stored archive flags unchanged.
- In Group, show a parent while its child is filtered out and remove membership. The preview and token-checked write remove both family members. API reads and reload confirm that membership is cleared and their parent link remains intact. This intentionally differs from List bulk selection.
- Seed the legacy open-only setting as true, load the board, reset and reload. The new explicit false remains authoritative even while the legacy value is still true. A second board's false setting stays separate. Automated migration checks also cover missing and explicit new values.
- Browser regressions verify exact server-match IDs for 132 selected tickets, including offscreen rows; zero writes when SSE prunes a selection during confirmation; and preservation of another board's selection when an older archive response completes. Group add/create checks verify successful storage and a filtered-out notice without clearing the search.

Existing Group operations, shared filter combinations, pagination, IME, keyboard order and virtual scrolling have targeted regression coverage. The virtual-window check includes resizing at the end, retaining an intermediate anchor and scrolling away from the end. IME checks use synthesized composition events, not an operating-system candidate window. Screenshots show visible states; API reads, request records and tests establish writes and timing. Local test results, independent review and Required CI results are recorded in the accompanying PR.

Group page responses add an optional `X-Kanbalone-Max-Ticket-Id` header from the same board read snapshot for common ID column sizing. The existing JSON body remains unchanged. Group no longer loads other Groups' ticket references just to measure that width. Older servers without the header fall back to scoped ID widths. No database format change is required. These review corrections do not alter the comparison images above; selection navigation and archived empty states are verified separately.
