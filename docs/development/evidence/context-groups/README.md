# Ticket menu interaction evidence

Captured 2026-12-28 UTC with Kanbalone 1.14.1 plus the revisions below, Debian Chromium 156.0.8078.79 headless, Playwright 1.65.1, Node 26.13.1 and pnpm 10.33.0. Each pair uses the same locale, light appearance, 1440 × 900 viewport and synthetic Planning board in a fresh SQLite database. The two additional failure frames use Playwright's default 1280 × 720 English context.

The final captures use Git trees `public ab63c82673dccdc2ea4c27c0e7edb0b5a5a17b51` and `src b39276ef7e8dcd769f199c176550f594a464e986`. Each before column uses the immediately preceding checkpoint. For a new menu entry the baseline sequence ends at its absence. The PNGs are unedited viewport captures.

Run `pnpm exec playwright test test/e2e/context-groups.spec.ts --project=chromium` for behavior checks. To capture again in a disposable checkout, use the same spec with the corresponding product revision, set `CONTEXT_EVIDENCE=after` or `before`, and filter with `-g` for the named journey. The Cloud run used an external Playwright configuration pointing at system Chromium. The fixture creates Research and Launch, Plan with child Sketch, and Budget in Research. Saved state was checked by fresh ticket API reads.

## 1. Remove from Group

Before `1e30730`. In List, check Plan and Budget, then right-click Plan. The original menu had no removal action. Choose Remove from Group, cancel with Escape, reopen and confirm. The review listed three distinct tickets including Sketch. Cancel preserved its Group. All three had null membership after reload. A separate Group keyboard check selected both Plan and Sketch and reviewed exactly two tickets. The Kanban keyboard check started from Plan alone.

| Locale | Before | After |
| --- | --- | --- |
| en-US | [input](remove-en-US-input-before.png) → [menu](remove-en-US-menu-before.png) | [input](remove-en-US-input-after.png) → [menu](remove-en-US-menu-after.png) → [review](remove-en-US-review-after.png) → [cancel](remove-en-US-cancel-after.png) → [reload](remove-en-US-reload-after.png) |
| ja-JP | [input](remove-ja-JP-input-before.png) → [menu](remove-ja-JP-menu-before.png) | [input](remove-ja-JP-input-after.png) → [menu](remove-ja-JP-menu-after.png) → [review](remove-ja-JP-review-after.png) → [cancel](remove-ja-JP-cancel-after.png) → [reload](remove-ja-JP-reload-after.png) |

## 2. Change Group

Before `581859f`. Repeat the List selection. The baseline offered removal but no direct move. Choose Change Group, select Launch, review, cancel and repeat through confirmation. All three tickets moved directly to Launch after reload. A separate mixed-source check omitted a ticket already in Launch and left an archived child in Research.

| Locale | Before | After |
| --- | --- | --- |
| en-US | [input](change-en-US-input-before.png) → [menu](change-en-US-menu-before.png) | [input](change-en-US-input-after.png) → [menu](change-en-US-menu-after.png) → [picker](change-en-US-picker-after.png) → [review](change-en-US-review-after.png) → [cancel](change-en-US-cancel-after.png) → [reload](change-en-US-reload-after.png) |
| ja-JP | [input](change-ja-JP-input-before.png) → [menu](change-ja-JP-menu-before.png) | [input](change-ja-JP-input-after.png) → [menu](change-ja-JP-menu-after.png) → [picker](change-ja-JP-picker-after.png) → [review](change-ja-JP-review-after.png) → [cancel](change-ja-JP-cancel-after.png) → [reload](change-ja-JP-reload-after.png) |

Filter Group to Plan, select Plan and Plan notes, and review the move. Sketch was hidden but included. [Renaming Launch during review](change-stale-after.png) prevented every change. In a separate single-ticket Group journey, Playwright forwarded the PATCH and dropped the response. The [unknown result](change-lost-response-after.png) appeared once. The refreshed list and reads showed Plan and Sketch moved and Budget unchanged. No automatic retry occurred.

## 3. Row-end scope

Before `c21952c`. In No Group check Notes and hover over Draft's plus button, then choose Launch and confirm. In Research check Budget and use Plan's minus button. Before, the icons did not distinguish their scope from selection actions. After, the column heading and selection hint indicate row scope and the accessible name and title identify the row. Both versions changed only Draft or the Plan family. The unrelated row remained checked with unchanged membership. Native tooltips are outside the PNG, so the tests also compare the title and accessible name.

| Locale | Before | After |
| --- | --- | --- |
| en-US | [hover](row-add-en-US-hover-before.png) → [review](row-add-en-US-review-before.png) → [saved](row-add-en-US-saved-before.png) | [hover](row-add-en-US-hover-after.png) → [review](row-add-en-US-review-after.png) → [saved](row-add-en-US-saved-after.png) |
| ja-JP | [hover](row-add-ja-JP-hover-before.png) → [review](row-add-ja-JP-review-before.png) → [saved](row-add-ja-JP-saved-before.png) | [hover](row-add-ja-JP-hover-after.png) → [review](row-add-ja-JP-review-after.png) → [saved](row-add-ja-JP-saved-after.png) |

| Locale | Before | After |
| --- | --- | --- |
| en-US | [hover](row-remove-en-US-hover-before.png) → [review](row-remove-en-US-review-before.png) → [saved](row-remove-en-US-saved-before.png) | [hover](row-remove-en-US-hover-after.png) → [review](row-remove-en-US-review-after.png) → [saved](row-remove-en-US-saved-after.png) |
| ja-JP | [hover](row-remove-ja-JP-hover-before.png) → [review](row-remove-ja-JP-review-before.png) → [saved](row-remove-ja-JP-saved-before.png) | [hover](row-remove-ja-JP-hover-after.png) → [review](row-remove-ja-JP-review-after.png) → [saved](row-remove-ja-JP-saved-after.png) |

## 4. Flow ticket menu

Before `8e54fe3`. Create a Task on Budget and make Approve depend on Budget. Expand Tasks, focus Budget and press Shift+F10. The baseline showed no application menu. After, Escape restored title focus. Right-click the title and remove Budget from Research. Only Budget appeared in review. Its membership cleared, the expanded Task and blocker edge remained, and reopening showed Add. Enter still opened details. Synthetic contextmenu events on the Task, toggle, graph and SVG path produced no ticket menu.

| Locale | Before | After |
| --- | --- | --- |
| en-US | [input](flow-en-US-input-before.png) → [keyboard](flow-en-US-keyboard-before.png) | [input](flow-en-US-input-after.png) → [keyboard](flow-en-US-keyboard-after.png) → [review](flow-en-US-review-after.png) → [refreshed](flow-en-US-refreshed-after.png) |
| ja-JP | [input](flow-ja-JP-input-before.png) → [keyboard](flow-ja-JP-keyboard-before.png) | [input](flow-ja-JP-input-after.png) → [keyboard](flow-ja-JP-keyboard-after.png) → [review](flow-ja-JP-review-after.png) → [refreshed](flow-ja-JP-refreshed-after.png) |

## Scope and limitations

The observed desktop behavior met the checks above. Browser chrome, human usability, assistive technology output, mobile layouts and other engines were not assessed. Native browser menus are outside page captures. Independent review, tracker attachment and CI are outside this local run. No live tickets or external adapters were used.
