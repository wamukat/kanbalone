# Group progress and archived-ticket restoration

Desktop Chromium at 1440 × 1000, light theme, Japanese and English. The baseline was source revision `342eba0`. The candidate used the feature branch with a copy of the same synthetic board.

| Scenario | Baseline | Candidate |
| --- | --- | --- |
| Board settings | [JA](before-settings-ja.png) · [EN](before-settings-en.png) | [JA](after-settings-ja.png) · [EN](after-settings-en.png) |
| Group progress | [JA](before-group-ja.png) · [EN](before-group-en.png) | [JA](after-group-ja.png) · [EN](after-group-en.png) |
| Delete a lane containing only archives | [JA](before-delete-lane-ja.png) · [EN](before-delete-lane-en.png) | [JA](after-delete-lane-ja.png) · [EN](after-delete-lane-en.png) |
| Restore a ticket after its lane was deleted | [JA](before-restore-ja.png) · [EN](before-restore-en.png) | [Destination JA](after-restore-destination-ja.png) · [EN](after-restore-destination-en.png), [review JA](after-restore-review-ja.png) · [EN](after-restore-review-en.png) |

Open the sidebar settings. Backlog can be selected under **Progress-excluded lanes** and Done is disabled there because it is a completion lane. The [Japanese](after-settings-edit-ja.png) and [English](after-settings-edit-en.png) edit states show the reason. Cancel discards the selection. Save, then reload to confirm the setting persists.

Open the Notifications Group with four completed tickets, five Backlog tickets and one archived ticket. After saving the exclusion, its progress is four of four, five remain excluded, and the selected detail stays open when the Group becomes inactive. Toggling archive visibility keeps its progress fixed.

The baseline Group comparison shows Active. The candidate comparison explicitly selects All to also show the inactive Group in the sidebar.

Open the delete action on Retired, which contains a single archived ticket. The baseline blocked this deletion, so a deleted-lane restore chooser had no baseline equivalent. The candidate warns that the archive will remain and shows it when archive visibility is enabled after deletion. Open the archived ticket and select Backlog for restoration. Cancel at review to confirm its lane stays unset. Confirm again and wait for the saved ticket, then reload and verify it has the same ID, original content, and current Backlog membership.

The final archive header links to Previous plan while that Group still exists. Open the archived ticket and follow the link to verify that Group view selects All and opens Previous plan. The final header [JA](after-archive-group-link-ja.png) · [EN](after-archive-group-link-en.png) and navigation result [JA](after-archive-group-navigation-ja.png) · [EN](after-archive-group-navigation-en.png) were captured after the restore comparison. The English header was opened from Group view and the Japanese header from Kanban, so the background differs.

The screenshots supplement stored-state checks. Separate synthetic fixtures covered migration integrity, same-ID restore, deleted Group handling, restoration after zero lanes, stale confirmations, final-graph validation, and a format 6 round trip with exact image bytes.
