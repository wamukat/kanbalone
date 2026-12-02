# Structured event atomicity and read errors

An isolated SQLite probe on `42e044a58a2fec4b1f27262f3f1c42e0412663b5` rejected the board timestamp update after event insertion. POST returned 400 with the injected storage message, but the event and its sequence increment remained. Comparing all 28 fixture tables identified changes in `ticket_events` and `sqlite_sequence`. Temporarily unavailable event/activity tables also produced misleading 404 responses for an existing ticket.

Run `node --import tsx --test test/app-ticket-event-failures.test.ts` with the repository Node version. Synthetic temporary databases keep evaluation records separate from user data.

- A real SQLite trigger rejects the board update after insertion. The API returns generic 500 and all 28 tables, including the sequence table, match their initial rows.
- Triggers silently skip insertion or board update, or delete the inserted event before readback. Runtime checks require one inserted row, one board update and a present result. Each case returns generic 500 and rolls back all stored rows; an ignored insert cannot return a previously inserted event as a new success.
- A readback fault is injected after observing the second inserted row, with misleading status/code properties. The same rollback holds. Reopening the API preserves the prior event and rows; the next successful event gets the next original ID.
- Temporarily renaming event/activity tables exercises actual SQL read failures. Both return generic 500. True ticket absence keeps the existing code-less 404 body.
- Retained activity for a deleted ticket remains readable in full, compact and bounded forms. Events for the deleted ticket still return 404.
- Two successful identical requests create two events. No idempotency key or automatic retry safety is introduced.

The transaction ends before route-level notification and response serialization. A failure after commit or response loss can therefore leave a saved event. Read the current event list before deciding whether to retry. This evidence does not establish all event/history concurrency or provider recovery contracts; the inventory keeps those broader axes pending. No UI behavior, normal runtime, or external service was changed.
