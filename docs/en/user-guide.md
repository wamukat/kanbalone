# Kanbalone User Guide

Organize your work by moving tickets as it progresses. Use Kanbalone on your own or with an AI assistant.

Start by creating a board. If you are upgrading with existing data, check the [migration guide](./migration-guide.md) for backup instructions first.

## Quick Demo

See how to create, move, and search tickets, and add comments.

![Kanbalone demo](../assets/kanbalone-demo.webp)

## 1. Create Your First Board

Click **＋** in the upper-left sidebar, enter a board name, and press **Enter**.

![Initial empty board](../assets/user-guide/00-initial-empty-board.png)

![Entering a board name](../assets/user-guide/02-inline-board-create.png)

## 2. Learn The Workspace

Choose a board in the left sidebar and switch views beside the board title.

Press an information (i) button to read a short explanation in a balloon beside it. Press it again, click outside, or press Escape to close it. Keyboard users can open it with Enter or Space. Opening help does not move the form; upload status and errors remain in the form.

Textarea help sits inside the bottom-right corner, with space reserved so it does not cover text or the resize handle. Other information buttons sit beside their headings. Comment actions share one row: attach patch on the left, close input and send on the right. Task input uses the same right-aligned × and send icon buttons for cancel and submit. Opening patch input focuses the patch textarea; folding it keeps the draft.

- **Kanban**: drag tickets between lanes as work progresses.
- **List**: review tickets in a table and act on several at once. Choose **Create ticket** above the table to add a ticket to the first lane. If filters hide the new ticket, select its number and title in the notice to open it directly. After dismissing the notice, choose **Clear all** and search by title or ticket number.
- **Group**: see tickets with a shared purpose together.
- **Flow**: see dependencies and the planned order of work.

When another tab or an API client updates a visible ticket, its card or row shows **Updated** for about three seconds. A folded Kanban lane shows the cue on its strip. Expanding it during the cue carries the remaining time over to the affected cards in view. Your own edits in the current tab leave the cue off. Your filters and scroll position stay in place.

![Kanban view](../assets/user-guide/01-kanban-overview.png)

### Follow dependencies in Flow

Choose **Flow** beside the board title to see the board's work. The diagram reads left to right. Solid lines indicate explicit prerequisites, and dashed lines connect children to their parent's completion. Independent tickets at the same dependency stage appear in the same column. Scroll the diagram to see further stages.

The summary shows the next ready ticket's number and title. Choose **Show in diagram** to jump to its card. To find another ticket, choose its number in **Planned order**. Expand **Planned order** first if there are nine or more tickets.

Click a ticket title to open its details. Tasks start collapsed; use each ticket's **Task count** button to expand or collapse them. Expanded Tasks appear as smaller nodes branching directly from their ticket, with completion marks and excerpts. Refreshing the flow or changing its filter preserves expansion; reloading the page resets it. Click a Task to open its ticket. Hover over a node or use Tab to focus it to highlight its direct connections. Related completed tickets appear individually. Turn on **Show unfinished only** to hide completed tickets and their branches.

The planned order assumes one ticket at a time. Ready tickets take priority from the rightmost eligible lane, then from the top of that lane. The diagram reflects saved progress, and a parent's join is complete once all its children, its own Tasks and its prerequisites are complete.

Tickets in **Progress-excluded lanes** are omitted from the diagram and the planned order. If an unfinished prerequisite or child from one of those lanes blocks work, its ticket number appears in the waiting ticket's tooltip.

## 3. Set Up Lanes

Click **＋** at the bottom of the board, enter a lane name, and press **Enter**. Create lanes for your work stages, such as Todo, Doing, and Done.

Use the buttons at the top right of each lane to rename or delete it. Choose which lanes mark work as complete under **Completion lanes** in the sidebar gear panel.

Use **Progress-excluded lanes** below it for candidate work, such as a backlog. These tickets remain open and searchable on the board. A lane can be marked complete or excluded from Group progress. Save the removal of one setting before selecting the other.

