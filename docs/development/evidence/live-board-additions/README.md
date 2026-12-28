# Live sidebar additions

Keep editing in Studio while another client creates Orchard. Success means Orchard appears once in server order without a reload, and the user can continue typing at the same caret on the same filtered board.

Captured 2026-12-28 UTC on Debian 13 with Kanbalone 1.15.0, Node 26.13.1, Playwright 1.65.1 and headed system Chromium 156.0.8078.79 on Xorg. Both runs used a 1280 × 720 English desktop viewport, light theme, a fresh browser context and an isolated loopback test server with temporary SQLite data.

- Baseline commit `468c5896281b452a0ea718a395a290b24452f03e`
- Candidate `public/` Git tree `05ba005d63fe52d80129d4de2c248efcb46f8f3e` (check with `git rev-parse HEAD:public` on the candidate)

## Action sequence

1. Create Studio with Ready and Review lanes and one synthetic ticket, “Check sample layout”, in Ready. Open Studio in List view, search for `sample`, click the sidebar add button and type `My draft` without submitting. [Input frame](input.png)
2. Leave the browser open. From a separate HTTP client send `POST /api/boards` with `{"name":"Orchard","laneNames":["Ready"]}`. Both runs returned 201 with ID 2. A separate SSE reader on `/api/custom-views/events` observed `{"event":"board_updated","boardId":2}`. In both runs a fresh `GET /api/boards` returned Studio then Orchard.
3. Check the URL, buttons, input value and focus before reloading. Reload only after capturing the result. Both runs then showed both boards in stored order.

### Before

The browser subscribed only to `/api/boards/1/events`. The server sent `board_created` to ID 2. Only Activity and Inbox consumed global updates, and neither refreshed the sidebar. After 1.5 seconds the sidebar still listed only Studio. The original input and before frames are byte-identical.

![Before the fix, Studio alone above the focused draft](before.png)

### After

The browser also opened one shared global stream. Orchard appeared once 219 ms from starting the POST to observing the visible button, including the HTTP response and SSE observation. The capture followed a further 1.5 seconds later. The draft moved down one row to make room. Focus, text, Studio selection, List route, search and ticket remained intact.

![After the fix, Orchard follows Studio and the draft remains focused](after.png)

## Verification and limits

The desktop result meets the task. The focused browser tests also exercise caret position, first-board ticket saving and readback, a shared Activity subscription, startup and reconnect gaps, failed reads and local create/reorder races. The tests inject HTTP 503 responses, delay real responses and disconnect the browser. The captures use ordinary successful requests. The API test reads real SSE and checks persisted order after a reorder and addition.

```sh
node --import tsx --test test/app-{board-api,board-update-targets,custom-view-api}.test.ts
pnpm exec playwright test test/e2e/{board,board-name-edit,activity-feed,inbox,live-board-additions}.spec.ts --workers 2
```

All 14 API tests and 38 Chromium scenarios passed, including four new browser regressions. The five existing board scenarios also passed on the baseline. The browser runner used a configuration override for installed Chromium.

The timing is one local observation. This evaluation covers additions on desktop Chromium. It does not establish remote network latency, mobile or cross-browser behavior, or general live synchronization of renames, removals and reorders. Independent review, tracker attachment and CI remain separate.
