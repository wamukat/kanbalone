import { findFormatPatchDiffStart } from "../../public/app-implementation-patch.js";
import { OperationError } from "./operation-error.js";

export const implementationPatchByteLimit = 1024 * 1024;
export const implementationCommentByteLimit = 64 * 1024;
const oidPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const mailBoundary = /^From ((?:[0-9a-f]{40}|[0-9a-f]{64})) Mon Sep 17 00:00:00 2001$/i;

export type ImplementationPatch = {
  patch: string;
  repository: string | null;
  commitOid: string | null;
  baseOid: string | null;
  summary: string | null;
};

function invalidPatch(message: string): never {
  throw new OperationError(message, 400, "INVALID_IMPLEMENTATION_PATCH");
}

function isText(value: unknown): value is string {
  return typeof value === "string" && !/[\u0000\uD800-\uDFFF]/u.test(value);
}

function optionalLabel(value: unknown, field: string, maxLength: number): string | null {
  if (value == null) return null;
  if (!isText(value) || !value.trim() || [...value].length > maxLength || /[\r\n]/.test(value)) {
    invalidPatch("Invalid " + field);
  }
  return value.trim();
}

function optionalOid(value: unknown, field: string): string | null {
  if (value == null) return null;
  if (typeof value !== "string" || !oidPattern.test(value)) invalidPatch("Invalid " + field);
  return value.toLowerCase();
}

function hunkEnd(lines: string[], start: number): number {
  const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@(?: .*)?$/.exec(lines[start]);
  if (!hunk) invalidPatch("Invalid unified diff hunk header");
  let oldCount = Number(hunk[1] ?? 1);
  let newCount = Number(hunk[2] ?? 1);
  let changes = 0;
  for (let i = start + 1; i < lines.length; i++) {
    if (oldCount === 0 && newCount === 0 && changes > 0) return i - 1;
    const marker = lines[i][0];
    if (lines[i] === "\\ No newline at end of file") continue;
    if (marker !== " " && marker !== "+" && marker !== "-") break;
    if (marker !== " ") changes++;
    if (marker !== "+") oldCount--;
    if (marker !== "-") newCount--;
    if (oldCount < 0 || newCount < 0) break;
  }
  if (oldCount === 0 && newCount === 0 && changes > 0) return lines.length - 1;
  invalidPatch("Incomplete or invalid unified diff hunk");
}

export function readImplementationPatch(body: Record<string, unknown>): ImplementationPatch {
  const { patch } = body;
  if (!isText(patch) || !patch || Buffer.byteLength(patch) > implementationPatchByteLimit) {
    invalidPatch("Expected a UTF-8 patch of up to 1 MiB");
  }
  const lines = patch.split(/\r?\n/);
  const mail = mailBoundary.exec(lines[0]);
  const headersEnd = mail ? lines.indexOf("") : 0;
  if (mail && headersEnd < 2) invalidPatch("Invalid format-patch headers");
  if (lines.slice(1).some(line => mailBoundary.test(line))) {
    invalidPatch("Submit one format-patch message per implementation record");
  }

  let hasChanges = false;
  let inGitDiff = false;
  let inUnifiedDiff = false;
  const diffStart = mail ? findFormatPatchDiffStart(lines, headersEnd) : 0;
  if (diffStart < 0) invalidPatch("Use the Git format-patch separator before the file changes");
  for (let i = diffStart; i < lines.length; i++) {
    const line = lines[i];
    if (/^diff --(?:cc|combined) /.test(line) || line.startsWith("@@@ ")) {
      invalidPatch("Combined merge patches are unsupported");
    }
    if (/^diff --git \S.* \S/.test(line)) {
      inGitDiff = true;
      inUnifiedDiff = false;
    }
    if (line.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ")) {
      inUnifiedDiff = true;
    }
    if (inUnifiedDiff && line.startsWith("@@ ")) {
      i = hunkEnd(lines, i);
      hasChanges = true;
    }
    if (inGitDiff && /^Binary files .+ differ$/.test(line)) hasChanges = true;
    if (inGitDiff && line === "GIT binary patch") {
      if (!/^(?:literal|delta) \d+$/.test(lines[i + 1] ?? "") || !/^[A-Za-z]\S+$/.test(lines[i + 2] ?? "")) {
        invalidPatch("Invalid Git binary patch");
      }
      hasChanges = true;
    }
    if (inGitDiff && /^(?:new|deleted) file mode [0-7]{6}$/.test(line) &&
        /^index [0-9a-f]+\.\.[0-9a-f]+$/.test(lines[i + 1] ?? "")) hasChanges = true;
    if (inGitDiff && /^(?:old mode|rename from|copy from) .+/.test(line) &&
        /^(?:new mode|rename to|copy to) .+/.test(lines[i + 1] ?? "")) hasChanges = true;
  }
  if (!hasChanges) invalidPatch("No supported file changes in the patch");

  const suppliedOid = optionalOid(body.commitOid, "commitOid");
  const mailOid = mail?.[1].toLowerCase() ?? null;
  if (suppliedOid && mailOid && suppliedOid !== mailOid) invalidPatch("commitOid conflicts with format-patch");
  const subjectIndex = mail ? lines.slice(0, headersEnd).findIndex(line => /^Subject:\s+/i.test(line)) : -1;
  const subject = subjectIndex > 0 && !/^[ \t]/.test(lines[subjectIndex + 1]) ? lines[subjectIndex] : undefined;
  const mailSummary = subject?.replace(/^Subject:\s+(?:\[PATCH[^\]]*\]\s*)?/i, "").trim();
  const summary = optionalLabel(body.summary, "summary", 500)
    ?? (mailSummary && !mailSummary.includes("=?") && [...mailSummary].length <= 500 ? mailSummary : null);
  return {
    patch,
    repository: optionalLabel(body.repository, "repository", 250),
    commitOid: suppliedOid ?? mailOid,
    baseOid: optionalOid(body.baseOid, "baseOid"),
    summary,
  };
}

export function readImplementationComment(value: unknown): string | null {
  if (value === undefined) return null;
  if (!isText(value) || !value.trim() || Buffer.byteLength(value) > implementationCommentByteLimit) {
    throw new OperationError("Expected a non-blank UTF-8 comment of up to 64 KiB", 400, "INVALID_IMPLEMENTATION_COMMENT");
  }
  return value.trim();
}