Use the minimize button (inward arrows) in a Kanban lane header to fold it into a strip showing its name and ticket count. Click the strip or press **Enter** or **Space** while it has focus to expand it. Your browser remembers folded lanes separately for each board. Drag a ticket onto the strip to move it to the front of the lane while keeping the lane folded. Archived tickets stay in the lane's archived section, and completion lanes keep their usual order by completion time.

A lane can be deleted once every live ticket has moved out. Archived tickets are kept. Use **Include archived tickets** to find them and choose a new lane when you restore them. If a live ticket is added after you open the delete confirmation, the lane stays in place.

![Adding a lane](../assets/user-guide/03-inline-lane-create.png)

## 4. Create A Ticket

Click **Create ticket** (the page with a plus sign) at the bottom of a lane and enter a title and body. The body supports Markdown. Use `- [ ]` and `- [x]` to display unchecked and checked tasks.

Set **Lane**, **Priority**, and **Tags** as needed. Under **Relations**, you can choose a parent ticket or blockers—tickets that must be finished first.

Click **Save** to add the ticket.

![Ticket creation](../assets/user-guide/04-ticket-create-dialog.png)

### Create With The Keyboard

Press **N** on a board, without needing to focus a ticket or button, to open a new ticket. Enter a title and press **Ctrl+Enter** (**⌘+Enter** on Mac) to save and return to your starting point.

- **Kanban**: create in the focused lane, or the first lane when no lane is focused.
- **List**: create in the board's first lane.
- **Group**: create in the first lane and the displayed Group. You can also focus the selected Group name and press **N**.

Check or change **Lane** before saving. A ticket created in a completion lane is completed immediately. Press **Esc** to cancel; if you have unsaved changes, confirm whether to discard them.

### Keyboard shortcut help

Press **?** or use the **?** button at the bottom of the sidebar to open the shortcut list; **Esc** closes it. The list groups screen-wide actions, actions on a focused ticket, and editing actions. Single-key shortcuts do not run while typing, composing text or using a dialog. Dismiss the introductory tip or open the list to hide the tip on future visits in this browser. **N** uses the focused Kanban lane, otherwise the first lane; Group view retains the selected Group. Choose a board before creating a ticket from an inbox.

## 5. Read A Ticket

Click a ticket to read its body, related tickets, Tasks and comments. The left margin marks changes since you last opened this ticket in this browser. Arrows indicate edits, stars indicate additions and a crossed-out symbol indicates deletions. Select a marker to inspect it, then another to switch. Select the same marker again or press **Esc** to close the preview. Use **Changes since last view** to open or close the full comparison. Scroll inside the details to keep the ticket number, title and edit pencil in view. To close the details, click outside them or press **Esc**. Your focus returns to the ticket you opened.

For lists with at least eight items or eight changes, counts appear near the section heading. A Task with both a text and a completion change counts once under **Edited**. An outlined checkbox indicates a status change. Select the deletion marker beside the heading to review removed items.

Comparisons preserve Markdown formatting in the body, comments and Tasks. For short edits with matching structure, the preview highlights the changed words and skips unchanged blocks. If a link destination changes, the preview shows the addresses. Open the full comparison to see the surrounding text. Edited text shows **Before** and **After** vertically; expand **Diff details** for the exact source changes. Long content can be expanded without cutting Markdown syntax. If formatting cannot be loaded, plain text remains readable and can be retried; texts longer than 100,000 characters use plain text. Historical checklists are read-only.

If the ticket details indicate that newer content is available, some changes are missing from your view. Check any unsaved drafts before reopening the ticket. The notice in the comparison view explains when the comparison ends.

The comparison stays fixed while the ticket is open. If another update arrives, reopen the ticket to compare it with the state you just viewed. Opening or closing a preview keeps the same comparison. An opening that successfully displays the state sets the next comparison point, even if you close the ticket before reading it. Your first opening has no previous comparison point, so the comparison button is hidden. On later visits you can check the time range and activity even if nothing changed. If changes cannot be loaded, your previous point is retained. A storage warning means this browser could not keep the displayed state.

