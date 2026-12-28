import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";

const script = path.resolve(".codex/hooks/test_after_edit.py");
const python = execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim();

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], {
    cwd, encoding: "utf8",
  });
}

function write(cwd: string, file: string, contents: string) {
  const destination = path.join(cwd, file);
  mkdirSync(path.dirname(destination), { recursive: true });
  writeFileSync(destination, contents);
}

function commit(cwd: string) {
  git(cwd, "add", "--all");
  git(cwd, "commit", "--no-gpg-sign", "-m", "Fixture contents");
}

function fixture(t: TestContext) {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), "kanbalone-verification-")));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = path.join(directory, "main");
  const log = path.join(directory, "commands.jsonl");
  const bin = path.join(directory, "bin");
  mkdirSync(root);
  mkdirSync(bin);
  writeFileSync(log, "");
  writeFileSync(path.join(bin, "pnpm"), `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(process.env.VERIFICATION_LOG, JSON.stringify({
  cwd: process.cwd(), args: process.argv.slice(2),
}) + "\\n");
if (process.env.RECORDER === "edit") fs.writeFileSync("public/labels.js", "// Concurrent edit\\n");
if (process.env.RECORDER === "restore-time") {
  const file = "public/labels.js";
  const { atime, mtime } = fs.statSync(file);
  fs.writeFileSync(file, "// new implementation\\n");
  fs.utimesSync(file, atime, mtime);
}
if (process.env.RECORDER === "record") {
  const { spawnSync } = require("node:child_process");
  const hook = spawnSync(process.env.VERIFICATION_PYTHON, [process.env.VERIFICATION_SCRIPT, "record"], {
    input: JSON.stringify({
      cwd: process.cwd(), tool_name: "apply_patch",
      tool_input: { command: "*** Begin Patch\\n*** Update File: public/labels.js\\n@@\\n-old\\n+new\\n*** End Patch" },
    }),
  });
  if (hook.status !== 0) process.exitCode = 18;
}
if (process.env.RECORDER === "hang") setTimeout(() => {}, 30000);
if (process.env.RECORDER === "fail") process.exitCode = 17;
`, { mode: 0o755 });
  git(root, "init", "-q", "--template=");
  write(root, ".gitignore", "coverage/\n");
  write(root, "public/labels.js", "// old implementation\n");
  write(root, "test/labels.test.ts", "// old test\n");
  write(root, "docs/usage.md", "# Usage\n\nOriginal instructions.\n");
  write(root, "docs/old name.md", "# Moved page\n");
  commit(root);

  const environment = {
    ...process.env,
    PATH: bin + path.delimiter + process.env.PATH,
    VERIFICATION_LOG: log,
    VERIFICATION_PYTHON: python,
    VERIFICATION_SCRIPT: script,
  };
  const cli = (cwd: string, args: string[], options: { input?: string; env?: NodeJS.ProcessEnv } = {}) => {
    const result = spawnSync(python, [script, ...args], {
      cwd, encoding: "utf8", input: options.input, env: { ...environment, ...options.env },
    });
    assert.ifError(result.error);
    return result;
  };
  const record = (cwd: string, ...lines: string[]) => {
    const result = cli(root, ["record"], { input: JSON.stringify({
      cwd, tool_name: "apply_patch",
      tool_input: { command: ["*** Begin Patch", ...lines, "*** End Patch"].join("\n") },
    }) });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
  };
  const status = (cwd: string, requirement?: "full" | "commit") => {
    const result = cli(cwd, requirement ? ["status", `--require-${requirement}`] : ["status"]);
    return { exit: result.status, ...JSON.parse(result.stdout) };
  };
  const calls = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  return { directory, root, cli, record, status, calls };
}

