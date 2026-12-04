import { checkIfMatch, parseIfMatch, strongETag, type IfMatch } from "./conditional-request.js";
import type { CommentView } from "./types.js";

export function parseCommentIfMatch(header: string | string[] | undefined): string[] | undefined {
  const expected = parseIfMatch(header);
  return expected === "*" ? undefined : expected;
}

export function commentRepresentation(comment: CommentView): { body: string; etag: string } {
  const body = JSON.stringify(comment);
  return { body, etag: strongETag(body) };
}

export function requireCommentMatch(expectedETags: IfMatch, etag: string): void {
  checkIfMatch(expectedETags, etag, true);
}
