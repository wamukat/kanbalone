# Comment and patch composer controls

This follow-up supersedes the comment-composer states in [the initial action-icon review](../remaining-ui-controls/README.md). Baseline: `7d0f77a13df857f421f5b50b561f11e4f015bbed`. The initial product source is unchanged between `d99a5b4` and that baseline. Candidate source/image hashes are recorded in `manifest.json`.

All captures use Chromium at 1440 × 1000, light theme, Japanese and English. Baseline assets were exported from Git and served against a backup of the same synthetic evaluation database used by the candidate. Normal user data was not used. Screenshots are original captures, not composited mockups.

## Reproduction and observations

For each locale, open the fixture ticket's Current ticket tab, open the comment composer and enter `Review comment draft`. Scroll only enough to keep the send control visible.

- `before/after-{ja/en}-comment.png`: the plain-comment submit changes from text to the same 32px send icon used with a patch. The single composer close control moves beside it, before Send. When hidden, that same control returns to the original + entry.
- `before/after-{ja/en}-patch.png`: open the paperclip. Send retains its icon and styling. An explicit × beside the patch fields makes collapsing them discoverable. The original baseline did collapse on a second paperclip click; the issue was the absence of an explicit close affordance, not an asserted native-toggle failure.
- `before/after-{ja/en}-closed-patch.png`: enter a valid unified diff, then collapse the patch fields. On the candidate use the explicit ×. Comment and patch drafts remain. The highlighted paperclip and its accessible name identify the attached draft; the send control remains unchanged. Removing the attachment is a separate trash action.

The patch-expanded captures are scrolled to the send controls, so the upper ticket body is partially above the scroll viewport. This is the same reproducible state in both phases. The underlying ticket/comment data and viewport are identical; layout height changes are the intended result.

## Behavior verification

`primary-verification.json` records an independent primary sequence. It verifies one close control immediately before Send, focus restoration and retained comment/patch through both fold operations. Send keeps the exact same class, SVG, no visible text and 32 × 32px dimensions for ordinary and patch submissions.

The primary injected one 503 response before posting a collapsed patch. The draft and visible error remained (`interaction-failure.png`). Retrying reused the same idempotency key; exactly one linked comment was saved. After reload, the API returned the saved comment and the exact patch bytes (`interaction-saved.png`). No runtime errors occurred. The synthetic API write is separate from ordinary user data.

Focused browser tests additionally cover an unfinished patch-file read while collapsed, prevention of premature post, retained file and Git references after composer folding, unknown-result retry, removal without clearing the comment, plain-comment saving, image attachments and keyboard navigation. Test results and independent review are recorded with the PR before merging. These images alone are not proof of persistence or retry safety.

The submit accessible name/tooltip still distinguishes a plain comment from an implementation record, while the visual button design stays identical. Field labels, errors, pending status, remote-send targets, saved-record metadata and confirmations remain visible; no additional dialog is introduced for folding the input.

## File-read failure while collapsed

The failure fixture has identical content but incidental local IDs differ: baseline #4 and candidate #3. An initial capture-script response-shape error created an unused baseline fixture before capture. No product data or screenshot pixels were modified to conceal that difference. A separate dark-theme check confirmed accent state visibility (5.36:1 glyph/background contrast) and keyboard focus restoration; these comparable screenshots use light theme.

`before/after-{ja/en}-file-error.png` use a separate matching synthetic ticket, the comment `Keep this intended patch report`, and an invalid UTF-8 file whose read is delayed until after collapsing the patch fields. The baseline hides the error and attempts a plain-comment POST. The candidate keeps the error visible outside the collapsed fields, retains attachment intent, and prevents any POST until replacement or explicit removal. `file-error-verification.json` records both outcomes. Evaluation intercepts block the baseline POST; no mistaken comment is stored. Removing the patch preserves the comment and clears the resolved file error, while unrelated submission errors remain.

Focused follow-up verification: 33 related browser cases passed before the additional file-error safeguard; all eight implementation-record cases were rerun after that safeguard and recovery fix. Independent review verified the failed-read sequence and replacement/removal recovery. Full checks and final CI are recorded in the PR. Images alone do not establish timing or persistence.