test("patch paths route across linked worktrees and several edits form one checkpoint", t => {
  const { directory, root, cli, record, status, calls } = fixture(t);
  const linked = path.join(directory, "linked");
  git(root, "worktree", "add", "--quiet", "--detach", linked, "HEAD");
  const note = path.join(directory, "local handoff.md");
  writeFileSync(note, "Outside Git.\n");
  write(linked, "test/labels.test.ts", "// Narrow regression\n");
  renameSync(path.join(root, "docs/old name.md"), path.join(root, "docs/new name.md"));
  rmSync(path.join(root, "docs/usage.md"));
  const message = record(root,
    `*** Update File: ${linked}/test/labels.test.ts`, "@@", "-// old", "+// new",
    "*** Update File: docs/old name.md", "*** Move to: docs/new name.md",
    "*** Delete File: docs/usage.md",
    `*** Add File: ${note}`, "+Local",
  );
  assert.match(message, /outside Git/);
  assert.deepEqual(status(root).paths, ["docs/new name.md", "docs/old name.md", "docs/usage.md"]);
  assert.deepEqual(status(linked).paths, ["test/labels.test.ts"]);
  assert.deepEqual(calls(), []);
  write(linked, "test/details.test.ts", "// Related regression\n");
  record(path.join(linked, "public"), "*** Add File: ../test/details.test.ts", "+// new");
  assert.deepEqual(status(linked).paths, ["test/details.test.ts", "test/labels.test.ts"]);

  const unit = cli(linked, ["unit", "--test", "test/labels.test.ts", "--test", "test/details.test.ts"]);
  assert.equal(unit.status, 0, unit.stderr);
  assert.equal(status(linked).attempt.level, "unit");
  assert.equal(status(linked, "full").exit, 1);
  assert.equal(status(root).state, "pending");
  assert.deepEqual(calls(), [{
    cwd: linked, args: ["exec", "node", "--import", "tsx", "--test", "test/labels.test.ts", "test/details.test.ts"],
  }]);
  assert.equal(cli(linked, ["full"]).status, 0);
  assert.equal(status(linked, "full").exit, 0);
  assert.equal(status(linked, "commit").exit, 1);
  commit(linked);
  assert.equal(status(linked, "commit").exit, 0);
  write(linked, "coverage/log.txt", "Ignored output.\n");
  assert.equal(status(linked, "commit").exit, 0);
  write(linked, "already-dirty.txt", "Unrecorded change.\n");
  assert.equal(status(linked, "commit").state, "pending");
});

test("prose uses docs checks while examples, shared changes and unknown scope use PR checks", t => {
  const { root, cli, record, status, calls } = fixture(t);
  write(root, "docs/usage.md", "# Usage\n\nUpdated instructions.\n");
  record(root, "*** Update File: docs/usage.md", "@@", "-Original instructions.", "+Updated instructions.");
  assert.equal(cli(root, ["unit"]).status, 0);
  assert.equal(status(root).attempt.level, "docs");
  assert.equal(status(root, "full").exit, 1);

  write(root, "docs/usage.md", "# Usage\n\nRun `node report.mjs --preview`.\n");
  record(root, "*** Update File: docs/usage.md", "@@", "-Old.", "+Command.");
  assert.equal(cli(root, ["unit"]).status, 0);
  assert.equal(status(root, "full").exit, 1);
  write(root, "docs/usage.md", "# Usage\n\nOriginal instructions.\n");

  write(root, "public/app-ticket-pages.js", "// Shared source.\n");
  write(root, "test/app-ticket-pages.test.ts", "// Same-name test.\n");
  record(root, "*** Add File: public/app-ticket-pages.js", "+// Shared source.",
    "*** Add File: test/app-ticket-pages.test.ts", "+// Same-name test.");
  assert.equal(cli(root, ["unit", "--test", "test/app-ticket-pages.test.ts"]).status, 0);
  assert.equal(status(root).attempt.level, "pr");
  rmSync(path.join(root, "public/app-ticket-pages.js"));
  rmSync(path.join(root, "test/app-ticket-pages.test.ts"));

  write(root, "docs/old name.md", "# Wording correction\n");
  const unknown = cli(root, ["record"], { input: JSON.stringify({
    cwd: root, tool_name: "apply_patch", tool_input: { command: "echo unrecognized patch envelope" },
  }) });
  assert.match(unknown.stdout, /scope unconfirmed/);
  assert.equal(status(root).unknown_scope, true);
  assert.equal(status(root, "full").exit, 1);
  assert.match(record(root, "*** Update File:  docs/old name.md", "@@", "-Old", "+New"), /scope unconfirmed/);
  assert.deepEqual(status(root).paths, []);
  assert.equal(cli(root, ["unit"]).status, 0);
  assert.equal(status(root).unknown_scope, false);
  const checks = [["lint"], ["exec", "tsc", "--noEmit"], ["check:public"]];
  assert.deepEqual(calls().map(call => call.args), [
    ["docs:build"], ...checks, ...checks,
    ["exec", "node", "--import", "tsx", "--test", "test/app-ticket-pages.test.ts"], ...checks,
  ]);
});

