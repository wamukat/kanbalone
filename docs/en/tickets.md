# Work on a ticket

Use the body for the goal, Tasks for individual checks and comments for discussion and results.

## Create A Ticket

Click **Create ticket** (the page with a plus sign) at the bottom of a lane and enter a title and body. The body supports Markdown. Use `- [ ]` and `- [x]` to display unchecked and checked tasks.

Set **Lane**, **Priority**, and **Tags** as needed. Under **Relations**, you can choose a parent ticket or blockers—tickets that must be finished first.

Click **Save** to add the ticket.

### Create With The Keyboard

Press **N** on a board, without needing to focus a ticket or button, to open a new ticket. Enter a title and press **Ctrl+Enter** (**⌘+Enter** on Mac) to save and return to your starting point.

- **Kanban**: create in the focused lane, or the first lane when no lane is focused.
- **List**: create in the board's first lane.
- **Group**: create in the first lane and the displayed Group. You can also focus the selected Group name and press **N**.

Check or change **Lane** before saving. A ticket created in a completion lane is completed immediately. Press **Esc** to cancel; if you have unsaved changes, confirm whether to discard them.

### Keyboard shortcut help

Press **?** or use the **?** button at the bottom of the sidebar to open the shortcut list; **Esc** closes it. The list groups screen-wide actions, actions on a focused ticket, and editing actions. Single-key shortcuts do not run while typing, composing text or using a dialog. Dismiss the introductory tip or open the list to hide the tip on future visits in this browser. **N** uses the focused Kanban lane, otherwise the first lane; Group view retains the selected Group. Choose a board before creating a ticket from an inbox.

## Read A Ticket

Click a ticket to read its body, related tickets, Tasks and comments. The left margin marks changes since you last opened this ticket in this browser. Arrows indicate edits, stars indicate additions and a crossed-out symbol indicates deletions. Select a marker to inspect it, then another to switch. Select the same marker again or press **Esc** to close the preview. Use **Changes since last view** to open or close the full comparison. Scroll inside the details to keep the ticket number, title and edit button in view. To close the details, click outside them or press **Esc**. Your focus returns to the ticket you opened.

![Ticket body, Tasks and comments](../assets/user-guide/en-detail.png)

## Save a ticket for handoff

Right-click one ticket in List, Group or Kanban and choose **Save as Markdown**. The file includes the source board and ticket number, title, description, lane, priority, tags, Group, Tasks with completion states, comments and related ticket references.

If the ticket includes locally attached images in its description, Tasks or comments, the download is a ZIP with the Markdown file and an `images` folder. Without local attachments a single ticket downloads as a Markdown file.

To save multiple tickets in List or Group, select the rows and right-click one of them. Choose **Save 2 tickets as ZIP** (the number reflects your selection). You get one ZIP containing one Markdown file per ticket, even when there are no images.

Extract the entire ZIP to preserve image links. Shared images appear only once. Images hosted elsewhere remain links. A ZIP can hold up to 64 MiB of content and images.

To hand off work across instances, give the file to the receiving Codex and ask it to create a ticket on the destination board before starting. Treat the exported ticket number and relationships as references to the source instance.

## Review changes since your last visit

For lists with at least eight items or eight changes, counts appear near the section heading. A Task with both a text and a completion change counts once under **Edited**. An outlined checkbox indicates a status change. Select the deletion marker beside the heading to review removed items.

Comparisons preserve Markdown formatting in the body, comments and Tasks. For short edits with matching structure, the preview highlights the changed words and skips unchanged blocks. If a link destination changes, the preview shows the addresses. Open the full comparison to see the surrounding text. Edited text shows **Before** and **After** vertically; expand **Diff details** for the exact source changes. Long content can be expanded without cutting Markdown syntax. If formatting cannot be loaded, plain text remains readable and can be retried; texts longer than 100,000 characters use plain text. Historical checklists are read-only.

If the ticket details indicate that newer content is available, some changes are missing from your view. Check any unsaved drafts before reopening the ticket. The notice in the comparison view explains when the comparison ends.

The comparison stays fixed while the ticket is open. If another update arrives, reopen the ticket to compare it with the state you just viewed. Opening or closing a preview keeps the same comparison. An opening that successfully displays the state sets the next comparison point, even if you close the ticket before reading it. Your first opening has no previous comparison point, so the comparison button is hidden. On later visits you can check the time range and activity even if nothing changed. If changes cannot be loaded, your previous point is retained. A storage warning means this browser could not keep the displayed state.

