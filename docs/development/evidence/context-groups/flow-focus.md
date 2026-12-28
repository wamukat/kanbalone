# Flow keyboard focus after archive

Captured 2026-12-28 UTC on the [Planning fixture](README.md) with Kanbalone 1.14.1, Playwright 1.65.1, Debian Chromium 156.0.8078.79 headless and Node 26.13.1. Both runs used en-US, light mode, 1440 × 900 and fresh SQLite databases.

| Revision | Shift+F10 → End | Enter → refreshed graph |
| --- | --- | --- |
| Before, `c7210eebde8c775e5ae7cea0853b0d6a2d19c5f0` | [Archive focused](flow-focus-menu-before.png) | [Focus lost](flow-focus-result-before.png) |
| After, `public/app-board-list.js` Git blob `ea6fecba73bdeeec0425ef81f84afa690d167093` | [Archive focused](flow-focus-menu-after.png) | [Show unfinished only focused](flow-focus-result-after.png) |

Open Flow, focus Budget, press Shift+F10, then End and Enter to archive. The test pauses the next ticket snapshot until the board is busy, then releases the real response. Budget disappeared and a fresh ticket read returned `isArchived: true` in both runs. Before the fix, `document.activeElement` was the body. Afterward it was the visible checkbox `#flow-unfinished`. Reloading confirmed Budget remained absent while Sketch was visible.

In a second run, focus moved to the Flow view switcher during the pause. It retained focus through refresh on both revisions. These checks cover keyboard archive on desktop Chromium. They do not measure screen reader announcements or a lane move.

Run `pnpm exec playwright test context-groups -g "Flow archive focus" --project=chromium`. The Cloud run selected system Chromium through an external Playwright config. Only the snapshot timing was controlled. The screenshots are unedited.
