import { createHash } from "node:crypto";
import { OperationError } from "./db-modules/operation-error.js";
import type { CommentView } from "./types.js";

// Missing and wildcard conditions need no tag comparison after existence is checked.
// An empty array is a valid list that cannot match, including lists of only weak tags.
export function parseCommentIfMatch(header: string | string[] | undefined): string[] | undefined {
  const value = Array.isArray(header) ? header.join(",") : header;
  if (value === undefined || /^[ \t]*\*[ \t]*$/.test(value)) return undefined;
  const tags: string[] = [];
  const whitespace = /[ \t]*/y;
  const entityTag = /(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"/y;
  let index = 0;
  const skipWhitespace = () => {
    whitespace.lastIndex = index;
    whitespace.exec(value);
    index = whitespace.lastIndex;
  };
  const invalid = () => new OperationError("Invalid If-Match header", 400, "INVALID_IF_MATCH");
  while (index < value.length) {
    skipWhitespace();
    if (index === value.length) break;
    // HTTP list recipients accept empty elements. A comma inside quotes is tag data.
    if (value[index] === ",") {
      index++;
      continue;
    }
    entityTag.lastIndex = index;
    const match = entityTag.exec(value);
    if (!match) throw invalid();
    index = entityTag.lastIndex;
    if (!match[0].startsWith("W/")) tags.push(match[0]);
    skipWhitespace();
    if (index < value.length && value[index++] !== ",") throw invalid();
  }
  return tags;
}

export function commentRepresentation(comment: CommentView): { body: string; etag: string } {
  const body = JSON.stringify(comment);
  return { body, etag: `"${createHash("sha256").update(body, "utf8").digest("hex")}"` };
}

export function requireCommentMatch(expectedETags: readonly string[] | undefined, etag: string): void {
  if (expectedETags !== undefined && !expectedETags.includes(etag)) {
    throw new OperationError("Comment changed; reload and review before retrying", 412, "COMMENT_PRECONDITION_FAILED");
  }
}
