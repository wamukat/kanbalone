import { getExternalReferencesForTicketIds } from "./ticket-external-references.js";
import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { decodePaginationToken, encodePaginationToken } from "./pagination-token.js";
import { ticketFilterQuery, workParentTicketId, type ListTicketsFilters } from "./ticket-queries.js";
import { mapTicketSummaries, listTicketSummaries } from "./ticket-read-model.js";
import { getBlockerIdsForTicketIds, getBlockerReferencesForTicketIds, getTagsForTicketIds, getRemoteLinksForTicketIds } from "./ticket-loaders.js";
import { getTicketTaskCounts } from "./ticket-tasks.js";
import type { GroupTicketView, ListTicketReferenceView, TicketRelationCandidateView, TicketRow, TicketSummaryView } from "../types.js";

export type TicketOrder = "id_asc" | "position_asc" | "completed_desc";
export type TicketPageOptions = { limit?: number; cursor?: string; order?: TicketOrder; includeBlockerReferences?: boolean };
export type PageOptions = { limit: number; cursor?: string };
export const ticketProjectionPageLimit = 800;
type TicketPage<View> = {
  tickets: View[];
  revision: number;
  page: { total: number; nextCursor: string | null; archivedTotal?: number };
};
type TicketListResult = TicketPage<TicketSummaryView> | { tickets: TicketSummaryView[]; page?: never; revision?: never };
type RelationCandidateRow = Pick<TicketRow, "id" | "title" | "parent_ticket_id" | "priority" | "is_resolved">;
type ListTicketReferenceRow = Pick<TicketRow, "id" | "title" | "lane_id" | "parent_ticket_id" | "is_resolved">;
type GroupTicketRow = ListTicketReferenceRow & Pick<TicketRow, "priority" | "is_archived"> & { has_children: number };
type Cursor = { v: 1; board: number; revision: number; query: string; keys: number[]; total?: number };
type Key = { expression: string; direction: "ASC" | "DESC" };
function fail(message: string, statusCode = 400): never { throw Object.assign(new Error(message), { statusCode }); }
const completionTime = "COALESCE(CAST(round((julianday(t.resolved_at) - 2440587.5) * 86400000) AS INTEGER), 0)";
function orderKeys(order: TicketOrder, nullableLaneId = false): Key[] {
  switch (order) {
    case "id_asc": return [{ expression: "t.id", direction: "ASC" }];
    case "position_asc": return [nullableLaneId ? "COALESCE(t.lane_id, 0)" : "t.lane_id", "t.is_archived", "t.position", "t.id"]
      .map(expression => ({ expression, direction: "ASC" }));
    case "completed_desc": return [{ expression: completionTime, direction: "DESC" }, { expression: "t.position", direction: "ASC" }, { expression: "t.id", direction: "DESC" }];
    default: return fail("invalid ticket order");
  }
}
function decode(secret: string, value: string): Cursor {
  const parsed = decodePaginationToken(secret, value) as Cursor | undefined;
  if (!parsed || parsed.v !== 1 || !Number.isSafeInteger(parsed.board) || !Number.isSafeInteger(parsed.revision)
    || typeof parsed.query !== "string" || !Array.isArray(parsed.keys) || !parsed.keys.every(Number.isSafeInteger)) fail("invalid pagination cursor");
  return parsed;
}

function validateLimit(limit: number, maximum = 200): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > maximum) fail(`limit must be an integer from 1 to ${maximum}`);
}

