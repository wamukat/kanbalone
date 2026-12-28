# Flow keyboard menu during the first refresh

Keep the action beside its ticket when another card moves it. Respect a wheel gesture that dismisses a pending request even if focus stays on the title.

| Case | Before input or redraw | Before result | After input or redraw | After result |
| --- | --- | --- | --- | --- |
| English | [Urgent focused](anchor-open-before.png) | [Menu covers Draft](anchor-shift-before.png) | [Urgent focused](anchor-open-after.png) | [Menu follows Draft](anchor-shift-after.png) |
| Japanese | [緊急 focused](anchor-open-ja-before.png) | [Menu covers Draft](anchor-shift-ja-before.png) | [緊急 focused](anchor-open-ja-after.png) | [Menu follows Draft](anchor-shift-ja-after.png) |
| Wheel | [Scrolled while refreshing](wheel-pending-before.png) | [Unexpected menu](wheel-redraw-before.png) | [Scrolled while refreshing](wheel-pending-after.png) | [Draft remains focused](wheel-redraw-after.png) |

## Steps and checks

1. Start each case with an isolated SQLite Planning board. Create independent medium-priority Draft, Review, Schedule and Publish tickets alternating between Inbox and Ready.
2. For placement, hold the event subscription on direct Flow entry. Press Shift+F10 on Draft, Down four times, Right and End. Create Approve in Ready using the API and release the subscription. The new card shifts Draft down. Originally the menu stayed at y=345.17 while Draft's bottom moved to 389.56 CSS pixels. The refreshed menu now starts at the new bottom and the submenu aligns with Change priority at the parent panel's right edge. The same Urgent button retains focus. Press Enter. Focus returns to Draft and fresh API reads show Draft at 4 and Approve at 2.
3. For cancellation, visit List and Group, add 18 Inbox notes for vertical overflow, then enter Flow. Hold the second ticket read, focus Draft and press Shift+F10. With the pointer over the title, wheel down 80 pixels. Confirm positive scroll and unchanged title focus before releasing the read. Previously Edit took focus on redraw. Now no menu appears and a fresh Shift+F10 focuses Edit. No action is submitted.

Accept both changes for independent review. Existing controls and item order are unchanged. A changed action context still rebuilds the menu from fresh data and starts at Edit.

## Capture details

Original PNGs from 2026-12-28 UTC, Kanbalone 1.15.0, baseline `b3d5f731b00a03e5e07eccc70fd5045bb621a8fb`, updated Git tree `public b4de05b93b55c96d3c66038403ba47e7405f4dda`. Node 26.13.1, Playwright 1.65.1, system Chromium 156.0.8078.79 headless, light, 1440 × 900, en-US and ja-JP for placement, en-US for wheel.

Run `pnpm exec playwright test flow-initial-menu --project=chromium -g 'submenu anchored|wheel'`. Cloud selected system Chromium via an external config. Set `FLOW_MENU_EVIDENCE` to a fresh suffix to capture frames. The Japanese run used an isolated copy of the placement test with ja-JP and localized menu and toast assertions. Only request timing was controlled. Other engines, assistive technology, human usability and live tracker attachment remain unverified.
