# Upgrading between versions

Find your running version at the bottom of the sidebar or in the `version` field of `GET /api/meta`. For older versions without `/api/meta`, check the running image or source tag. Check the [release tag](https://github.com/wamukat/kanbalone/releases) of the version you plan to install.

## Choose your upgrade path

This guide covers **stable releases through v1.14.1**. The newest releases appear first. Select rows where the version on the right is **newer than your current version and no later than your target**. The last two rows cover ranges. If a range overlaps your upgrade, open its link and apply the same rule to the individual releases.

Then follow the [common steps](#upgrade-steps). When crossing several versions, test the upgrade on a restored copy first.

| From → To | What to check |
| --- | --- |
| v1.14.0 → v1.14.1 | No data migration is needed. Existing APIs remain compatible. |
| v1.13.0 → v1.14.0 | No data migration is needed. Existing APIs remain compatible. |
| v1.12.1 → v1.13.0 | Startup creates Activity indexes automatically. No manual migration is needed. |
| v1.12.0 → v1.12.1 | Follow the common steps. No additional migration is needed. |
| v1.11.1 → v1.12.0 | No data migration. Choose the destination lane explicitly for bulk moves across boards. |
| v1.11.0 → v1.11.1 | [Saved lists open as inboxes](#upgrade-v1-11). Verify the sort order. |
| v1.10.0 → v1.11.0 | Startup adds [Inbox tables](#upgrade-v1-11). |
| v1.9.3 → v1.10.0 | Review [archive restoration and progress](#upgrade-v1-10). Startup migrates the database. |
| v1.9.2 → v1.9.3 | Check [API conflicts and list pagination](#upgrade-v1-9-3). |
| v1.9.1 → v1.9.2 | Check [implementation records and board exports](#implementation-record-migration). |
| v1.9.0 → v1.9.1 | No additional migration is needed. |
| v1.8.0 → v1.9.0 | Review [API inputs, proxy settings and remote retries](#upgrade-v1-9). |
| Releases from v1.0.0 to v1.8.0 | Check the [version list for images, saved views and Tasks](#early-v1) through your target. |
| v0.9.x or earlier through v1.0.0 | Check [completion lanes, Groups and retired APIs](#legacy). |

**Example — v1.9.2 to v1.12.1.** Check API changes in v1.9.3, archives in v1.10.0, Inbox in v1.11.0 and v1.11.1, and explicit lane selection in v1.12.0. Your version already includes implementation records.

**Running v2.0.0?** The published v2.0.0 has the same behavior as v1.9.3 after a [version number correction](https://github.com/wamukat/kanbalone/releases/tag/v1.9.3). Treat v1.9.3 as your starting point when moving to v1.10.0 or later.

<a id="upgrade-steps"></a>
## Common upgrade steps

**Upgrading from SoloBoard?** If `SOLOBOARD_DB_FILE` points to `/app/data/soloboard.sqlite`, use that file in the backup examples below and set `KANBALONE_DB_FILE=/app/data/soloboard.sqlite` when starting Kanbalone. A different default filename can create an empty database even on the same volume.

1. **Record your starting point.** Save drafts and pause writes from browsers, AI and scripts. Keep the old version, a usable copy of its image, database path, volume, ports and startup settings. Use the UI or, where supported, `GET /api/boards/:boardId/tickets?archived=all` on each board to record counts, IDs, lanes, completion and archive states. Pick representative tickets and images to verify.
2. **Prepare for recovery.** [Back up the database and images together](#database-and-image-backup) and verify restoration to a separate location.
3. **Start the target version.** Stop the old application and switch images or binaries while retaining the storage and settings. Never run both versions against the same database. The first startup applies required migrations automatically. No board reimport is needed.
4. **Verify before resuming writes.** Check `ok` from `GET /api/health`, the target version, the recorded ticket lists, bodies, comments, relationships and images. Reconcile counts and states against the changes below. Reload the browser. Verify saving and persistence across a restart on an isolated restored copy.
5. **Stop if results differ unexpectedly.** Preserve the upgraded data and follow [rollback](#rollback). Once verified, match API clients and skills to the target version and resume writes.

<a id="upgrade-v1-11"></a>
<a id="upgrading-to-inbox"></a>
## v1.10.0 → v1.11.0 → v1.11.1 · Inbox

- **Moving to v1.11.0.** Startup adds Inbox tables and triggers. Existing Custom Views still open as lists. New views default to Inbox. You can switch between the two layouts in this release.
- **Moving to v1.11.1.** No database migration. All cross-board views open in Inbox. List remains available within a board. Check that a bookmark such as `/views/123` opens `/inbox/123` with the same settings.

Inbox now uses the saved sort order. To restore the v1.11.0 order, select **Oldest comment first** in Inbox settings and save. The database stores presets and actions. The browser stores drafts. Board JSON transfers neither.

<a id="upgrade-v1-10"></a>
## v1.9.3 → v1.10.0 · Archives and progress

Startup records restoration information (`archiveOrigin`) for archived tickets. **Existing archives keep the completion state stored just before the upgrade.** This may differ from their state when originally archived. New archives retain their completion snapshot until restored, when the destination lane's current setting applies.

- **Compare Group progress.** Counts exclude archived tickets and tickets in lanes excluded from progress. Completion lanes cannot be excluded.
- **Check integrations.** Lanes and Groups can be deleted once no unarchived tickets remain. Archived tickets survive with a potentially null lane or Group ID. Deleting the board still removes its archives.
- **Check export compatibility.** Boards containing archives or progress-excluded lanes use format 6. v1.9.3 cannot import it. After import, use top-level ticket fields for current IDs. IDs in `archiveOrigin` refer to the original board.

### Handling 409 responses from the restore API

1. On `RESTORE_DESTINATION_REQUIRED`, choose a lane from `details.lanes` and send `restore.destinations: [{ticketId, laneId}]`.
2. On `RESTORE_CONFIRMATION_REQUIRED` or `STALE_RESTORE_CONTEXT`, review `details.tickets`, `conflicts` and `reblocked` for conflicting relationships or reactivated blockers.
3. Once you accept the impact, keep the selected `restore.destinations` and send the latest `details.expectedToken` as `restore.expectedToken`. Add `restore.detachConflicts: true` only with explicit consent to remove conflicting relationships. A rejected batch leaves all selected tickets unchanged.

<a id="upgrade-v1-9-3"></a>
## v1.9.2 → v1.9.3 · API conflicts and pagination

Database and export formats stay the same. Check three behaviors in [API clients](./api-examples.md).

- Stale `If-Match` on Group deletion returns `412 PRECONDITION_FAILED`, including for numeric tags. Re-read and reconcile before retrying. Stale body or query conditions still return 409.
- Discard old Group membership preview tokens. When a direct request affects unselected tickets, review the impact returned with `409 GROUP_CONFIRMATION_REQUIRED`.
- Follow `nextCursor` until it is `null`. Changes during pagination no longer invalidate ordinary cursors. Deduplicate by ID. For a complete inventory, pause writes and start again.

<a id="implementation-record-migration"></a>
## v1.9.1 → v1.9.2 · Implementation records

Startup adds tables for implementation records and retry keys. Exports with implementation records use format 5. Import assigns new IDs to records and comments. Keep a database and image backup to preserve original IDs, history and retry keys.

<a id="upgrade-v1-9"></a>
## v1.8.0 → v1.9.0 · Integrations and API inputs

Startup adds columns and indexes for external integration identities.

- **Writes.** Send only writable fields with the specified JSON types. Unknown fields and incorrect types return 400. Remove `groupId` (including `null`) from existing ticket PATCH and change previews. Use the [Group membership API](./api-groups.md#groups).
- **Proxies.** Cross-origin browser writes return 403. Behind a TLS-terminating proxy, set `KANBALONE_PUBLIC_ORIGIN` to the public origin without a path or trailing slash.
- **Lost responses.** Disable blind retries. Check local state and the external issue. For `push_failed`, avoid resending a published comment. Use the latest `retryToken` only after confirming the post is missing. If `pushing` remains after sending has stopped, [reconcile the external comment](./api-remote.md#remote-comments).

<a id="comment-preconditions-migration"></a>
### Editing and deleting comments

`If-Match` is optional. To detect conflicts, forward the comment's original `ETag`, including quotes, on PATCH or DELETE. On `412 COMMENT_PRECONDITION_FAILED`, re-read the comment and reconcile your changes.

<a id="early-v1"></a>
## v1.0.0 → v1.8.0 · Stored data

| Target | What to check |
| --- | --- |
| v1.1.0 | Exports containing images use format 3. Persist `attachments/` alongside the database and verify that images load. |
| v1.2.0 | Startup adds indexes and triggers automatically. |
| v1.3.0 | No additional migration steps. |
| v1.4.0 | Startup adds saved view tables. Views stay in the database and are omitted from board JSON. |
| v1.5.0 | Check content ordering. Initial timestamps use ticket creation and recorded comment times. Historical body edit times are unavailable. |
| v1.6.0 | Old completion filters in Kanban and List reset. Check archive, lane and tag filters. |
| v1.7.0 | Check [Task counts and exports](#ticket-task-migration). Earlier updater identities remain unknown. |
| v1.7.1–v1.7.3 and v1.8.0 | No additional migration steps. v1.7.2 adds fields to Group list responses. |

<a id="ticket-task-migration"></a>
### v1.6.0 → v1.7.0 · Ticket Tasks

Startup adds storage for Tasks, updater identities, change tracking and PR/MR references. From v1.7.0 until v1.10.0, move all tickets, including archives, before deleting a lane.

Existing tickets start with zero Tasks. Once Task numbers have been issued, even deleting every Task still produces format 4. Exports include current content, revisions, the highest number issued and referenced images. Back up the database and images for history, including deleted content and updater identities.

<a id="legacy"></a>
## v0.9.x and earlier → v1.0.0 · Completion and retired APIs

### v0.9.x and earlier → v0.10.0 · Completion lanes

Record completion, lane and position for each ticket before upgrading. Existing lanes become ordinary lanes. Only boards with completed tickets gain a final lane named `Completed (migration)`, with a numeric suffix if needed. Verify that only completed tickets moved there, including archived ones.

<a id="group-migration"></a>
### v0.10.0 → v0.11.0 · Groups

Startup adds Group tables. All existing tickets start ungrouped. Boards with Groups use export format 2.

<a id="deprecated-api-removal"></a>
### v0.11.0 → v1.0.0 · Retired APIs

Completion lanes from v0.10.0 onward stay in place. Historical completion times are unknown (`resolvedAt: null`). Check the separate completion and archive filters if tickets appear to be missing. Update older clients as follows.

| Removed API surface | Replacement | Behavior after removal |
| --- | --- | --- |
| `isCompleted` in ticket, summary, relation responses and new board exports | Read `isResolved` | The alias is absent |
| `completed=true/false` query filter | Use `resolved=true/false` | 400, including when combined with `resolved` |
| `isResolved` / `isCompleted` in ticket create, update, transition, bulk-transition and create/change-preview requests | Select `laneId` or `laneName`; omit both flags | 400 without changes, even if a supplied value matches the lane |
| `POST /api/boards/:boardId/tickets/bulk-complete` | `POST /api/boards/:boardId/tickets/bulk-transition` | 404 |
| `POST /api/boards/:boardId/tickets/reorder` | `PATCH /api/tickets/:ticketId/position` for one ticket; `POST /api/lanes/:laneId/tickets/reorder` for an ordered lane prefix | 404 |

The board importer can read `isCompleted` from older backups. If both `isResolved` and `isCompleted` are present, their values must agree. Omit both when creating or updating tickets through the ticket API.

<a id="database-and-image-backup"></a>
## Database and image backup

The default Docker paths are `/app/data/kanbalone.sqlite` and `/app/data/attachments/`. With a custom `KANBALONE_DB_FILE`, the app puts `attachments/` beside that file. Keep both paths on persistent storage.

The backup tool takes a consistent SQLite snapshot and copies each image recorded in it. It checks database integrity, verifies attachment metadata against the app's image type and size limits, and verifies each file's size and SHA-256. Keep the entire backup directory, including `manifest.json`, `database.sqlite`, and `attachments/` when present, in private storage outside the app's data volume. The tool also supports databases from before image attachments.

Use an existing source and a new output directory. Create the parent directories first. Board JSON cannot restore a full instance.

### Native installation or checkout

From the source checkout with dependencies installed, substitute your actual paths:

```bash
node scripts/kanbalone-backup.mjs backup /path/to/data/kanbalone.sqlite /private/backups/kanbalone-1
node scripts/kanbalone-backup.mjs restore /private/backups/kanbalone-1 /path/to/recovered-data
```

Set `KANBALONE_DB_FILE=/path/to/recovered-data/kanbalone.sqlite` for the recovered instance, using the restored filename.

### Docker

Use an image that includes the tool. Set the source container name and the actual paths. `--volumes-from` needs the source container to exist. If it uses `--rm`, pause writes and back up before stopping it. The example uses the source container's volume or bind mount at `/app/data`. Create the two host parent directories with permissions for the helper container's runtime user to write them. The standard image runs as UID 1000.

```bash
KANBALONE_CONTAINER='replace-with-your-container'
KANBALONE_BACKUP_IMAGE='replace-with-image-that-includes-the-backup-tool'
BACKUP_PARENT='/absolute/private/backup-parent'
RECOVERY_PARENT='/absolute/private/recovery-parent'

docker run --rm --network none --volumes-from "$KANBALONE_CONTAINER" \
  --mount "type=bind,source=$BACKUP_PARENT,target=/backup" \
  "$KANBALONE_BACKUP_IMAGE" node scripts/kanbalone-backup.mjs \
  backup /app/data/kanbalone.sqlite /backup/kanbalone-1

docker run --rm --network none \
  --mount "type=bind,source=$BACKUP_PARENT,target=/backup,readonly" \
  --mount "type=bind,source=$RECOVERY_PARENT,target=/recovery" \
  "$KANBALONE_BACKUP_IMAGE" node scripts/kanbalone-backup.mjs \
  restore /backup/kanbalone-1 /recovery/kanbalone-1
```

To start from this restored copy, mount the host's `$RECOVERY_PARENT/kanbalone-1` as `/app/data` in the recovered app. For a named volume, mount a new volume at `/app/data` in the restore helper, restore to `/app/data/kanbalone-1`, then mount that volume in the app and set `KANBALONE_DB_FILE=/app/data/kanbalone-1/kanbalone.sqlite`.

<a id="rollback"></a>
## Rolling back

1. Pause writes and stop the upgraded application. Preserve its database and images separately. The pre-upgrade backup omits changes made since it was taken.
2. Use the [restore command](#database-and-image-backup) to recover the pre-upgrade backup to a separate location. Never open the upgraded database with the older application.
3. Start the old version against the restored copy in isolation with the saved settings. Check the version, counts, ticket content and images against the baseline before switching over.

<a id="automated-upgrade-verification"></a>
## Automated upgrade and restore verification

CI and the release workflow test published v0.9.35, v0.10.0, v0.11.0 and v1.9.3 images against the candidate image on Linux/amd64. Each source runs with a Docker volume and a bind mount. All boards, tickets and external references in these tests are synthetic; the test never mounts an existing user database or contacts an issue provider.

Developers can verify a candidate locally from a clean checkout.

```bash
revision=$(git rev-parse HEAD)
version=$(node -p 'JSON.parse(require("fs").readFileSync("package.json", "utf8")).version')
docker build --platform linux/amd64 \
  --label "org.opencontainers.image.revision=$revision" \
  --label "org.opencontainers.image.version=$version" \
  -t kanbalone:upgrade-check .
RELEASE_SHA="$revision" RELEASE_VERSION="$version" \
  node scripts/verify-upgrade-restore.mjs kanbalone:upgrade-check
```

Use a clean checkout so the SHA identifies the candidate source. Docker and network access to the public source images are required. The bind-mount test uses the invoking user's UID/GID; the volume test uses the image's default runtime user. Temporary containers and storage are removed. Reports, full synthetic snapshots and injected-failure logs remain in `coverage/upgrade-restore/`; CI retains them as `upgrade-restore-RUN_ATTEMPT` for 30 days.
