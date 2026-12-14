import { createHash } from "node:crypto";
import type Database from "better-sqlite3";

import { listBoards } from "./board.js";
import { withCustomViewDefaults, type CustomViewDefinition, type CustomViewRule, type CustomViewSort } from "./custom-views.js";
import { decodePaginationToken, encodePaginationToken } from "./pagination-token.js";
import { getTagsForTicketIds } from "./ticket-loaders.js";
import { inboxActionToken } from "./inbox-action-state.js";

type ViewTag = { id: number; name: string; color: string };
type ViewLane = { id: number; name: string };
type CatalogBoard = { id: number; name: string; tags: ViewTag[]; lanes: ViewLane[] };
type Warning = { boardId: number; kind: "missing_board" | "unset" }
  | { boardId: number; tagId: number; kind: "missing_tag" }
  | { boardId: number; laneId: number; kind: "missing_lane" };
type BoardCount = { boardId: number; boardName: string | null; count: number };
type Excerpt = { excerpt: string; truncated: boolean };
type CommentExcerpt = Excerpt & { id: number; createdAt: string };
type QueryOptions = { limit: number; cursor?: string; trackedTicketIds?: number[]; includeActionToken?: boolean };
type Cursor = { v: number; revision: number; query: string; keys: number[] };
type PageRow = {
  boardId: number;
  laneId: number;
  id: number;
  title: string;
  laneName: string;
  priority: number;
  resolved: number;
} & Record<`sortKey${number}`, number>;

const excerptLength = 360;

function sortKeys(sort: CustomViewSort): string[] {
  if (sort === "latest_comment_asc") {
    return ["c.id IS NULL", "COALESCE(CAST(ROUND(unixepoch(c.created_at, 'subsec') * 1000) AS INTEGER), 0)", "t.id"];
  }
  // The other sorts keep boards contiguous and use a single ascending tuple seek.
  const selected = sort === "priority_desc" ? ["-t.priority"]
    : sort === "content_activity_desc" ? ["a.activity_at_ms IS NULL", "-COALESCE(a.activity_at_ms, 0)"]
    : [];
  return ["b.position", "b.id", ...selected, "l.position", "l.id", "t.position", "t.id"];
}

export function getCustomViewCatalog(sqlite: Database.Database): { boards: CatalogBoard[] } {
  return sqlite.transaction(() => {
    const boards: CatalogBoard[] = listBoards(sqlite).map(({ id, name }) => ({ id, name, tags: [], lanes: [] }));
    const byId = new Map(boards.map(board => [board.id, board]));
    const tags = sqlite.prepare("SELECT board_id, id, name, color FROM tags ORDER BY name, id")
      .all() as Array<ViewTag & { board_id: number }>;
    for (const { board_id, ...tag } of tags) byId.get(board_id)?.tags.push(tag);
    const lanes = sqlite.prepare("SELECT board_id, id, name FROM lanes ORDER BY board_id, position, id")
      .all() as Array<ViewLane & { board_id: number }>;
    for (const { board_id, ...lane } of lanes) byId.get(board_id)?.lanes.push(lane);
    return { boards };
  })();
}

function resolveDefinition(boards: CatalogBoard[], definition: ReturnType<typeof withCustomViewDefaults>) {
  const existing = new Set(boards.map(board => board.id));
  const selected = new Set(definition.boardIds);
  const rules = new Map(definition.rules.map(rule => [rule.boardId, rule]));
  const activeRules: Required<CustomViewRule>[] = [];
  const warnings: Warning[] = [];
  const boardCounts: BoardCount[] = [];
  for (const { id, name, tags, lanes } of boards) {
    if (definition.scope === "selected" && !selected.has(id)) continue;
    boardCounts.push({ boardId: id, boardName: name, count: 0 });
    const rule = rules.get(id);
    if (!rule) {
      warnings.push({ boardId: id, kind: "unset" });
      continue;
    }
    const existingTags = new Set(tags.map(tag => tag.id));
    const tagIds = rule.tagIds.filter(tagId => {
      if (existingTags.has(tagId)) return true;
      warnings.push({ boardId: id, tagId, kind: "missing_tag" });
      return false;
    });
    const existingLanes = new Set(lanes.map(lane => lane.id));
    const laneIds = rule.laneIds.filter(laneId => {
      if (existingLanes.has(laneId)) return true;
      warnings.push({ boardId: id, laneId, kind: "missing_lane" });
      return false;
    });
    if ((rule.mode === "all" || tagIds.length) && (rule.laneMode === "all" || laneIds.length)) {
      activeRules.push({ ...rule, tagIds, laneIds });
    }
  }
  const configured = definition.scope === "selected" ? new Set([...selected, ...rules.keys()]) : rules.keys();
  for (const boardId of configured) {
    if (existing.has(boardId)) continue;
    warnings.push({ boardId, kind: "missing_board" });
    if (definition.scope === "selected" && selected.has(boardId)) boardCounts.push({ boardId, boardName: null, count: 0 });
  }
  return { activeRules, warnings, boardCounts };
}

