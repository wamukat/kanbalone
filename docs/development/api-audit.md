# API contract audit

This is an incremental audit, not a declaration that every API contract has been verified. The initial source is `a77c43c2456c0890a7564cc2fa7351feb153ca96` (1.8.0). All mutations and provider failures use isolated SQLite fixtures and mock adapters. No existing user data or external service is used.

## Scope and evidence

Fastify's initialization channel and `onRoute` hook identify 89 explicit `/api/` operations. The hook runs before application registration and includes deferred attachment routes after `ready()`. OpenAPI initially describes 88 operations; board reorder is the one missing operation, corrected with this audit infrastructure.

HEAD follows each GET, including SSE. All HEAD operations (automatic or explicit) are excluded from this guard and inventory; a future explicit HEAD contract needs separate assessment. There is no explicit OPTIONS API. Eight Web shell GET routes, their HEAD routes, and the static wildcard are outside the JSON API inventory; they remain relevant to deployment and browser boundary checks. Both event streams, attachments, preview, import/export and provider diagnostics are inside the inventory. Default configuration registers the same routes regardless of configured provider credentials; adapter behavior and credential scope require their own evidence.

`test/api-surface.test.ts` compares actual method/path registration with the repository's block-style OpenAPI paths section on every `pnpm test`. It requires unquoted path/method keys on separate lines, rejecting quoted method keys and inline operations. It is not a general YAML parser; a change to the document's structure must update the guard. OpenAPI lint remains responsible for YAML validity. This guard checks presence, not input/output schema equivalence or business behavior.

For operation-level execution evidence, run the existing suite with the optional preload:

```sh
KANBALONE_API_AUDIT_DIR="$PWD/coverage/api-audit/calls" \
NODE_OPTIONS="--import $PWD/scripts/audit-api-coverage.mjs" pnpm test
```

Use a fresh output directory for each run. The per-process JSON records only route templates, response status counts and test paths. It never records bodies, credentials or user identifiers. A response observed during a passing test does not establish that every field or failure mode was asserted. SSE is recorded when the stream closes. The Node version must meet `package.json`.

Generate a candidate inventory with `node scripts/summarize-api-audit.mjs coverage/api-audit/calls FULL_SOURCE_SHA`. All eight assessments start as pending; a reviewer must add operation-specific evidence before changing a status. Do not overwrite reviewed assessments with a newly generated candidate. The [operation inventory](api-audit-inventory.json) records 92 operations, including the newer remote comment reconciliation operation. Its captured execution baseline still covers 91 operations. The 89-operation count above describes the historical baseline. The source revision identifies the implementation used for captured execution counts.

## Assessment rules

The [evidence reconciliation](evidence/api-audit-reconciliation.md) records the earlier assessment at `a77d624199a86e49bceb1b223deb39d7e45f4ecf`: 42 verified, 31 not-applicable and 663 pending cells across 92 operations. The [remote operation assessment](evidence/remote-operation-assessment.md) decides five cells; its [recovery follow-up](evidence/remote-recovery-assessment.md) evaluates seven more as six verified and one finding. The [backlink lifecycle fix](evidence/remote-import-backlink-lifecycle.md) resolves that finding. Current totals are **54 verified, 31 not-applicable and 651 pending**, with no finding-status cell remaining. These are assessment-cell counts, not a claim of completed audit; each discovered finding still needs its recorded evidence and disposition.

An operation's optional `assessmentRevision` identifies a later contract assessment; `sourceRevision` and `testEvidence` still identify the captured execution inventory. Preserve those assessed cells when refreshing execution evidence instead of replacing them with the generator's pending defaults.

Each operation is evaluated on eight axes: resource model/symmetry; HTTP and retry; input/output; collections; persistence/concurrency/atomicity; ownership and deployment boundaries; special operations; consumers/history/recovery. Use `verified`, `finding`, `not-applicable` with a reason, or `pending`. Mere route coverage is not verification of these axes. Unchecked cells remain pending, and the audit must remain open while in-scope cells are pending.

The operation inventory records the implementation, available test evidence and pending work. Resource profiles below give the appropriate lifecycle rather than requiring CRUD everywhere:

