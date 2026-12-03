export function findFormatPatchDiffStart(lines: readonly string[], headersEnd: number): number;

export type PatchPreviewRow = {
  kind: "added" | "removed" | "context" | "hunk";
  text: string;
};

export function readPatchFiles(patch: string): {
  files: Array<{ path: string | null; binary: boolean; rows: PatchPreviewRow[] }>;
  truncated: boolean;
};
