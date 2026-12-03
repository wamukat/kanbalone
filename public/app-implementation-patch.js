const fileLimit = 80;
const rowLimit = 800;
const lineLimit = 1200;

/** Locate Git's mail separator without treating examples in a commit message as a patch. */
export function findFormatPatchDiffStart(lines, headersEnd) {
  const startsDiff = i => /^diff --(?:git|cc|combined) /.test(lines[i] ?? "") ||
    (lines[i]?.startsWith("--- ") && lines[i + 1]?.startsWith("+++ "));
  const skipBlank = i => {
    while (lines[i] === "") i++;
    return i;
  };
  let bare;
  let withStat;
  for (let i = headersEnd + 1; i < lines.length; i++) {
    if (lines[i] !== "---") continue;
    const next = skipBlank(i + 1);
    if (next > i + 1 && startsDiff(next)) bare = next;
    if (!/^[ \t]+\S.*\|[ \t]+(?:\d+|Bin\b)/.test(lines[next] ?? "")) continue;
    let diff = next + 1;
    while (lines[diff]?.startsWith(" ") || lines[diff] === "") diff++;
    if (startsDiff(diff)) withStat = diff;
  }
  // format-patch without a stat is unambiguous when it has no message before the diff.
  const first = skipBlank(headersEnd + 1);
  return withStat ?? bare ?? (startsDiff(first) ? first : -1);
}

function fileName(value) {
  const quoted = value.startsWith('"')
    ? /^"(?:[^"\\]|\\.)*"/.exec(value)?.[0] ?? value : value.split("\t")[0];
  if (quoted === "/dev/null") return null;
  return quoted.replace(/^("?)[ab]\//, "$1");
}

// A display projection only. The original patch remains available for download.
export function readPatchFiles(patch) {
  const files = [];
  let current = null;
  let oldRemaining = 0;
  let newRemaining = 0;
  let truncated = false;
  let rows = 0;
  const lines = patch.split(/\r?\n/);
  const mail = /^From [a-f0-9]{40,64} Mon Sep 17 00:00:00 2001$/i.test(lines[0]);
  const start = mail ? findFormatPatchDiffStart(lines, lines.indexOf("")) : 0;
  if (start < 0) return { files, truncated };

  function addFile(path, fromGit) {
    if (files.length >= fileLimit) {
      truncated = true;
      return null;
    }
    current = { path, fromGit, hasHeaders: false, binary: false, rows: [] };
    files.push(current);
    return current;
  }

  function addRow(kind, text) {
    if (rows >= rowLimit) {
      truncated = true;
      return;
    }
    if (text.length > lineLimit) truncated = true;
    current.rows.push({ kind, text: text.slice(0, lineLimit) });
    rows++;
  }

  for (let index = start; index < lines.length; index++) {
    const line = lines[index];
    if (current && (oldRemaining > 0 || newRemaining > 0)) {
      if (line === "\\ No newline at end of file") {
        addRow("context", line);
        continue;
      }
      if (line[0] !== "+") oldRemaining--;
      if (line[0] !== "-") newRemaining--;
      addRow(line[0] === "+" ? "added" : line[0] === "-" ? "removed" : "context", line);
      continue;
    }
    if (line.startsWith("diff --git ")) {
      const header = line.slice(11);
      const target = / (?=(?:b\/|"b\/))/.exec(header);
      if (!addFile(fileName(target ? header.slice(target.index + 1) : header), true)) break;
      continue;
    }
    if (line.startsWith("--- ") && lines[index + 1]?.startsWith("+++ ")) {
      const path = fileName(lines[index + 1].slice(4)) ?? fileName(line.slice(4));
      if (!current?.fromGit || current.hasHeaders) {
        if (!addFile(path, false)) break;
      } else current.path = path;
      current.hasHeaders = true;
      index++;
      continue;
    }
    if (!current) continue;
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (hunk && current.hasHeaders) {
      oldRemaining = Number(hunk[1] ?? 1);
      newRemaining = Number(hunk[2] ?? 1);
      addRow("hunk", line);
    } else if (line === "\\ No newline at end of file") {
      addRow("context", line);
    } else if (line === "GIT binary patch" || /^Binary files .+ differ$/.test(line)) {
      current.binary = true;
    } else if (/^(?:old mode|new mode|new file mode|deleted file mode|rename from|rename to|copy from|copy to) /.test(line)) {
      addRow("context", line);
    }
  }
  return { files, truncated };
}
