# Find and move tickets

## Find Tickets

Use the search field above Kanban, List, or Group to narrow down tickets. The scope appears beside the result count in List and Group. List searches the entire board. Group searches the selected Group or **No Group**.

- **Keywords**: search titles and bodies, for example `login`.
- **Ticket numbers**: `#123` or `123`.
- **External issue numbers**: `gh#123`, `github#123`, `ext#123`, or the reference shown on the ticket.

Open **Priority** to select Low, Medium, High, or Urgent. You can choose more than one and clear just those choices inside the popup.

Click **×** at the right of the search field to clear the search term and return focus to the field. **Clear all** clears the search term and filters without changing the board or Group. If List or Group finds no matches, the results explain the active conditions and let you clear the search term alone or clear everything.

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

Your filters stay in place, so you can continue to the next ticket. If the original ticket is no longer displayed, focus returns to search. Use **Show 50 more** to reveal more tickets in a completion lane.

## Classify Work With Tags

Add tags to classify tickets by type or purpose. In Kanban, List, or Group, click tags in the sidebar or select them from the toolbar's **Tag** filter. Both controls share the same selection. A ticket must have any selected tag and match your other filters.

- **Create a tag**: click **＋** beside **Tags** in the sidebar.
- **Rename, recolor, or delete a tag**: click the **Manage tags** pencil beside **Tags**, then choose a tag. **Esc** cancels the edit. Press **Esc** again to exit tag management.
- **Add it to a ticket**: choose it under **Tags** when creating or editing a ticket. To add a new name, type it and press **Enter** or choose **Create**. It appears as **Unsaved** until you save the ticket. Saving adds it to the board and to the ticket. Discarding the edit drops the draft. If saving fails, the draft stays available to retry.

## Review In List View

Open **List** beside the board title to see ticket priorities and resolved or archived states in a table.

Choose **Create ticket** above the table to add a ticket to the first lane. If filters hide the new ticket, select its number and title in the notice to open it directly. After dismissing the notice, choose **Clear all** and search by title or ticket number.

Long titles and tags wrap within a row, and the count above the table shows how many tickets match the current filters. The header checkbox selects all matching tickets, including rows farther down the list.

![Two tickets selected for a bulk action in List](../assets/user-guide/en-list.png)

The **Blockers** column keeps showing a blocker when filters hide its row. Select its ID to open the ticket. A crossed-out ID marks a resolved blocker. The tooltip shows its title and status, including when it is archived. If the blocker details are unavailable, the known ID appears in parentheses, for example `(#10)`.

Open **Lane** and select one or more lanes. A ticket must be in a selected lane and have any selected tag when both filters are active.

An empty selection includes all lanes, tags, or priorities for that filter. Use **Clear selection** inside a filter or **Clear all** in the toolbar. List and Group share the board's saved filters in this browser. If a selected lane or tag is deleted, its choice is removed and any other choices stay selected.

Check tickets to reveal bulk actions. When filters exclude a selected ticket, the selection drops that ticket and shows a notice. Switching to Kanban or Group clears the List selection. The family icon selects the matching tickets in that family.

- **Shift+click** selects a range from the last selected row in the current sort order, including rows outside the viewport. **Ctrl+click** (**⌘+click** on Mac) toggles a row. Hold both modifiers to add a range. Press **Esc** in the list to clear the selection.
- Right-click a selected row to act on the entire selection. Right-click an unselected row to select and act on that ticket. The row's **⋯** button and **Shift+F10** on its title or checkbox open the same menu. **Change lane** moves the displayed selection to a lane on the current board. For another board, use **Move to another board…** to choose the board and lane.
- Use **Change priority** to set the selected tickets to **Low**, **Medium**, **High**, or **Urgent** in one operation. If another update changed a selected ticket's priority, review the list before trying again.
- **Add to Group…** opens a searchable picker when all selected tickets are unassigned and unarchived. Review the tickets that will be added before confirming. [Organize work with Groups](./planning.md#organize-work-with-groups)
- Choose **Remove from Group…** for grouped, unarchived tickets. Review the full list, including related parents and children outside your selection. Archived relatives keep their membership.

- **Move** moves the selected tickets. Choose a completion lane to mark them all resolved. When switching boards, select a destination lane explicitly. If the move is rejected, review the retained destination and retry. If the connection drops and the result is unknown, reload and check where the tickets are before trying again.
- **Archive**: hide them from the list.
- **Restore**: remove their archived status.

When another tab or an API client updates a visible ticket, its card or row shows **Updated** for about three seconds. A folded Kanban lane shows the cue on its strip. Expanding it during the cue carries the remaining time over to the affected cards in view. Your own edits in the current tab leave the cue off. Your filters and scroll position stay in place.

## Resolve And Organize Tickets

Move finished work to a completion lane to mark it **Resolved**. Move it back to a normal lane to reopen it.

Set completion lanes under the sidebar gear → **Completion lanes**. Naming a lane “Done” alone does not make it a completion lane.

Use **Archive** in ticket details to set aside one ticket. Its content, Tasks, attachments, comments and history stay available. Archived tickets do not count toward board work or Group progress, and their parent/child and blocker relationships pause.

## Undo an archive or restore later

After archiving one ticket from its details, a notification shows its number and title with **Undo**. Undo restores that ticket without rolling back its notes, lane, or other edits. The shortcut stays available for 20 seconds while the page is visible; hovering over or focusing the notification pauses the timer. Up to three notifications are shown. Closing a notification or letting it expire does not delete the ticket.

To restore later, turn on **Include archived tickets**, open the ticket, and choose **Archived** → **Restore ticket**. Undo and bulk restore use the same checks. If the original lane was deleted, choose a lane on the original board. A deleted Group leaves the restored ticket unassigned. Review any completion or blocking changes before applying them. If a paused relationship conflicts with current work, you can cancel or remove the listed relationship while restoring.

After archiving selected tickets in List, use **Review tickets** in the notification to see which of those tickets are still archived on the original board. Open a ticket there to review its current state or restore it.

Kanban, List, and Group show open and resolved tickets by default. In List or Group, choose a completion lane to focus on finished work or turn on **Open only** to show unfinished work. Turn on **Include archived tickets** to show archived tickets in any of the three views.

On upgrade, your archive setting is kept and any old Kanban or List completion selection is cleared.

Completion lanes in Kanban show the five most recently completed tickets. Use **Show 50 more** to reveal the next batch, or **Show latest 5** to collapse it. Newly completed tickets appear first. Completion lanes use completion order rather than manual drag ordering. This limit does not apply to List.

To set completion lanes, see [Board and display settings](./settings.md).

[Back to the user guide](./user-guide.md)
