# Live ticket pagination evidence

Captured December 5, 2026. The baseline was commit `9f21f78`. The final source diff (`git diff 9f21f78 -- src public`) has SHA-256 `92a4d1004f0125e4e45be8855b2413a8f692059057d6e5c8a15a4e91c097f6f9`. All captures used Chromium at 1440 × 1000 with Japanese UI and the light theme. Each isolated database contained the same 202 synthetic tickets, with 201 in the first lane and one in the second lane.

## List continuation

1. Open the board in Kanban and wait for the initial load.
2. Arm a test-server request hook, then switch to List. Immediately before each ticket-list request carrying a cursor, the hook updates the second lane's ticket body in the fixture database. The write runs the normal SQLite revision trigger. It omits the SSE event to isolate the continuation request from the application's independent refresh.
3. Check that the first page and continuation both return 200, List displays all 202 tickets, and the concurrent edit is stored.

The baseline returned 200 for each of three first-page attempts and 409 for each continuation. List stayed empty and displayed the error. The candidate made one first-page request and one continuation request, both of which returned 200. List displayed 202 tickets. The baseline database held the third concurrent edit and the candidate database held the first, corresponding to the number of continuation requests. These images were captured before the final Kanban and Custom View refinements. The List path used in this capture kept the same continuation behavior.

Separate HTTP checks verified that continuation after an edit in an excluded lane returned 200, changing the cursor's query returned 400, and a stale `If-Match` write returned 412 with the first saved edit preserved. The candidate's English List also showed 202 tickets.

| Baseline | Candidate |
| --- | --- |
| [Before](before.png) | [After](after.png) |

## Custom View page label

Open the same view and advance to page two, then scroll to the paging controls. The baseline label derives global row offsets from the page number. The candidate reports page two with 50 displayed rows. The current total of 202 appears in the view header. This comparison uses stable data to illustrate the label. The Playwright regression separately verifies the behavior after deleting rows before the cursor and after the final page becomes empty.

The Custom View images predate the final request-ordering fix. The label stayed the same. Playwright also holds the sidebar response across a Next action and holds the metadata response across a Previous action. Both cases verify that keyboard navigation lands on the selected page and that the delayed reconciliation preserves focus.

| Baseline | Candidate |
| --- | --- |
| [Before](custom-view-before.png) | [After](custom-view-after.png) |
