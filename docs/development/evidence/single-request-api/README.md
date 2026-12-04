# Group membership changed during Add existing

Captured on 2026-12-05 in Chromium at 1440 × 1000, light theme, English and Japanese. Both captures use Kanbalone 1.9.2 source based on `4feaee6` and isolated SQLite fixtures with identical starting data. The before capture is the unreleased single-request API candidate with the previous Group UI. The after capture adds the Group UI's membership check. Source diff SHA-256 values before including this evidence are `68f3cc738e5394960480763c48695a920c2919d38cd78fb4b2e9a8bccf1bcfb9` (before) and `77f79aecd60c91b3edda700ddc2482984aedfe08dafdb1695b9ca028371bea78` (after).

1. Open the Membership race board in Group mode and select Destination.
2. Open Add existing tickets and select the ungrouped Selected ticket.
3. Press Add. The browser test holds the preview request long enough for a separate API client to assign the ticket to Concurrent Group. It then forwards the preview to the real server and waits for the interface to settle.
4. Read the ticket and its activity through the API, and count membership PATCH requests from the browser.

The expected result is to preserve the concurrent assignment and ask the user to search again. In both locales the before candidate sent one browser PATCH and moved the ticket from Concurrent Group to Destination. Two membership history entries were stored. After the fix, both locales showed the stale-selection message and retained an enabled form. The browser sent zero membership PATCH requests. The API confirmed the ticket stayed in Concurrent Group and only the separate client's history entry was stored.

| Locale | Before | After |
| --- | --- | --- |
| English | [PNG](before-en-US.png) | [PNG](after-en-US.png) |
| Japanese | [PNG](before-ja-JP.png) | [PNG](after-ja-JP.png) |

| Image | SHA-256 |
| --- | --- |
| before-en-US.png | `599e9f369619551a5fe6929b28bc299b52cfd7f9c7cf5075f252a50c5b5318f2` |
| before-ja-JP.png | `7d6c115dfdd6603ebdbced9954e208497f650b72b185a7fe0d53bd0710a8de74` |
| after-en-US.png | `ce757554e264c536e3d25d4b029f33b223ae27ac97249259a427829c9dd36c06` |
| after-ja-JP.png | `3e8fd17e167e98a0f73f4378afd11b22853bd32e2d7b92852f087ba276233593` |

The request ordering is controlled to make the race reproducible. The screenshots show visible outcomes. API readback, request counts and activity verify the stored result. The [Group browser test](../../../../test/e2e/groups.spec.ts) reproduces the same race.