/** Keyset paging and the read-model mapping share a single SQLite read snapshot. */
function readTicketPage<Row, View>(
  sqlite: Database.Database,
  boardId: number,
  filtered: ReturnType<typeof ticketFilterQuery>,
  options: PageOptions & { reuseTotal?: true; fixedPositionKeys?: readonly string[]; countArchived?: boolean; nullableLaneId?: boolean },
  order: TicketOrder,
  query: string,
  projection: string,
  mapRows: (rows: Row[]) => View[],
): TicketPage<View> {
  const keys = orderKeys(order, options.nullableLaneId);
  return sqlite.transaction(() => {
    const secret = (sqlite.prepare("SELECT secret FROM ticket_cursor_secret WHERE id = 1").get() as { secret: string }).secret;
    const revision = (sqlite.prepare("SELECT revision FROM ticket_list_revisions WHERE board_id = ?").get(boardId) as { revision: number } | undefined)?.revision ?? 0;
    const params = [...filtered.params];
    let sql = filtered.sql.replace("SELECT t.*", `SELECT ${projection}, ${keys.map((key, i) => `${key.expression} AS cursor_key_${i}`).join(", ")}`);
    let total: number | undefined;
    if (options.cursor !== undefined) {
      const cursor = decode(secret, options.cursor);
      if (cursor.board !== boardId || cursor.query !== query || cursor.keys.length !== keys.length) fail("cursor does not match board, filters or order");
      if (options.reuseTotal && cursor.total !== undefined) {
        if (!Number.isSafeInteger(cursor.total) || cursor.total < 0) fail("invalid pagination cursor");
        if (cursor.revision === revision) total = cursor.total;
      }
      if (order === "position_asc") {
        // Filtered lane and archive fields are constant within this query.
        // Keep them in the signed cursor for compatibility with older readers.
        const fixed = options.fixedPositionKeys ?? [];
        const variable = keys.map((key, index) => ({ expression: key.expression, index }))
          .filter(({ expression }) => !fixed.includes(expression));
        sql += ` AND (${variable.map(({ expression }) => expression).join(", ")}) > (${variable.map(() => "?").join(", ")})`;
        params.push(...variable.map(({ index }) => cursor.keys[index]!));
      } else {
        const clauses = keys.map((key, i) => {
          const equals = keys.slice(0, i).map((previous, j) => { params.push(cursor.keys[j]!); return `${previous.expression} = ?`; });
          params.push(cursor.keys[i]!);
          return `(${[...equals, `${key.expression} ${key.direction === "ASC" ? ">" : "<"} ?`].join(" AND ")})`;
        });
        sql += ` AND (${clauses.join(" OR ")})`;
      }
    }
    sql += ` ORDER BY ${keys.map(key => `${key.expression} ${key.direction}`).join(", ")} LIMIT ?`;
    const rows = sqlite.prepare(sql).all(...params, options.limit + 1) as Array<Row & Record<`cursor_key_${number}`, number>>;
    const more = rows.length > options.limit;
    const pageRows = rows.slice(0, options.limit);
    const last = pageRows.at(-1);
    const countProjection = options.countArchived ? "SELECT COUNT(*) AS total, COUNT(CASE WHEN t.is_archived = 1 THEN 1 END) AS archivedTotal" : "SELECT COUNT(*) AS total";
    const counts = total === undefined || options.countArchived
      ? sqlite.prepare(filtered.sql.replace("SELECT t.*", countProjection)).get(...filtered.params) as { total: number; archivedTotal?: number }
      : { total };
    total = counts.total;
    return {
      tickets: mapRows(pageRows),
      revision,
      page: {
        total,
        ...(counts.archivedTotal ? { archivedTotal: counts.archivedTotal } : {}),
        nextCursor: more && last ? encodePaginationToken(secret, {
          v: 1, board: boardId, revision, query, keys: keys.map((_key, i) => last[`cursor_key_${i}`]!),
          ...(options.reuseTotal ? { total } : {}),
        }) : null,
      },
    };
  })();
}

function fixedPositionKeys(filters: ListTicketsFilters): string[] {
  const fixed = [];
  if (typeof filters.laneId === "number") fixed.push("t.lane_id");
  if (typeof filters.archived === "boolean" || !filters.includeArchived) fixed.push("t.is_archived");
  return fixed;
}

function includesDetachedLanes(filters: ListTicketsFilters): boolean {
  return filters.archived !== false && Boolean(filters.archived || filters.includeArchived)
    && filters.laneId === undefined && filters.laneName === undefined && !filters.laneIds?.length;
}

export function listTicketPage(sqlite: Database.Database, boardId: number, filters: ListTicketsFilters, options: TicketPageOptions): TicketListResult {
  const { limit, cursor, includeBlockerReferences } = options;
  if (cursor !== undefined && limit === undefined) fail("cursor requires limit");
  if (includeBlockerReferences && limit === undefined) fail("include_blocker_references requires limit");
  if (limit !== undefined) validateLimit(limit);
  if (limit === undefined && options.order === undefined) {
    // Preserve the legacy full-list query and mapping without paging overhead.
    return { tickets: listTicketSummaries(sqlite, boardId, filters) };
  }
  const order = options.order ?? "id_asc";
  const filtered = ticketFilterQuery(boardId, filters);
  const nullableLaneId = includesDetachedLanes(filters);
  if (limit === undefined) {
    const keys = orderKeys(order, nullableLaneId);
    return sqlite.transaction(() => {
      const sql = filtered.sql + ` ORDER BY ${keys.map(key => `${key.expression} ${key.direction}`).join(", ")}`;
      return { tickets: mapTicketSummaries(sqlite, boardId, sqlite.prepare(sql).all(...filtered.params) as TicketRow[]) };
    })();
  }
  // Preserve existing ticket cursors across upgrades.
  const query = createHash("sha256").update(JSON.stringify([filtered.sql, filtered.params, order])).digest("hex");
  const fixed = order === "position_asc" ? fixedPositionKeys(filters) : undefined;
  return readTicketPage(sqlite, boardId, filtered, { limit, cursor, fixedPositionKeys: fixed,
    nullableLaneId, countArchived: Boolean(filters.includeArchived || filters.archived) }, order, query, "t.*",
    (rows: TicketRow[]) => {
      const tickets = mapTicketSummaries(sqlite, boardId, rows);
      if (!includeBlockerReferences) return tickets;
      const references = getBlockerReferencesForTicketIds(sqlite, boardId, rows.map(row => row.id));
      return tickets.map(ticket => ({ ...ticket, blockerReferences: references.get(ticket.id) ?? [] }));
    });
}

