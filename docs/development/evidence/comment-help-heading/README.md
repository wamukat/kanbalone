# Comment image-help placement

Captured 2026-12-04 in Chromium, 1440 × 1000, light theme, Japanese and English. Baseline `3a0647030cab6870529a719ed40854692b5a0fa0`; candidate source and image hashes are in `manifest.json`. Both servers use separate copies of the same synthetic evaluation database. No normal user data is used.

Open the fixture ticket's Current ticket tab, open its comment composer, enter `Review comment draft`, and scroll enough to show Send. `before-{ja,en}.png` shows image help on its own row beneath the textarea. `after-{ja,en}.png` shows the same help immediately right of the Comment label. The textarea retains its dimensions; the empty feedback row takes no layout space. The label is explicitly associated with the textarea, and the help button is outside that label.

`after-{ja,en}-help.png` shows the existing format/10 MiB guidance expanded. Press Enter on the help button to expand it, then Escape from the textarea to collapse it and restore focus to the button; the draft is retained. `verification.json` records alignment, textarea dimensions, focus/draft assertions and unsupported-image feedback. Pasting an invalid SVG displays the attachment error even while help is closed, without posting an attachment or comment.

Empty feedback is clipped and positioned outside normal flow, not removed from the accessibility tree. Playwright therefore considers the one-pixel feedback element visible; `emptyFeedbackOutOfFlow` records the relevant layout check. An independent Chromium accessibility-tree check confirmed that the status live region remains exposed before a message arrives. Actual screen-reader announcement behavior was not manually tested.

The existing image-attachment browser suite verifies successful upload/save/reload, failed-upload recovery and separation of discarded drafts across tickets. One locator following the old wrapping label was updated to follow the textarea instead, preserving its assertion. No persistence code or upload API changed. The PR records focused tests, full checks and independent review. Screenshots establish placement, not persistence or timing.
