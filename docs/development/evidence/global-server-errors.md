# Common server-error response

An isolated probe at `6a3289420c9ea2d54e39109d2ab0602f6faa3c0d` injected an activity-insert failure during conditional ticket archive. The response was 500 but included the raw exception text. Every stored table, including `sqlite_sequence`, was unchanged. The later squash base `5bca59b8d1e337ab8d80138876e4a557a5aa963b` has the same implementation.

The common handler now returns only `{"error":"internal server error"}` for 5xx exceptions. It preserves valid HTTP status codes, including 503, and preserves existing 4xx validation/transport messages. Unexpected failures without a valid error status remain 500. Fastify's logger is invoked for server failures; `buildApp` currently disables logging, so this does not establish persistent diagnostics.

`test/app-request-errors.test.ts` checks generic 500 and 503 bodies and existing malformed/empty JSON, body limit (413), unsupported content type (415), and missing-body (400) behavior. `test/app-operation-errors.test.ts` adds the real archive route with an activity-insert fault after the ticket write and checks the generic response plus exact all-table/sequence rollback. Existing revision/preview preconditions and successful writes are unchanged.

This is response sanitization for errors reaching the common handler. It does not reclassify route-specific catches that still turn unknown exceptions into 400, or guarantee that every server failure occurs before commit. A lost response or post-commit failure still requires reading the current state before retrying. No normal data or external service was used; no UI, migration or release is included.
