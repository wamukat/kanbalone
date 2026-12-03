# Remote response recovery and remaining storage boundaries

Assessment source: `8badbedbafdcda66e3ff9ecc7baad79d2ee061ca`. This pass adds tests and evidence without runtime, schema or UI changes. It follows the [twelve-cell assessment](remote-operation-assessment.md) and the [refresh lifecycle fix](remote-refresh-lifecycle.md).

This is the assessment snapshot that discovered the backlink-history finding. The subsequent [backlink lifecycle fix](remote-import-backlink-lifecycle.md) resolves it; use that evidence and the inventory for current status.

## Decisions

Six remaining cells in that twelve-cell cut become verified: preview dataIntegrity; apply httpRetry and consumersRecovery; and refresh httpRetry, dataIntegrity and consumersRecovery. Apply dataIntegrity becomes a finding after an independent reproduction described below. Together with the preceding five decisions, each targeted cell has an assessment, but the finding remains unresolved. Global totals become **53 verified / 31 not-applicable / 1 finding / 651 pending**, out of 736 cells for 92 operations. Existing nonpending decisions, operation keys and captured testEvidence/sourceRevision are preserved.

Verified means the explicit contracts and representative failure scenarios below have been assessed. It does not mean an external provider and SQLite form a distributed transaction, that arbitrary transport timing has been tested, or that missing evidence proves no remote effect. The remaining four axes for these operations are still pending.

## Gated local changes

| Scenario | Expected and observed result |
| --- | --- |
| Preview waits for legacy alias verification; another write relinks that candidate | 409 `REMOTE_ISSUE_IDENTITY_CHANGED`; every local row and sequence remains equal to the state after the other write. Provider requests are reads only. |
| The same wait; another write inserts a matching candidate | The same 409 and no preview writes. The result does not silently select the new candidate. |
| Apply waits for its provider fetch; its board is deleted | 400, no import/backlink, and all post-deletion rows/sequences are unchanged across reopen. |
| Apply waits for its provider fetch; its empty destination lane is deleted | The same refusal/preservation result; existing unrelated fixture content remains. |

These are `app-remote-canonical-identity.test.ts` and `app-remote-import-errors.test.ts`. Gates wait for the actual lookup entry before changing data and explicitly release the pending operation. An early response fails the test. There is no lane-move API; out-of-band SQL reassignment is not a supported caller operation.

Reviewed `inspectRemoteImport`, its candidate-generation recheck, the immediate import transaction and `createTicket`'s lane/board ownership check. Preview remains advisory: a provider or local state can change after it returns, and apply independently fetches/rechecks. These checks do not turn preview into a reservation.

## Committed responses lost at the browser boundary

`test/e2e/remote-response-recovery.spec.ts` uses the real local HTTP routes, disposable SQLite, an actual Chromium browser and a mock provider. Playwright forwards the request to the server, receives the committed success, and aborts delivery to the page. Thus the caller loses a successful response after local completion. It is not a server crash or an interruption before commit.

For import, the server commits one ticket, import history and one accepted backlink attempt before the browser sees an error. A fresh DB connection reads that state. The user deliberately submits again; the server returns 409, the send count stays one, and the stored ticket/history are unchanged. Re-preview displays the existing-ticket link and disables import after that link appears. Opening it shows the saved ticket; cancelling preserves the original new-ticket draft.

For refresh, the server commits its snapshot/history before the browser receives an error toast. A fresh DB connection verifies the new title, retained local notes and one refresh entry. Manual reload displays that saved title without another provider read or history entry. A deliberate later refresh adds a second observation and entry, with no remote comment sends.

These exercise existing manual recovery. The UI does not automatically reconcile a failed apply or refresh; the guides and consumer API reference instruct callers to read current state before deciding to retry. The preview's separate stale-result/duplicate-navigation evidence remains in the earlier assessment.

## Combined contract and limits

Apply is a POST command returning 201 and the created ticket body/ID; a Location header is not promised by its current schema. A duplicate identity returns 409, not a replayed original response. The transaction protects local ticket/link/history/readback and checks destination validity. Existing alias-race and rollback tests supply those other boundaries; the new tests do not duplicate them.

The optional backlink is attempted after local commit. Existing [backlink-history faults](remote-import-errors.md) show that accepted or failed calls can be followed by a local 500 while the ticket remains. A failed provider call may have a remote effect. Re-preview and duplicate refusal prevent a second automatic backlink for that existing import; they do not identify an accepted remote comment or promise exactly-once delivery.

Refresh is another observation, not an idempotency-key operation. Its existing overlap, rollback, move/deletion/link-change, local-body preservation and app-reopen checks are combined with the new lost-response readback. Current-state 404/409 checks precede obsolete provider outcomes. Neither 500 nor a missing response proves rollback.

These scenarios use isolated fixtures and mocks; real provider outages, process crashes and every timing permutation are outside these results. The refresh lifecycle defect found during the preceding audit has its separate fix and evidence. The independent review found a different import boundary defect below.

## Finding: backlink history after a concurrent move

At the assessment revision, the independent reviewer held the mock provider's postComment after local import committed, fetched the created ticket through the real board-ticket route, then moved it through the real move route from synthetic board 1 to board 2. Releasing the accepted provider call returned 201 with the creation-time board 1; current GET showed board 2. Activity contained remote_backlink_posted on board 1 even though that activity was saved after the move. The remote_imported entry correctly retained board 1 because import preceded movement.

This confirms incorrect board attribution for the later backlink activity. Priority: medium; the destination can miss that activity while the old board receives it. The finding is registered for a separate implementation follow-up; apply dataIntegrity remains a finding until corrected and independently verified. The 201 creation snapshot is a separate contract decision, not automatically a defect. The route also publishes to its initial board; that notification target was inspected statically, not measured by SSE in this reproduction. No data loss or second remote send was asserted by this probe.

Follow-up acceptance: resolve the ticket's current board when saving accepted/failed backlink history; assess move/deletion during the provider wait, notification recipients and creation-response semantics; preserve the single-attempt policy and post-commit ambiguity guidance; add gated regression evidence and update affected specifications before independent review and required CI.

## Verification and next cut

Run the full repository check (429 unit/API tests after these additions) and the two new Chromium tests. Mechanically check that only the seven listed pending statuses change (six verified, one finding), that earlier judgments and captured execution counts are unchanged, and that the totals equal the inventory. Independent review is required before merge.

First address the backlink-history finding. Then assess the same three operations on inputOutput, collections, boundaries and specialOperations: twelve pending cells. Compare runtime schemas/serializers against OpenAPI, collection applicability, Origin/provider credential/URL boundaries, and provider error/timeout handling using existing evidence first. The whole audit and its parent remain open while any in-scope cells or unresolved findings remain.
