import { renderActivityMarkdown } from "./markdown.js";
import type { ActivityLogView } from "./types.js";

export const activityExcerptLimit = 160;

export function activityExcerptHtml(entry: ActivityLogView, excerptMarkdown: unknown) {
  const { details, action } = entry;
  const { bodyExcerpt, taskTextChange } = details;
  const html: { excerpt?: string; excerptExpandable?: boolean; before?: string; after?: string } = {};
  const hasOriginal = typeof excerptMarkdown === "string";
  const source = hasOriginal ? excerptMarkdown : bodyExcerpt;
  if (typeof source === "string" && source.trim()) {
    const chars = [...source];
    // Some legacy SQL excerpts have no clipping flag. At the limit we cannot
    // distinguish a complete URL from the beginning of a longer one.
    const links = hasOriginal ? chars.length <= activityExcerptLimit :
      chars.length < activityExcerptLimit && !source.endsWith("…") && details.bodyExcerptShortened !== true;
    const excerpt = chars.slice(0, activityExcerptLimit).join("");
    html.excerpt = renderActivityMarkdown(excerpt, { inline: true, links }).trim();
    if (chars.length > activityExcerptLimit) html.excerpt += "…";
    const blockOpening = /^ {0,3}(?:#{1,6}\s|>|[-+*]\s|\d+[.)]\s|`{3,}|~{3,}|(?:[-*_] *){3,}$)/;
    html.excerptExpandable = chars.length > activityExcerptLimit || /[\r\n]|!\[/.test(excerpt) || blockOpening.test(excerpt);
  }
  if (action === "task_updated" && taskTextChange && typeof taskTextChange === "object" &&
      "before" in taskTextChange && "after" in taskTextChange &&
      shortLine(taskTextChange.before) && shortLine(taskTextChange.after)) {
    html.before = renderActivityMarkdown(taskTextChange.before, { inline: true }).trim();
    html.after = renderActivityMarkdown(taskTextChange.after, { inline: true }).trim();
  }
  return Object.keys(html).length ? html : undefined;
}

function shortLine(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim()) && value === value.replace(/\s+/gu, " ").trim() &&
    [...value].length <= 40;
}

export function activityRecordedHtml(entry: ActivityLogView) {
  const { details, action } = entry;
  const changes = details.changeVersion === 1 ? details.changes : undefined;
  const body = changes && typeof changes === "object" && "bodyMarkdown" in changes ? changes.bodyMarkdown : undefined;
  if (body && typeof body === "object" && "before" in body && "after" in body &&
      typeof body.before === "string" && typeof body.after === "string") {
    return { before: renderActivityMarkdown(body.before), after: renderActivityMarkdown(body.after) };
  }
  if (typeof details.oldBodyMarkdown === "string" && typeof details.newBodyMarkdown === "string" &&
      details.oldBodyMarkdown !== details.newBodyMarkdown) {
    return { before: renderActivityMarkdown(details.oldBodyMarkdown), after: renderActivityMarkdown(details.newBodyMarkdown) };
  }
  if (typeof details.deletedBodyMarkdown === "string") {
    return { deleted: renderActivityMarkdown(details.deletedBodyMarkdown) };
  }
  if (typeof details.bodyMarkdown === "string" &&
      ["ticket_created", "task_created", "comment_added", "comment_imported"].includes(action)) {
    return { recorded: renderActivityMarkdown(details.bodyMarkdown) };
  }
}
