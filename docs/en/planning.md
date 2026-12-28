# Groups and Flow

Use a Group to track a shared goal. Open Flow to decide which ticket to start next.

## Organize work with Groups

Bring tickets with a shared purpose together in a Group.

![Registration tickets in a Group](../assets/user-guide/en-group.png)

1. Open **Group** beside the board title and use **＋** below the Group list to create one.
2. Choose **Add existing tickets** to add tickets, or **Create ticket** to make a new one.
3. Select a Group on the left to see its tickets.

Copy the Group's address, such as `/groups/42`, to share it or save it as a bookmark.

For an unassigned ticket, choose **Add to Group** in its details. For long lists, enter part of a Group name to narrow the choices. Select a Group and choose **Review**. Check which parent and child tickets will be added before confirming. Restore archived tickets first.

To sort unassigned work, open **No Group** and check one or more rows. **Shift-click** selects a range and **Ctrl-click** (**Command-click** on Mac) toggles one row. With the title focused, hold the same modifier and press **Space**. Right-click a selected row and choose **Add to Group…**. The row-end add and remove buttons start from that ticket alone, even with other rows checked. Review its family before confirming. The add button beside the selection count uses all checked rows. You can also right-click a List row or a single Kanban card. **Shift+F10** opens the menu from the ticket title.

Search all Groups by name, select a destination, and choose **Review**. Confirm the listed tickets, including any additional parent or child tickets. After saving from **No Group**, you can keep working through the remaining rows. A Kanban card stays in its current lane when added to a Group.

Click the Group name to rename it, or **Add description** to write a Markdown description. Save the description with Ctrl/Cmd+Enter; Enter alone inserts a new line. You can also open a Group from its link in ticket details.

- **Sort Groups**: use the calendar or text icon to sort by creation date or name. Press again to reverse the order.
- **Remove from Group**: select the folder with a minus sign at the end of the row. Check which parents and children will leave the Group, then confirm. The tickets are kept.
- **Change Group…** moves grouped tickets directly. Right-click one Kanban card or one or more selected rows in List or Group. Choose a destination and review the changes. Tickets already there are omitted. If a review goes stale, cancel and reopen it. If the result is unknown, reload and check membership before retrying.

## Progress and membership

- **View archived tickets** in a Group with **Include archived tickets**. Live children can be worked on independently while a parent is archived.

By default, completed tickets stay in the list with a check mark and subdued text. Unfinished children remain emphasized even when their parent is completed.

**Active** shows Groups with open tickets in the progress scope, plus empty Groups. Use **All** to find completed Groups, Groups with only candidate work, or Groups with only archived tickets.

In List, use **Group** in the toolbar to select one or more Groups, including **No Group**. Tickets matching any selected option appear. Each board remembers this selection for List only.

In Group view, use filters such as lane and tag within the selected Group or **No Group**. A matching child can show its filtered parent as a labelled reference row. Adjust the filters to bring that parent into the results before opening it.

Group rows show lane, status, and priority beside the title. Tags, references, and blockers appear under the title when present. Select a blocker ID to open its ticket, and read the adjacent status to see whether it is still open, resolved, or archived.

Progress counts live work across the Group. Tickets in progress-excluded lanes remain listed with an exclusion label. Filters, including **Include archived tickets**, change the results you see and leave Group progress unchanged.

A ticket can belong to one Group. Live parent and child tickets are added or removed together. When connecting live tickets from different Groups, choose which Group they should share.

Groups belong to a board. Moving a live ticket to another board removes its Group membership. Once a Group contains only archived tickets, you can delete the Group and keep those tickets. A board deletion permanently deletes all the board's tickets, including archived ones.

## Follow dependencies in Flow

Choose **Flow** beside the board title to see the board's work. The diagram reads left to right. Solid lines indicate explicit prerequisites, and dashed lines connect children to their parent's completion. Independent tickets at the same dependency stage appear in the same column. Scroll the diagram to see further stages.

![Dependencies from choosing form fields to preparing handouts and building the event page](../assets/user-guide/en-flow.png)

The summary shows the next ready ticket's number and title. Choose **Show in diagram** to jump to its card. To find another ticket, choose its number in **Planned order**. Expand **Planned order** first if there are nine or more tickets.

Right-click a ticket card or press **Shift+F10** on its title for single-ticket actions. Tasks, connectors and the diagram background have no ticket menu.

Click a ticket title to open its details. Tasks start collapsed; use each ticket's **Task count** button to expand or collapse them. Expanded Tasks appear as smaller nodes branching directly from their ticket, with completion marks and excerpts. Refreshing the flow or changing its filter preserves expansion; reloading the page resets it. Click a Task to open its ticket. Hover over a node or use Tab to focus it to highlight its direct connections. Related completed tickets appear individually. Turn on **Show unfinished only** to hide completed tickets and their branches.

The planned order assumes one ticket at a time. Ready tickets take priority from the rightmost eligible lane, then from the top of that lane. The diagram reflects saved progress, and a parent's join is complete once all its children, its own Tasks and its prerequisites are complete.

Tickets in **Progress-excluded lanes** are omitted from the diagram and the planned order. If an unfinished prerequisite or child from one of those lanes blocks work, its ticket number appears in the waiting ticket's tooltip.

[Back to the user guide](./user-guide.md)
