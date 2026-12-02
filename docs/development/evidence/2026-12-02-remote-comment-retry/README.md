# Remote comment retry evidence

## Task and expected outcome

After a remote comment attempt has an uncertain result, inspect the remote issue and decide whether another send is needed. Opening the confirmation and cancelling must send nothing. Explicit retry can still duplicate a remotely accepted comment; this change prevents an unacknowledged retry, not every duplicate.

## Versions and isolation

- Baseline: `9d8ece7e4ba4a6a22fcef2e09ea499783757a164` (1.8.0), freshly exercised on 2026-12-02.
- Candidate: the same base plus this change, including the review correction; runtime content fingerprint `9f347c98836597498342b6e76e1ef9824d5192ef6714ebdc211abd3fcf77df4d`. The file list and algorithm are in `runtime.json`. All selected after images and readbacks were refreshed after that correction.
- Node 26.13.1, agent-browser Chromium, 1440 × 1000, light theme, English and Japanese. Both use separate fresh SQLite fixtures with the same ticket, comment, fixed creation date and simulated tracked issue. No real credentials, provider writes or existing user data.
- The mock increments an on-disk effect counter before rejecting its first request as an accepted write with a lost response. Its second request succeeds. The counter is evidence of mock invocations, not a real provider's transactions.
- Original screenshots are unaltered. Extra initial candidate captures remain outside this evidence set; the selected pairs use reopened dialogs with the same comparison tab state.

## Observed sequence

1. First send: both versions record one mock effect and retain the local body with `push_failed`.
2. Baseline offers “Retry push” and sends again immediately. After reload, its GET is `pushed` and the counter is two (`before-result.json`).
3. Candidate labels the result uncertain. “Review before retry” opens the warning without sending. English and Japanese cancel buttons receive focus. Cancelling closes the warning and returns focus to the review button; the counter stays one and GET stays `push_failed` (`cancel-result.json`).
4. After checking the simulated remote outcome, the explicit retry button sends once more. Reload and GET agree on `pushed`/`mock-2`, unchanged body and two effects (`after-result.json`). The possible duplicate is deliberate in this demonstration.
5. Independent review reproduced a draft-loss path in the earlier candidate: confirmation followed by editing could send the old body. The correction clears confirmation when editing begins and refuses sending from an open comment editor, with an instruction and focus returned to the textarea. A new manual pass preserved an unsaved draft and one effect, then cancelled that draft before the standard explicit retry. The E2E also saves a revised body and asserts that exact body reaches the adapter. The reviewer independently reproduced both corrected orders with a separate Japanese fixture.

| State | Before | After |
| --- | --- | --- |
| Uncertain attempt, English | [Before](before-en.png) | [After](after-en.png) |
| Uncertain attempt, Japanese | [Before](before-ja.png) | [After](after-ja.png) |
| Review confirmation | No confirmation in baseline | [English](after-confirm-en.png), [Japanese](after-confirm-ja.png) |
| Reopened after retry | [Before](before-retried-en.png) | [After](after-retried-en.png) |
| Sending while editing | Not part of the baseline capture | [Draft retained with instruction](after-edit-guard-en.png) |

The warning uses the existing inline error panel and preserves the comment text and surrounding task/body controls. Its extra vertical space is intentional. Desktop affected-language checks found no overlapping controls. These screenshots do not establish timing or persistence by themselves; the JSON readbacks and tests provide those checks. No human usability study or narrow/mobile evaluation was performed.

## Automated verification

- Candidate full check: 353 passing tests, OpenAPI lint (five existing warnings), CSS tokens, build, public types and docs build; exit 0.
- `test/app-remote-retry.test.ts`: lost response/reopen, invalid input without writes, body/link/sync token invalidation, concurrent retry, push-time edit/delete rejection, moved-ticket attribution and external success followed by local activity failure.
- `test/remote-tracking.test.ts`: stale `pushing` stays unresolved after reopening.
- `test/api-request-schema.test.ts`: both documented 409 response forms match the expected JSON shapes.
- `test/e2e/remote-comment-retry.spec.ts`: two passing Chromium language cases, cancellation focus, explicit retry/GET/reload, and an English delayed-409 response after switching tickets that must not refresh the new target.
- The expanded E2E initially assumed reopening an edited comment would select the current-ticket tab. The existing comparison view instead correctly showed the saved change. The test now selects the current-ticket tab before checking its controls; this did not require a product behavior change. Initial failures were retained separately from the corrected run.
- After this evidence is added, the final full receipt, independent review and CI must cover the final PR content. Review/CI outcomes belong in the PR rather than being assumed here.

## Reproduction and limitations

From the intended checkout with its dependencies and built public assets, run `FIXTURE_DIR=/absolute/new/temporary/directory node --import tsx docs/development/evidence/2026-12-02-remote-comment-retry/server.mjs`. For the baseline, use this same script with the baseline checkout as cwd. It refuses an existing database. Open the printed origin at `/tickets/1`, select the language, and follow the sequence above. Inspect `effects.json` and `GET /api/comments/1` after each operation; reload before the final capture. Stop the server after evaluation.

There is no provider reconciliation endpoint. Old `pushing` records, including local save failures after a successful remote write, remain blocked from resending and need inspection/recovery work. A ticket/board cascade can remove local data during an in-flight remote request; this patch does not cancel a request already sent. Redmine's post-write confirmation read and import backlink flow were inspected in source, not exercised against real services. Backlinks are separate from this local-comment retry endpoint. These remaining audit axes stay pending in the operation inventory.
