# Supplemental information balloons

Baseline: `393953d3a162ea4e7de125264ef2d3157bd62142`. Captured 2026-12-04 in Chromium at 1440 × 1000 using separate copies of the same synthetic database. Source/image fingerprints are in `manifest.json`. No normal user data is used. These are original UI captures, not mockups.

## Inventory and reproduction

All short supplemental-information buttons now share the same anchored balloon behavior. The full keyboard-shortcut reference dialog, data expanders and action confirmations serve different tasks and are retained.

| Capture suffix | Entry and state | Shared control |
| --- | --- | --- |
| `comment` | Current ticket, open comment composer, enter `Review comment draft`, open i beside Comment | Image attachment help; the same component binds new-ticket, body and comment editors |
| `filters` | New custom view, open i beside Filters by board | Former custom-view-only help now uses shared behavior |
| `updater` | Sidebar gear, wait for panel transition, open i beside Updater | Browser updater guidance |
| `comparison` | Open fixture ticket, reload, select previous-visit comparison, open i | Comparison point guidance |
| `links` | Ticket PR/MR link action, enter `https://github.com/acme/app/pull/42`, open heading i | Local link explanation; no external send |

Each suffix has Japanese and English light-theme before/after captures. A Japanese dark-theme comment pair checks the shared balloon surface. Comparison timestamps are actual browser-local view times and differ between capture runs. The underlying ticket data and selected state match.

Before, these controls inserted prose into the form, sometimes far from the button. After, the explanation opens eight pixels beside the trigger without changing form height. The native popover top layer prevents clipping by dialogs and scroll containers. Position follows scrolling, flips above when necessary and stays within viewport bounds; it closes when the trigger is no longer visible. A fixed-position fallback is used without native popover methods.

## Behavior and limits

`verification.json` records all 22 capture states. All 11 candidate states have identical closed/open form heights, an eight-pixel trigger gap, viewport-contained balloons and no runtime errors. Enter/Space, repeat click, Escape focus restoration, outside-click dismissal and draft retention were checked. The trigger references its tooltip through `aria-describedby` without changing its name; existing descriptions are preserved.

Independent review also checked all five categories, Tab leaving image input, custom-filter scope, first-open updater reveal scrolling at 1280 × 720, closure after scrolling the trigger out of view, and a no-native-popover simulation with hit-testing. Empty upload status remains exposed to the accessibility tree; pending upload and error messages remain in the form. Actual screen-reader speech and non-Chromium engines were not manually tested.

The related browser suite covers upload/save/reload, failures and draft ownership, custom-view saving, updater persistence and preferences, comparison state, and PR/MR link/unlink. All 25 passed after correcting first-open scroll dismissal and the old custom-view focus expectation; a focused attachment case also checks the final accessible description. The PR records full checks and final CI. Images alone do not establish persistence, timing or accessibility announcements.