test("focused PR checks verify a matching commit without satisfying the full gate", t => {
  const { root, cli, status, calls } = fixture(t);
  assert.equal(cli(root, ["pr", "--test", "test/missing.test.ts"]).status, 2);
  assert.equal(cli(root, ["pr", "--test", "test/../test/labels.test.ts"]).status, 2);
  write(root, "test/nested/labels.test.ts", "// Nested test");
  commit(root);
  assert.equal(cli(root, ["pr", "--test", "test/nested/labels.test.ts"]).status, 0);
  assert.deepEqual(calls().map(call => call.args), [
    ["lint"], ["exec", "tsc", "--noEmit"], ["check:public"],
    ["exec", "node", "--import", "tsx", "--test", "test/nested/labels.test.ts"],
  ]);
  assert.equal(status(root, "commit").exit, 0);
  assert.equal(status(root, "full").exit, 1);
  assert.equal(cli(root, ["status", "--require-commit", "--require-full"]).status, 1);
  write(root, "public/labels.js", "// Changed after checking");
  assert.equal(status(root, "commit").exit, 1);
  assert.equal(cli(root, ["pr"], { env: { RECORDER: "fail" } }).status, 1);
  assert.equal(status(root, "commit").exit, 1);
});

test("the commit gate compares verified worktree bytes, HEAD and the staged index", t => {
  const { root, cli, status } = fixture(t);
  const file = "public/labels.js";
  write(root, file, "// Staged version A\n");
  git(root, "add", "--", file);
  write(root, file, "// Verified version B\n");
  assert.equal(cli(root, ["full"]).status, 0);
  git(root, "commit", "--no-gpg-sign", "-m", "Commit staged version A");
  assert.equal(status(root, "full").exit, 0);
  assert.equal(status(root, "commit").exit, 1);
  for (const flag of ["assume-unchanged", "skip-worktree"]) {
    git(root, "update-index", `--${flag}`, "--", file);
    assert.equal(git(root, "status", "--porcelain"), "");
    assert.equal(status(root, "commit").commit_verified, false);
    git(root, "update-index", `--no-${flag}`, "--", file);
  }
  commit(root);
  assert.equal(status(root, "commit").exit, 0);

  write(root, file, "// Staged version C\n");
  git(root, "add", "--", file);
  write(root, file, "// Verified version B\n");
  assert.equal(status(root, "full").exit, 0);
  assert.equal(status(root, "commit").exit, 1);
});

test("same-size edits during verification invalidate even a clean index with restored mtime", t => {
  const { root, cli, status } = fixture(t);
  const file = "public/labels.js";
  utimesSync(path.join(root, file), 1700000000, 1700000000);
  git(root, "update-index", "--assume-unchanged", "--", file);
  assert.equal(cli(root, ["pr"], { env: { RECORDER: "restore-time" } }).status, 1);
  assert.equal(git(root, "status", "--porcelain"), "");
  const result = status(root, "commit");
  assert.equal(result.state, "pending");
  assert.notEqual(result.attempt.fingerprint, result.attempt.final_fingerprint);
});

test("raw names, modes, links and removals hash identically across commit", t => {
  const { root, cli, status } = fixture(t);
  rmSync(path.join(root, "test"), { recursive: true });
  rmSync(path.join(root, "docs/usage.md"));
  const file = path.join(root, "docs/本\t\n.txt");
  writeFileSync(file, Buffer.alloc(150000, 42), { mode: 0o755 });
  // APFS requires valid UTF-8. Exercise undecodable bytes separately on Linux.
  if (process.platform === "linux") {
    writeFileSync(Buffer.concat([Buffer.from(path.join(root, "docs/raw-")), Buffer.from([0xff])]), "raw");
  }
  symlinkSync("old name.md", path.join(root, "docs/link"));
  write(root, "docs/nested/file", "");
  write(root, "docs/z", "After nested directory");
  assert.equal(cli(root, ["pr"]).status, 0);
  assert.equal(status(root, "commit").exit, 1);
  commit(root);
  assert.equal(status(root, "commit").exit, 0);
  chmodSync(file, 0o644);
  assert.equal(status(root, "commit").state, "pending");
});

test("parallel fingerprints preserve byte order and drain workers before closing on failure", t => {
  const { root } = fixture(t);
  for (let i = 0; i < 70; i++) write(root, `batch/file-${i}`, String(i));
  symlinkSync("file-1", path.join(root, "batch/link"));
  execFileSync(python, ["-B", "-c", `
import os, sys, threading, time
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
import test_after_edit as hook

root = Path.cwd()
with patch.object(sys, "platform", "linux"):
    expected = hook.source_fingerprint(root)
original = hook.regular_blob
started = threading.Event()
finished = threading.Event()

def failing_read(directory, leaf, algorithm):
    if leaf == b"file-0":
        assert started.wait(5)
        raise OSError("injected read failure")
    if leaf == b"file-1":
        started.set()
        time.sleep(0.05)
        os.fstat(directory)
        finished.set()
    return original(directory, leaf, algorithm)

with patch.object(sys, "platform", "darwin"):
    assert hook.source_fingerprint(root) == expected
    with patch.object(hook, "regular_blob", failing_read):
        try:
            hook.source_fingerprint(root)
        except OSError as error:
            assert str(error) == "injected read failure"
        else:
            raise AssertionError("worker failure was lost")
        assert finished.is_set()
`, path.dirname(script)], { cwd: root });
});

