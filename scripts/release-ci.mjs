import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { command, validateSha } from "./release-common.mjs";

// Reuse the existing CI log artifact, including the tree actually checked out
// for PR tests. A squash commit has a different SHA but can have the same tree.
export function verifyReleaseCI({ sha, repository, root = process.cwd(), run = command }) {
  validateSha(sha);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? "")) throw new Error("GitHub repository is required");
  const api = endpoint => {
    try { return JSON.parse(run("gh", ["api", `repos/${repository}/${endpoint}`])); }
    catch { return null; } // Unavailable evidence requires fresh checks, not a release outage.
  };
  const pr = api(`commits/${sha}/pulls`)?.find(pr =>
    pr.merged_at && pr.base.ref === "main" && pr.merge_commit_sha === sha);
  if (!pr) return { reused: false, reason: "No merged PR evidence for this target" };
  validateSha(pr.head.sha);
  const ci = api(`actions/workflows/ci.yml/runs?event=pull_request&head_sha=${pr.head.sha}&per_page=1`)?.workflow_runs?.[0];
  if (!ci || ci.path !== ".github/workflows/ci.yml" || ci.head_sha !== pr.head.sha ||
      ci.event !== "pull_request" || ci.status !== "completed" || ci.conclusion !== "success") {
    return { reused: false, reason: "No successful CI for the merged PR's final revision" };
  }
  // Failed-job reruns retain successful jobs and their earlier artifacts.
  const artifacts = api(`actions/runs/${ci.id}/artifacts?per_page=100`)?.artifacts ?? [];
  const artifact = artifacts.filter(a => /^check-logs-[1-9]\d*$/.test(a.name) && !a.expired &&
    Number(a.name.slice("check-logs-".length)) <= ci.run_attempt)
    .sort((a, b) => Number(b.name.slice("check-logs-".length)) - Number(a.name.slice("check-logs-".length)))[0];
  if (!artifact) return { reused: false, reason: "CI log artifact is missing or expired" };
  const targetTree = run("git", ["rev-parse", `${sha}^{tree}`], { cwd: root });
  const directory = mkdtempSync(path.join(os.tmpdir(), "kanbalone-ci-"));
  try {
    run("gh", ["run", "download", String(ci.id), "--repo", repository,
      "--name", artifact.name, "--dir", directory]);
    const testedTree = readFileSync(path.join(directory, "source-tree.txt"), "utf8").trim();
    if (!/^[a-f0-9]{40}$/.test(testedTree) || testedTree !== targetTree) {
      return { reused: false, reason: "Release contents differ from the tested source tree" };
    }
    return { reused: true, runId: ci.id, pullRequest: pr.number, tree: testedTree };
  } catch (error) {
    return { reused: false, reason: `CI tree record unavailable: ${error.message}` };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = verifyReleaseCI({ sha: process.env.RELEASE_SHA, repository: process.env.GITHUB_REPOSITORY });
  console.log(JSON.stringify(result));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `reuse_ci=${result.reused}\n`);
}
