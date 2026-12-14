# UI/UX review rules

Kanbalone is a small personal work board shared by a person and their AI tools. Changes should help people capture work, understand its current state, review progress, and return to work without extra ceremony.

## Existing interface is the baseline

### Layout and icons before explanatory text

- Make the next action understandable from placement, grouping, spacing and consistent icons. Minimize explanatory prose and persistent action-label text; do not add instructions to compensate for an unclear layout.
- Prefer icon buttons for familiar actions. Put actions beside their content, group related viewing actions, and separate destructive actions from routine actions. Show selected, open and disabled states visually.
- Keep concise text when icons alone cannot distinguish the choices, such as tab names, field labels and important confirmation details. Do not remove information needed to understand the result of an action merely to reduce text.
- Give icon controls descriptive tooltips and accessible names, and preserve keyboard operation and focus feedback. An icon-only visual design must not remove the meaning available to assistive technology.
- During review, check whether the layout and icons make the primary workflow understandable without reading extra instructions. If not, first improve their placement or meaning; add only the smallest necessary label or explanation.

### Follow existing components

- Keep board navigation in the sidebar and view switching beside the board title. Group contents belong in the content area.
- Reuse the existing white panels, subdued borders, green selection/action color, semantic warning colors, typography, icons, and spacing tokens. Do not introduce a second visual system.
- Use existing metadata rows for lane, Group, priority, and dependency information. Add controls only when they enable a necessary action.
- Keep frequent actions close to their content. Board configuration stays in the gear area; lane names remain editable on the lane.
- For board, lane and Group name editing, check the [single-line name contract](ui-component-contracts.md#単一行の名前編集) and [adoption status](ui-component-adoption.md#inline-name-editing). Keep low-frequency entry points discoverable by keyboard and replace the name in place; do not apply short-name cancellation rules to long-form editing or creation forms.
- Before designing a new action, check how users perform the same action in the existing UI. Match the interaction as well as the component, including direct inline editing and the trash icon for row deletion where those patterns apply. Record why a difference is necessary and have the independent reviewer assess it. Ask the user only when a consequential product choice cannot be resolved from existing goals and patterns.
- Preserve action positions when selection, archive visibility, loading, or filter state changes. Measure the whole control and adjacent controls, not only its label.
- Keep icon meanings consistent and provide accessible names and tooltips. Sort controls retain direction arrows.
- A ticket belongs to at most one Group. Related parent/child tickets share membership. Moving between Groups uses remove, then add. Do not add a one-off Undo or Group search without a separate product decision.

For a new or changed control, use the [shared UI component contracts](ui-component-contracts.md) to find its shared definition, intended variants, consumers and regression checks.

## Agent-owned evaluation

The primary agent owns routine quality evaluation. The user is not the test operator or an acceptance gate for every feature. Follow the [desktop evaluation playbook](agent-ux-evaluation.md) for task selection, a compact result record, and escalation criteria. Use one independent reviewer after the change is stable; merge with no unresolved actionable findings and passing Required checks. Release authorization remains separate.

## Cross-screen consistency

Use the [design consistency checklist](design-consistency-checklist.md) before changing shared patterns. Compare controls by role and record the baseline, exceptions, fixes and retest evidence in the ticket. Keep unverified states visible.

## Evaluation procedure

1. State the user's task, starting data, viewport, expected result, and reason the action matters.
2. Record the actual visible behavior and evidence. Separate observation, interpretation, and proposed change.
3. Check the relevant states: initial, selected, loading, success, failure, empty, cancelled, and reopened. Prioritize desktop keyboard and pointer use. Include affected themes and languages; narrow/mobile checks are low priority unless requested or needed for a regression that blocks the primary workflow.
4. Compare the smallest viable change with the current behavior. Reuse existing controls before adding new ones.
5. Have another reviewer inspect the implementation and actual screenshots. Resolve actionable findings and rerun affected checks.
6. Repeat the same task with the same data and viewport. Verify stored results as well as the visible outcome.
7. Record accept / reject / defer with reasons. Unexecuted checks remain unverified, with a next step.

Automated regression tests support this procedure; they do not establish that people find the interface understandable. AI persona simulations generate hypotheses, not evidence of a person's thoughts or feelings. Do not invent task times, click counts, or participant results. A mean score must not hide wrong-target writes or lost input.

## Per-ticket image evidence (required)

Every UI/UX ticket must have before-and-after images attached in its Kanbalone record before entering Acceptance or completion. A text-only test report, a file path, or an aggregate screenshot does not meet this requirement. Summarize the steps, results and limitations in the public PR, with links reviewers can access. Keep local tracker numbers, ticket URLs and private evidence links in the local record.

- Capture the actual UI using the same starting data, viewport, theme, and equivalent action/state. Record the baseline tag/commit and the changed revision or working-tree fingerprint.
- Include at least one labelled before image and one labelled after image per ticket. Use additional frames for input → action → result when a single frame cannot demonstrate the issue.
- Record the steps, expected result, observed difference, capture date, environment, and relevant persisted-state checks. Label simulated external adapters and injected failures.
- Keep the original captures unaltered. Annotated crops may supplement, but must not replace, the original context.
- Verify that embedded images actually load from the ticket. Store reproducible evidence outside disposable test output; document any local-only hosting requirement.
- If the baseline cannot be reproduced, explain why and keep the evidence requirement pending. Do not recreate a purported screenshot by editing pixels or inventing browser state.
- A reviewer checks whether the images support the stated result. Images do not replace behavior tests or human usability validation.

## Choosing evidence for the affected change

Choose conditions from the changed behavior before capturing; do not multiply languages, themes, widths and states mechanically. These [historical examples](evidence/ui-evidence-scope.md) illustrate the existing requirements, not exemptions from per-ticket images or saved-state verification:

| Change | Relevant evidence | Conditions to add only when affected |
| --- | --- | --- |
| Wording | Comparable Japanese and English desktop pairs, wrapping and affected focus. When the wording is part of a cancellation or save flow, verify draft preservation on cancellation and saved data after reload. | Additional themes or widths when styling, geometry or a primary-workflow regression makes them relevant. |
| Color | Both affected light/dark themes, measured contrast and unchanged geometry; inspect affected Japanese and English screens. | Additional interaction states or widths when the changed token affects them. |
| Placement | Comparable desktop pairs in affected languages; control order, adjacent controls and unchanged underlying data. | Theme checks for color changes; narrow checks for responsive changes or the existing escalation criteria. |
| Interaction | Initial before/after plus distinct input, action, failure, cancellation and reopened results as needed; verify the stored target and data after success and failure. | Extra locale/theme combinations where interaction or geometry differs; do not replace sequence or persistence checks with a single screenshot. |

Reuse links to original captures and their version/steps/results record instead of copying images and explanations. This does not remove the requirement to attach labelled before/after images to each UI ticket, verify that they load, and obtain independent image review before completion. Retain original captures; a smaller illustration set is not measured capture-time savings.

## Safety and feedback gates

- No unintended board or ticket updates, including when requests resolve out of order.
- Unsaved ticket edits survive cancelled dismissal and failed saves. Programmatic close after successful saving remains possible.
- In-flight mutations keep their initiating ticket identity. Prevent conflicting actions or ignore stale responses.
- Empty results explain the applicable conditions and offer an existing recovery action.
- Status must remain meaningful when the underlying item is filtered out or archived.
- Confirm destructive effects when needed; do not ask on every ordinary action.
- Feedback says what was observed. A browser download being started is not proof that a file was saved on disk.

## Next human validation

Human studies are optional, targeted follow-ups, not a prerequisite for every PR or release. Consider one when a consequential new interaction remains ambiguous after agent review, recurring real-use reports suggest misunderstanding, or an accessibility question requires participant experience. The user need not serve as the participant for every feature.

Select only the representative tasks needed to answer the unresolved question. Record the environment, completion, mistakes, recovery, hesitation, and participants' own explanations. Keep observations separate from interpretations. Obtain agreement before recruiting people or contacting anyone. If no participants are available, record the study as unperformed; continue unrelated work and do not label agent checks as human validation.

## Sources

- [PKSHA: AI usability evaluation](https://zenn.dev/pksha/articles/8f4d45b913ed50): connect specific states and criteria to evidence, including unverified conditions.
- [TOHFU: UX evaluation with AI skills](https://note.com/tohfu_tronica/n/ne52d958944b6): distinguish heuristic review, machine checks, and simulated behavior.
- [ZimaSpace: UI/UX design skills and tools](https://shop.zimaspace.com/ja/blogs/tech-ai-hub/10-best-ai-design-skills-tools-for-better-ui-ux): separate style discovery, design proposals, and validation; tool rankings are not product evidence.

The repository retains the [initial usability evaluation](evidence/2026-11-21/README.md) and subsequent fixes for [hidden keyboard targets](https://github.com/wamukat/kanbalone/pull/27) and [recovery after actions](https://github.com/wamukat/kanbalone/pull/28).
