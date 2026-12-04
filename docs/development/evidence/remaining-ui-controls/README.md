# Routine action icons and section help

Baseline: `494c41a3c3ea2530ce60ef80e674ece84a073541`. The source hashes in `manifest.json` describe the initial candidate product at `d99a5b4`. The later comment composer comparison supersedes the comment-editor states in this set. Chromium, 1440 × 1000, light theme, Japanese and English. A supplementary dark capture checks the expanded help treatment. All boards, tickets, Groups, tags and comments are synthetic and separate from normal user data.

## Comparable captures

Each entry has `before-ja-`, `after-ja-`, `before-en-` and `after-en-` PNGs with the following suffix. Original images are retained without compositing or pixel changes.

| Area | Suffixes | Reproduction and expected result |
| --- | --- | --- |
| Detail and input | `detail`, `body-editor`, `comment-editor` | Open the fixture ticket's Current ticket tab; open body editing, cancel, then open comments. Pencil and +/× replace entry labels. Input remains inline; body Save/Cancel remain explicit. Attachment guidance is initially collapsed. The comment editor images capture the first pass before the follow-up below. |
| Group | `group`, `group-empty` | Select populated Desktop improvements or Empty group; wait for the selected heading. Distinct list-plus/file-plus-2 actions and a pencil; empty Group delete stays separated. |
| List | `list-empty`, `list-selected` | Open List, then select Review ticket. Repeated guidance is removed; selection counts and move/archive/delete icons remain. No new tag action. |
| Settings/tags | `settings`, `tags` | Open settings and wait for opacity 1; separately enable sidebar tag editing. Data actions and completion edit are icons; updater help is collapsed. Tag active state and per-tag pencil remain. |
| Previous view | `comparison` | Open ticket, reload in the same browser context, select Changes since last view. Dates and no-change status remain; browser-scope explanation moves behind i. |
| PR/MR | `links` | Open Link MR/PR. URL and commit/cancel stay visible; explanatory scope is behind heading i. |

Observed: the expected controls and retained state are visible in both languages. Capture waits use the selected Group heading, loaded inputs and settings opacity, not merely a button that can exist in both old and new states. Comparison dates reflect real capture times and therefore differ between baseline and candidate. No clock or stored visit history was fabricated. First viewing has no prior comparison tab; comparison evidence is from reopening. The sidebar behind the ticket is incidental, while its data, theme and viewport match.

## Interaction evidence

`primary-verification.json` records the primary check. `interaction-*.png` show expanded help, a controlled failure, saved content and dark help.

- Attachment, updater, comparison and PR/MR help: keyboard Enter opens, moving focus inside the same section and Escape closes and returns focus to i. PR dialog remains open.
- Inline body: controlled PATCH 503 preserves draft and visible error; Ctrl+Enter retry succeeds; reload and API match the exact saved text.
- Comment: Post comment saves; reload and API contain the posted text.
- PR input: an Issue URL is rejected with a visible error; no external request is needed.
- Import: keyboard Enter triggers the file chooser. Export: the download is saved and parsed as JSON, not merely observed as started.
- No browser runtime errors were recorded in this sequence.

Focused E2Es cover image paste/drop and rejected uploads, Group description/membership, list mutations, completion-lane consequences, updater persistence, previous-view storage failures and PR/MR linking/unlinking with persistence and failed saves. The initial run passed 45 of 49 scenarios. All four failures were resolved: an attachment assertion was scoped to its editor, the export name assertion was updated, updater help now preserves an inline draft, and List toolbar padding preserves the unselected height. Reruns passed attachment rejection (1), completion/updater settings (8), and layout/UI smoke (13). The last group includes Group layout and Japanese/English desktop workflows. Unit tests, public JavaScript types, CSS token checks and diff checks passed; final full validation and Required CI results are recorded in the PR. External providers use mocks; no external comments are sent. Narrow/mobile human usability studies are not part of this desktop change.

The updater test confirms that moving between its textbox and help keeps the draft, closing help with Escape returns focus to i, ordinary Escape from the textbox cancels, and outside clicks still cancel. Other name editors use the original form boundary. The primary measured the List toolbar at 37.796875px in both selected and unselected states, in both languages. The selected List and settings captures were refreshed after that fix.

Independent review found that a form-wide attachment help boundary intercepted tag-picker Escape. The final fix associates help only with its textarea and i button, leaving other pickers' Escape behavior intact. The regression checks tag options close while help stays open, then textarea Escape closes only help and keeps the draft/dialog. IME keyCode 229 is ignored like existing editor handlers. This event-scope fix does not change the pictured states; the manifest contains the final source hashes. The independent reviewer inspected all 52 images, directly verified the fix and keyboard Space/IME behavior, and passed all 13 existing board/lane/Group name-editor scenarios.

The first full Chromium CI run passed 427 of 428 scenarios. The comment-edit keyboard test still expected Tab to skip directly from the textarea to Cancel. It now explicitly checks the added attachment-help tab stop, Enter/Escape and restored focus, followed by Cancel then Save; its saved-comment API and deletion assertions remain.

The comment composer follow-up uses the same send icon for a comment and a comment with a patch. The composer × moves beside Send while the form is open. A separate patch × collapses its fields and preserves the draft; the trash icon removes it. The paperclip stays highlighted while a patch draft is present. New comment and patch comparisons supersede the initial comment-editor images.

## Retained text inventory

| Area | Text retained and reason |
| --- | --- |
| Detail/input | Body tabs, current/remote context, no-description and empty-comment state; Comment and patch field labels; Save/Cancel and comment menu choices; upload status/errors and external-send confirmations. These identify content, state and the commit decision. Save shortcut hints move to tooltips. |
| Group | Active/All, counts/status, empty messages, Read more/Show less, Markdown/Preview, fields, search/selection count and Add/Create/Save/Cancel confirmations. These distinguish filters, disclosure, input and commits; the toolbar entries use icons. |
| List | Column labels, total/selected counts, filtered-empty state, move destination, destructive targets and confirmation actions. These identify scope and consequences. No tag-management or bulk-tag feature was introduced. |
| Settings/tags | Section headings/current values, completion-lane names/Not configured, completion consequences and Apply/Cancel, delete target/confirmation, tag empty state/edit fields. Inline board name/updater and the sidebar tag location are preserved. |
| Previous view | View/tab names, previous/current dates, first-view/no-change/update/storage errors, diff labels and meaningful disclosure such as Show all activity. These identify comparison state and context; the history entry remains an icon. |
| PR/MR | URL label and target preview, Link/Cancel, unlink target and consequence, errors, linked refs/status and actual external-send decision. Only the general integration explanation is collapsed. |

Screenshot evidence is attached separately to each tracking ticket before completion; attachment bytes and browser decoding are verified. Screenshots alone are not asserted as proof of saving, timing or persistence.
