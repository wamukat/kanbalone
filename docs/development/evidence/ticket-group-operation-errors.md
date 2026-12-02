# Ticket and Group operation errors

On `d34a681846eb7b30ba8ebc2b4f1fcd013dc148b4`, isolated SQLite trigger failures in 15 mutation cases returned fourteen 400 responses with the injected message and one misleading 404 for ticket deletion. The Group and ticket create/update handlers also exposed the SQLite error code. All 28 fixture tables, including `sqlite_sequence`, matched their before state.

Run `node --import tsx --test test/app-ticket-group-operation-errors.test.ts` with the repository's Node version. The test uses a temporary database and synthetic records. The write matrix includes both Group membership methods.

| Scope | Failure exercised | Observed result |
| --- | --- | --- |
| Ticket create, update and append | History insert fails after changes to a ticket, draft tag or relations | Generic 500. All stored rows and sequences match the before state. |
| Ticket delete, transition, position and move | Delete after parent links have been cleared, or history insert after movement | Generic 500. Ticket, Group, tag, comment, relation and ordering rows are preserved. |
| Bulk transition, move and archive, and lane ticket reorder | Trigger predicate requires a prior selected ticket to have changed within the transaction | Generic 500. No partial application or history remains. |
| Group create, update and delete, membership PATCH and PUT | Group history or deletion fails, or a second ticket's membership write fails | Generic 500. Membership, Group revision, history and sequence rows are preserved. |
| Group and ticket precheck or preview reads, transition and reorder | Untyped errors carry misleading domain text, or status, code and details properties | The body contains only the generic 500 error. No stored rows change. |
| Known request and domain failures | Missing resources, ownership rules, position guards, Group conflicts and preconditions, and unsupported media type | Existing 400, 404, 409, 415 and 428 responses are preserved. Group conflict details remain available. |

The write regression reopens the API and compares the same tables, ticket and Group responses. A request can fail after its transaction has committed, so read the current state before retrying. The operation reply helper calls Fastify's logger with the original exception. Production diagnostic persistence is outside these checks because `buildApp` disables Fastify logging.
