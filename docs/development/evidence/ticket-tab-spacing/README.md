# Separate ticket tabs from the body frame

Baseline: `61224a5719f25be0a7c8d19336cd8d0317e7c0ed`. Captured in Chromium on 2026-12-04, 1440 × 1000, light theme, with matching synthetic fixtures in isolated databases. Original images and final source hashes are recorded in `manifest.json`.

Open the fixture ticket in Current ticket. Before the fix, the body frame touches the display-tab underline (measured gap: 0px). The candidate adds the existing 12px spacing token below the display tabs. This space stays outside the content scroller, separating its contents from the tabs while scrolling. The Changes since last view panel uses the same outer spacing. Its existing inner padding is retained.

| State | Before | After |
| --- | --- | --- |
| Japanese, current | [Image](before-ja-current.png) | [Image](after-ja-current.png) |
| Japanese, changes | [Image](before-ja-changes.png) | [Image](after-ja-changes.png) |
| English, current | [Image](before-en-current.png) | [Image](after-en-current.png) |

The Changes pair is produced by viewing the ticket, updating priority through the fixture API, then reloading and waiting for the comparison and current header to finish loading. Current captures and API readback confirm that merely viewing a ticket does not change stored ticket data. In full edit mode the hidden tab bar has no layout box, so its margin adds no extra space. `verification.json` records these checks and zero browser errors.

This is a localized spacing change; no persistence or interaction logic changed. Existing automated checks supplement the desktop visual comparison. These captures are not a mobile usability study or a measurement of human task performance. No existing user data was used.