test("an ignored directory alias cannot redirect tracked children outside the worktree", t => {
  const { directory, root, cli, calls } = fixture(t);
  const outside = path.join(directory, "outside");
  renameSync(path.join(root, "public"), outside);
  write(root, ".gitignore", "public\n");
  symlinkSync(outside, path.join(root, "public"));
  const result = cli(root, ["pr"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /directory alias outside the worktree/);
  assert.deepEqual(calls(), []);
});

test("an untracked embedded repository cannot be mistaken for a removed file", t => {
  const { root, cli, calls } = fixture(t);
  git(root, "init", "-q", "--template=", "nested");
  const result = cli(root, ["pr"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires regular files and symlinks/);
  assert.deepEqual(calls(), []);
});

test("a symlink's effective target must be covered by the worktree fingerprint", t => {
  const { directory, root, cli, status, calls } = fixture(t);
  const link = path.join(root, "docs", "linked-usage.md");
  symlinkSync("usage.md", link);
  assert.equal(cli(root, ["full"]).status, 0);
  assert.equal(status(root, "full").exit, 0);
  write(root, "docs/usage.md", "# Changed after verification\n");
  assert.equal(status(root, "full").state, "pending");
  rmSync(link);

  const outside = path.join(directory, "outside.md");
  writeFileSync(outside, "# External target\n");
  write(root, "coverage/ignored.md", "# Ignored target\n");
  for (const target of [outside, "../coverage/ignored.md"]) {
    symlinkSync(target, link);
    git(root, "add", "--", "docs/linked-usage.md");
    const full = cli(root, ["full"]);
    assert.equal(full.status, 1);
    assert.match(full.stderr, /Symlink docs\/linked-usage\.md must target a regular file included/);
    assert.equal(status(root, "full").state, "pending");
    rmSync(link);
  }
  assert.deepEqual(calls().map(call => call.args), [["check"]]);
});

test("failed, unlaunchable, timed-out and stale checks leave verification incomplete", t => {
  const { directory, root, cli, record, status, calls } = fixture(t);
  write(root, "public/labels.js", "// Existing user edit\n");
  record(root, "*** Update File: public/labels.js", "@@", "-Old", "+New");
  const failed = cli(root, ["full"], { env: { RECORDER: "fail" } });
  assert.equal(failed.status, 1);
  assert.equal(status(root).state, "failed");
  assert.equal(status(root).attempt.results[0].exit, 17);
  const gitOnly = path.join(directory, "git-only");
  mkdirSync(gitOnly);
  symlinkSync(execFileSync("/usr/bin/which", ["git"], { encoding: "utf8" }).trim(), path.join(gitOnly, "git"));
  assert.equal(cli(root, ["full"], { env: { PATH: gitOnly } }).status, 1);
  assert.equal(status(root).attempt.results[0].error, "could not start");
  assert.equal(cli(root, ["full", "--timeout", "1"], { env: { RECORDER: "hang" } }).status, 1);
  assert.equal(status(root).attempt.results[0].error, "timed out");
  assert.equal(cli(root, ["full"], { env: { RECORDER: "edit" } }).status, 1);
  const stale = status(root, "full");
  assert.equal(stale.exit, 1);
  assert.equal(stale.state, "pending");
  assert.equal(stale.attempt.results[0].exit, 0);
  assert.notEqual(stale.attempt.fingerprint, stale.attempt.final_fingerprint);
  assert.equal(cli(root, ["full"], { env: { RECORDER: "record" } }).status, 1);
  const concurrent = status(root, "full");
  assert.equal(concurrent.state, "pending");
  assert.equal(concurrent.attempt.results[0].exit, 0);
  assert.equal(concurrent.attempt.fingerprint, concurrent.attempt.final_fingerprint);
  assert.deepEqual(concurrent.paths, ["public/labels.js"]);
  assert.equal(cli(root, ["full"]).status, 0);
  assert.equal(status(root, "full").exit, 0);
  assert.deepEqual(calls().map(call => call.args), Array.from({ length: 5 }, () => ["check"]));
});
