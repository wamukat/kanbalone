# Ticket command and collection contract evidence

The English and Japanese guides, API skill reference, and OpenAPI describe the existing ticket command contracts. The OpenAPI adds the existing nonempty and unique ID requirements to the three bulk request schemas. Each route already rejects an empty or repeated ID list. The change leaves the runtime validators and command names in place.

| Scope | Observed with an isolated API and SQLite database |
| --- | --- |
| Board ticket collection | The default is unarchived. A valid explicit `archived` value takes precedence over the validated legacy `includeArchived` value. An invalid legacy value returns 400 even when `archived` is present. A cursor continues between equivalent legacy and canonical filters in either direction. The removed `completed` alias and unrecognized camel-case lane and tag aliases return 400. |
| Bulk input and result | Empty and duplicate ID arrays return 400 for transition, move, and archive with all persisted tables and `sqlite_sequence` unchanged. The summaries follow request ID order. Bulk archive processes selected tickets and writes their activity in ascending ticket ID order. |
| Successful command repeats | A repeated same-lane transition or same-value bulk transition, move within the same board, or archive can write new activity and update timestamps. Resending `isArchived: true` for the first of two archived tickets moves it to the end of the lane's archived order. A cross-board bulk move repeated against the former source returns 400 without changing stored rows. Reopening the database preserves the successful move. |
| Lane reorder and guarded archive | Reorder accepts a prefix and returns the full unarchived order. Omitted unarchived tickets retain relative order and archived tickets follow. An empty prefix leaves all persisted tables and `sqlite_sequence` unchanged. Repeating a nonempty prefix can update timestamps without adding history. Same-state guarded archive returns 409 with no stored changes. |

Run the checks with `pnpm exec node --import tsx --test test/app-ticket-command-contracts.test.ts`. The fixture uses a deterministic clock for timestamp and history comparisons. It does not connect to the normal environment. The [ticket and Group error evidence](ticket-group-operation-errors.md) covers separate injected storage faults. Atomic writes do not establish safe replay after a lost response. Single-ticket transition resolves its destination lane before the write transaction.

Query precedence and cursor compatibility here apply to the board ticket collection. Reference lists, Group projections, and custom-view lists have separate query contracts. This evidence covers the documented commands and filters while the inventory retains open assessment axes.
