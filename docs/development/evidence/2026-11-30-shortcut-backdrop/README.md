# Shortcut help: outside-click dismissal

Captured 2026-11-30 in Chromium, Japanese, light theme, 1440 × 1000 desktop viewport. Baseline: `baee67df6031514c063528d561680007fe60e73b`; candidate: this PR (public-source diff fingerprint in `manifest.json`). Both runs use the same isolated synthetic Release work board with one ticket. No user data is used.

Open keyboard help with the sidebar button, then click at (1400, 950), outside the dialog. Expected: dismiss and return focus to the opening control. Before: help remains open. After: help closes and the sidebar button regains focus.

| Before | After |
| --- | --- |
| ![Help stays open](before/outside-click.png) | ![Help closes](after/outside-click.png) |

The regression test also verifies that internal padding clicks, inside-to-outside drags and outside-to-inside releases keep help open. Escape and the close button still restore focus. After reload, the first-use hint remains dismissed; the API still returns the single unchanged fixture ticket. Existing unsaved-editor tests cover the shared backdrop boundary helper. Screenshots establish visible results; interaction assertions establish the sequence, focus and stored state.

Limits: desktop Chromium verification; no human participant study or mobile evaluation. No data/schema or release-version change.