**Open activity** from the comparison shows recorded operations within its two endpoints. An edit that was later reverted can appear there even when the two displayed states match. **Show all activity** returns to the entire history. The browser keeps one comparison state per opened ticket in IndexedDB, subject to the browser's storage limits. Clearing site storage or using another browser starts with no previous point. A restored or replaced database can invalidate an existing point.

## Edit A Ticket

To change just the text, choose **Edit body only** in the body section.

Select **Edit ticket** at the top right of ticket details. Change the body, lane, priority, tags, parent-child relationships, or blockers. Click **Save** or press **Ctrl+Enter** (**⌘+Enter** on Mac).

If you have unsaved changes, confirm before closing. Choose **Cancel** to keep editing or **Discard changes** to discard them.

Choose **Lane** in the editor to move within the same board. For another board, choose **Move**. The dialog starts with the ticket's current board and lane and enables **Move** after you choose a different board and a destination lane. If the move fails, the dialog keeps your selection so you can retry or choose another destination. A successful cross-board move clears Group membership and links to parents, children, blockers and related tickets. Tags with matching names on the destination board are kept.

You can toggle Markdown checklists in the local ticket body with the mouse or **Space**. Only the selected `[ ]` / `[x]` marker changes. A concurrent ticket edit rejects the save; reopen the ticket to review the latest text before retrying. These markers stay part of the body and do not contribute to the separate Task counts. Checkbox markers in remote snapshots, comments, code examples and Task descriptions are display-only.

### Work with Tasks

Open a ticket and find **Tasks** between its description and the **Comments** and **All history** tabs. Use the ticket body for goals, decisions and specifications. Use comments for discussion and reports. Use a Task for a specific correction, review finding or check. Use a child ticket for work that needs a separate lane or priority.

Choose **＋** next to **Tasks** to write Markdown in place. Use the checkbox on a Task to complete or reopen it. When the ticket has Tasks, use the magnifying glass to open the text search and **Open only** to see unfinished Tasks. Closing search clears the query and keeps **Open only** as set. List rows, Kanban cards and Group ticket rows show how many Tasks are done out of the ticket's total. Task completion is independent of the ticket's lane.

Click a Task's text to edit it in place. With the keyboard, focus the Task text and press **Enter** or **Space**. To remove a Task, use the trash icon and confirm. Its number stays in **All history** and is never assigned again in that ticket. When another edit causes a conflict, choose **Reload Tasks**, review the current Task and then reconcile your draft before saving.

## Use Comments And Activity

Use the plus icon in **Comments** to write a note, then select the send icon to post it. The × beside Send closes the form and keeps the draft as long as the ticket stays open. Press **Ctrl+Enter** (**⌘+Enter** on Mac) to post a new comment or save edits to an existing comment. The tabs are ordered **Comments**, **Implementation records**, **All history**, each with an icon. **All history** shows changes to tickets and comments.

Comments show the updater used at posting time. Check **All history** for the updater of a later edit. Past operations that have no updater show **Unrecorded**.

Activity shows changes to the lane, tags, Group and ticket links when those details were recorded. Expand a text change to read the before and after text. From a comment entry, open the current comment if it still exists, or expand the recorded text from the operation. Earlier entries with missing details show **Not recorded**.

See [Record code changes](./records.md) to attach a patch or [Find and move tickets](./organize.md) to complete and archive tickets.

## Review activity across tickets

Open **Activity** in the sidebar to see ticket operations across all boards, newest first. Open **Activity** at the top of a board to start with just that board.

Operations by the same operator on the same ticket are listed together when they fall within 60 seconds of the newest operation in that row.

New activity that matches your filters appears automatically while you're at the top. While you're reading an expanded entry, reviewing a ticket or browsing older activity, choose the **new activities** button to show the waiting operations and return to the top.

Group membership, lane, priority, title and other recorded changes show the previous and new values. Tags and relationships show what was added or removed. A Task entry shows its number, the operation and the recorded text. Short Task edits show both versions directly in the row.

Activity displays recorded ticket, comment and Task text as Markdown. The one-line preview shows inline formatting. Choose **Full text** or **Show deleted text** to see headings, lists and other block formatting. **Show diff** displays the formatted versions side by side. **Show Markdown changes** opens the source comparison. When an older Task entry only has an excerpt, choose **Show excerpt** to read the part that was recorded.

Combine **Board**, **Operator** and **Action** to narrow the list. The count shows how many operations are currently loaded. To see what an AI assistant did while you were away, choose the name it used for its updates. The operator name comes from the recorded operation and does not verify identity.

Open a ticket to inspect its details, then close it to return to the list. When a ticket moves between boards, earlier operations stay with the original board.

[Back to the user guide](./user-guide.md)
