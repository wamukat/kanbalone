# UI/UX changes

Prefer interfaces that are understandable from layout and consistent icons, with as little explanatory text and persistent action-label text as possible. Use placement, grouping, spacing and visual hierarchy before adding prose. Keep concise text where an icon alone would be ambiguous, including meaningful tab and field names. Preserve tooltips, accessible names and necessary confirmation details. Apply this policy to implementation and review; see [the UI/UX review rules](docs/development/ui-ux-review.md#layout-and-icons-before-explanatory-text).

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
- Choose the smallest agent workflow that fits the task's uncertainty, impact, and handoff cost; do not invoke every role by default.
- Questions, ticket registration, and straightforward read-only checks: the primary agent handles them directly. Use explorer only for a bounded search that would otherwise require substantial reading; checker is not required when no repository change is proposed.
- Small changes with a known cause and understood callers, including wording, configuration, and localized fixes: the primary agent implements, then an independent checker reviews. Skip explorer and fixer when delegation would repeat work already understood.
- Broad investigation or an unfamiliar subsystem: give explorer a specific search question and request paths, callers, tests, and uncertainties. The primary agent decides the approach; explorer's summary is evidence, not a substitute for design or risk assessment.
- Substantial implementation with a clear scope and acceptance criteria: delegate to one fixer when this keeps implementation detail out of the primary context. The primary agent may implement directly when requirements are still evolving or handoff would duplicate most of the work. An independent checker reviews the stable result.
- High-impact changes involving persistence, concurrency, deletion, migrations, API compatibility, or external writes require explicit failure scenarios and verification evidence, even when the patch is small. Use deeper primary analysis and checker review; do not automatically add more agents.
- Default to sequential discovery, implementation, and review. Parallel agents are justified only by concrete independent questions or non-overlapping work; record the reason briefly. Keep one writer per worktree.
- At assignment time, state the selected workflow briefly without asking for routine user approval. Give agents only the context needed for their task, plus evidence locations; request concise results rather than full logs.
- If scope grows, an agent reports material uncertainty, or a fix fails to address the cause, the primary agent reassesses the plan before another delegation. Do not cycle the same task through agents without new evidence.
- Use the configured role models when available. If a role or model cannot be selected, report the limitation and use an available agent or direct implementation while preserving independent review. Never claim a model was used without confirmation.
- Keep one writer per worktree. Give each agent the exact worktree, scope, acceptance criteria, and relevant base/head. The checker must be independent of the fixer.
- Read concise agent summaries first. Inspect the final diff, required evidence, and checks before concluding; request targeted evidence when a summary is insufficient.
- Read only the latest handoff section first and compare it with current Git and relevant ticket/API state before acting. Consult older logs and previously reviewed files only for a specific unresolved question. Use the [concise evidence and handoff format](docs/development/worktree-verification.md#report-evidence-once-and-hand-off-current-state); link detailed records instead of copying them.
- Use apply_patch for edits. The PostToolUse hook records pending verification in each affected worktree. Verify a coherent change before handing it to the reviewer. Follow the [worktree verification commands](docs/development/worktree-verification.md) and investigate failures without reverting unrelated changes.
- For ordinary changes, run focused tests for the affected behavior and representative user journey. Cover persistence, failure and concurrency risks when relevant. Keep required UI evidence. Coordinate test ownership to avoid duplicate runs.
- Before pushing or opening a PR, run the [PR check](docs/development/worktree-verification.md) and confirm `status --require-commit` on the exact candidate. Preserve unrelated local changes in their own worktree. Reserve the full suite, all Chromium scenarios and Docker upgrade/restore matrix for each requested release dry-run. A PR check never replaces release verification.
- After review-driven changes, ask checker to review the affected diff again. Preserve the existing independent-review and Required-checks merge requirements.
- Preserve verification of data integrity, saving, concurrency, and the main user workflow. Keep required UI evidence, but capture only the comparable states needed to establish the result. Do not grow a verification matrix for speculative edge cases unrelated to the change.
- Keep progress reports short and focused on new findings, blockers, or completed milestones. Avoid repeating plans, known results, or unchanged status checks.
- Immediately before push or PR/MR creation, inspect staged, unstaged, and untracked files. Treat unexpected uncommitted files as a possible anomaly: determine their origin, scope, and whether work was omitted. Commit intended changes or record why unrelated work is safely isolated; never hide the anomaly with an indiscriminate commit, stash, or deletion.
