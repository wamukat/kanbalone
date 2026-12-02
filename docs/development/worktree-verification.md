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
