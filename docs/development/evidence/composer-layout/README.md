# Composer action row and textarea help placement

Baseline `483e6fcec07b07145d111cd569f801d7137d627c`; candidate source/image hashes are in `manifest.json`. Captured 2026-12-04 using Chromium at 1440 × 1000, separate copies of the same synthetic database and equivalent drafts. No normal user data is used. Images are original captures, not mockups.

## Scope and comparable states

The comment paperclip sits on the left of one action row; Close and Send sit on the right. Task cancel and submit use the same ×/send icons, ghost/primary styles, sizes and shared action spacing. Task edit changes the accessible submit label to Save while retaining its icon. Patch fields expand above that row. The paperclip is an explicit button with `aria-expanded`; opening focuses Paste patch and closing restores paperclip focus. Existing patch drafts, upload/read errors, retry keys and send intent are preserved.

All five image-attachment textarea contexts use the same bottom-right inset help: new-ticket/full local-body editing, inline body, Task add/edit, comment composer and inline comment editing. The button sits inside a shared wrapper, outside the textarea element itself. The existing label and native textarea remain associated. Other supplemental information buttons keep their heading-side placement.

For each locale, enter `Review input draft` and capture these states:

| Suffix | Entry |
| --- | --- |
| `comment` | Current ticket → comment + |
| `patch` | Comment + → paperclip → paste the fixture diff; scroll enough to show Send |
| `task` | Current ticket → Task + |
| `new-ticket` | Board → New ticket |
| `body` | Current ticket → body pencil |
| `comment-edit` | Existing fixture comment → menu → Edit |

Each has Japanese and English light before/after captures (24 images). A Japanese dark comment pair checks the shared inset button. `interaction-long-resized.png` shows the final comment textarea after filling 40 lines, scrolling internally and dragging the native resize grip. Expanded patch captures have different scroll offsets because opening now focuses the patch textarea and the layouts differ; the same fixture, draft, viewport and Send-visible capture rule are used.

## Verification and limits

`verification.json` records all 26 comparable states. Candidate help is fully inside every textarea at right 16px and bottom 12px. A 64px text inset leaves a 16px gap before the 32px button and keeps text clear of it. Textareas resize vertically; existing larger body/Task minimum heights remain. All applicable comment action rows have identical button y positions in paperclip → Close → Send order, both expanded and collapsed. No runtime errors occurred.

Keyboard help opening/Escape focus restoration and draft retention were checked across all five contexts. The long-text interaction keeps its exact draft, fixed width and bottom-right offset after native vertical resizing. Independent review also checked internal scrolling, viewport clipping and the production `setHidden` contract with an isolated editor: hiding local body removes its button/status and closes a balloon; showing restores the same node and draft. That check made no provider call and is not an end-to-end remote import test.

Related browser verification passed 15 image/patch/smoke cases and 18 Task/keyboard/smoke cases (the smoke case appears in both runs). These include saving/reloading image comments and Tasks, delayed reads, invalid files, failed/ambiguous submissions, retry identity and draft ownership. The final smoke case checks the aligned action row and patch-input focus. The PR records full checks, independent review and final CI. Screenshots establish layout; persisted results and timing are verified by the interaction tests.
