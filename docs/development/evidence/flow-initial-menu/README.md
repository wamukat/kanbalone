# First keyboard menu in Flow

Open the intended ticket's actions with one Shift+F10 while the first Flow view is refreshing. The menu must use the latest accepted board data.

| Product revision | Focus Draft during refresh | After one Shift+F10 and redraw |
| --- | --- | --- |
| Before, `b62b35f79475328d08e801718c9f134b1689fb1e` | [Focused title](title-before.png) | [No menu](first-gesture-before.png) |
| After, Git tree `public bfbe5b5b77724d79549dfb0505f158c78f23390e` | [Focused title](title-after.png) | [Draft menu with Edit focused](first-gesture-after.png) |

## Reproduction and result

1. On a fresh SQLite board, create Draft, Review, Schedule and Publish as independent medium-priority tickets, alternating between Inbox and Ready. Visit List and Group. Navigate directly to the board's Flow URL.
2. Let the first snapshot render. The event stream opens and triggers a second read to catch changes made during subscription. Hold that read, focus Draft and press Shift+F10 once. Release the read. The baseline Chromium trace placed the keystroke inside the second ticket read. The title was visible while navigation was unready, so the menu request was discarded. After the fix, the fresh graph has one menu for Draft.
3. Press Down four times, Right and End to [choose the highest priority](choice-after.png). Press Enter to [save](saved-after.png). Fresh API reads showed priority 4 for Draft and 2 for the other three.

Holding the event subscription instead exposed a second timing window. On the baseline an already open menu closed on redraw. With the fix an unchanged menu retains keyboard position. Updating Draft to high priority before releasing the subscription made the rebuilt menu show High as current. Escape, moving focus, leaving Flow or deleting the ticket prevented a pending menu from opening.

## Environment and limits

Captured 2026-12-28 UTC with Kanbalone 1.15.0, Node 26.13.1, Playwright 1.65.1 and Debian Chromium 156.0.8078.79, headless, en-US, light, 1440 × 900. Run `pnpm exec playwright test flow-initial-menu --project=chromium`. Cloud used an external configuration selecting system Chromium. The “during refresh” case produced these unedited PNGs. Playwright delayed real requests without changing the returned data. A separate direct navigation case ran without interception. The captures do not measure typical network latency, other engines or assistive technology behavior.