| Resource | Intended lifecycle and important exceptions | Evidence to inspect |
| --- | --- | --- |
| System/diagnostics | Health/meta are reads; diagnostics POST may contact a provider and must protect credentials | `app-system`, `app-remote-provider-api` |
| Boards/lanes | Create, read collections/shell, rename, reorder, delete; completion lanes drive ticket resolution | `api-board-contract`, `app-board-api`, `app-ordering-api`, `lane-completion` |
| Tickets | Create/read/edit/transition/archive/move/delete and batch commands; resolve through lanes | `app-ticket-api`, `app-ticket-archive`, `app-group-api`, `completion-time` |
| Collections | Ticket summaries, Group projections, List references and relation candidates preserve their own cursor/filter scope | `app-ticket-pagination` |
| Comments | List/create/read/edit/delete and optional remote push; imported/pushed comments have editing restrictions; create returns the single-resource Location | `app-comment-resource`, `app-ticket-api`, `app-remote-ticket-api` |
| Tasks | Per-ticket stable number; revision required on edit/delete; no automatic ticket completion | `app-ticket-tasks` |
| Tags/relations | Board tag catalog plus ticket membership/reason; directional parent/dependency and symmetric related links | `app-ticket-metadata-api`, `app-ticket-hierarchy` |
| Groups | CRUD and preview/apply membership; archived children and existing constraints participate | `app-group-api`, `groups-db` |
| Custom Views | Saved definitions and query projections; stale versions reject; deleted references remain identifiable | `app-custom-view-api` |
| Attachments/transfer | Immutable content-addressed images; no individual mutation/delete API; portable import/export and backup preserve bytes | `app-attachments`, `app-ticket-history` |
| Events/history | Opaque events and recorded activity are distinct; deleted-ticket history remains readable; SSE invalidates caches, not a durable replay log | `app-activity-api`, `app-ticket-history`, `app-custom-view-api` |
| Remote links | Preview/import/refresh, explicit references and change requests; remote snapshots must not overwrite local content | `app-remote-import-api`, `app-remote-ticket-api`, `change-request-status` |

Test names above are files under `test/` with `.test.ts` suffixes. An absent CRUD operation is not automatically a defect: immutable attachments, derived projections, diagnostic results and append-only history do not need generic update/delete endpoints. The comment single-item usability gap is addressed below.

## Initial findings and priorities

| Finding | Observation and impact | Next verification / compatibility |
| --- | --- | --- |
| F1: undocumented reorder | UI and helper use `POST /api/boards/reorder`, absent from OpenAPI | Document existing behavior; CI surface guard; reject incomplete/duplicate/foreign sets without writes; repeat and reopen |
| F2: silent unknown input | `PATCH` with only `titlle` returns 200 and advances `updatedAt`; mixed known/unknown fields also succeed. Fastify removes additional properties; Tasks instead reject them explicitly | Audit legacy/read-only callers before changing validation globally. Require an explicit compatibility plan and no side effects on rejected requests |
| F3: ambiguous remote send | Mock provider commits then loses response: first push is 400/`push_failed`; retry posts again and succeeds, producing two external effects | Distinguish failure from unknown outcome, stale `pushing`, provider-specific reconciliation and backlink behavior. Concurrent-request 409 alone does not solve this |
| F4: cross-origin mutation | Isolated HTTP injection indicates that a browser-origin boundary needs explicit server-side assessment; details remain in private tracking until remediation | Establish same-origin policy preserving CLI and proxy deployment. Browser private-network restrictions and real exploitability have not been measured; no claim of a browser exploit |
| Existing contract work | Comment single GET/Location; membership PUT semantics; rejected ticket `groupId`; differing concurrency tokens/errors; relation/tag read/write mapping; query and batch naming | Keep old clients working, preserve granular conflict protection, and document omitted/null/empty and retry semantics before implementation |

Boundary protection and ambiguous external writes have higher impact than naming changes. F1 can be corrected first as audit infrastructure without changing runtime behavior. F3 and unassessed contract work remain open. Follow-ups below distinguish resolved defects from pending axes; completing a surface guard does not complete this audit or the API improvements.

