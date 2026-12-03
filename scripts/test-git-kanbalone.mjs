import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readPatchFiles } from "../public/app-implementation-patch.js";

const source = fileURLToPath(new URL("./git-kanbalone", import.meta.url));

function run(command, args, options) {
  return new Promise(resolve => {
    execFile(command, args, { ...options, timeout: 15000, encoding: "utf8" }, (error, stdout, stderr) => {
      resolve({ code: error?.code ?? 0, stdout, stderr });
    });
  });
}

test("Git alias posts exact commit patches and optional comments, with portable and safe retries", async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "kanbalone-shell-"));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const installed = path.join(temporary, "tools test", "git-kanbalone");
  const repo = path.join(temporary, "source test");
  const nested = path.join(repo, "フォルダ test");
  const globalConfig = path.join(temporary, "gitconfig");
  const scratchParent = path.join(temporary, "一時ファイル test");
  await fs.mkdir(path.dirname(installed));
  await fs.copyFile(source, installed);
  await fs.mkdir(nested, { recursive: true });
  await fs.mkdir(scratchParent);
  await fs.writeFile(globalConfig, "");
  const env = {
    ...process.env, GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: globalConfig.replaceAll("\\", "/"),
    TMPDIR: scratchParent.replaceAll("\\", "/"),
  };
  delete env.KANBALONE_URL;
  const git = (...args) => execFileSync("git", args, { cwd: repo, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const post = (...args) => run("git", ["kanbalone", ...args], { cwd: nested, env });
  const requests = [];
  const receivedKeys = new Set();
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const fields = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")));
    const key = request.headers["idempotency-key"];
    requests.push({ url: request.url, method: request.method, type: request.headers["content-type"], key, fields });
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/api/tickets/99/implementation-records") {
      response.writeHead(307, { Location: "/must-not-follow" }).end('{"error":"Redirect denied in fixture"}');
      return;
    }
    const repeated = receivedKeys.has(key);
    receivedKeys.add(key);
    response.writeHead(repeated ? 200 : 201).end('{"record":{"id":1}}');
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject).listen(0, "127.0.0.1", resolve);
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const close = () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  t.after(() => { if (server.listening) return close(); });

  git("init", "-b", "main");
  git("config", "user.name", "Fixture Author");
  git("config", "user.email", "fixture@example.test");
  git("config", "core.autocrlf", "false");
  git("config", "commit.gpgsign", "false");
  git("config", "format.zeroCommit", "true");
  git("config", "format.attach", "true");
  git("config", "format.coverLetter", "true");
  git("config", "format.headers", "X-Local-Marker: not part of the commit");
  git("config", "format.to", "recipient@example.test");
  git("config", "diff.ignoreSubmodules", "all");
  git("config", "diff.suppressBlankEmpty", "true");
  git("config", "alias.kanbalone", '!sh "' + installed.replaceAll("\\", "/") + '"');
  git("config", "kanbalone.url", origin);
  git("config", "kanbalone.repository", "例 / App");
  assert.equal(git("config", "--get", "kanbalone.repository"), "例 / App", "Git must retain the repository label before posting");

  const textPath = path.join(nested, "メモ a.txt");
  await fs.writeFile(textPath, "before\n\ncontext\n");
  git("add", ".");
  git("commit", "-m", "最初の変更");
  const root = git("rev-parse", "HEAD");
  await fs.writeFile(textPath, "after\n\ncontext\n");
  await fs.writeFile(path.join(repo, "binary.dat"), Buffer.from([0, 1, 2, 3, 4]));
  git("add", ".");
  git("update-index", "--add", "--cacheinfo", "160000," + root + ",linked-entry");
  git("commit", "-m", "保存の変更", "-m", "An example from the investigation:\n\n---\n\ndiff --cc quoted-example\ndiff --git a/phantom b/phantom");
  const target = git("rev-parse", "HEAD");
  assert.equal(git("show", "-s", "--encoding=UTF-8", "--format=%s", target), "保存の変更", "Git must retain the commit subject before posting");
  const commentFile = "実装 報告.md";
  const comment = "再起動後も確認しました。\r\n\r\n- 100% & A+B\r\n";
  await fs.writeFile(path.join(nested, commentFile), comment);
  await fs.writeFile(textPath, "working draft\n");
  const indexBefore = await fs.readFile(path.join(repo, ".git/index"));
  const worktreeBefore = git("--no-optional-locks", "status", "--porcelain");

  const first = await post("42", "HEAD", "--comment-file", commentFile);
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /^Saved implementation record/);
  assert.ok(first.stdout.endsWith(origin + "/tickets/42\n"));
  const second = await post("42", target, "--comment", comment);
  assert.equal(second.code, 0, second.stderr);
  assert.match(second.stdout, /already saved/);
  const another = await post("42", target, "--comment-file", commentFile, "--request-id", "deliberate-repeat");
  assert.equal(another.code, 0, another.stderr);
  assert.equal(requests.length, 3);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].url, "/api/tickets/42/implementation-records");
  assert.match(requests[0].type, /^application\/x-www-form-urlencoded/);
  assert.equal(requests[0].fields.commitOid, target);
  assert.equal(requests[0].fields.baseOid, root);
  assert.equal(requests[0].fields.repository, "例 / App");
  assert.equal(requests[0].fields.summary, "保存の変更");
  assert.equal(requests[0].fields.commentMarkdown, comment);
  assert.ok(requests[0].fields.patch.startsWith("diff --git "));
  assert.match(requests[0].fields.patch, /GIT binary patch/);
  assert.doesNotMatch(requests[0].fields.patch, /diff --cc quoted-example|a\/phantom/);
  const preview = readPatchFiles(requests[0].fields.patch);
  assert.equal(preview.files.length, 3);
  assert.match(requests[0].fields.patch, /\n\+after\n \n context\n/);
  assert.ok(requests[0].fields.patch.includes("+Subproject commit " + root));
  assert.doesNotMatch(requests[0].fields.patch, /working draft/);
  assert.doesNotMatch(requests[0].fields.patch, /X-Local-Marker|recipient@example\.test/);
  assert.deepEqual(requests[0].fields, requests[1].fields);
  assert.equal(requests[0].key, requests[1].key);
  assert.equal(requests[2].key, "deliberate-repeat");
  assert.deepEqual(await fs.readFile(path.join(repo, ".git/index")), indexBefore);
  assert.equal(git("--no-optional-locks", "status", "--porcelain"), worktreeBefore);
  assert.equal(git("rev-parse", "HEAD"), target);
  assert.equal(git("remote"), "");

  const manualEmail = git(
    "format-patch", "--stdout", "--stat", "--no-signature", "--no-attach", "--no-cover-letter",
    "--no-zero-commit", "--ignore-submodules=none", "-1", target,
  );
  assert.match(manualEmail, /diff --cc quoted-example/);
  assert.equal(readPatchFiles(manualEmail).files.length, 3, "manual format-patch can quote a diff in the commit message");

  const linked = path.join(temporary, "linked worktree");
  git("worktree", "add", "--detach", linked, root);
  const rootResult = await run("git", ["kanbalone", "42", "HEAD"], { cwd: linked, env: { ...env, KANBALONE_URL: origin + "/" } });
  assert.equal(rootResult.code, 0, rootResult.stderr);
  assert.equal(requests[3].fields.commitOid, root);
  assert.equal(requests[3].fields.baseOid, undefined);
  assert.equal(requests[3].fields.commentMarkdown, undefined);
  assert.match(requests[3].fields.patch, /new file mode/);

  for (const [args, expected] of [
    [["0", "HEAD"], /numeric ticket ID/],
    [["42", "invalid-ref"], /resolve/],
    [["42", "HEAD", "--comment-file", "missing.md"], /read the comment file/],
  ]) {
    const result = await post(...args);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, expected);
  }
  assert.equal(requests.length, 4);

  git("restore", "--", ".");
  git("commit", "--allow-empty", "-m", "Empty");
  const empty = await post("42", "HEAD");
  assert.notEqual(empty.code, 0);
  assert.match(empty.stderr, /no file changes/);
  git("checkout", "-b", "side", root);
  await fs.writeFile(path.join(repo, "independent.txt"), "independent change\n");
  git("add", "independent.txt");
  git("commit", "-m", "Side change");
  git("checkout", "main");
  git("merge", "--no-ff", "--no-edit", "side");
  const merge = await post("42", "HEAD");
  assert.notEqual(merge.code, 0);
  assert.match(merge.stderr, /Merge commits/);
  assert.equal(requests.length, 4);

  const redirect = await post("99", target);
  assert.notEqual(redirect.code, 0);
  assert.match(redirect.stderr, /HTTP 307/);
  assert.match(redirect.stderr, /Redirect denied in fixture/);
  assert.equal(requests.length, 5, "must not follow a redirect");
  await close();
  const offline = await post("42", target);
  assert.notEqual(offline.code, 0);
  assert.match(offline.stderr, /Retry with the same command/);
});
