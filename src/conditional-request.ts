import { createHash } from "node:crypto";
import { OperationError } from "./db-modules/operation-error.js";

export type IfMatch = readonly string[] | "*" | undefined;

export function parseIfMatch(header: string | string[] | undefined): string[] | "*" | undefined {
  const value = Array.isArray(header) ? header.join(",") : header;
  if (value === undefined) return undefined;
  if (/^[ \t]*\*[ \t]*$/.test(value)) return "*";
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

export function strongETag(serialized: string): string {
  return `"${createHash("sha256").update(serialized, "utf8").digest("hex")}"`;
}

export function hasVersionCondition(expected: IfMatch): expected is readonly string[] {
  return expected !== undefined && expected !== "*";
}

export function requireVersionCondition(expected: IfMatch): void {
  if (!hasVersionCondition(expected)) {
    throw new OperationError("If-Match with a version tag is required", 428, "PRECONDITION_REQUIRED");
  }
}

export function checkIfMatch(expected: IfMatch, current: string, comment = false): void {
  if (hasVersionCondition(expected) && !expected.includes(current)) {
    throw new OperationError(
      comment ? "Comment changed; reload and review before retrying" : "Resource changed; reload and review before retrying",
      412,
      comment ? "COMMENT_PRECONDITION_FAILED" : "PRECONDITION_FAILED",
    );
  }
}
