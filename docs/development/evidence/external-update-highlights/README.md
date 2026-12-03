# External ticket update cues

Kanban cards, List rows and Group rows briefly show a pale accent background and an Updated label when another browser document or API client changes the displayed ticket. A folded Kanban lane uses its entire strip. The cue lasts about three seconds; another update extends its deadline without restarting its entrance animation. Opening a strip transfers the remaining time to the affected cards. Group-wide folding is separate work.

## Original images

Captured on 2026-12-03 JST in Chromium, 1440×1000. Both versions use the same isolated synthetic six-ticket, three-lane, one-Group database. No user data was used. Default filters, left/top viewport positions, and the same final ticket priority are used. The external client changes the first ticket's priority from Medium to High, and the after image captures its cue. Kanban screenshots use a directly loaded route to normalize the toolbar position; the folded pair has only the first lane folded.

The baseline is `061de58e54266e71f3768481505bf4a1e3e936fe` plus the lane-collapse candidate: Kanban renderer blob `174d824`, lane component `5ee86e5`, and CSS `ecf752a`. Subsequent drag guards and a keyboard-test adjustment did not change these captured states; lane collapse was merged as `1ab05c58644a73f45a777ee41d674414a5e06be7`. The before state supports lane folding, but has no external-update cue. After captures use the lane-collapse implementation plus highlight controller blob `a021202f6aea01b694c35359925ce23ac3080019`, cue CSS `b47a43d25b752ddc636748a0bf0a52642ed927ff`, and event controller `a485180883ad96bcbb8aae6609c6412b6521f197`.

Review fixes changed refresh coordination and folded-lane timing, preserving the captured appearance and CSS. Final controller blob `3c0732c4fa0398e0732539cf226fe799041cc1fd`, event controller `925e8441c14ad677ccaeabba51101b4f9c359110`, and application controller `0465d379e9d859bba69ccddaefd59242e63101ba` were verified by the regression sequences below. A final English/dark Group check with the same fixture observed only the intended ticket, one entrance across three external updates, expiry about 2.99 seconds after the last response, and saved High priority.

| Comparable state | Before | After |
| --- | --- | --- |
| Japanese/light Kanban | ![Before Kanban](before-kanban.png) | ![After Kanban](after-kanban.png) |
| Japanese/light folded lane | ![Before folded lane](before-folded.png) | ![After folded lane](after-folded.png) |
| Japanese/light List | ![Before List](before-list.png) | ![After List](after-list.png) |
| Japanese/light Group | ![Before Group](before-group.png) | ![After Group](after-group.png) |
| English/dark Group | ![Before dark Group](before-group-en-dark.png) | ![After dark Group](after-group-en-dark.png) |

Only the updated ticket or its folded lane is highlighted. The label leaves controls usable; the overlay does not take pointer events, focus, or layout space. Group's existing static-position child rule and List's absolute virtual-row positioning are preserved with explicit overlay rules. Geometry assertions check the target and adjacent row positions before and during the cue.

## Timing and persistence

The original DOM samples and API operation times are retained as [Kanban](timing-kanban.json), [List](timing-list.json) and [Group](timing-group.json) JSON records. Each uses an external HTTP client, three successive priority updates (High, Medium, High), and 50ms DOM sampling. These records observe actual product state; they do not simulate notifications.

| View | API updates | Entrance animations | Last cue-attribute sample after final API response |
| --- | --- | --- | --- |
| Kanban | 3 | 1 | 3.01 seconds |
| List | 3 | 1 | 3.05 seconds |
| Group | 3 | 1 | 3.04 seconds |

All nonempty samples identify only the intended ticket. The final samples have no cue or label. These are sampled timings, not exact animation-frame durations. The final half-second fades out; reduced motion removes the animation and keeps a static cue until expiry. Reload shows the saved High priority and six rows, with no initial cue. The final comparison export differs from the baseline final-data export only in the updated ticket and board timestamps.

## Automated verification

The feature E2E tests exercise real SSE and API writes on separate fixtures: all three views, three-update extension, reduced motion, own-document suppression and another tab, dialog deferral, mixed own/external updates during a held refresh, stale board/view responses, folded destination/counts, remaining-time transfer, older completion pages under filters, virtual overscan, and inert reference parents. External completion arrivals retain scroll position while explicit local moves retain their existing completion behavior. API reads and reload assertions check saved membership, order and content.

Backend tests check committed relationship changes, old/new parents and removed children, Group family propagation, cross-board destinations, exclusion of position-normalized neighbors, preview/conflict/rollback silence, and origin isolation while a remote request is awaiting its provider. SSE metadata is optional and the correlation header is not an authentication credential. Existing response bodies and database schema remain unchanged.

Independent review identified three interaction failures, now covered by regressions: a native card drop superseding an external refresh must retain that external cue; an unrelated update must preserve an older completion ticket's original deadline while rechecking its filtered membership; and a two-ticket folded strip must mark both tickets as already shown before expansion. Cursor verification is bounded by the original cue deadline and the active refresh signal.

The follow-up review covered an update whose first completion cursor request was still pending. An unresolved candidate follows the latest displayed board data within the original lookup deadline and view scope. The regression holds both cursor responses and confirms the strip stays clear when the superseded response is released. The strip lights after the latest response confirms the match.

Review-fix verification passed 436 unit/API tests. The final feature suite passed all ten cases, including the pending cursor regression. A preceding broad local run passed 18 of 19 cases; the large Group fixture passed in an isolated rerun. One existing completion-paging case completed all assertions and page cleanup but twice timed out during Playwright context teardown. The trace and verification outcome are recorded in the PR; this is not claimed as a passing local test. Final full checks, independent review and required CI are reported there.

## Limits

Cues are transient, not unread history. They do not scroll, expand lanes, change filters, select a Group or focus a ticket. Only currently visible matching targets are notified; hidden tabs and changed view/filter/Group scopes discard prior cues. Older servers or board-only events without target metadata still refresh normally without a cue. Folded completion lanes may need matching cursor pages to locate an older target; a stale or failed lookup does not guess a target. These checks do not constitute a human usability study.
