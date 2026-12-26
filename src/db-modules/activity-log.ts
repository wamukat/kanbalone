import type Database from "better-sqlite3";

import { activityExcerptHtml, activityExcerptLimit as excerptLimit } from "../activity-markdown.js";
import type { ActivityLogRow } from "../types.js";
import { mapActivityLog } from "./mappers.js";

const taskPreviewByteLimit = 160;

export function activityBodyPreview(bodyMarkdown: string) {
  const text = [...bodyMarkdown.trim().replace(/\s+/gu, " ")];
  const truncated = text.length > excerptLimit;
  return {
    bodyExcerpt: truncated ? text.slice(0, excerptLimit - 1).join("") + "…" : text.join(""),
    truncated,
  };
}

export function recordedActivityBody(bodyMarkdown: string) {
  const { bodyExcerpt, truncated } = activityBodyPreview(bodyMarkdown);
  if (!bodyExcerpt) return {};
  return {
    bodyMarkdown,
    bodyExcerpt,
    ...(truncated || /[\r\n]/.test(bodyMarkdown) ? { bodyExcerptShortened: true } : {}),
  };
}

// Remove large Markdown values before they cross the SQLite/Node boundary.
// The ordinary Activity API still returns the complete stored details.
export const compactActivityDetails = `
  CASE WHEN json_valid(details_json) THEN
    CASE WHEN (json_extract(details_json, '$.changeVersion') = 1 AND json_type(details_json, '$.changes.bodyMarkdown') = 'object')
      OR (action IN ('ticket_created', 'comment_added', 'comment_imported', 'comment_updated', 'comment_deleted',
          'task_created', 'task_updated', 'task_deleted')
          AND 'text' IN (json_type(details_json, '$.bodyMarkdown'), json_type(details_json, '$.oldBodyMarkdown'),
            json_type(details_json, '$.newBodyMarkdown'), json_type(details_json, '$.deletedBodyMarkdown')))
    THEN json_set(
      json_remove(details_json, '$.changes.bodyMarkdown.before', '$.changes.bodyMarkdown.after',
        '$.bodyMarkdown', '$.oldBodyMarkdown', '$.newBodyMarkdown', '$.deletedBodyMarkdown'),
      CASE WHEN action = 'comment_updated' AND
        json_extract(details_json, '$.oldBodyMarkdown') = json_extract(details_json, '$.newBodyMarkdown')
        THEN '$.bodyUnchanged' ELSE '$.bodyDetailsDeferred' END, json('true'),
      '$.bodyExcerpt', coalesce(json_extract(details_json, '$.bodyExcerpt'),
        substr(coalesce(json_extract(details_json, '$.bodyMarkdown'), json_extract(details_json, '$.newBodyMarkdown'),
          json_extract(details_json, '$.deletedBodyMarkdown')), 1, ${excerptLimit})))
    ELSE details_json END
  ELSE details_json END
`;

export type ActivityPosition = { createdAt: string; id: number };

export const activityKinds = ["group", "task", "ticket", "comment"] as const;
export type ActivityKind = typeof activityKinds[number];
const commentPredicate = "(action GLOB 'comment_*' OR action GLOB 'remote_comment_*')";
const activityKindPredicates: Record<ActivityKind, string> = {
  group: "action = 'ticket_group_changed'",
  task: "action GLOB 'task_*'",
  comment: commentPredicate,
  ticket: `action <> 'ticket_group_changed' AND action NOT GLOB 'task_*' AND NOT ${commentPredicate}`,
};

type ActivityQuery = {
  boardId?: number;
  updater?: string;
  kind?: ActivityKind;
  cursor?: ActivityPosition;
  limit: number;
  includeHtml?: boolean;
  afterId?: number;
  throughId?: number;
};

