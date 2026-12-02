# UI/UX changes

For each UI/UX ticket, capture and attach before-and-after screenshot evidence before moving it to Acceptance or marking it complete. Follow [the UI/UX review rules](docs/development/ui-ux-review.md#per-ticket-image-evidence-required).

Use comparable task data, viewport, theme, and UI state. Record versions, reproduction steps, expected/observed results, and limitations. For interaction bugs, include the relevant sequence and verify stored results; a single screenshot is not proof of persistence or timing. If a before state cannot be reproduced, state the reason instead of fabricating it. Keep existing user data separate from evaluation fixtures.

# Development and release workflow

Follow the team rules in [the release guide](docs/en/developer/release.md#team-operating-rules) ([日本語](docs/ja/developer/release.md)). Use short-lived branches and reviewed PRs for all changes. Require an independent sub-agent review with no unresolved actionable findings and passing Required checks before merging. The agent merges reviewed PRs without waiting for user acceptance in chat. GitHub approval counts are not required. If the reviewed content changes, review the affected diff again; do not use administrator bypass for routine work. Complete bilingual release notes before merging the release preparation PR, record local candidate verification after dry-run, and publish only within the user's release authorization. Tags are created by the release workflow, not pushed manually to trigger publication.

Use descriptive branch names, commit messages, and PR titles. Keep local Kanbalone tracking numbers, ticket URLs, and local-only references out of those fields, PR descriptions, and public documentation. Use verified GitHub PR or issue links for public tracking and keep local references in the local tracker or handoff. Summarize the verification in the PR so it can be read independently.

# Agent-owned UX evaluation

Use the [desktop evaluation playbook](docs/development/agent-ux-evaluation.md) for UI changes. The primary agent checks the user outcome, actual interaction and persisted result; one independent reviewer assesses the evidence. Do not require the user to evaluate every feature. Human studies are optional targeted follow-ups, never replaced by invented participant observations.

# Working efficiency and priorities

- Continue authorized ticket work sequentially without stopping for per-ticket user acceptance, including routine UI decisions consistent with existing patterns. Use lightweight mock/design checks when useful and have the independent reviewer assess the result; do not turn them into a user-approval checkpoint. Record genuine external blockers and continue other actionable tickets.

- Prioritize desktop PC workflows. Narrow/mobile layouts are low priority unless the user explicitly requests them or this change introduces a regression that blocks the primary workflow. Record unrelated existing layout issues as low-priority follow-ups instead of expanding the current task.
- The primary agent owns planning, bounded assignments, and final verification.
- For implementation tasks, delegate focused discovery to explorer when needed, implementation to fixer, and independent review of the stable patch to checker. Do not start all three concurrently by default. Simple tasks may skip explorer.
- Keep one writer per worktree. Give each agent the exact worktree, scope, acceptance criteria, and relevant base/head. The checker must be independent of the fixer.
- Read concise agent summaries first. Inspect the final diff, required evidence, and checks before concluding; request targeted evidence when a summary is insufficient.
- Read only the latest handoff section first. Consult older logs and previously reviewed files only for a specific unresolved question. Prefer concise findings, file paths, and diffs over repeatedly forwarding full context.
- Consolidate implementation before independent review. Use apply_patch for edits; the PostToolUse hook runs pnpm test after every editing tool call. If hooks are unavailable or untrusted, run the same command manually after each edit and report the limitation.
- Treat a multi-file apply_patch call as one edit operation. Wait for its tests before the next edit. Investigate failures without reverting unrelated user changes.
- Post-edit tests do not replace required build, type, lint, E2E, UI evidence, or CI checks. Run those as required for the completed change, and rerun affected checks after subsequent changes.
- After review-driven changes, ask checker to review the affected diff again. Preserve the existing independent-review and Required-checks merge requirements.
- Preserve verification of data integrity, saving, concurrency, and the main user workflow. Keep required UI evidence, but capture only the comparable states needed to establish the result. Do not grow a verification matrix for speculative edge cases unrelated to the change.
- Keep progress reports short and focused on new findings, blockers, or completed milestones. Avoid repeating plans, known results, or unchanged status checks.
- Immediately before push or PR/MR creation, inspect staged, unstaged, and untracked files. Treat unexpected uncommitted files as a possible anomaly: determine their origin, scope, and whether work was omitted. Commit intended changes or record why unrelated work is safely isolated; never hide the anomaly with an indiscriminate commit, stash, or deletion.