## Change review checklist

API changes must update the operation inventory and affected assessment axes, OpenAPI, English/Japanese guides, consumers/helper examples, and relevant contract tests. Explicitly assess backward compatibility, unknown/empty/null input, normal and missing/cross-board IDs, stale writes, failed batches, retries and stored results. Use provider mocks for external failure cases. Independent review evaluates scope omissions and evidence, not just coverage counts. Re-audit changed operations after each fix and keep unresolved work visible.

No product behavior, storage schema or UI is changed by the initial surface guard/documentation patch. Database upgrade and UI screenshot checks do not apply to that patch. Later product fixes need their own validation.

## Comment resource follow-up

`GET /api/comments/{commentId}` returns the same comment view as the ticket comment list. Creation supplies a relative `Location` header. `test/app-comment-resource.test.ts` verifies create/Location/read/list agreement, reads without activity writes, edit/read, database reopen, delete/missing/repeated delete, invalid identifiers and the existing read-only behavior after a mocked remote push. At that historical stage, the instrumented run observed successful responses for all 90 then-existing operations; the current inventory has 92.

That change resolved the missing single-resource read and Location contract without introducing optimistic locking or resolving ambiguous external sends. Later follow-ups added optional preconditions and separate remote recovery contracts. The [evidence reconciliation](evidence/api-audit-reconciliation.md) now decides 14 ordinary-comment cells; the remaining axes stay pending. Resource lifecycle coverage alone does not close the whole audit. No UI layout or storage schema changes were involved in the original resource follow-up.

## System and diagnostic contract assessment

The three system configuration/liveness GETs and the diagnostic POST now have operation-specific assessment reasons and source revisions in the inventory. Static handler/consumer checks are distinguished from mocked tests and the separate required container smoke check. Health is liveness, not database or upstream readiness; provider metadata exposes presence flags, not credential values.

An isolated diagnostic POST with missing or invalid fields previously returned 500 because its 400 serializer required diagnostic-result fields that the generic `{error}` response lacks. The runtime now accepts both 400 forms, and OpenAPI describes them. `test/app-diagnostic-validation.test.ts` covers invalid JSON, empty/null/array/missing/type-invalid bodies, zero adapter calls, and retained unsupported/missing-credential diagnostic results. Existing reachability and sanitized provider-failure tests remain in `test/app-system.test.ts`.

Unknown-field removal and scalar coercion were recorded as findings for this POST at the initial system assessment. The request-validation follow-up below resolves those input defects. Full transport and returned-URL boundary assessment remain pending; neither repair closes the whole audit.

## Browser-origin boundary follow-up

Remote API redirects are also rejected before following a Location, including same-origin redirects. The shared transport forces manual redirect handling for all providers and methods. `test/remote-redirect-boundary.test.ts` uses loopback servers and synthetic credentials to verify that redirect targets receive no requests, failed imports create no ticket, and failed comment pushes retain local content with failed sync state. This is separate from the browser Origin policy below; it does not resolve ambiguous writes performed by the original endpoint.

The server now rejects unsafe API requests with a foreign, null or invalid Origin before database or provider processing. Same-origin browser requests and Origin-free CLI requests remain supported; proxy deployments can select an exact public origin. `test/app-browser-origin.test.ts` verifies representative create/edit/delete/replace rejection, unchanged stored board/comment data, zero mock provider sends on rejection, normal CLI sending, IPv6, proxy configuration and ignored forwarding headers. The policy applies to every registered `/api/` POST/PUT/PATCH/DELETE route; OpenAPI documents their shared 403 response.

This addresses the cross-origin write aspect of F4. It does not close other boundary axes, authenticate users, or establish DNS-rebinding protection. The baseline inventory's pending assessments remain pending until their other applicable scenarios are assessed. No UI layout or storage schema changes are involved.

## Partial membership follow-up