function getCursor(secret: string, value: string, query: string, keyCount: number): Cursor | "invalid_cursor" | "stale_cursor" {
  const cursor = decodePaginationToken(secret, value) as (Cursor & { board?: number }) | undefined;
  if (!cursor || typeof cursor.query !== "string" || !Number.isSafeInteger(cursor.revision)
    || !Array.isArray(cursor.keys) || !cursor.keys.every(Number.isSafeInteger)) return "invalid_cursor";
  // The previous release signed six-key view cursors without a board marker.
  if (cursor.v === 1 && cursor.board === undefined && cursor.keys.length === 6) return "stale_cursor";
  if (cursor.v !== 2 || cursor.query !== query || cursor.keys.length !== keyCount) return "invalid_cursor";
  return cursor;
}

export function queryCustomView(sqlite: Database.Database, definition: CustomViewDefinition, { limit, cursor, trackedTicketIds, includeActionToken }: QueryOptions) {
  return sqlite.transaction(() => {
    const configured = withCustomViewDefaults(definition);
    const { presentation: _presentation, ...cursorDefinition } = configured;
    const byComment = configured.sort === "latest_comment_asc";
    const keys = sortKeys(configured.sort);
    const { revision } = sqlite.prepare("SELECT revision FROM custom_view_revision WHERE id = 1").get() as { revision: number };
    const { secret } = sqlite.prepare("SELECT secret FROM ticket_cursor_secret WHERE id = 1").get() as { secret: string };
    const query = createHash("sha256").update(JSON.stringify(["custom-view", cursorDefinition])).digest("hex");
    const start = cursor === undefined ? null : getCursor(secret, cursor, query, keys.length);
    if (typeof start === "string") return start;
    // Latest-comment updates can move a row across the page boundary. Restart if
    // the revision changed so the client sees each matching ticket exactly once.
    if (byComment && start && start.revision !== revision) return "stale_cursor" as const;
    const { boards } = getCustomViewCatalog(sqlite);
    const { activeRules, warnings, boardCounts } = resolveDefinition(boards, configured);
    if (!activeRules.length) return {
      revision, total: 0, boardCounts, warnings, tickets: [], nextCursor: null,
      ...(trackedTicketIds ? { trackedTickets: [] } : {}),
    };

    // Match the count and page against the same predicates and database snapshot. Each board has a
    // single rule, and EXISTS keeps a ticket with multiple matching tags in the result once.
    const ticketSource = `
      FROM json_each(@rules) AS rule
      CROSS JOIN boards b ON b.id = json_extract(rule.value, '$.boardId')
      CROSS JOIN lanes l ON l.board_id = b.id
      CROSS JOIN tickets t ON t.board_id = b.id AND t.lane_id = l.id`;
    const matchingTickets = `
      WHERE t.is_archived = 0
        ${configured.completion === "all" ? "" : "AND t.is_resolved = @resolved"}
        AND (json_extract(rule.value, '$.laneMode') = 'all' OR l.id IN (
          SELECT value FROM json_each(rule.value, '$.laneIds')
        ))
        AND (json_extract(rule.value, '$.mode') = 'all' OR EXISTS (
          SELECT 1 FROM ticket_tags tt WHERE tt.ticket_id = t.id
            AND tt.tag_id IN (SELECT value FROM json_each(rule.value, '$.tagIds'))
        ))`;
    const parameters = { rules: JSON.stringify(activeRules), resolved: Number(configured.completion === "done") };
    const counts = sqlite.prepare(`SELECT b.id, count(*) AS count ${ticketSource} ${matchingTickets} GROUP BY b.id`)
      .all(parameters) as { id: number; count: number }[];
    const countByBoard = new Map(counts.map(({ id, count }) => [id, count]));
    for (const board of boardCounts) board.count = countByBoard.get(board.boardId) ?? 0;
    const total = counts.reduce((sum, board) => sum + board.count, 0);
    const order = keys.join(", ");
    const placeholders = keys.map((_, index) => `@k${index}`).join(", ");
    const selectPageRows = `
      SELECT b.id AS boardId, l.id AS laneId, t.id, t.title, l.name AS laneName, t.priority, t.is_resolved AS resolved,
             ${keys.map((key, index) => `${key} AS sortKey${index}`).join(", ")}
      ${ticketSource}
      ${configured.sort === "content_activity_desc" ? "LEFT JOIN ticket_content_activity a ON a.ticket_id = t.id" : ""}
      ${byComment ? `LEFT JOIN comments c ON c.id = (
        SELECT id FROM comments WHERE ticket_id = t.id ORDER BY created_at DESC, id DESC LIMIT 1
      )` : ""}
      ${matchingTickets}
    `;
    const rows = sqlite.prepare(`
      ${selectPageRows}
      ${start ? `AND (${order}) > (${placeholders})` : ""}
      ORDER BY ${order} LIMIT @limit
    `).all({ ...parameters, limit: limit + 1, ...Object.fromEntries((start?.keys ?? []).map((key, i) => [`k${i}`, key])) }) as PageRow[];
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last ? encodePaginationToken(secret, {
      v: 2, revision, query, keys: keys.map((_, index) => last[`sortKey${index}`]),
    }) : null;
    const trackedRows = trackedTicketIds?.length
      ? sqlite.prepare(`${selectPageRows} AND t.id IN (SELECT value FROM json_each(@tracked)) ORDER BY ${order}`)
        .all({ ...parameters, tracked: JSON.stringify(trackedTicketIds) }) as PageRow[]
      : [];
    const uniqueRows = [...new Map([...page, ...trackedRows].map(row => [row.id, row])).values()];
    const tickets = mapPage(sqlite, uniqueRows, {
      showBody: definition.showBody,
      showLatestComment: definition.showLatestComment || byComment,
      includeActionToken: byComment || !!includeActionToken,
    });
    const ticketsById = new Map(tickets.map(ticket => [ticket.id, ticket]));
    return {
      revision, total, boardCounts, warnings, tickets: page.map(row => ticketsById.get(row.id)!), nextCursor,
      ...(trackedTicketIds ? { trackedTickets: trackedRows.map(row => ticketsById.get(row.id)!) } : {}),
    };
  })();
}

