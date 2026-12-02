# Unresolved remote comment reconciliation

## Task and success

Recover a comment whose external send may already have completed, without sending it again. The person supplies the existing remote comment ID, reviews the verified destination and ID, then explicitly associates it. This confirms the current association; it does not prove which send attempt created the remote comment.

## Versions and isolation

- Baseline: `1b70d3419666cc65425d5cced662f62bc1d577e2` (1.8.0), before this feature.
- Candidate: `6bd10cfffa03cab06250051b9d77c2bae5f0cdf8` plus the review corrections. [runtime.json](runtime.json) contains the precise file hashes, aggregate algorithm and candidate diff hash. The captured runtime fingerprint is `b5bded753e08d8ae1c09232618b1a94fbef2b1d7332eab6e937e6ebf3d0f7ef3`.
- Captured on 2026-12-02 UTC with Node 26.13.1 and agent-browser Chromium, 1440 × 1000, light theme, Japanese and English.
- Separate fresh synthetic SQLite fixtures use the same board, ticket, body, comment creation time and simulated provider. No existing user data, real credentials or real provider requests are used.
- Both start with one successful mock send returning ID 501, followed by an injected local activity failure. The HTTP result is 500 and the local sync remains `pushing`. Reloading does not resend.
- All images are original, unaltered 1440 × 1000 captures. Dialog geometry is x=360, y=48, width=720. Japanese initial pairs are first-open states. English initial pairs are language-reloaded states, with the existing “Changes since last view” tab present and “Current ticket” selected.

## Observed sequence

1. Baseline has a “Pushing” pill and no recovery control. [before-result.json](before-result.json) confirms that reloading preserves the unresolved state and one mock send.
2. Candidate adds “Check remote comment.” Entering 501 and verifying shows the destination and ID, with an explicit warning that the original send attempt remains unknown.
3. Cancelling the Japanese confirmation returns focus to the check button. The complete comment view remains equal to its initial value, no reconciliation activity exists and the send count remains one: [cancel-result.json](cancel-result.json).
4. In English, a trigger rejects insertion of the reconciliation activity. Confirming returns 500, followed by a successful single-comment GET. The input retains 501 and focus, with guidance to check again. An actual comparison found all 28 stored tables, including `sqlite_sequence`, equal to the pre-confirmation snapshot. The comment remains `pushing`: [failure-result.json](failure-result.json).
5. After removing the trigger, verifying again and explicitly confirming saves `pushed` / remote ID 501. The body is unchanged, exactly one reconciliation activity exists, and the total mock sends remain one. Five read-only lookups were used across the full sequence. Focus returns to the comment article. Reload and API readback agree: [after-result.json](after-result.json).

| State | Before | After |
| --- | --- | --- |
| Unresolved, Japanese | [Before](before-ja.png) | [After](after-ja.png) |
| Unresolved, English | [Before](before-en.png) | [After](after-en.png) |
| ID entry | No recovery input | [Japanese](after-input-ja.png) |
| Explicit association review | No confirmation | [Japanese](after-confirm-ja.png), [English](after-confirm-en.png) |
| Local save failure | Not available | [ID retained and recheck guidance](after-failure-en.png) |
| Reopened after association | Unresolved in the baseline | [Stored result](after-saved-en.png) |

The added panel uses the existing controls and keeps the comment body visible. The selected desktop states have no observed overlap or horizontal overflow; the failure state still displays both actions. Screenshots alone do not prove persistence, timing or absence of remote writes. The JSON readbacks, mock counters, SQL comparisons and regression tests supply those checks.

## Review corrections and automated checks

Independent review found an apply-response-loss recovery loop, asynchronous focus theft, a conflict message hidden with the composer closed, an overbroad duplicate guarantee, and acceptance of incomplete provider dates. These were corrected before the after captures.

The affected E2E tests cover both languages, cancellation, failed saves, existing inline-editor and new-comment drafts, focus, ticket switches, a committed apply with its browser response aborted, reading back a different actual ID, and a visible conflict toast. A further test holds the provider read, aborts the browser response before commit, observes an initial GET still returning `pushing`, then allows commit and verifies recovery after the next lookup returns a stale-state conflict. That sequence retains the draft, records one association and sends nothing remotely.

- `test/app-remote-reconciliation.test.ts`: preview/apply, two app instances sharing SQLite, late send outcomes, duplicate ID checks, stale state, atomic rollback/reopen, operation attribution, malformed dates and UTC normalization.
- `test/remote-comment-lookup.test.ts`: provider-specific ID/parent checks, credentials, unsafe/mismatched IDs and Redmine acceptance without guessing a journal.
- `test/e2e/remote-comment-reconciliation.spec.ts` and `remote-comment-retry.spec.ts`: existing retry compatibility and the interaction cases above.
- The stable corrected candidate passed 369 unit/API tests. The nine affected E2E cases and the added delayed-commit case passed in separate runs before these captures. The final full check, combined E2E run, independent image review and Required checks must cover the final PR contents; their final outcomes belong in the PR.

## Reproduction

From the intended checkout, with dependencies and built public assets:

```sh
FIXTURE_DIR=/absolute/new/temporary/directory node --import tsx docs/development/evidence/2026-12-02-remote-comment-reconciliation/server.mjs
```

The script refuses an existing database and prints a loopback origin. Open `/tickets/1`, use a 1440 × 1000 light desktop viewport and follow the sequence above. For before captures, use the baseline checkout as the working directory and pass the absolute path to this script in the candidate checkout (the baseline does not contain it):

```sh
cd /absolute/baseline/checkout
FIXTURE_DIR=/absolute/new/baseline-fixture node --import tsx /absolute/candidate/checkout/docs/development/evidence/2026-12-02-remote-comment-reconciliation/server.mjs
```

The script imports application source from the working directory; its optional lookup method is unused by the baseline. The fixture directory records `initial.json`, `effects.json` and candidate `lookups.json`.

To reproduce the local save failure, use a separate SQLite connection to the fixture database immediately before confirming:

```sql
CREATE TRIGGER fail_reconciliation BEFORE INSERT ON activity_logs
WHEN NEW.action = 'remote_comment_reconciled'
BEGIN SELECT RAISE(ABORT, 'synthetic reconciliation history failure'); END;
```

Read the comment and compare stored rows before/after the rejected confirmation, then `DROP TRIGGER fail_reconciliation;`, verify the ID again and confirm. Inspect `GET /api/comments/1`, the `remote_comment_reconciled` activity and mock counters after reload. Stop the server after evaluation.

## Limits and judgment

The primary desktop sequence is accepted for the observed task, subject to final independent evidence review. No human study, dark-theme matrix, narrow-layout evaluation or real-provider integration was performed. The UI manual sequence uses reload and a new SQLite read connection; restart and multi-instance races are covered separately by isolated automated tests.

Duplicate protection compares the normalized **stored** destination tuple. GitLab project-path and numeric-project-ID aliases can still represent the same physical project as different stored destinations; this feature does not canonicalize or migrate those links. Mixed old/new writer processes, history persistence after the target has been deleted, and a remote edit between provider GET and local commit are not guaranteed. The API never resets unresolved state for a blind resend. These limits and broader audit cells remain open.

