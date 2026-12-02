# Remote issue refresh error and rollback evidence

An isolated run against `707d3e5`, whose refresh implementation matches base `d34df20f28c9223328c9a88abfae2beb17a08775`, reproduced two failures. A ticket update fault returned 400 and wrote a provider-failure activity even though the provider read had succeeded. A final readback fault returned 400 after committing the refresh. The new title, link and success and failure activities were still present after reopening the database.

| Boundary | Observed with the updated route |
| --- | --- |
| Provider read or identity mismatch | A failed provider read returns a sanitized 400 and records a failure activity. An adapter error explicitly carrying `statusCode: 409` retains 409; built-in adapters do not forward upstream HTTP status codes. The existing identity-mismatch 400 also retains its failure activity. A concurrent link change returns the existing error-only 409 without a provider-failure activity. |
| Local read and write errors | A local read failure before provider lookup returns generic 500 without contacting the provider or writing history. Injected faults in the ticket update, link update, success activity and final readback each return generic 500. The database is unchanged, including sequences, when read through a new SQLite connection after each failure. |
| Failure activity storage | A fault while recording a real provider failure returns generic 500 and leaves all rows unchanged. Plain local errors carrying a 409 status or stale-link code still return generic 500. |
| Commit and notification | The successful refresh preserves the local body, updates the title and remote snapshot, records one activity, and emits one board update. In the same SSE stream the four rolled-back refreshes emit no updates. The adapter performs no remote writes. |

The SQLite transaction includes the final readback and commits before notification and response. These checks exercise selected storage failures. They do not test response loss after a commit. Check the current ticket and its activity after an ambiguous response before retrying.

Run `pnpm exec node --import tsx --test test/app-remote-refresh-errors.test.ts test/app-remote-ticket-api.test.ts` from the repository root. The fixtures use a mock provider and disposable SQLite databases.