export function listTicketRelationCandidatePage(sqlite: Database.Database, boardId: number, options: PageOptions) {
  validateLimit(options.limit);
  const order = "id_asc";
  const filtered = ticketFilterQuery(boardId);
  const query = createHash("sha256").update(JSON.stringify(["relation-candidates", filtered.sql, filtered.params, order])).digest("hex");
  return readTicketPage(sqlite, boardId, filtered, { ...options, reuseTotal: true }, order, query,
    "t.id, t.title, t.parent_ticket_id, t.priority, t.is_resolved",
    (rows: RelationCandidateRow[]): TicketRelationCandidateView[] => {
      const blockers = getBlockerIdsForTicketIds(sqlite, rows.map(row => row.id));
      return rows.map(row => ({
        id: row.id,
        title: row.title,
        parentTicketId: row.parent_ticket_id,
        priority: row.priority,
        blockerIds: blockers.get(row.id) ?? [],
        isResolved: Boolean(row.is_resolved),
      }));
    });
}

const referenceProjection = `t.id, t.title, t.lane_id, ${workParentTicketId} AS parent_ticket_id, t.is_resolved`;

function mapListTicketReference(row: ListTicketReferenceRow): ListTicketReferenceView {
  return {
    id: row.id,
    title: row.title,
    laneId: row.lane_id,
    parentTicketId: row.parent_ticket_id,
    isResolved: Boolean(row.is_resolved),
  };
}

export function listTicketReferencePage(sqlite: Database.Database, boardId: number, filters: ListTicketsFilters, options: PageOptions) {
  validateLimit(options.limit, ticketProjectionPageLimit);
  const order = "position_asc";
  const filtered = ticketFilterQuery(boardId, filters);
  const query = createHash("sha256").update(JSON.stringify(["list-ticket-references", filtered.sql, filtered.params, order])).digest("hex");
  const fixed = fixedPositionKeys(filters);
  return readTicketPage(sqlite, boardId, filtered, { ...options, reuseTotal: true, fixedPositionKeys: fixed, nullableLaneId: includesDetachedLanes(filters) }, order, query, referenceProjection,
    (rows: ListTicketReferenceRow[]) => rows.map(mapListTicketReference));
}

export function listGroupTicketPage(sqlite: Database.Database, boardId: number, groupId: number | null, options: PageOptions) {
  validateLimit(options.limit, ticketProjectionPageLimit);
  if (groupId !== null && !sqlite.prepare("SELECT 1 FROM groups WHERE id = ? AND board_id = ?").get(groupId, boardId)) {
    fail("Group not found in this board", 404);
  }
  const order = "id_asc";
  const filtered = ticketFilterQuery(boardId, { groupId, includeArchived: true });
  const query = createHash("sha256").update(JSON.stringify(["group-tickets", filtered.sql, filtered.params, order])).digest("hex");
  const projection = `${referenceProjection}, t.priority, t.is_archived,
    t.is_archived = 0 AND EXISTS (SELECT 1 FROM tickets child WHERE child.parent_ticket_id = t.id AND child.is_archived = 0) AS has_children`;
  return sqlite.transaction(() => {
    const maxTicketId = (sqlite.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM tickets WHERE board_id = ?").get(boardId) as { id: number }).id;
    const result = readTicketPage(sqlite, boardId, filtered, { ...options, reuseTotal: true }, order, query, projection,
    (rows: GroupTicketRow[]): GroupTicketView[] => {
      const ids = rows.map(row => row.id);
      const tags = getTagsForTicketIds(sqlite, ids);
      const taskCounts = getTicketTaskCounts(sqlite, ids);
      const blockers = getBlockerIdsForTicketIds(sqlite, ids);
      const references = getBlockerReferencesForTicketIds(sqlite, boardId, ids);
      const remote = getRemoteLinksForTicketIds(sqlite, ids);
      const external = getExternalReferencesForTicketIds(sqlite, ids);
      return rows.map(row => {
        const counts = taskCounts.get(row.id);
        return {
          ...mapListTicketReference(row),
          blockerIds: blockers.get(row.id) ?? [],
          blockerReferences: references.get(row.id) ?? [],
          remote: remote.has(row.id) ? (({ provider, displayRef, url }) => ({ provider, displayRef, url }))(remote.get(row.id)!) : null,
          externalReferences: external.get(row.id) ?? [],
          priority: row.priority,
          isArchived: Boolean(row.is_archived),
          hasChildren: Boolean(row.has_children),
          taskCount: counts?.taskCount ?? 0,
          doneTaskCount: counts?.doneTaskCount ?? 0,
          tags: (tags.get(row.id) ?? []).map(({ id, name, color }) => ({ id, name, color })),
        };
      });
    });
    return { ...result, maxTicketId };
  })();
}