**Open activity** from the comparison shows recorded operations within its two endpoints. An edit that was later reverted can appear there even when the two displayed states match. **Show all activity** returns to the entire history. The browser keeps one comparison state per opened ticket in IndexedDB, subject to the browser's storage limits. Clearing site storage or using another browser starts with no previous point. A restored or replaced database can invalidate an existing point.

![Ticket details](../assets/user-guide/05-ticket-detail-comments.png)

## 6. Edit A Ticket

Click the pencil icon at the top right of ticket details. Change the body, lane, priority, tags, parent-child relationships, or blockers. Click **Save** or press **Ctrl+Enter** (**⌘+Enter** on Mac).

If you have unsaved changes, confirm before closing. Choose **Cancel** to keep editing or **Discard changes** to discard them.

Choose **Lane** in the editor to move within the same board. For another board, choose **Move**. The dialog starts with the ticket's current board and lane and enables **Move** after you choose a different board and a destination lane. If the move fails, the dialog keeps your selection so you can retry or choose another destination. A successful cross-board move clears Group membership and links to parents, children, blockers and related tickets. Tags with matching names on the destination board are kept.

![Editing a ticket](../assets/user-guide/07-ticket-edit-relations.png)

You can toggle Markdown checklists in the local ticket body with the mouse or **Space**. Only the selected `[ ]` / `[x]` marker changes. A concurrent ticket edit rejects the save; reopen the ticket to review the latest text before retrying. These markers stay part of the body and do not contribute to the separate Task counts. Checkbox markers in remote snapshots, comments, code examples and Task descriptions are display-only.

GitHub PR and GitLab MR references show compact state icons in ticket lists and details. Hover the state icon to read its state and last successful fetch time; the same details are included in its accessible name. In details, use the refresh icon beside each reference to fetch its current state. Unknown, failed and potentially stale snapshots are distinct; a failed fetch preserves the last successful state. A snapshot older than 15 minutes is marked potentially stale when the UI renders. Multiple references remain separate. Fetches are explicit, not periodic, and use the existing provider credentials.

Use the link icon in the ticket detail header to add an HTTPS GitHub PR or GitLab MR URL. This is separate from importing an Issue; multiple code changes can be linked to the same local or imported ticket. Adding does not contact the provider and starts with an unfetched status. Each reference has an unlink icon and confirmation; unlinking affects only the local relationship, never the external MR/PR. Duplicate URLs are rejected, and a link changed during confirmation requires reopening. Cancel precedes Link; Ctrl/Cmd+Enter submits.

Query strings, fragments, trailing slashes and GitHub project-name case are normalized. Enterprise/self-managed hosts using the same URL patterns and root-hosted APIs can be linked; status fetching uses existing host-scoped credentials. API subpaths, URL aliases, existence checks and automatic title fetching are not resolved.

### Work with Tasks

Open a ticket and find **Tasks** between its description and the **Comments** and **All history** tabs. Use the ticket body for goals, decisions and specifications. Use comments for discussion and reports. Use a Task for a specific correction, review finding or check. Use a child ticket for work that needs a separate lane or priority.

Choose **＋** next to **Tasks** to write Markdown in place. Use the checkbox on a Task to complete or reopen it. When the ticket has Tasks, use the magnifying glass to open the text search and **Open only** to see unfinished Tasks. Closing search clears the query and keeps **Open only** as set. List rows, Kanban cards and Group ticket rows show how many Tasks are done out of the ticket's total. Task completion is independent of the ticket's lane.

Click a Task's text to edit it in place. With the keyboard, focus the Task text and press **Enter** or **Space**. To remove a Task, use the trash icon and confirm. Its number stays in **All history** and is never assigned again in that ticket. When another edit causes a conflict, choose **Reload Tasks**, review the current Task and then reconcile your draft before saving.

## 7. Use Comments And Activity

