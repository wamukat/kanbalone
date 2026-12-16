# Data Model And Concepts

## Core Model

A board holds tickets and lanes. A ticket represents one piece of work. A lane shows its stage. On a meetup board, for example, move **Book a room** from Todo to Doing when you contact the venue.

- **Tags** belong to a board. A ticket can have several.
- **Tasks** are checks within a ticket. Finishing all Tasks leaves the ticket’s completion state unchanged.
- **Comments** record discussion and progress on a ticket.

## Ticket State

| Question | Read | Change |
| --- | --- | --- |
| Is the work complete? | `isResolved` | Move to a completion lane to finish or a normal lane to reopen. |
| Is it hidden from the default list? | `isArchived` | Archive or restore the ticket. |

Check `isCompletionLane` to learn a lane’s role. For example, the default Acceptance lane is a normal lane, so work awaiting review stays open. Renaming a lane preserves its role.

Archived tickets retain their completion state at the time of archiving. If the original lane is deleted, `laneId` becomes `null`. On restore, the destination lane determines completion.

- `ref` has the form `BoardName#123` and `shortRef` has the form `#123`.
- The UI and API share a priority scale of 1 (low), 2 (medium), 3 (high) and 4 (urgent).

## Relationships

- `blockerIds: [6]` means this ticket depends on ticket 6. Two tickets cannot block each other.
- Parent/child links are one level deep. Archiving either ticket pauses the relationship until restoration.

## Groups

A Group brings tickets together around a shared goal on one board. A ticket can belong to at most one Group. Unarchived parents and children share membership. Archiving either pauses that constraint. Removing a parent link preserves both memberships. Moving tickets to another board clears membership for the moved tickets.

- **Visibility.** A Group is active if empty or if it has at least one open, unarchived ticket in a lane included in progress. Archived tickets and progress-excluded lanes do not contribute to progress. The list defaults to active Groups. Use `status=all` to include inactive Groups.
- **Deletion.** Any unarchived member prevents deletion, even if completed. Deleting a Group with only archived members leaves those tickets archived and ungrouped.
- **Membership.** Read `groupId` and the `group` summary (ID and name) on the ticket. Use `archived=all` to include archived members in ticket lists.

## Remote Issue Workspace

Tickets imported from GitHub, GitLab or Redmine keep the original request separate from working notes.

- `title`, `remote.bodyMarkdown` and `remote.bodyHtml` come from the original issue. Edit them there, then refresh the ticket.
- `bodyMarkdown` holds local notes. Edits stay in Kanbalone.
- Choose individual comments to send back. To post a backlink comment during import, explicitly set `postBacklinkComment: true`.

## API Semantics

1. Read the board, lanes and tags with `GET /api/boards/:boardId`.
2. Fetch ticket summaries with `GET /api/boards/:boardId/tickets`.
3. Read the body and relationships with `GET /api/tickets/:ticketId`. Use the returned `ETag` as `If-Match` when editing. Details also include the legacy `editToken` for optimistic editing.

## API References

- [OpenAPI](../openapi.yaml)
- [AI API guide](ai-api-guide.md)
- [API examples](api-examples.md)
