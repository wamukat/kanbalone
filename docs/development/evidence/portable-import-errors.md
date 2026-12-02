# Portable import error and rollback evidence

The isolated baseline on `00c74444a554c0acee1ce1d709a2b29065bb80f9` reproduced two separate failures. A late ticket or attachment-catalog write error returned 400 with the internal error text. A failure in the final readback of a board without images also returned 400, but the imported board and its records were already committed. Reading the boards again after restarting the app still showed the duplicate board.

| Tested boundary | Observed with the updated import |
| --- | --- |
| Input and format | Malformed records and expected domain failures return 400. A decoded image exceeding its size limit returns 413, and an unsupported image media type returns 415. Tests retain the unversioned format, empty legacy collections, and existing version 2, 3 and 4 request behavior. |
| SQLite write and final readback | A trigger aborts the second ticket insert, and a separate test throws during final board readback after finding the inserted tickets. Both return the generic 500 body, including when the unexpected readback error carries status 415. All database rows and `sqlite_sequence` match the prior snapshot after reopen. |
| Attachment catalog and file failures | Failure on a later attachment file or catalog insert rolls back the import and all attachment metadata. A complete content-addressed file can remain on disk. The unregistered digest returns 404. A later successful import can verify and reuse the identical file, and another import reuses registered images. |
| Response and recovery | The database transaction includes final board readback. The HTTP response and board notification follow the transaction. The tests did not simulate response loss or a notification failure after commit. An ambiguous response calls for checking stored boards before retrying because each successful import creates a new board. |

Run the regression checks from the repository root with `pnpm exec node --import tsx --test test/app-portable-import-errors.test.ts test/app-attachments.test.ts test/api-request-schema.test.ts test/groups-db.test.ts`. The fixtures create their own databases and image directories. They cover the specified failure points and preserve existing portable parser compatibility for the tested inputs.
