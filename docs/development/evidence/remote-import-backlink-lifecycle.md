# Backlink history after a ticket moves or is deleted

The [recovery assessment](remote-recovery-assessment.md) independently reproduced this defect at runtime `8badbedbafdcda66e3ff9ecc7baad79d2ee061ca`, unchanged in follow-up base `7c7b0ca058fd07cd1b15ab1a3498511345272968`: hold the mock backlink call after local import commits, move the visible ticket through the API, then release the call. Current GET shows the destination board, but the later backlink activity was saved on the original board. The creation-time import activity correctly belonged to the original board.

Backlink outcome history now reads the current ticket row and inserts its activity in one immediate transaction, returning the board where the activity was saved. The route notifies that board as well as the original import board, deduplicating them when unchanged. The local lookup and history fault stay outside the provider-call catch, so storage failure never fabricates a provider failure or repeats a send.

The 201 response intentionally retains the existing creation-time ticket snapshot. It is not a promise that no other operation changed the ticket before delivery; clients use the returned ID to GET current state. This preserves existing response behavior while correcting the later activity's attribution. Previously recorded history is unchanged.

## Gated evidence

`test/app-remote-import-errors.test.ts` holds accepted and failed mock provider outcomes after one attempted send. The already-created ticket is visible through the real board-ticket route; the test then uses the real move or delete route before releasing the outcome.

| Case | Result |
| --- | --- |
| Move, accepted call | 201 creation snapshot on the original board; current ticket on the destination; one import activity on the original board and one posted-backlink activity on the destination. |
| Move, failed call | The same board attribution, with one failed-backlink activity. No second attempt. The provider's remote effect remains unknown. |
| Delete, accepted or failed call | Generic post-commit 500; every row and sequence matches the state after deletion, no ticket is restored, and no backlink history is invented. Send count stays one. |

All four cases reopen the app/database and compare stored rows. After a move, preview identifies the same ticket and a repeated import returns 409 without changing storage or send count. After deletion, the test does not issue a new import: deleting the identity link means a later intentional import is a new operation, not a guaranteed deduplicated replay.

For the accepted-move case, a real destination-board SSE subscription starts after the move completed and before the backlink outcome is released. It observes the destination update, so the move's earlier event cannot satisfy the check. The existing SSE fault test retains the one-notification contract on an unchanged board and the lack of notifications for rolled-back or duplicate imports. Failed-move notification uses the same source path but is not independently streamed in this matrix.

Existing import/link/history/readback rollback, candidate-generation, alias, and browser response-loss tests remain applicable. The fixture uses no real provider or user data. Accepted call history is not proof of a specific remote comment; a failed call can still have a remote effect. Neither a lost response nor post-commit 500 proves rollback.

## Disposition and verification

This resolves the stale-board backlink-history finding and permits the import dataIntegrity cell to become verified for the documented contract and tested boundaries. Global totals return to **54 verified / 31 not-applicable / 651 pending**, with no remaining finding-status cell. This is not completion of the whole audit.

Run the full repository check, the import error/identity tests and the Chromium committed-import response-loss test. The new matrix brings the unit/API suite to 434 tests. Require independent review and passing required CI before merge. No request-shape change, UI change, schema migration or historical-data rewrite is introduced.