export function listActivityFeed(sqlite: Database.Database, { boardId, updater, kind, cursor, limit, includeHtml, afterId, throughId }: ActivityQuery) {
  // AUTOINCREMENT provides a stable insert watermark even after a board and
  // its activity are deleted. Bound the reads so a write after this point can
  // only appear in a subsequent update request.
  const latestId = sqlite.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'activity_logs'").pluck().get() as number | undefined;
  const activityThrough = Math.min(throughId ?? Infinity, latestId ?? 0);
  const predicates: string[] = [];
  const args: Array<string | number> = [];
  predicates.push("id <= ?");
  args.push(activityThrough);
  if (afterId !== undefined) {
    predicates.push("id > ?");
    args.push(afterId);
  }
  if (boardId !== undefined) {
    predicates.push("board_id = ?");
    args.push(boardId);
  }
  if (updater !== undefined) {
    predicates.push("updater = ?");
    args.push(updater);
  }
  if (kind !== undefined) predicates.push(activityKindPredicates[kind]);
  if (cursor) {
    predicates.push("(created_at, id) < (?, ?)");
    args.push(cursor.createdAt, cursor.id);
  }
  const where = predicates.length ? "WHERE " + predicates.join(" AND ") : "";
  // Select the page before joining display names and stripping large bodies.
  const rows = sqlite.prepare(`
    WITH selected AS (
      SELECT * FROM activity_logs
      ${where}
      ORDER BY ${afterId === undefined ? "created_at DESC, id DESC" : "id ASC"}
      LIMIT ?
    ), page AS (
      SELECT selected.*, ${compactActivityDetails} AS compact_details FROM selected
    )
    SELECT page.id, page.board_id, page.ticket_id, page.subject_ticket_id, page.action,
      page.message, page.created_at, page.updater,
      CASE WHEN page.action = 'task_updated' AND json_valid(page.details_json) THEN
        CASE WHEN json_type(page.details_json, '$.oldBodyMarkdown') = 'text'
          AND json_type(page.details_json, '$.newBodyMarkdown') = 'text'
          AND length(CAST(json_extract(page.details_json, '$.oldBodyMarkdown') AS BLOB)) <= ${taskPreviewByteLimit}
          AND length(CAST(json_extract(page.details_json, '$.newBodyMarkdown') AS BLOB)) <= ${taskPreviewByteLimit}
        THEN json_set(page.compact_details, '$.taskTextChange',
          json_object('before', json_extract(page.details_json, '$.oldBodyMarkdown'),
            'after', json_extract(page.details_json, '$.newBodyMarkdown')))
        ELSE page.compact_details END
      ELSE page.compact_details END AS details_json,
      CASE WHEN ? AND json_valid(page.details_json) THEN substr(coalesce(
        CASE WHEN json_extract(page.details_json, '$.changeVersion') = 1
          THEN json_extract(page.details_json, '$.changes.bodyMarkdown.after') END,
        json_extract(page.details_json, '$.bodyMarkdown'),
        json_extract(page.details_json, '$.newBodyMarkdown'),
        json_extract(page.details_json, '$.deletedBodyMarkdown')
      ), 1, ${excerptLimit + 1}) END AS excerpt_markdown,
      b.name AS board_name,
      coalesce(t.title, (
        SELECT CASE WHEN json_valid(removed.details_json) THEN json_extract(removed.details_json, '$.title') END
        FROM activity_logs removed
        WHERE removed.subject_ticket_id = page.subject_ticket_id AND removed.action = 'ticket_deleted'
        ORDER BY removed.created_at DESC, removed.id DESC
        LIMIT 1
      )) AS ticket_title
    FROM page
    JOIN boards b ON b.id = page.board_id
    LEFT JOIN tickets t ON t.id = page.ticket_id
    ORDER BY ${afterId === undefined ? "page.created_at DESC, page.id DESC" : "page.id ASC"}
  `).all(...args, limit + 1, includeHtml ? 1 : 0) as Array<ActivityLogRow & { board_name: string; ticket_title: unknown; excerpt_markdown: unknown }>;

  const activity = rows.slice(0, limit).map(row => {
    const entry = mapActivityLog(row);
    return {
      ...entry,
      boardName: row.board_name,
      ticketTitle: typeof row.ticket_title === "string" ? row.ticket_title : null,
      textHtml: includeHtml ? activityExcerptHtml(entry, row.excerpt_markdown) : undefined,
    };
  });
  const updaters = sqlite.prepare(`
    SELECT DISTINCT updater FROM activity_logs WHERE updater IS NOT NULL ORDER BY updater
  `).pluck().all() as string[];
  const last = activity.at(-1);
  const hasMore = last && rows.length > limit;
  const next = hasMore && afterId === undefined ? { createdAt: last.createdAt, id: last.id } : null;
  const nextAfterId = hasMore && afterId !== undefined ? last.id : null;
  return { activity, updaters, next, nextAfterId, activityThrough };
}
