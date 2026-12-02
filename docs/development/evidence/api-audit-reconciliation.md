# API evidence reconciliation

Assessment source: `a77d624199a86e49bceb1b223deb39d7e45f4ecf`. This pass reconciles existing tests, implementation and evidence; it adds no runtime behavior or new fault experiments. Historical failure baselines in linked evidence are not the assessment revision.

The inventory's captured `sourceRevision` and every `testEvidence` count remain unchanged. The 19 reviewed operations receive this `assessmentRevision`; unchanged cells retain their earlier decisions. Only the 21 cells listed below change status. Another 31 pending cells gain explicit evidence limits or remaining work. No broad axis is completed solely because a fault test or the full suite passes.

## Decisions

| Scope | Axis and decision | Cells |
| --- | --- | --- |
| Comment list/create and single GET/PATCH/DELETE | Resource model verified | 5 |
| Single comment create/GET/PATCH/DELETE | Collections not applicable | 4 |
| The five ordinary comment CRUD operations | Special operations not applicable | 5 |
| Ticket event POST/GET and activity list/item GET | Resource model verified | 4 |
| Event POST and activity item GET | Collections not applicable | 2 |
| Board ticket GET collection | Collections verified | 1 |

These are 10 new verified and 11 new not-applicable cells: **32 / 20 / 684 → 42 / 31 / 663** (verified / not-applicable / pending), out of 736 cells for 92 operations. The 663 pending cells are unassessed contracts, not 663 defects. No new finding is asserted by this reconciliation.

### Comment lifecycle

`src/routes/ticket-comments.ts` and `test/app-comment-resource.test.ts` establish create/Location/item/list agreement, stable author attribution, edit/read/reopen/delete, and remote sync representation with read-only restrictions. `test/app-comment-preconditions.test.ts` provides conditional-write evidence. Ordinary CRUD never sends a remote comment; push and reconciliation have their own inventory rows. Single-record responses do not inherit the comment list's order/limit assessment.

The resource decision does not verify the entire input/error or concurrency contract. Optional If-Match, last-writer behavior without it, races with remote sync, and ambiguous-response handling remain in their pending axes. The browser editor does not send If-Match.

### Events and activity

`src/routes/ticket-events.ts` and `src/routes/ticket-activity.ts` distinguish append-only structured events from generated history and SSE invalidations. `test/app-ticket-event-failures.test.ts` compares a created event with the reopened event list and verifies missing/deleted ticket behavior. `test/app-ticket-history.test.ts` compares compact/full IDs and retrieves recorded comment text by activity ID after edit/deletion. `test/app-ticket-visit.test.ts` covers bounded history and the series guard.

There is no promised generic edit/delete API for historical records. An activity item is scoped to its ticket, while retained activity can outlive the ticket. Those resource facts do not complete collection bounds, all concurrency scenarios or response-loss recovery.

### Board ticket collection

Reviewed `src/routes/tickets.ts`, the board ticket collection contract in `docs/en/ai-api-guide.md`, and the existing pagination and command tests. `test/app-ticket-pagination.test.ts` traverses legacy and paged results in all advertised orders, handles ties, filters before LIMIT, checks totals and no duplicates, rejects mismatched/tampered/stale cursors, and retains valid cursors after restart with unchanged data. Independent fixture expectations cover selected ordering and filter boundaries; paged/unpaged comparisons additionally test traversal equivalence. `test/app-ticket-command-contracts.test.ts` covers archive alias precedence and equivalent cursor continuations.

This verifies the server collection contract, not browser refresh timing, an unlimited scale/performance guarantee, Group/reference projections or Custom View queries. Their assessments remain separate.

## Partial evidence retained as pending

| Area | Existing evidence that is reusable | Work not established by that evidence |
| --- | --- | --- |
| Remote import and preview | [Import errors](remote-import-errors.md), [identity](remote-issue-identity.md): provider/local error separation, alias verification, duplicate refusal, selected rollback and post-commit backlink cases | Full preview/apply retry and recovery contract; overlapping requests and provider-read/local-commit boundary. Preview reads the provider but does not import locally. |
| Remote refresh | [Refresh errors](remote-refresh-errors.md): four rollback points, fresh-connection rows/sequences, link-generation CAS, notifications; existing browser success scenario | Repeat-success effects, overlapping refreshes and ambiguous-response recovery. A fresh SQLite reader does not prove provider/local atomicity. |
| Event creation and history | [Event atomicity](ticket-event-atomicity.md): selected rollback, read classification, retained history, sequential repeated creation | Parent deletion/creation races, post-commit notification/response failure and the complete list contract |
| Portable import | [Import rollback](portable-import-errors.md), existing transfer tests | Filesystem/metadata recovery, concurrency and identification of a committed board after response loss; orphaned content-addressed files can remain |
| Tasks | [Task contracts](task-api-contracts.md): lifecycle, revision/allocation limits, selected all-table rollback, reopen and browser conflict/reload scenarios | Operation-specific concurrency, read consistency, commit/notification boundaries, transport interruption and recovery |
| Comment writes | [Preconditions](comment-preconditions.md), [operation errors](operation-error-classification.md) | Remote-sync overlap, caller use of optional preconditions and response-loss recovery |
| Other board/lane/tag/ticket/Group writes | [Operation errors](operation-error-classification.md), [ticket/Group errors](ticket-group-operation-errors.md), [command contracts](ticket-command-contracts.md) | Existing linked reasons stay intact. Selected rollback and command-repeat tests still require whole-axis contract assessment. |
| Other input and relation checks | [Request bounds](openapi-request-bounds.md), [relation/tag contracts](relation-tag-contracts.md) and tag-ownership regression | Partial request bounds are not response-schema equivalence; granular ownership tests are not a whole deployment-boundary assessment. |

