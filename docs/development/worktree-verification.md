# Verify changes in the affected worktree

The Codex edit hook records pending verification for each Git worktree touched by `apply_patch`. Use absolute paths when editing across worktrees. Relative patch paths use the hook event's working directory. Edits outside Git, such as a local session handoff, receive separate feedback and need their own review.

From the affected worktree root, verify a coherent change with the appropriate command.

- If the edits affect only test files, run `python3 .codex/hooks/test_after_edit.py unit --test test/<name>.test.ts`. Specify each affected test with `--test` and exercise the changed behavior.
- For simple prose, run `python3 .codex/hooks/test_after_edit.py unit`. The checkpoint runs `git diff --check HEAD` and `pnpm docs:build` for eligible Markdown. Review new files manually because Git's diff only checks tracked or staged files.
- For source code, configuration, dependencies, CI, hooks, schema, code examples, and uncertain scope, run `python3 .codex/hooks/test_after_edit.py full`. A unit request outside the supported scope falls back to this full check. Existing dirty files participate in scope assessment.

Before opening or updating a PR, use `python3 .codex/hooks/test_after_edit.py full` to run `pnpm check` and create a full receipt when a current one is missing. A successful full fallback from a unit request already provides that receipt. Use `full` if the earlier check was run through standalone `pnpm check` and the receipt is missing. Run applicable E2E, manual workflow and persistence checks and retain relevant UI evidence.

Use `python3 .codex/hooks/test_after_edit.py status --require-full` to confirm a full receipt for the current worktree before handoff. After committing, use `python3 .codex/hooks/test_after_edit.py status --require-commit` immediately before pushing or opening the PR. The commit check additionally requires the worktree and index to match HEAD. A full receipt remains valid after committing the same content. If unrelated local changes prevent that match, preserve them and verify the candidate in a clean isolated worktree. Independent review, re-review after changes and Required checks still apply.

The fingerprint covers tracked files and non-ignored untracked files, including executable flags and symlink targets. Ignored dependencies such as `node_modules` are outside that file set. A symlink in the file set must refer to a regular file that the same fingerprint covers. A link to an external, ignored, or missing target leaves verification incomplete.

The latest receipt lives under the worktree's private Git metadata. The status command shows pending, running, failed or verified, with the latest scope and command results where available. Verification at unit or docs level leaves the full requirement open. A failed, interrupted or stale check leaves verification incomplete. If a tool cannot attribute an edit, confirm all affected worktrees and run full verification in each one.

Changes to the hook definition may require review and trust in Codex's `/hooks` interface. Inspect the actual hook source and worktree, especially in a linked checkout. If the hook is unavailable, untrusted or still resolves to an older checkout, report the limitation and run full verification manually from the affected worktree. [Codex hooks documentation](https://learn.chatgpt.com/docs/hooks)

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
