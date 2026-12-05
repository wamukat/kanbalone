import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const modulePath = "../scripts/release-ci.mjs";
const { verifyReleaseCI } = await import(modulePath);

const sha = "a".repeat(40), head = "b".repeat(40), tree = "c".repeat(40);
function fixture(options: { conclusion?: string; testedTree?: string; merged?: boolean; missingRecord?: boolean;
  artifacts?: { name: string; expired: boolean }[]; apiFailure?: boolean } = {}) {
  const calls: string[][] = [];
  const run = (file: string, args: string[]) => {
    calls.push([file, ...args]);
    if (file === "git") return tree;
    if (args[0] === "api" && options.apiFailure) throw new Error("HTTP 503: GitHub temporarily unavailable");
    if (args[0] === "run") {
      if (!options.missingRecord) writeFileSync(path.join(args.at(-1)!, "source-tree.txt"), options.testedTree ?? tree);
      return "";
    }
    if (args[1].endsWith("/pulls")) return JSON.stringify(options.merged === false ? [] : [
      { number: 12, merged_at: "2026-12-05", base: { ref: "main" }, merge_commit_sha: sha, head: { sha: head } },
    ]);
    if (args[1].includes("/artifacts?")) return JSON.stringify({ artifacts: options.artifacts ?? [{ name: "check-logs-2", expired: false }] });
    return JSON.stringify({ workflow_runs: [{ id: 34, run_attempt: 2, path: ".github/workflows/ci.yml",
      head_sha: head, event: "pull_request", status: "completed", conclusion: options.conclusion ?? "success" }] });
  };
  return { calls, verify: () => verifyReleaseCI({ sha, repository: "example/kanbalone", run }) };
}

test("a successful PR's tested tree can be reused for its squash commit", () => {
  const f = fixture();
  assert.deepEqual(f.verify(), { reused: true, runId: 34, pullRequest: 12, tree });
  assert.ok(f.calls.some(args => args.includes("check-logs-2")));
});

test("changed contents, failed or cancelled CI and absent evidence require fresh full checks", () => {
  assert.equal(fixture({ testedTree: "d".repeat(40) }).verify().reused, false);
  for (const conclusion of ["failure", "cancelled", "skipped"]) {
    const f = fixture({ conclusion });
    assert.equal(f.verify().reused, false);
    assert.ok(!f.calls.some(args => args.includes("download")));
  }
  assert.equal(fixture({ merged: false }).verify().reused, false);
  assert.equal(fixture({ missingRecord: true }).verify().reused, false);
  assert.equal(fixture({ artifacts: [{ name: "check-logs-2", expired: true }] }).verify().reused, false);
  assert.equal(fixture({ apiFailure: true }).verify().reused, false);
});

test("failed-job reruns reuse earlier successful checks without reading a later running attempt", () => {
  const f = fixture({ artifacts: [{ name: "check-logs-1", expired: false }, { name: "check-logs-3", expired: false }] });
  assert.equal(f.verify().reused, true);
  assert.ok(f.calls.some(args => args.includes("check-logs-1")));
  assert.ok(!f.calls.some(args => args.includes("check-logs-3")));
});

test("full checks run on PRs, with their actual checkout tree recorded in existing logs", () => {
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(ci, /\n  pull_request:/);
  assert.doesNotMatch(ci, /\n  push:/);
  assert.match(ci, /uses: .*workflows\/verify\.yml/);
  const verify = readFileSync(new URL("../.github/workflows/verify.yml", import.meta.url), "utf8");
  assert.match(verify, /git rev-parse 'HEAD\^\{tree\}' > coverage\/ci\/source-tree\.txt/);
});
