import type Database from "better-sqlite3";

import type { ActivityLogRow } from "../types.js";
import { mapActivityLog } from "./mappers.js";

const excerptLimit = 160;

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

type ActivityQuery = {
  boardId?: number;
  updater?: string;
  cursor?: ActivityPosition;
  limit: number;
};

export function listActivityFeed(sqlite: Database.Database, { boardId, updater, cursor, limit }: ActivityQuery) {
  const predicates: string[] = [];
  const args: Array<string | number> = [];
  if (boardId !== undefined) {
    predicates.push("board_id = ?");
    args.push(boardId);
  }
  if (updater !== undefined) {
    predicates.push("updater = ?");
    args.push(updater);
  }
  if (cursor) {
    predicates.push("(created_at, id) < (?, ?)");
    args.push(cursor.createdAt, cursor.id);
  }
  const where = predicates.length ? "WHERE " + predicates.join(" AND ") : "";
  // Select the page before joining display names and stripping large bodies.
  const rows = sqlite.prepare(`
    WITH page AS (
      SELECT * FROM activity_logs
      ${where}
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    )
    SELECT page.id, page.board_id, page.ticket_id, page.subject_ticket_id, page.action,
      page.message, page.created_at, page.updater, ${compactActivityDetails} AS details_json,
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
    ORDER BY page.created_at DESC, page.id DESC
  `).all(...args, limit + 1) as Array<ActivityLogRow & { board_name: string; ticket_title: unknown }>;

  const activity = rows.slice(0, limit).map(row => ({
    ...mapActivityLog(row),
    boardName: row.board_name,
    ticketTitle: typeof row.ticket_title === "string" ? row.ticket_title : null,
  }));
  const updaters = sqlite.prepare(`
    SELECT DISTINCT updater FROM activity_logs WHERE updater IS NOT NULL ORDER BY updater
  `).pluck().all() as string[];
  const last = activity.at(-1);
  const next = last && rows.length > limit ? { createdAt: last.createdAt, id: last.id } : null;
  return { activity, updaters, next };
}
