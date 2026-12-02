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

Generate a candidate inventory with `node scripts/summarize-api-audit.mjs coverage/api-audit/calls FULL_SOURCE_SHA`. All eight assessments start as pending; a reviewer must add operation-specific evidence before changing a status. Do not overwrite reviewed assessments with a newly generated candidate. The current [operation inventory](api-audit-inventory.json) records 91 operations at its source revision, including the added single-comment GET and membership PATCH, and retains pending cells deliberately. The 89-operation count above describes the historical baseline. The source revision identifies the tested implementation, not a released audit result.

## Assessment rules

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

Boundary protection and ambiguous external writes have higher impact than naming changes. F1 can be corrected first as audit infrastructure without changing runtime behavior. F2–F4 and the existing contract work remain unresolved; completing a surface guard does not complete this audit or the API improvements.

## Change review checklist

API changes must update the operation inventory and affected assessment axes, OpenAPI, English/Japanese guides, consumers/helper examples, and relevant contract tests. Explicitly assess backward compatibility, unknown/empty/null input, normal and missing/cross-board IDs, stale writes, failed batches, retries and stored results. Use provider mocks for external failure cases. Independent review evaluates scope omissions and evidence, not just coverage counts. Re-audit changed operations after each fix and keep unresolved work visible.

No product behavior, storage schema or UI is changed by the initial surface guard/documentation patch. Database upgrade and UI screenshot checks do not apply to that patch. Later product fixes need their own validation.

## Comment resource follow-up

`GET /api/comments/{commentId}` returns the same comment view as the ticket comment list. Creation supplies a relative `Location` header. `test/app-comment-resource.test.ts` verifies create/Location/read/list agreement, reads without activity writes, edit/read, database reopen, delete/missing/repeated delete, invalid identifiers and the existing read-only behavior after a mocked remote push. The full instrumented test run observes successful responses for all 90 current operations.

This resolves the missing single-resource read and Location contract. It does not introduce optimistic locking or resolve ambiguous external sends. The inventory keeps the broader eight-axis assessments pending; resource lifecycle test coverage alone does not close the whole audit. No UI layout or storage schema changes are involved.

## System and diagnostic contract assessment

The three system configuration/liveness GETs and the diagnostic POST now have operation-specific assessment reasons and source revisions in the inventory. Static handler/consumer checks are distinguished from mocked tests and the separate required container smoke check. Health is liveness, not database or upstream readiness; provider metadata exposes presence flags, not credential values.

An isolated diagnostic POST with missing or invalid fields previously returned 500 because its 400 serializer required diagnostic-result fields that the generic `{error}` response lacks. The runtime now accepts both 400 forms, and OpenAPI describes them. `test/app-diagnostic-validation.test.ts` covers invalid JSON, empty/null/array/missing/type-invalid bodies, zero adapter calls, and retained unsupported/missing-credential diagnostic results. Existing reachability and sanitized provider-failure tests remain in `test/app-system.test.ts`.

Unknown-field removal and scalar coercion remain findings for this POST: numbers, booleans and null can be coerced to strings before validation. Full transport and returned-URL boundary assessment remain pending; the serializer repair does not close them or the whole audit.

## Browser-origin boundary follow-up

Remote API redirects are also rejected before following a Location, including same-origin redirects. The shared transport forces manual redirect handling for all providers and methods. `test/remote-redirect-boundary.test.ts` uses loopback servers and synthetic credentials to verify that redirect targets receive no requests, failed imports create no ticket, and failed comment pushes retain local content with failed sync state. This is separate from the browser Origin policy below; it does not resolve ambiguous writes performed by the original endpoint.

The server now rejects unsafe API requests with a foreign, null or invalid Origin before database or provider processing. Same-origin browser requests and Origin-free CLI requests remain supported; proxy deployments can select an exact public origin. `test/app-browser-origin.test.ts` verifies representative create/edit/delete/replace rejection, unchanged stored board/comment data, zero mock provider sends on rejection, normal CLI sending, IPv6, proxy configuration and ignored forwarding headers. The policy applies to every registered `/api/` POST/PUT/PATCH/DELETE route; OpenAPI documents their shared 403 response.

This addresses the cross-origin write aspect of F4. It does not close other boundary axes, authenticate users, or establish DNS-rebinding protection. The baseline inventory's pending assessments remain pending until their other applicable scenarios are assessed. No UI layout or storage schema changes are involved.

## Partial membership follow-up

`PATCH /api/boards/{boardId}/group-memberships` is the canonical partial update; the existing PUT remains a compatible alias through the same handler. Both preserve unrelated memberships and require the preview token. `test/app-membership-methods.test.ts` verifies parent/archived-child expansion, unrelated-member preservation, updater attribution, stale replay without history changes, reapplying with a fresh preview token preserves memberships/history (the board timestamp and notification still update), reopen persistence and removal for both methods. `test/e2e/group-membership-focus.spec.ts` exercises the browser PATCH calls and saved results in Japanese and English. UI layout and interaction steps are unchanged.

The current instrumented run observes all 91 operations. The naming/partial-update issue is addressed without replacing the existing token or changing database transactions. Unknown-input handling and broader concurrency/error assessment remain separate open work; the inventory does not mark those axes complete.
