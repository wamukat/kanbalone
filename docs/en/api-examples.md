# API examples

Start with the [API guide](./ai-api-guide.md) to create and complete a ticket, or choose a task below.

Examples use `http://127.0.0.1:3000`. Substitute your own IDs and names. Check the [write conditions](./api-basics.md#write-conditions) before changing data.

## Get started

- <a id="health-check"></a><a id="discover-the-running-api"></a><a id="request-bodies-and-content-type"></a><a id="write-conditions"></a><a id="preconditions-for-writes"></a><a id="install-skill"></a><a id="codex-skill"></a>[Connect and prepare writes](./api-basics.md) — Health checks, request bodies, write conditions and the Codex Skill
- <a id="list-boards"></a><a id="get-board-shell"></a><a id="create-board"></a><a id="create-tag"></a><a id="replace-the-completion-lane-selection"></a><a id="replace-the-completion-lane-selection-1"></a><a id="export-board"></a><a id="import-board"></a><a id="import-large-local-seed-data"></a>[Set up a board](./api-boards.md) — Boards, tags, completion lanes, export and import

## Work with tickets

- <a id="find-the-completion-lane-first"></a><a id="create-ticket"></a><a id="append-to-a-ticket-body"></a><a id="transition-by-lane-name"></a><a id="move-ticket-to-done-and-mark-resolved"></a><a id="complete-a-ticket-by-moving-it-to-a-completion-lane"></a><a id="move-ticket-back-to-todo-and-reopen"></a><a id="reopen-a-ticket-by-moving-it-to-a-normal-lane"></a><a id="bulk-transition"></a><a id="bulk-mark-resolved"></a><a id="bulk-transition-by-lane-name"></a><a id="move-several-tickets-by-lane-name"></a><a id="archive-ticket"></a>[Create and move tickets](./api-tickets.md) — Append text, complete, reopen, move in bulk, archive and restore
- <a id="filter-tickets"></a><a id="filter-ticket-summaries"></a><a id="filter-by-lane-name-or-parent"></a><a id="paged-ticket-lists"></a><a id="paged-ticket-lists-1"></a><a id="reorder-one-ticket-within-a-lane"></a><a id="reorder-a-lane-in-one-request"></a><a id="api-filtering-lane-reordering-and-body-appends"></a>[Find and reorder tickets](./api-search.md) — Filters, pagination and positions within a lane
- <a id="ticket-tasks"></a><a id="ticket-tasks-1"></a><a id="list-comments"></a><a id="read-recent-comments"></a><a id="add-comment"></a><a id="edit-comment"></a><a id="delete-comment"></a>[Tasks and comments](./api-comments.md) — Track work within a ticket and read, post, edit or delete comments
- <a id="get-relations"></a><a id="relation-picker-candidates"></a><a id="set-blocker"></a><a id="set-parent"></a>[Link tickets](./api-relations.md) — Find related tickets and set blockers or a parent
- <a id="groups"></a><a id="groups-1"></a><a id="set-group-membership"></a><a id="create-a-ticket-in-a-group"></a><a id="save-parentchild-changes-atomically"></a><a id="edit-or-delete-a-group"></a><a id="edit-or-delete-a-group-1"></a>[Manage Groups](./api-groups.md) — Membership, parent and child updates, editing and deletion

## Work across boards and services

- <a id="saved-cross-board-views"></a><a id="lane-filters-and-ordering-v150"></a><a id="inbox-actions"></a>[Work with inboxes](./api-inbox.md) — Cross-board filters, sorting and saved actions
- <a id="remote-issues"></a><a id="import-an-external-issue"></a><a id="remote-comments"></a><a id="avoid-duplicate-remote-comments"></a><a id="add-and-safely-unlink-mrpr-urls"></a><a id="register-mrpr-external-references"></a>[Connect issues and PRs or MRs](./api-remote.md) — Import issues, reconcile comments and manage change request links
- <a id="record-the-updater"></a><a id="list-activity"></a><a id="compare-ticket-views"></a><a id="subscribe-to-board-updates-with-sse"></a><a id="implementation-records"></a>[Track activity and patches](./api-history.md) — Record the updater, compare changes, subscribe to events and post patches
