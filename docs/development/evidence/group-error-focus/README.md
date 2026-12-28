# Recovering from a Group row removal error

The user needs to see the server error and continue from the same remove button when the ticket remains in the Group.

| Revision | Confirm the family | After refresh |
| --- | --- | --- |
| Before, `cc654ca6036e73a86fe7697fb76b222d70640c89` | [Before confirmation](confirm-before.png) | [Warning only](result-before.png) |
| After, `public/app-group-board.js` blob `5b0133963d74ec8ed12dc91ff9a6997858cc7ed3` | [After confirmation](confirm-after.png) | [Server error and warning](result-after.png) |

1. Open Delivery on the synthetic Triage board. Press Enter on the remove button for Prepare release. Review the parent and Review notes child.
2. Confirm with Enter. Playwright supplies HTTP 500 with `{"error":"Save failed"}` for the membership PATCH. The refresh reads from the real isolated SQLite fixture.
3. Before the fix, the inline alert stayed empty. Afterward it shows “Save failed”, the uncertainty warning remains visible and the original remove button has focus. Reload and ticket reads confirmed both memberships and the parent link survived. Check schedule remained untouched.

The unchanged “Group filters receive SSE” test reproduced the empty alert at line 183 with virtual rows and passed after the fix. A separate test forwarded the PATCH, then dropped its response. The refreshed view and stored records showed both tickets removed from Delivery with the parent link intact. No inline failure appeared. Both paths sent one PATCH.

Captured 2026-12-28 UTC on Kanbalone 1.15.0, Node 26.13.1, Playwright 1.65.1 and Debian Chromium 156.0.8078.79, headless, en-US, light, 1280 × 720. Run `pnpm exec playwright test group-card-actions group-ticket-window --project=chromium`. Cloud used an external config selecting system Chromium. The unedited screenshots use the three-ticket case so the footer alert fits on screen. The failure injection simulates transport outcomes. Other engines and screen readers were not evaluated.
