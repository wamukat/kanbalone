# Operation error classification

Baseline `b8c3f201559509389af8335ae2e143fc175abced`. Isolated SQL-trigger probes found that board rename/delete, lane rename, tag rename and comment creation returned 404 on internal storage failure even though the resources existed. Their stored rows rolled back. Catch-all error translation hid the cause.

The follow-up uses typed domain failures. Only known missing-resource, invalid-order, read-only-comment and tag-name-conflict conditions become the relevant 4xx response. Other exceptions in the affected catch paths return a generic 500 without raw exception text. The helper invokes Fastify's logger, which is currently disabled in `buildApp`; diagnostic persistence is not claimed. Tag creation and rename use 409 `TAG_NAME_EXISTS`; read-only comments retain 400 and add `COMMENT_READ_ONLY`. Error codes are additive and remain optional for general error responses. No precondition token or concurrency policy is weakened.

Run `node --import tsx --test test/app-operation-errors.test.ts` with the project Node version. It creates a separate temporary SQLite database and injects failures into twelve operations:

- Board rename, delete and reorder.
- Lane rename, delete and reorder.
- Tag create, rename and delete.
- Comment create, edit and delete, failing the activity insert after the comment mutation.

Each injected failure returns exactly 500 with `{"error":"internal server error"}` and a sorted snapshot of all non-internal SQLite tables remains identical. The reorder trigger fails on the second item so a first item's update must roll back. The injected message is `Lane not found`, showing that a storage exception cannot impersonate a domain failure through its wording or leak that misleading text. Controls verify duplicate tag create/rename return 409 without writes, a missing comment returns 404, an invalid board order returns 400, an ordinary comment edit persists, and sending comments remain read-only without writes.

This is evidence for the injected failure points, not a guarantee that every 500 occurs before commit. A failure after a commit or a lost HTTP response can leave an applied operation. Clients must read the current state before retrying. This change does not audit other route families, introduce idempotency keys, or add comment edit preconditions. Existing remote-send confirmation and unresolved-outcome rules remain separate.

The shared tag writer also serves portable import. Duplicate names there retain the import route's 400 and transactional rollback; the detail changes from SQLite's constraint text to `tag already exists`. The import route's other error classification is not changed by this follow-up.
