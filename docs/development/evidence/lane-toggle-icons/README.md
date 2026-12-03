# Lane minimize and maximize icons

Replace the left/right chevrons on lane toggles with Lucide `minimize-2` (inward arrows) and `maximize-2` (outward arrows). This makes the controls describe shrinking and restoring a lane. Existing button geometry, accessible names, tooltips and behavior are preserved. Paths match the upstream [minimize-2](https://github.com/lucide-icons/lucide/blob/main/icons/minimize-2.svg) and [maximize-2](https://github.com/lucide-icons/lucide/blob/main/icons/maximize-2.svg) assets. The sprite attribution and third-party notices cover Lucide's ISC license and the MIT license for Feather-derived icons, including `minimize-2`.

## Original comparison

Captured on 2026-12-03 in Chromium, 1440×1000, Japanese/light, using an isolated synthetic board with fourteen tickets and five lanes. The first two lanes are folded in both images, so both operations are visible together. No user data was used.

Before: `1ab05c58644a73f45a777ee41d674414a5e06be7`. After: the same base with lane component blob `9dae447977324252154a1ab3fc27e649303d09e5` and sprite blob `5c99064d809ebf5ed21a2de41a8229e2160bea45`. The branch subsequently incorporates `0271e04710412a0b41b7cd0632003f8982983950`; neither changed file nor this idle comparison state changed during that update. A later sprite-comment correction changes only the license attribution, leaving the captured icon paths unchanged. The English and Japanese guides now refer to the minimize button instead of a left chevron.

| Before: chevrons | After: minimize / maximize |
| --- | --- |
| ![Before lane controls](before.png) | ![After lane controls](after.png) |

## Interaction and stored results

- Click the first two lane controls to fold them. Reload: both remain folded.
- Focus the first folded strip and press Enter: its lane opens and `aria-expanded` becomes `true`.
- Focus its minimize button and press Space: it folds again. Reload: `aria-expanded` remains `false`.
- Compare all five toggle bounding boxes and accessible names: exact equality between versions. The board export is also exactly equal before and after these operations; lane and ticket data are unchanged.

Both original images were visually inspected. This is a symbol substitution using the existing size, stroke and color styles; no new interaction or persistence code is introduced. The checks establish rendering and operation, not measured human comprehension. Automated checks and independent review results are recorded in the PR.
