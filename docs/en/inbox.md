# Respond in an inbox

Read requests from an AI or a teammate across boards and respond on the original ticket. Old links such as `/views/123` redirect to `/inbox/123` with the saved name, filters and sort order. Open `/inbox` to go to the first inbox in the sidebar or, if none exist, the creation page at `/inbox/new`.

## Choose boards and filters

Open **Inboxes** in the sidebar to save a named inbox across boards. Choose all boards or specific boards, then configure tags separately for each board. Tags on one board match with OR; a ticket appears once even if several tags match.

Open **Inbox settings** to rename an inbox, adjust its filters and sort order, or delete it using the trash button. Select **ⓘ** next to **Filters by board** to see how filters combine.

- **Not configured** or all tag checkboxes off: that board contributes no tickets.
- **Do not filter by tags**: include tickets regardless of their tags. Select this explicitly.
- **All boards** includes newly created boards as configuration choices. They contribute no tickets until their tag rule is set.

Choose open, completed or all completion states. Archived tickets are excluded. Total and board counts in settings describe all matching tickets, including those on later pages.

**Lane conditions** let you choose which lanes to include. Each board can use all lanes or selected lanes. Selected lanes match with OR; the lane, tag and completion conditions must all match. Selecting no lanes matches nothing. All lanes includes lanes created later; selecting every current lane only includes those selected IDs. Inboxes without a saved lane restriction include all lanes.

Select **Save** to apply changes or **Cancel** to discard them. Held tickets stay in oldest comment order.

![Review requests from two boards and the latest comment](../assets/user-guide/en-inbox.png)

## Respond to a request

1. For example, select the Review lane on Development and explicitly allow all tags. On Operations, select both the Doing lane and the Needs input tag. Check the count for each board and the total before saving.
2. In a new inbox, tickets appear across boards in order of their latest comment, oldest first. Tickets without comments come last. Select a ticket to read the original comment and expand its body. Put it on hold to return later without changing the ticket.
3. Choose a board in the action settings. Give the action a name and at least one operation. On Development, you could post “OK” and move to Doing. On Operations, require a note and remove Needs input. Saving settings leaves tickets unchanged.
4. Only actions for the selected ticket’s board appear. **Reply now** posts a comment and **Apply now** makes changes without posting. Both run immediately. **Add supplement…** lets you enter a note before submitting. Use the manual controls for a one-off response. Replies are ordinary comments.
5. Tickets that still match after a response are marked as answered. To correct an answer, check the ticket number and changes in the immediate notification or session history. If a later update prevents undo, open the ticket to review the current state. Undo cannot recall work by someone or an AI that already read the answer.

After undoing an answer, choose **Return to #…** in the notice to check the ticket. If the ticket no longer matches the inbox filters, choose **Open ticket** to view its details.

Holds are local to the browser. Drafts and answer history are local to the tab. Each inbox keeps these separately. Everyone using a board shares its action settings.

## Change the order

Under **Target order**, choose **Oldest comment first** to mix tickets across boards. The other options keep boards in order and sort within each board by lane and ticket position, most recent body or comment update, or highest priority. Equal values use lane and ticket order to break ties. Sorting applies to all matching tickets before pagination, and changing it returns to the first page.

The combined update order records actual body changes and comment posts or content edits. Changing a title, lane, tag or priority does not move a ticket ahead in this order. Deleting a comment does not create a newer update time. Earlier body-edit times were not recorded; existing tickets start from known creation, comment-posting and reliably recorded comment-edit times. A full database backup preserves this history; a board JSON import creates new tickets and comments, so their activity starts at import time.

## Tickets and saved settings

Select **Open ticket** to use the usual ticket details, comments and lane controls. Posting a comment does not change its lane or tags. A ticket stays in the view as long as it matches the conditions. When it stops matching, closing the details returns focus to a nearby ticket or the view heading.

Renaming a board, tag or lane preserves the selection. Deleted references are shown for repair and never turn into an unrestricted filter; recreating the same name does not reconnect it. Deleting an inbox only deletes its settings.

Saved views belong to the database and are included in a full database backup. A single-board JSON export or import does not transfer cross-board view settings.

[Back to the user guide](./user-guide.md)
