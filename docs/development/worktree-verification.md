# Verify changes in the affected worktree

The Codex edit hook records pending verification for each Git worktree touched by `apply_patch`. Use absolute paths when editing across worktrees. Relative patch paths use the hook event's working directory. Edits outside Git, such as a local session handoff, receive separate feedback and need their own review.

## Ordinary pull requests

Run the relevant tests in the affected worktree. Select tests by behavior, including existing callers and the main user journey. For changes to storage, migrations, backups, concurrent writes or container behavior, exercise the affected failure and recovery paths before merging. Retain the required UI evidence.

Run `python3 .codex/hooks/test_after_edit.py pr` on the stable patch. This checks lint and both TypeScript projects. Add `--test test/<name>.test.ts` for each related unit or API file that has not already run on these inputs. Run relevant Chromium scenarios separately with `pnpm exec playwright test test/e2e/<name>.spec.ts`. Coordinate with the implementer to avoid repeating focused checks. CI also runs the PR check with added or modified unit and API test files.

After committing, run `python3 .codex/hooks/test_after_edit.py status --require-commit` before pushing or opening a PR. It accepts a PR or full receipt only when the verified contents, index and HEAD match. Use an isolated worktree for unrelated edits. Independent review, re-review of changes and Required checks still apply.

For intermediate checkpoints, `unit` runs only specified tests on a test-only change or checks documentation on a simple prose change. Other scopes fall back to the PR check. A unit or docs receipt alone cannot satisfy the commit gate.

## Release verification

On each requested release dry-run, the release workflow runs full checks on the exact target SHA, including Chromium, distribution and Docker persistence, upgrade and restore checks. For local diagnosis, `python3 .codex/hooks/test_after_edit.py full` runs `pnpm check`. Use `status --require-full --require-commit` to require that full local receipt for HEAD. Neither local receipts nor PR results replace the release workflow.

The fingerprint covers tracked files and non-ignored untracked files, including executable flags and symlink targets. Ignored dependencies such as `node_modules` are outside that file set. A symlink in the file set must refer to a regular file that the same fingerprint covers. A link to an external, ignored, or missing target leaves verification incomplete.

The latest receipt lives under the worktree's private Git metadata. The status command shows pending, running, failed or verified, with the latest scope and command results where available. Verification at unit or docs level leaves the commit requirement open. A failed, interrupted or stale check leaves verification incomplete. If a tool cannot attribute an edit, confirm all affected worktrees and run PR verification in each one.

Changes to the hook definition may require review and trust in Codex's `/hooks` interface. Inspect the actual hook source and worktree, especially in a linked checkout. If the hook is unavailable, untrusted or still resolves to an older checkout, report the limitation and run PR verification manually from the affected worktree. [Codex hooks documentation](https://learn.chatgpt.com/docs/hooks)

## Report evidence once and hand off current state

For a small change, one short paragraph can cover **revision → evidence → pending → next action**. Identify the base/head and relevant dirty scope; for uncommitted work, also include the existing receipt fingerprint or a reference to the exact candidate diff. Link the evidence and state its result, limitations and next concrete action. Use verified, failed or unverified accurately. A check that was interrupted or could not run is unverified. Do not turn a stale completion note into proof for the current revision.

On resuming, read the latest handoff section and compare it with current Git and relevant ticket/API state. Consult older material only for an unresolved question. A changed diff needs affected re-review, and old checks or reviews remain evidence for their recorded revision until their applicability is established.

Separate **executed independently** from **provided evidence inspected**. A reviewer who reads a passing log has assessed that evidence, not rerun the command. For high-impact changes, name the relevant failure scenarios and which were independently reproduced, inspected or remain unverified. Investigate a material gap before concluding; do not repeat the whole suite just to duplicate an existing record.

| Record owner | Keep here; link from other records |
| --- | --- |
| Local tracker | Current task status, decision or blocker, PR/evidence reference and next action. |
| Public PR | Behavior and compatibility impact, implementation, independent review and CI status, with evidence links. Exclude local tracker URLs and private paths. |
| Evidence artifact | Reproduction steps, revision, original output/images, observed results and limitations. |
| Local handoff | Current worktree/branch/head, relevant dirty or paused work, latest decision, pending verification and next action. Link detailed records instead of copying them. |

Update the owning record when its state changes, especially after review, merge, a blocker or a pause. A review request needs only the purpose, exact worktree/base/head, affected diff, verification/evidence and material risks. A plan or handoff that stops before completion must show which applicable review, Required checks and authorization gates are still pending, preserving the scope of any completed checks or existing authorization; it does not itself authorize merge or publication.

The evidence-first reporting rationale is also described in [pstack's verification guide, v0.15.50](https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/docs/guide/06-verify-and-ship.md). The revision is pinned; Kanbalone's existing team and authorization rules remain the operating contract.