## Remaining assessment inventory

Counts below come from the inventory after this reconciliation. Families partition the 92 operations for planning; they are not new API namespaces. Comment commands include remote push/reconcile; board SSE is in history, while Custom View SSE stays with Custom Views.

| Family | Operations | Verified | Not applicable | Pending |
| --- | --- | --- | --- | --- |
| Attachments and portable transfer | 4 | 0 | 0 | 32 |
| Boards | 6 | 0 | 0 | 48 |
| Comments and remote comment commands | 7 | 8 | 11 | 37 |
| Custom Views | 9 | 0 | 0 | 72 |
| Events, history, snapshots and board SSE | 6 | 4 | 2 | 42 |
| External and change-request references | 5 | 0 | 0 | 40 |
| Groups and membership | 10 | 0 | 0 | 80 |
| Lanes and completion settings | 7 | 0 | 0 | 56 |
| Markdown preview | 1 | 0 | 0 | 8 |
| Remote import and refresh | 3 | 0 | 0 | 24 |
| System and diagnostics | 4 | 19 | 9 | 4 |
| Tag catalog | 4 | 0 | 0 | 32 |
| Tasks | 5 | 6 | 9 | 25 |
| Tickets, commands, relations and projections | 21 | 5 | 0 | 163 |

| Axis | Verified | Not applicable | Pending |
| --- | --- | --- | --- |
| resourceModel | 23 | 0 | 69 |
| httpRetry | 4 | 0 | 88 |
| inputOutput | 4 | 0 | 88 |
| collections | 4 | 14 | 74 |
| dataIntegrity | 0 | 4 | 88 |
| boundaries | 3 | 0 | 89 |
| specialOperations | 0 | 13 | 79 |
| consumersRecovery | 4 | 0 | 88 |

The JSON inventory is the exact operation/axis list. Generic pending cells outside the 19 reviewed operations have not been silently assessed. A new API change requires affected-cell review; these counts are a snapshot at the assessment revision.

## Next bounded milestone

Assess exactly these three operations: `POST /api/boards/:boardId/remote-import/preview`, `POST /api/boards/:boardId/remote-import`, and `POST /api/tickets/:ticketId/remote-refresh`. Start with **resourceModel, httpRetry, dataIntegrity and consumersRecovery**: 12 currently pending cells.

For each cell, reuse the linked fixtures first, compare the route, database/provider boundary, OpenAPI and caller, and record the exact satisfied contract or missing scenario. Focus on duplicate versus repeated calls, overlapping requests, optional backlink post-commit behavior, and how a caller identifies current state after an ambiguous response. Use isolated data and provider mocks if a specific evidence gap requires execution.

This milestone ends with an evidence-backed decision for each of the 12 cells, explicit remaining gaps where a cell cannot close, and a reviewed list of any reproducible findings with impact and disposition. It does not automatically authorize a new product fix or mark all 24 cells in this remote family complete. Do not expand into other endpoints while deciding these 12 cells.

Subsequent planning order: external-reference and destructive-write integrity/recovery; Task/comment conditional mutation and recovery; then remaining input/response, projection/Custom View collections and SSE/transfer contracts. Reuse existing results before adding scenarios. Close the overall audit only when all in-scope pending cells are resolved, findings are fixed or explicitly transferred with reasons, and independent review covers the resulting evidence.

## Verification

The status changes use the existing test assertions and current source, not execution counts alone. The independent explorer inspected the bounded remote/import/event evidence and recommended retaining the broad integrity and retry axes as pending; the primary assessed the status changes above. Independent review of the final diff is required before merging.

Run the repository full verification to validate the candidate and existing tests. Check mechanically that all operation keys, captured execution counts and earlier non-pending statuses are preserved; every changed reason references existing evidence; and both count tables equal the JSON inventory. No new UI, migration or runtime behavior is introduced.
