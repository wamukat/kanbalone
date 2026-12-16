# Connect external issues

Import issues from GitHub Issues, GitLab, or Redmine to work on them in Kanbalone. Read the original issue, keep your own notes, and send selected comments back.

## Import An Issue

Click the import icon at the top right of the ticket creation screen. Choose the service (**Provider**), enter the **Issue URL**, select a destination lane, and click **Import**.

The service must be connected before you can import issues. If the icon is missing, check the connection settings used to start Kanbalone.

## Read The Issue

Use **Diff** to compare the two versions of an imported ticket.

- **Local Body**: write your work plan and notes.
- **Remote Body**: read the original issue.

![Linked issue, Local Body and Push to remote action](../assets/user-guide/en-remote.png)

## Edit The Ticket

Choose **Edit ticket** to edit **Local Body**, lane, priority, tags, and related tickets.

To change the title or **Remote Body**, edit the issue in its original service, then click **Refresh** in Kanbalone.

## Send A Comment Back

Comments are saved in Kanbalone first. Click **Push to remote** on a comment you want to send to the original issue.

- **Pushed**: the comment was sent.
- If **Pushing** persists, check the original issue without resending. If the comment is there, use **Check remote comment** to reconcile it.
- **Send outcome unknown** means the comment may have arrived. Check the original issue first. Use **Review before retry** only if you confirm the comment is absent.

Sent comments cannot be edited or deleted. To make a correction, add and send a new comment.

## Get The Latest Issue

Click **Refresh** to update the issue's title, body, and status. Your own notes, comments, lane, priority, tags, and related tickets are kept.

## Link a pull or merge request

GitHub PR and GitLab MR references show compact state icons in ticket lists and details. Hover the state icon to read its state and last successful fetch time; the same details are included in its accessible name. In details, use the refresh icon beside each reference to fetch its current state. Unknown, failed and potentially stale snapshots are distinct; a failed fetch preserves the last successful state. A snapshot older than 15 minutes is marked potentially stale when the UI renders. Multiple references remain separate. Fetches are explicit, not periodic, and use the existing provider credentials.

Use the link icon in the ticket detail header to add an HTTPS GitHub PR or GitLab MR URL. This is separate from importing an Issue; multiple code changes can be linked to the same local or imported ticket. Adding does not contact the provider and starts with an unfetched status. Each reference has an unlink icon and confirmation; unlinking affects only the local relationship, never the external MR/PR. Duplicate URLs are rejected, and a link changed during confirmation requires reopening. Cancel precedes Link; Ctrl/Cmd+Enter submits.

Query strings, fragments, trailing slashes and GitHub project-name case are normalized. Enterprise/self-managed hosts using the same URL patterns and root-hosted APIs can be linked; status fetching uses existing host-scoped credentials. API subpaths, URL aliases, existence checks and automatic title fetching are not resolved.

[Back to the user guide](./user-guide.md)
