# Live sidebar additions

Keep editing in Studio while another client creates Orchard. Success means Orchard appears once in server order without a reload, and the user can continue typing at the same caret on the same filtered board.

Captured 2026-12-28 UTC on Debian 13 with Kanbalone 1.15.0, Node 26.13.1, Playwright 1.65.1 and headed system Chromium 156.0.8078.79 on Xorg. Both runs used a 1280 × 720 English desktop viewport, light theme, a fresh browser context and an isolated loopback test server with temporary SQLite data.

- Baseline commit `468c5896281b452a0ea718a395a290b24452f03e`
- First fix `27a45c8460a7a7d44e2d61ef939d9556aa91a226`. The [three-tab follow-up](#three-tab-follow-up) below supersedes its connection strategy.

## Action sequence

1. Create Studio with Ready and Review lanes and one synthetic ticket, “Check sample layout”, in Ready. Open Studio in List view, search for `sample`, click the sidebar add button and type `My draft` without submitting. [Input frame](input.png)
2. Leave the browser open. From a separate HTTP client send `POST /api/boards` with `{"name":"Orchard","laneNames":["Ready"]}`. Both runs returned 201 with ID 2. A separate SSE reader on `/api/custom-views/events` observed `{"event":"board_updated","boardId":2}`. In both runs a fresh `GET /api/boards` returned Studio then Orchard.
3. Check the URL, buttons, input value and focus before reloading. Reload only after capturing the result. Both runs then showed both boards in stored order.

### Before

The browser subscribed only to `/api/boards/1/events`. The server sent `board_created` to ID 2. Only Activity and Inbox consumed global updates, and neither refreshed the sidebar. After 1.5 seconds the sidebar still listed only Studio. The original input and before frames are byte-identical.

![Before the fix, Studio alone above the focused draft](before.png)

### After the first fix

The browser also opened one shared global stream. Orchard appeared once 219 ms from starting the POST to observing the visible button, including the HTTP response and SSE observation. The capture followed a further 1.5 seconds later. The draft moved down one row to make room. Focus, text, Studio selection, List route, search and ticket remained intact.

![After the fix, Orchard follows Studio and the draft remains focused](after.png)

## Verification and limits

The single-tab checks passed. The focused browser tests also exercise caret position, first-board ticket saving and readback, a shared Activity subscription, startup and reconnect gaps, failed reads and local create/reorder races. The tests inject HTTP 503 responses, delay real responses and disconnect the browser. The captures use ordinary successful requests. The API test reads real SSE and checks persisted order after a reorder and addition.

```sh
node --import tsx --test test/app-{board-api,board-update-targets,custom-view-api}.test.ts
pnpm exec playwright test test/e2e/{board,board-name-edit,activity-feed,inbox,live-board-additions}.spec.ts --workers 2
```

All 14 API tests and 38 Chromium scenarios passed, including four new browser regressions. The five existing board scenarios also passed on the baseline. The browser runner used a configuration override for installed Chromium.

The timing is one local observation. This evaluation covers additions on desktop Chromium. It does not establish remote network latency, mobile or cross-browser behavior, or general live synchronization of renames, removals and reorders. Independent review, tracker attachment and CI remain separate.

## Three-tab follow-up

On 2026-12-28 UTC, repeat the desktop check above with three tabs in one Chromium context on the same HTTP/1.1 origin. The revised Git trees are `e23d9f360c17669ff31a6b6e0f5a0824d11874e6` for `public/` and `ada80301d4ad255cddac1671caf58ab8a81b8b86` for `src/`.

### Connection and action check

Open Studio in Kanban in all three tabs. Wait for each SSE response. Observe socket ports on the test server and messages in Chromium with no request interception. POST Orchard from a separate client, confirm the ordered list by GET, then issue an uncached `/api/meta` fetch in each tab and switch the third tab to List. Keep all tabs open for the observation.

| Revision | Active SSE connections | Sidebar after POST | Browser fetches and List action |
| --- | ---: | --- | --- |
| Original main `468c589` | 3 | All stale | 4–5 ms, List loaded |
| First fix `27a45c8` | 6 | All received the event but stayed stale | All pending at 6.4 s after POST. List URL changed but its reads were queued. |
| Revised | 3 | All showed Studio then Orchard once by the 1.38 s check | 3–5 ms, List loaded |

On the first fix, closing one tab freed two connections. The other tabs' queued requests immediately reached the server and the sidebars caught up. On the revision, all three list requests reached the server within 109 ms of starting the POST. The opted-in board stream carries `board_created` alongside its normal events. Only empty workspaces, Activity and Inbox need the global stream. This check covers three tabs and does not remove the browser's per-origin limit.

### Draft and focus check

For the frames below, open the filtered Studio List first and two Studio Kanban tabs on the same origin. Return to List, [type the draft](tabs-input.png), then POST Orchard externally. Capture the foreground tab 1.5 seconds later. Both runs returned 201 and a separate GET showed Studio then Orchard. The first fix used its original browser assets against the default board endpoint. The revised client opted in. The draft remained focused in both runs.

**Before** · All three tabs still showed only Studio.

![First fix with three tabs, Studio alone above My draft](tabs-before.png)

**After** · All three tabs showed Orchard exactly once below Studio.

![Revised three-tab result with Orchard and the focused draft](tabs-after.png)

### Regression checks

The three-tab browser test counted one initial board detail request per tab. The original ticket card stayed mounted after creation. API coverage compared default and opted-in streams through a subsequent ticket write and deletion. Only the opted-in stream received the addition, and neither received the other board's ticket write.

Two headless Chromium comparisons used the original and revised browser assets with the revised server.

- Inject a single HTTP 503 on the initial Studio detail GET. Click Studio to retry, wait for the title, then POST Orchard externally. After 1.5 seconds the original sidebar still showed only Studio. The revision showed both boards. A separate 503 on subscription recovered without a second detail GET.
- Open Activity and POST Garden. Both clients displayed Garden. Only the revision retained `Activity — Kanbalone` as the document title. Returning to Studio closed the global connection.

All seven focused Chromium scenarios and 18 API tests passed using the installed Chromium override and these test selections.

```sh
pnpm exec playwright test test/e2e/live-board-additions.spec.ts --workers 1
node --import tsx --test --test-concurrency=1 test/{api-board-contract,app-board-update-targets,app-board-api,app-ticket-event-failures,app-custom-view-api}.test.ts
```