`PATCH /api/boards/{boardId}/group-memberships` is the canonical partial update; the existing PUT remains a compatible alias through the same handler. Both preserve unrelated memberships and require the preview token. `test/app-membership-methods.test.ts` verifies parent/archived-child expansion, unrelated-member preservation, updater attribution, stale replay without history changes, reapplying with a fresh preview token preserves memberships/history (the board timestamp and notification still update), reopen persistence and removal for both methods. `test/e2e/group-membership-focus.spec.ts` exercises the browser PATCH calls and saved results in Japanese and English. UI layout and interaction steps are unchanged.

The instrumented run for this follow-up observed 91 operations. The naming and partial-update issue was addressed while preserving the existing token and database transactions. The remaining unknown-input, concurrency and error assessments are tracked in the inventory.

## Request validation follow-up

Closed request schemas now reject additional fields instead of deleting them. JSON bodies use their declared types without scalar/array coercion; URL parameters retain text conversion. The compiler is Fastify’s existing AJV compiler version, now an explicit dependency, with separate body and wire settings. Portable import remains on its separate versioned parser, and intentionally open schemas are unchanged. Updater validation/removal still runs before schema validation. Ticket updates/previews require a writable mutation field, not only updater or concurrency metadata.

`test/app-request-validation.test.ts` verifies typo-only/mixed/read-only/nested unknown inputs, null or mistyped ticket bodies, guard-only updates, unchanged exported data/ticket timestamps/activity after rejection, proper nullable inputs, explicit empty-string clearing, updater attribution, textual query parameters and import round trips. Full regression tests retain old import formats. Three previous assertions relied on silently stripping response metadata/read-only fields: Custom View queries now reject complete saved representations (callers must select definition fields), and ticket updates reject `resolvedAt` without applying the accompanying title. The existing browser already extracts Custom View definitions; targeted board/Group/Custom View browser tests verify supported callers. Bilingual guidance explains this compatibility change.

This resolves F2 for closed schemas and the JSON-body coercion defect, including null-to-empty ticket-body replacement. Request bodies without schemas and intentionally open schemas retain their explicit separate contracts; this is not a claim that every input/output axis has been fully assessed. The refreshed execution inventory preserves prior assessments instead of resetting them.

`test/api-request-schema.test.ts` independently validates OpenAPI 3.1 request schemas with AJV 2020 after bundling the document. It discovers registered closed JSON-body roots, requires a specific unknown-property rejection rather than merely a missing-required-field error, and checks supported updater/preview compositions and nested regressions. Request-level `unevaluatedProperties` preserves shared response bases; a saved Custom View response still accepts its ID/version metadata. This guard does not establish complete field/format equivalence: the separate constraint-drift assessment remains open. Optional membership-preview `expectedToken` is now documented to match the existing runtime input.

## Remote comment retry follow-up

For F3, a repeated send after an adapter error returns 409 and makes no remote call unless it carries the current retry token. The token covers the comment body, linked remote and last attempt state. Only one request can claim that state. An older `pushing` record and a send that succeeded remotely but could not save locally remain unresolved even after restart. A person can check the remote issue before authorizing a retry of `push_failed`. An explicit retry can still create a duplicate.

`test/app-remote-retry.test.ts` exercises response loss, body and destination changes, concurrent replay, edit/delete restrictions during the send, activity attribution after a cross-board ticket move, and rollback after an injected local activity failure. It checks stored state and mock call counts. The Japanese and English tests in `test/e2e/remote-comment-retry.spec.ts` exercise confirmation, cancellation, explicit retry and reloading the persisted result. The first send still accepts no body. Clients that previously retried without interaction must handle the new 409 contract.

### Remote comment reconciliation

The read-only preview and explicit confirmation use the linked issue, supplied provider comment ID, exact Markdown and a complete creation time normalized to UTC. An optional update timestamp is treated as an opaque comparison value. Confirmation reads the provider again and stores the association and history in one immediate SQLite transaction. The original duplicate check covered the normalized stored destination. Missing credentials, unverifiable responses and stale data leave the pending state available for review. The action sends no provider comment and provides no reset. Existing incorrect associations are outside this repair.