Use the plus icon in **Comments** to write a note, then select the send icon to post it. The × beside Send closes the form and keeps the draft as long as the ticket stays open. Press **Ctrl+Enter** (**⌘+Enter** on Mac) to post a new comment or save edits to an existing comment. The tabs are ordered **Comments**, **Implementation records**, **All history**, each with an icon. **All history** shows changes to tickets and comments.

Comments show the updater used at posting time. Check **All history** for the updater of a later edit. Past operations that have no updater show **Unrecorded**.

Activity shows changes to the lane, tags, Group and ticket links when those details were recorded. Expand a text change to read the before and after text. From a comment entry, open the current comment if it still exists, or expand the recorded text from the operation. Earlier entries with missing details show **Not recorded**.

![Comments and history](../assets/user-guide/06-ticket-activity.png)

<a id="implementation-records"></a>
### Keep A Record Of A Code Change

An implementation record saves the patch and any Git reference provided at the time of posting. Open the **Implementation records** tab next to **All history** to see all records. If a record is attached to a comment, use the diff icon beside its title to open or close the diff within that comment. The button is highlighted when the diff is open. Choose a file to read its changes. The ID is abbreviated; its adjacent copy icon copies the complete ID. If automatic copying is unavailable, a dialog selects the full ID for manual copying. Use the download icon in the record header to get the original patch. Binary changes are listed, and the preview labels files or lines it cannot display.

To post a change, open **Add Comment** and use the paperclip icon, or use the plus icon in the **Implementation records** tab. Use the upload icon to choose a UTF-8 patch file, or paste a unified diff. You can add a repository label and commit ID under **Git reference (optional)**. The × by the patch fields collapses them and keeps the attachment. The paperclip remains highlighted when a draft patch is attached. Use the trash icon in the patch panel to remove the draft attachment. Add an optional comment in the same form and select the send icon to post the implementation record. Its comment can explain the change or record what you checked.

Comment edits and deletion leave the patch available. To correct the patch, post a new record and delete the old one using the trash icon at the bottom of the expanded diff, separated from the header actions. Deleting a record leaves its comment. If you explicitly send the comment to a linked remote issue, that operation sends the comment text without the patch or its local link.

#### Post From Git

The posting script runs on the computer with your Git repository, using Git, curl and the shell. On Windows, run these steps in Git Bash. The server can keep running in Docker with its usual settings.

