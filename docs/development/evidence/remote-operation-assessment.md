# Remote import and refresh assessment

Runtime assessed: `fb1a779a2b03493d9c44c62a7aff8103785ea523`. This pass changes tests and evidence only. All provider calls use mocks and all writes use disposable SQLite fixtures.

This is the earlier assessment snapshot. The [recovery follow-up](remote-recovery-assessment.md) subsequently evaluates its seven pending cells as six verified and one finding; use that report and the inventory for current status.

## Twelve-cell decision

| Operation | resourceModel | httpRetry | dataIntegrity | consumersRecovery |
| --- | --- | --- | --- | --- |
| Import preview | verified | verified | pending | verified |
| Import apply | verified | pending | pending | pending |
| Remote refresh | verified | pending | pending | pending |

Five cells become verified; seven remain pending with concrete gaps. The full inventory moves from **42 verified / 31 not-applicable / 663 pending** to **47 / 31 / 658** across 92 operations. Captured sourceRevision and testEvidence counts are historical and unchanged. This is not a completed whole-API audit or seven proven defects.

## Resource and retry contracts

Reviewed `src/routes/board-remote-import-routes.ts`, `src/routes/tickets.ts`, `src/db-modules/remote-workflows.ts`, `remote-tracking.ts`, the OpenAPI operations and the API guide. Preview returns a transient provider/duplicate projection. It neither creates a local resource nor issues a reservation token; apply fetches and checks identity again. Import creates a tracked ticket whose local body and remote snapshot are separate. Refresh updates the title and snapshot of that existing ticket while retaining its local body. No generic remote CRUD symmetry is implied.

`app-remote-import-api.test.ts` checks preview fields, import, duplicate refusal and existing-ticket IDs/references. `app-remote-canonical-identity.test.ts` checks canonical aliases, separate-app competing imports and rollback of final readback. `app-remote-ticket-api.test.ts` checks detail/summary representations, refresh, local body retention and identity drift.

The new repeated-preview test in `app-remote-import-errors.test.ts` compares every local table including sqlite_sequence before and after two previews with backlink requested. Neither preview writes or sends. After a successful import and app/database reopen, preview finds the same ticket without changing stored rows or sending again. A read-only route still has consistency obligations: concurrent candidate insertion/relink during alias reads remains pending rather than being labeled not applicable.

The new gated test in `app-remote-refresh-errors.test.ts` starts refreshes through two apps sharing SQLite and holds both provider reads before either can commit. It releases one lookup, observes 200 and captures every stored row and sequence, then releases the other lookup. The existing error-only 409 leaves that snapshot unchanged; exactly one refresh history entry persists. A later successful refresh of the same snapshot advances link generation and adds a second entry. Both app connections are closed and a new app reads the preserved title/body and identical stored rows. The fixture's separate database inspection connection stays open; this is an app-reopen check, not a process crash experiment.

Refresh is therefore a repeated observation command, not an idempotency-key operation or a guaranteed no-op for the same snapshot. It makes no remote writes. The existing rollback tests cover four storage points and stale-link replacement; this pass adds actual refresh-versus-refresh overlap.

## Consumer evidence and recovery limits

Reviewed `public/app-editor-remote-import.js` and `public/app-ticket-detail.js`. Existing Chromium `remote-preview-feedback.spec.ts` checks Japanese/English delayed results, input replacement, close/reopen invalidation and retry after failure. The source's duplicate guard disables import; `ticket-editor-remote-import.spec.ts` verifies existing-ticket link navigation and retention of the new-ticket draft. Its disabled-button assertion can also observe the pending preview state, so it is not independently treated as proof of duplicate-state disabling. Those browser responses are mocked; real-route identity/read-only assertions above are separate evidence. These establish preview consumer recovery, not recovery from a prior ambiguous apply.

Import apply commits locally before the optional backlink and its history. Existing [import error evidence](remote-import-errors.md) tests accepted/failed sends followed by local history failure, reopen, preview and repeat refusal with no additional send. A failed provider call can still have a remote effect. The browser displays an apply error but does not automatically re-preview. Refresh likewise displays a failure toast without automatically reading back a possibly committed observation. Existing successful browser refresh evidence does not cover this failure path.

## Remaining work and next cut

| Pending cell | Specific missing assessment or experiment |
| --- | --- |
| Preview dataIntegrity | Gate asynchronous alias verification against local candidate insertion/relink and compare the returned candidate-generation decision. Provider observations are not a transaction with SQLite. |
| Apply httpRetry | Lose the response after commit, inspect the existing ticket through preview, then verify a deliberate repeat cannot create another ticket or send another backlink. |
| Apply dataIntegrity | Assess target board/lane mutation during provider lookup and the provider-read/local-commit boundary; reuse existing canonical-identity overlap and rollback evidence. |
| Apply consumersRecovery | Exercise the actual browser's manual recovery after the committed response is lost, including duplicate navigation and the send count. |
| Refresh httpRetry | Exercise an ambiguous committed response and readback before deciding whether another observation is wanted. Repeating success intentionally adds history. |
| Refresh dataIntegrity | Gate provider lookup against ticket deletion/move; test post-commit response interruption separately from transactional rollback. |
| Refresh consumersRecovery | Exercise manual detail/board reload after response loss; determine whether the current toast-only behavior gives sufficient recovery information. |

The next bounded cut is apply's post-commit response-loss scenario through the browser with an isolated mock provider, persisted ticket/history checks, and backlink send counting. Then apply the same response-loss approach to refresh before addressing lookup-versus-delete/move. Register a finding only when expected and observed behavior establish an actionable defect; do not turn a pending experiment into a defect report.

A subsequent gated probe established stale-board history and deletion-status defects, addressed in the [refresh lifecycle follow-up](remote-refresh-lifecycle.md). It supersedes the lookup-versus-move/delete gap above; response-loss and consumer recovery remain pending. The table records this assessment's original cut, not a claim that later evidence is absent.

## Verification

Run `pnpm test` (418 tests after these additions), the repository full check and the two preview/import Chromium files. Preserve all operation keys, testEvidence and previous nonpending statuses; only these twelve assessment cells and their three assessmentRevision fields change. Independent review is required before merge. There is no runtime/UI/schema change or new UI ticket to close.