`test/app-remote-reconciliation.test.ts` checks all-table and sequence comparisons, SQL fault rollback, current-board activity after a move, restart, duplicate IDs, and competing requests across two app instances. A late original result with the same destination and ID retains the association without writing duplicate history. A different outcome preserves the association, records the conflict and returns 409 without a retry token. `test/remote-comment-lookup.test.ts` checks scoped reads, redirects, provider identity checks and the accepted Redmine import backlink. A successful Redmine PUT without a correlation ID leaves its local comment `pushing`. The previous text matching could select an older journal with the same body. The separate import backlink still attempts one PUT. The bilingual `test/e2e/remote-comment-reconciliation.spec.ts` checks explicit confirmation, cancellation, failed local save and readback, preserved drafts, and late responses.

The browser reads the current comment if the confirmation response fails and shows the association returned by that read. The activity UI shows the conflict message, and the Activity API carries the IDs in its details. The in-process busy guard covers sends in the same app instance. SQLite conditions protect the newer app code across instances, including late finalization. The provider may change after the read and before local commit. Older unconditional writers against the same database are outside these checks. Cascading deletion can remove the local subject and prevent recording an outcome after an external send. These checks establish a current association while leaving the original send attempt unknown.

## Remote issue identity follow-up

The [remote issue identity evidence](evidence/remote-issue-identity.md) covers current provider record IDs in import, refresh, comment send and reconciliation. The checks distinguish equivalent GitLab project aliases from matching numbers on different instances, preserve legacy links and history, and record the issue used for a new comment operation. Earlier alias limitations are resolved for verified current issue identities. Historical transfer with a different number and provenance of old sends remain open.

## Remote issue refresh errors

The [remote refresh evidence](evidence/remote-refresh-errors.md) compares provider lookup failures, a stale local link and unexpected local errors. Ticket and link updates, success activity and final readback share an immediate transaction. The tests cover four rollback points, a failure to record provider-failure activity, and board notifications. The wider refresh assessment and ambiguous transport outcomes remain under assessment.

The [lifecycle follow-up](evidence/remote-refresh-lifecycle.md) reproduces and fixes history assigned to the old board when a ticket moves during provider lookup, plus generic 500 responses after concurrent deletion. Success and failure history now resolve the current ticket/link inside their storage transaction. The inventory retains pending status for response-loss recovery; this fix does not complete the broad integrity axis.

## Request bounds follow-up

OpenAPI now describes the existing length and numeric bounds on affected JSON bodies and the relevant ID bounds and pattern on URL parameters. The Custom View request adds safe integer bounds without changing its shared response definition. The Task Markdown request and operation updater also describe the existing well-formed Unicode requirement. Runtime validation and the portable board format are unchanged.

The [request bounds evidence](evidence/openapi-request-bounds.md) records the baseline, the compared boundaries, and the regression checks. The affected inventory entries link to this evidence. It covers selected request constraints and preserves pending assessments for remaining fields, operations without registered body schemas, and response contracts.