Find `scripts/git-kanbalone` in the source archive for your version on the [Kanbalone releases page](https://github.com/wamukat/kanbalone/releases). From the extracted source directory, copy it into a stable location and register the Git alias:

```sh
mkdir -p "$HOME/.local/share/kanbalone"
cp scripts/git-kanbalone "$HOME/.local/share/kanbalone/git-kanbalone"
git config --global alias.kanbalone '!sh "$HOME/.local/share/kanbalone/git-kanbalone"'
```

In the repository whose changes you want to record, set a repository label and, if your server uses a different origin, set its address. `KANBALONE_URL` overrides the Git setting. The default is `http://127.0.0.1:3000`.

```sh
git config --local kanbalone.repository my-project
git config --local kanbalone.url http://127.0.0.1:3000

git kanbalone 123 HEAD
git kanbalone 123 HEAD --comment "Verified after restarting"
git kanbalone 123 abc1234 --comment-file "work report.md"
```

Replace `123` with the ticket's numeric ID and choose one command. The script prints the ticket URL after saving. It sends one commit's file changes and Git reference at a time, including the first commit if it changes files. Empty commits, merge commits, and commits whose parent is unavailable are rejected with an explanation. The patch limit is 1 MiB and the comment limit is 64 KiB.

If the result is uncertain, check the ticket and retry using the same commit, repository label and comment content. Use the same full commit ID if `HEAD` may have moved. The script generates the same retry key from unchanged input. To post an intentional second copy, provide a different `--request-id`. After an error, read the CLI's message and confirm the URL, ticket ID and commit before changing inputs.

To update, copy the script from the updated server's release source archive to the same path. To remove it, run `git config --global --unset alias.kanbalone` and delete the copied file. You can also remove the optional per-repository Git settings with `git config --local --unset kanbalone.url` and `git config --local --unset kanbalone.repository`.

## 8. Import Issues From Other Services

Import issues from GitHub Issues, GitLab, or Redmine to work on them in Kanbalone. Read the original issue, keep your own notes, and send selected comments back.

### 8.1 Import An Issue

Click the import icon at the top right of the ticket creation screen. Choose the service (**Provider**), enter the **Issue URL**, select a destination lane, and click **Import**.

The service must be connected before you can import issues. If the icon is missing, check the connection settings used to start Kanbalone.

![Importing an issue](../assets/user-guide/15-remote-import-panel.png)

### 8.2 Read The Issue

Imported tickets have two body tabs:

- **Local Body**: write your work plan and notes.
- **Remote Body**: read the original issue.

![Your working notes](../assets/user-guide/16-remote-ticket-detail-local.png)

### 8.3 Edit The Ticket

Use the pencil icon to edit **Local Body**, lane, priority, tags, and related tickets.

To change the title or **Remote Body**, edit the issue in its original service, then click **Refresh** in Kanbalone.

![The original issue body](../assets/user-guide/17-remote-ticket-detail-remote.png)

### 8.4 Send A Comment Back

Comments are saved in Kanbalone first. Click **Push to remote** on a comment you want to send to the original issue.

- **Pushed**: the comment was sent.
- **Push failed**: sending failed. Click to see why.

Sent comments cannot be edited or deleted. To make a correction, add and send a new comment.

![Comment delivery status](../assets/user-guide/18-remote-comment-push.png)

### 8.5 Get The Latest Issue

Click **Refresh** to update the issue's title, body, and status. Your own notes, comments, lane, priority, tags, and related tickets are kept.

## 9. Resolve And Organize Tickets

Move finished work to a completion lane to mark it **Resolved**. Move it back to a normal lane to reopen it.

Set completion lanes under the sidebar gear → **Completion lanes**. Naming a lane “Done” alone does not make it a completion lane.

Use **Archive** in ticket details to set aside one ticket. Its content, Tasks, attachments, comments and history stay available. Archived tickets do not count toward board work or Group progress, and their parent/child and blocker relationships pause.

After archiving one ticket from its details, a notification shows its number and title with **Undo**. Undo restores that ticket without rolling back its notes, lane, or other edits. The shortcut stays available for 20 seconds while the page is visible; hovering over or focusing the notification pauses the timer. Up to three notifications are shown. Closing a notification or letting it expire does not delete the ticket.

To restore later, turn on **Include archived tickets**, open the ticket, and choose **Archived** → **Restore ticket**. Undo and bulk restore use the same checks. If the original lane was deleted, choose a lane on the original board. A deleted Group leaves the restored ticket unassigned. Review any completion or blocking changes before applying them. If a paused relationship conflicts with current work, you can cancel or remove the listed relationship while restoring.

After archiving selected tickets in List, use **Review tickets** in the notification to see which of those tickets are still archived on the original board. Open a ticket there to review its current state or restore it.

Kanban, List, and Group show open and resolved tickets by default. In List or Group, choose a completion lane to focus on finished work or turn on **Open only** to show unfinished work. Turn on **Include archived tickets** to show archived tickets in any of the three views.

On upgrade, your archive setting is kept and any old Kanban or List completion selection is cleared.

Completion lanes in Kanban show the five most recently completed tickets. Use **Show 50 more** to reveal the next batch, or **Show latest 5** to collapse it. Newly completed tickets appear first. Completion lanes use completion order rather than manual drag ordering. This limit does not apply to List.

## 10. Find Tickets

Use the search field above Kanban, List, or Group to narrow down tickets. The scope appears beside the result count in List and Group. List searches the entire board. Group searches the selected Group or **No Group**.

- **Keywords**: search titles and bodies, for example `login`.
- **Ticket numbers**: `#123` or `123`.
- **External issue numbers**: `gh#123`, `github#123`, `ext#123`, or the reference shown on the ticket.

Open **Priority** to select Low, Medium, High, or Urgent. You can choose more than one and clear just those choices inside the popup.

Click **×** at the right of the search field to clear the search term and return focus to the field. **Clear all** clears the search term and filters without changing the board or Group. If List or Group finds no matches, the results explain the active conditions and let you clear the search term alone or clear everything.

![Clearing a search](../assets/user-guide/14-search-clear.png)

Large boards render cards and rows around the visible area. The browser's Find command searches only the rendered content. The toolbar search covers all tickets in its scope, including rows outside the visible area.

### Find And Open Tickets With The Keyboard

Press **/** to focus search in Kanban, List, or Group when working on the board outside a text field or a dialog.

In Kanban or List, press **↓** in the search field to select a displayed ticket.

- **List**: use ↑↓ to move between tickets.
- **Kanban**: use ↑↓ within a lane and ←→ between lanes. Lanes with no matching tickets are skipped.
- **Enter**: open the selected ticket.
- **M**: choose another lane in the same board for the focused ticket. Select a lane and press **Ctrl+Enter** (**⌘+Enter** on Mac), or Tab to **Move**. **Esc** cancels. This does not move the other selected List tickets.
- In List, select tickets and press **Shift+M** on a title or checkbox to focus **Move**. Press **Enter** to choose a destination for the selection.
- **Esc**: close the detail and return to the same ticket and scroll position. Press it again on the ticket to return to search.

Your filters stay in place, so you can continue to the next ticket. If the original ticket is no longer displayed, focus returns to search. Use **Show more** to reveal more tickets in a completion lane.


## 11. Classify Work With Tags

Add tags to classify tickets by type or purpose. In Kanban, List, or Group, click tags in the sidebar or select them from the toolbar's **Tag** filter. Both controls share the same selection. A ticket must have any selected tag and match your other filters.

- **Create a tag**: click **＋** beside **Tags** in the sidebar.
- **Rename, recolor, or delete a tag**: click the **Manage tags** pencil beside **Tags**, then choose a tag. **Esc** cancels the edit. Press **Esc** again to exit tag management.
- **Add it to a ticket**: choose it under **Tags** when creating or editing a ticket. To add a new name, type it and press **Enter** or choose **Create**. It appears as **Unsaved** until you save the ticket. Saving adds it to the board and to the ticket. Discarding the edit drops the draft. If saving fails, the draft stays available to retry.

## 12. Review In List View

Open **List** beside the board title to see ticket priorities and resolved or archived states in a table.

Long titles and tags wrap within a row, and the count above the table shows how many tickets match the current filters. The header checkbox selects all matching tickets, including rows farther down the list.

The **Blockers** column keeps showing a blocker when filters hide its row. Select its ID to open the ticket. A crossed-out ID marks a resolved blocker. The tooltip shows its title and status, including when it is archived. If the blocker details are unavailable, the known ID appears in parentheses, for example `(#10)`.

Open **Lane** and select one or more lanes. A ticket must be in a selected lane and have any selected tag when both filters are active.

An empty selection includes all lanes, tags, or priorities for that filter. Use **Clear selection** inside a filter or **Clear all** in the toolbar. List and Group share the board's saved filters in this browser. If a selected lane or tag is deleted, its choice is removed and any other choices stay selected.

Check tickets to reveal bulk actions. When filters exclude a selected ticket, the selection drops that ticket and shows a notice. Switching to Kanban or Group clears the List selection. The family icon selects the matching tickets in that family.

- **Move** moves the selected tickets. Choose a completion lane to mark them all resolved. When switching boards, select a destination lane explicitly. If the move is rejected, review the retained destination and retry. If the connection drops and the result is unknown, reload and check where the tickets are before trying again.
- **Archive**: hide them from the list.
- **Restore**: remove their archived status.

![Bulk ticket actions](../assets/user-guide/09-list-bulk-actions.png)

## 13. Organize work with Groups

Bring tickets with a shared purpose together in a Group.

![Group list and member tickets](../assets/user-guide/19-group-view.png)

1. Open **Group** beside the board title and use **＋** below the Group list to create one.
2. Choose **Add existing tickets** to add tickets, or **Create ticket** to make a new one.
3. Select a Group on the left to see its tickets.

For an unassigned ticket, choose **Add to Group** in its details. For long lists, enter part of a Group name to narrow the choices. Select a Group and choose **Review**. Check which parent and child tickets will be added before confirming. Restore archived tickets first.

Click the Group name to rename it, or **Add description** to write a Markdown description. Save the description with Ctrl/Cmd+Enter; Enter alone inserts a new line. You can also open a Group from its link in ticket details.

- **Sort Groups**: use the calendar or text icon to sort by creation date or name. Press again to reverse the order.
- **Remove membership**: use the trash icon on a ticket row. This does not delete the ticket. To move a ticket to another Group, remove it first, then add it there.
- **View archived tickets** in a Group with **Include archived tickets**. Live children can be worked on independently while a parent is archived.

By default, completed tickets stay in the list with a check mark and subdued text. Unfinished children remain emphasized even when their parent is completed.

**Active** shows Groups with open tickets in the progress scope, plus empty Groups. Use **All** to find completed Groups, Groups with only candidate work, or Groups with only archived tickets.

The toolbar uses the same filters as List and applies them to the selected Group or **No Group**. A matching child can show its filtered parent as a labelled reference row. Adjust the filters to bring that parent into the results before opening it.

Group rows show lane, status, and priority beside the title. Tags, references, and blockers appear under the title when present. Select a blocker ID to open its ticket, and read the adjacent status to see whether it is still open, resolved, or archived.

Progress counts live work across the Group. Tickets in progress-excluded lanes remain listed with an exclusion label. Filters, including **Include archived tickets**, change the results you see and leave Group progress unchanged.

A ticket can belong to one Group. Live parent and child tickets are added or removed together. When connecting live tickets from different Groups, choose which Group they should share.

Groups belong to a board. Moving a live ticket to another board removes its Group membership. Once a Group contains only archived tickets, you can delete the Group and keep those tickets. A board deletion permanently deletes all the board's tickets, including archived ones.

## 14. Settings

Open the gear at the bottom of the sidebar to rename the board, set completion lanes, export or import data, or delete the board.

**Rename the board**: click the pencil beside its name, edit it, and press **Enter** to save. Press **Esc** to cancel.

**Set completion lanes**: under **Completion lanes**, click the pencil (**Edit completion lanes**), select lanes, and click **Save**. If ticket completion states will change, review the counts before confirming.

Under **This browser**, **Updater** and **Language** apply to this browser rather than a single board.

**Updater**: click the pencil beside the name, edit it, and press **Enter** to save. Press **Esc** to cancel. This browser uses the name for future operations that record activity. The initial name is `画面`. Historical entries retain the name used when each operation was sent.

**Language**: choose **日本語** or **English**. Kanbalone initially follows your browser language and remembers your choice in this browser. Board names and ticket content stay as you wrote them.

![Board settings](../assets/user-guide/12-board-settings.png)

## 15. Dark Mode

Open the board settings from the sidebar gear. Under **This browser**, choose **Match system**, **Light**, or **Dark** in **Appearance**. The default, **Match system**, follows your OS or browser appearance. Kanbalone applies the change immediately and saves it in this browser.

![Dark mode](../assets/user-guide/13-dark-mode.png)

## Try With Docker

```bash
docker run --rm \
  -p 3000:3000 \
  -v kanbalone-data:/app/data \
  ghcr.io/wamukat/kanbalone:v1.12.1
```

Open:

```text
http://127.0.0.1:3000
```

This command saves data in `kanbalone-data`, so it remains available when you recreate the container.

Kanbalone does not include authentication. Do not expose it directly to untrusted networks.

## Inbox across boards

Read requests from an AI or a teammate across boards and respond on the original ticket. Old links such as `/views/123` redirect to `/inbox/123` with the saved name, filters and sort order. Open `/inbox` to go to the first inbox in the sidebar or, if none exist, the creation page at `/inbox/new`.

### Respond to a request

1. For example, select the Review lane on Development and explicitly allow all tags. On Operations, select both the Doing lane and the Needs input tag. Check the count for each board and the total before saving.
2. In a new inbox, tickets appear across boards in order of their latest comment, oldest first. Tickets without comments come last. Select a ticket to read the original comment and expand its body. Put it on hold to return later without changing the ticket.
3. Choose a board in the action settings. Give the action a name and at least one operation. On Development, you could post “OK” and move to Doing. On Operations, require a note and remove Needs input. Saving settings leaves tickets unchanged.
4. Only actions for the selected ticket’s board appear. **Reply now** posts a comment and **Apply now** makes changes without posting. Both run immediately. **Add supplement…** lets you enter a note before submitting. Use the manual controls for a one-off response. Replies are ordinary comments.
5. Tickets that still match after a response are marked as answered. To correct an answer, check the ticket number and changes in the immediate notification or session history. If a later update prevents undo, open the ticket to review the current state. Undo cannot recall work by someone or an AI that already read the answer.

After undoing an answer, choose **Return to #…** in the notice to check the ticket. If the ticket no longer matches the inbox filters, choose **Open ticket** to view its details.

Holds are local to the browser. Drafts and answer history are local to the tab. Each inbox keeps these separately. Everyone using a board shares its action settings.

### Inbox settings and sorting

Open **Inboxes** in the sidebar to save a named inbox across boards. Choose all boards or specific boards, then configure tags separately for each board. Tags on one board match with OR; a ticket appears once even if several tags match.

Open **Inbox settings** to rename an inbox, adjust its filters and sort order, or delete it using the trash button. Select **ⓘ** next to **Filters by board** to see how filters combine. The form ends with **Cancel** followed by **Save**.

- **Not configured** or all tag checkboxes off: that board contributes no tickets.
- **Do not filter by tags**: include tickets regardless of their tags. Select this explicitly.
- **All boards** includes newly created boards as configuration choices. They contribute no tickets until their tag rule is set.

Choose open, completed or all completion states. Archived tickets are excluded. Total and board counts in settings describe all matching tickets, including those on later pages.

**Lane conditions** let you choose which lanes to include. Each board can use all lanes or selected lanes. Selected lanes match with OR; the lane, tag and completion conditions must all match. Selecting no lanes matches nothing. All lanes includes lanes created later; selecting every current lane only includes those selected IDs. Inboxes without a saved lane restriction include all lanes.

Under **Target order**, choose **Oldest comment first** to mix tickets across boards. The other options keep boards in order and sort within each board by lane and ticket position, most recent body or comment update, or highest priority. Equal values use lane and ticket order to break ties. Sorting applies to all matching tickets before pagination, and changing it returns to the first page.

The combined update order records actual body changes and comment posts or content edits. Changing a title, lane, tag or priority does not move a ticket ahead in this order. Deleting a comment does not create a newer update time. Earlier body-edit times were not recorded; existing tickets start from known creation, comment-posting and reliably recorded comment-edit times. A full database backup preserves this history; a board JSON import creates new tickets and comments, so their activity starts at import time.

Select **Save** to apply changes or **Cancel** to discard them. Held tickets stay in oldest comment order.

Select **Open ticket** to use the usual ticket details, comments and lane controls. Posting a comment does not change its lane or tags. A ticket stays in the view as long as it matches the conditions. When it stops matching, closing the details returns focus to a nearby ticket or the view heading.

Renaming a board, tag or lane preserves the selection. Deleted references are shown for repair and never turn into an unrestricted filter; recreating the same name does not reconnect it. Deleting an inbox only deletes its settings.

Saved views belong to the database and are included in a full database backup. A single-board JSON export or import does not transfer cross-board view settings.