function originalExcerpt(bodyMarkdown: string): Excerpt {
  const characters = Array.from(bodyMarkdown);
  return { excerpt: characters.slice(0, excerptLength).join(""), truncated: characters.length > excerptLength };
}

// Read one extra character to mark truncation. SQLite's text substr stops at NUL; preserve
// any imported Markdown with an embedded NUL by slicing that exceptional case in JavaScript.
function excerptProjection(column: string): string {
  return `CASE WHEN instr(${column}, char(0)) > 0 THEN ${column} ELSE substr(${column}, 1, ${excerptLength + 1}) END`;
}

type RowFields = Pick<CustomViewDefinition, "showBody" | "showLatestComment"> & { includeActionToken: boolean };

function mapPage(sqlite: Database.Database, rows: PageRow[], { showBody, showLatestComment, includeActionToken }: RowFields) {
  if (!rows.length) return [];
  const ids = rows.map(row => row.id);
  const tags = getTagsForTicketIds(sqlite, ids);
  const placeholders = ids.map(() => "?").join(", ");
  const bodies = new Map<number, Excerpt>();
  if (showBody) {
    const text = sqlite.prepare(`SELECT id, ${excerptProjection("body_markdown")} AS markdown FROM tickets WHERE id IN (${placeholders})`)
      .all(...ids) as { id: number; markdown: string }[];
    for (const { id, markdown } of text) bodies.set(id, originalExcerpt(markdown));
  }
  const latestComments = new Map<number, CommentExcerpt>();
  if (showLatestComment) {
    const text = sqlite.prepare(`
      SELECT t.id AS ticketId, c.id, c.created_at AS createdAt, ${excerptProjection("c.body_markdown")} AS markdown
      FROM tickets t JOIN comments c ON c.id = (
        SELECT id FROM comments WHERE ticket_id = t.id ORDER BY created_at DESC, id DESC LIMIT 1
      ) WHERE t.id IN (${placeholders})
    `).all(...ids) as { ticketId: number; id: number; createdAt: string; markdown: string }[];
    for (const { ticketId, id, createdAt, markdown } of text) latestComments.set(ticketId, { id, createdAt, ...originalExcerpt(markdown) });
  }
  const revisions = includeActionToken
    ? new Map((sqlite.prepare(`SELECT ticket_id, revision FROM ticket_inbox_revisions WHERE ticket_id IN (${placeholders})`)
      .all(...ids) as { ticket_id: number; revision: number }[]).map(row => [row.ticket_id, row.revision]))
    : null;
  return rows.map(({ id, boardId, laneId, title, laneName, priority, resolved }) => ({
    id, boardId, laneId, title, laneName, priority, isResolved: Boolean(resolved),
    tags: (tags.get(id) ?? []).map(({ id, name, color }) => ({ id, name, color })),
    ...(showBody ? { body: bodies.get(id)! } : {}),
    ...(showLatestComment ? { latestComment: latestComments.get(id) ?? null } : {}),
    ...(revisions ? { actionToken: inboxActionToken(id, revisions.get(id) ?? 0) } : {}),
  }));
}

export function getCustomViewText(sqlite: Database.Database, ticketId: number, commentId?: number) {
  const row = commentId === undefined
    ? sqlite.prepare("SELECT body_markdown AS bodyMarkdown FROM tickets WHERE id = ?").get(ticketId)
    : sqlite.prepare("SELECT body_markdown AS bodyMarkdown FROM comments WHERE id = ? AND ticket_id = ?").get(commentId, ticketId);
  return row as { bodyMarkdown: string } | undefined;
}