The portable import follow-up separates its lane input from the lane output schema. It documents the existing omission rule and keeps version, Task and attachment format rules shared with the export contract. See the [portable lane checks](evidence/openapi-request-bounds.md#portable-board-lane-follow-up). Other import parser conditions remain under assessment.

## Operation error classification follow-up

The board read/rename/delete/reorder, lane rename/delete/reorder, tag create/rename/delete, and comment list/create/edit/delete error handlers distinguish typed domain failures from unexpected exceptions. The affected catch paths return a generic 500 instead of returning 400, 404 or 409 with a misleading or raw storage message. The helper calls Fastify's logger, but `buildApp` currently disables logging; this does not establish a stored diagnostic record. Tag name conflicts use 409 for both create and rename. The [failure-injection evidence](evidence/operation-error-classification.md) covers stored rows and rollback. This does not finish the broader error and concurrency audit or establish that every 500 implies an uncommitted operation.

The [ticket and Group error classification evidence](evidence/ticket-group-operation-errors.md) records the follow-up for ticket writes and previews, bulk commands, lane ticket reorder, and Group CRUD, history and membership. Its isolated checks cover SQL rollback, untyped errors that resemble domain failures, and preserved Group conflict details and preconditions. Saved views, Tasks, portable import, ticket events and provider-specific error handling remain under separate assessment.

## Event transaction follow-up

The [event transaction evidence](evidence/ticket-event-atomicity.md) covers event insertion, board update and result readback rollback, plus event/activity failure classification. It preserves retained activity for deleted tickets and does not add event idempotency or prove that every failed response means no commit occurred.

## Portable import error and rollback follow-up

The [portable import evidence](evidence/portable-import-errors.md) covers an unexpected failure in final board readback, late ticket and attachment storage failures, and preserved input error statuses. The database transaction includes final readback. Content-addressed files can remain after metadata rolls back. Recovery after response loss and other parser conditions remain under assessment.

## Ticket command contracts follow-up

The [command and collection evidence](evidence/ticket-command-contracts.md) covers the existing single and bulk ticket commands, lane reorder, and the archive-filter precedence and cursor compatibility of the board ticket collection. The bilingual guides explain operation-specific inputs, results, and recovery after a lost response. OpenAPI reflects the existing nonempty and unique bulk ID requirements. Other operation collections and outstanding assessment axes remain in scope for the broader audit.

## Comment preconditions follow-up

Single-comment GET and HEAD expose a strong ETag. GET, HEAD, PATCH and DELETE accept an optional HTTP If-Match condition. Mutations compare against the current persisted representation inside the same transaction as the write. The [comment precondition evidence](evidence/comment-preconditions.md) covers concurrent updates, deletion, rollback, persistence and compatibility. This does not change existing operation-specific revision tokens or enable conditional writes in the browser editor.

The [concurrent mutation assessment](evidence/concurrency-contract-assessment.md) maps the compatible common policy to existing Group, Custom View, Task and ticket guards, adds guarded comment deletion-race checks, and links bilingual client migration guidance. This completes the bounded policy and representative concurrency checks, not every operation's integrity or recovery axis. The wider inventory remains pending where evidence is incomplete.

## Remote import storage follow-up

The [remote import error evidence](evidence/remote-import-errors.md) separates provider lookup failures from local storage faults. Import and preview retain the existing sanitized provider failures and identity conflicts; unexpected local failures return generic 500. The final local readback remains atomic with import. Backlink history storage is outside the provider-call catch, so its failure cannot fabricate a provider failure. A post-commit failure can still leave a local ticket and remote effect; duplicate inspection precedes any retry. Other remote-operation and recovery assessments remain open.

## Task API contract follow-up

The [Task API evidence](evidence/task-api-contracts.md) covers the five Task operations and selected browser workflows. It records the input and Origin boundaries, persisted state after storage faults, numbering and revision limits, and the outcomes of repeated requests. OpenAPI records the observed generic 500 for these operations. Transport-loss recovery and remaining audit axes are still under assessment.

## Relations and tag contract follow-up

The bilingual guides map expanded relation reads to ID-based mutations, including the legacy inverse `blockedBy` field, omission/null/empty values, complete-set updates, and tag membership versus reason replacement. Existing methods remain compatible; the tag-reason POST still records a command and gains no PUT alias. The [contract evidence](evidence/relation-tag-contracts.md) covers save/read/clear/reopen behavior and fixes the confirmed tag-reason failure classification without claiming the whole error audit is complete.

The relation review reproduced cross-board `tagIds` acceptance in general ticket creation and PATCH. The [relation and tag evidence](evidence/relation-tag-contracts.md) records the earlier behavior.

### Ticket tag ownership follow-up

The [tag ownership regression](../../test/app-ticket-tag-boundary.test.ts) exercises create, PATCH and both previews over HTTP and through the database API. Missing and cross-board IDs return `400 TAG_BOARD_MISMATCH`. The isolated database comparisons cover all tables and the sequence table, including rollback when history insertion fails after creating a draft tag. The regression checks post-preview tag deletion, reopen, and explicit repair of pre-existing cross-board links and their reasons. Cross-board moves still select destination tags by name. Portable export retains its existing board catalog and ticket references, and import uses only names present in that catalog to create destination-board links. The [editor regression](../../test/e2e/ticket-tag-drafts.spec.ts) checks preservation on body save, staged and undone repair, failure and retry, reload, and a late preview after the editor is closed. The remaining operation boundaries and transaction error classification are still under assessment.
