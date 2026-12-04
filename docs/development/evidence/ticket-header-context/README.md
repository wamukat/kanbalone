# Ticket context in the detail header

Baseline: `379e08344417328e68003f01bf4dae6bf391de01`. Captured 2026-12-04 in Chromium, light theme, 1440 × 1000. The final capture uses two fresh isolated synthetic databases with matching fixtures. No existing user data was used. `manifest.json` identifies candidate source and original image hashes; `verification.json` records unchanged ticket data after viewing and browser errors.

## Reproduction and expected result

Open the synthetic ticket in Current ticket. Its priority, lane, Group and tag should be near the title, leaving the body directly below the display tabs. The baseline puts lane, tags and Group above the body; the candidate presents icons and values in a compact header row. Accessible Lane/Group labels remain available without visible label rows. Group remains a link, priority retains its inline editor, and the lane remains display-only.

Change priority through the fixture API and reload to produce a real previous-visit comparison. In Changes since last view, the candidate retains the same context header. The header represents the current ticket; it is not a duplicate of the historical comparison. The long-Group case renames the fixture Group with its expected revision, then reloads. The unassigned case is a separate ticket without Group or tags. The English case uses the same properties with an English title and Group name.

| State | Before | After |
| --- | --- | --- |
| Japanese, current | [Image](before-ja-current.png) | [Image](after-ja-current.png) |
| Japanese, changes | [Image](before-ja-changes.png) | [Image](after-ja-changes.png) |
| Long Group | [Image](before-ja-long-group.png) | [Image](after-ja-long-group.png) |
| Unassigned, no tags | [Image](before-ja-unassigned.png) | [Image](after-ja-unassigned.png) |
| English, current | [Image](before-en-current.png) | [Image](after-en-current.png) |
| 16 tags, resized desktop dialog | [Image](before-ja-dense-small-dialog.png) | [Image](after-ja-dense-small-dialog.png) |

The last pair uses the existing resize handle to reach the supported 520 × 360 minimum. Context wraps within a bounded, independently scrollable header row, preserving the body scroll area. Ordinary short context remains on one line. These are unaltered full-viewport captures; dialog height may naturally differ because its content changed.

## Interaction verification and limits

Focused E2E covers priority/title/body saves, lane change through full edit, archive restoration, hidden context during full edit, long Group wrapping, the real previous-visit tab, mouse and keyboard Group navigation, and cancelled/confirmed draft dismissal. API reads verify that navigating to a Group does not save an abandoned body draft or change membership/tags. Header links and the entire context row, including its scroll edge, do not start dialog dragging. A dense-tag regression resizes via the UI, verifies the body remains inside the dialog, drags the context edge without moving the dialog, scrolls the header and opens body editing. The final pointer-target exclusion does not change the captured geometry; the manifest records its final source hash.

Independent review also checks new-ticket context clearing, switching tickets, and keyboard/body scroll behavior at the minimum desktop dialog size. Screenshots establish placement, not persistence or measured human usability. Local runtime API and browser tests establish the recorded behaviors; no remote-provider integration or mobile usability study was performed. Earlier capture attempts used invalid fixture operations; the published images come from the subsequent fresh-database capture.
