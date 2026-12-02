import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { GithubIssueAdapter } from "../src/remote/github-adapter.js";
import { GitlabIssueAdapter } from "../src/remote/gitlab-adapter.js";
import { RedmineIssueAdapter } from "../src/remote/redmine-adapter.js";
import type { TicketRemoteLinkView } from "../src/types.js";
import { createDbFile } from "./app-test-helpers.js";

const timestamp = "2026-01-01T00:00:00Z";
const text = "Deployment notes are ready.";
const credential = { getCredential: () => ({ type: "token" as const, token: "synthetic-test-token" }) };
const link = (provider: string, instanceUrl: string): TicketRemoteLinkView => ({
  ticketId: 1, provider, instanceUrl, resourceType: "issue", projectKey: "fixture/project",
  issueKey: "7", displayRef: "fixture/project#7", url: instanceUrl, title: "Fixture",
  bodyMarkdown: "", bodyHtml: "", state: "open", remoteUpdatedAt: timestamp,
  lastSyncedAt: timestamp, createdAt: timestamp, updatedAt: timestamp,
});

test("provider lookups confirm explicit IDs on the linked issue using scoped credentials", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let payload: object | undefined;
  let redirect = false;
  const calls: { url: string; headers: Headers; redirect?: RequestRedirect }[] = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers), redirect: init?.redirect });
    return redirect ? new Response(null, { status: 302, headers: { location: "https://unexpected.invalid" } })
      : Response.json(payload);
  };
  const github = new GithubIssueAdapter(credential);
  const githubLink = link("github", "https://github.com");
  const githubNote = { id: 501, body: text, created_at: timestamp, updated_at: timestamp };
  payload = { ...githubNote, issue_url: "https://api.github.com/repos/fixture/project/issues/7" };
  assert.equal((await github.fetchComment(githubLink, "501"))?.bodyMarkdown, text);
  assert.equal(calls[0].url, "https://api.github.com/repos/fixture/project/issues/comments/501");
  assert.equal(calls[0].headers.get("authorization"), "Bearer synthetic-test-token");
  assert.equal((await github.fetchComment({ ...githubLink, issueKey: "007" }, "501"))?.bodyMarkdown, text);
  payload = { ...githubNote, issue_url: "https://api.github.com/repos/fixture/project/issues/8" };
  assert.equal(await github.fetchComment(githubLink, "501"), null);
  payload = { ...githubNote, issue_url: "https://unexpected.invalid/repos/fixture/project/issues/7" };
  assert.equal(await github.fetchComment(githubLink, "501"), null);
  payload = { ...githubNote, id: 502, issue_url: "https://api.github.com/repos/fixture/project/issues/7" };
  assert.equal(await github.fetchComment(githubLink, "501"), null);
  const before = calls.length;
  await assert.rejects(new GithubIssueAdapter({ getCredential: () => null }).fetchComment(githubLink, "501"), /requires a credential/);
  assert.equal(calls.length, before);
  redirect = true;
  await assert.rejects(github.fetchComment(githubLink, "501"), /redirected/);
  assert.equal(calls.length, before + 1);
  assert.equal(calls.at(-1)?.redirect, "manual");
  redirect = false;

  const gitlab = new GitlabIssueAdapter(credential);
  const gitlabLink = link("gitlab", "https://gitlab.example.invalid");
  const gitlabNote = { ...githubNote, system: false, noteable_type: "Issue", noteable_iid: 7 };
  payload = gitlabNote;
  assert.equal((await gitlab.fetchComment(gitlabLink, "501"))?.createdAt, timestamp);
  assert.equal(calls.at(-1)?.url, "https://gitlab.example.invalid/api/v4/projects/fixture%2Fproject/issues/7/notes/501");
  assert.equal(calls.at(-1)?.headers.get("private-token"), "synthetic-test-token");
  for (const override of [{ system: true }, { noteable_type: "MergeRequest" }, { noteable_iid: 8 }, { id: 502 }]) {
    payload = { ...gitlabNote, ...override };
    assert.equal(await gitlab.fetchComment(gitlabLink, "501"), null);
  }

  const redmine = new RedmineIssueAdapter(credential);
  const redmineLink = link("redmine", "https://redmine.example.invalid/tracker");
  const old = { id: 500, notes: text, created_on: "2020-01-01T00:00:00Z" };
  const journal = { id: 501, notes: text, created_on: timestamp };
  const issue = { id: 7, project: { id: 24 }, journals: [old, journal] };
  payload = { issue };
  assert.equal((await redmine.fetchComment(redmineLink, "501"))?.createdAt, timestamp);
  assert.equal(calls.at(-1)?.url, "https://redmine.example.invalid/tracker/issues/7.json?include=journals");
  assert.equal(calls.at(-1)?.headers.get("x-redmine-api-key"), "synthetic-test-token");
  for (const override of [{ journals: [old] }, { journals: [journal, journal] }, { id: 8 }]) {
    payload = { issue: { ...issue, ...override } };
    assert.equal(await redmine.fetchComment(redmineLink, "501"), null);
  }
});

test("Redmine import backlink treats one accepted PUT as success without reading journals", async t => {
  const original = globalThis.fetch;
  const file = createDbFile();
  const requests: { url: string; method: string }[] = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), method: init?.method ?? "GET" });
    if (init?.method === "PUT") return new Response(null, { status: 204 });
    return Response.json({ issue: { id: 7, project: { id: 2 }, subject: "Release", description: text } });
  };
  const app = buildApp({ dbFile: file, remoteAdapters: { redmine: new RedmineIssueAdapter(credential) } });
  t.after(async () => {
    globalThis.fetch = original;
    await app.close();
    rmSync(dirname(file), { recursive: true, force: true });
  });
  const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Local", laneNames: ["Todo"] } })).json();
  const response = await app.inject({
    method: "POST", url: `/api/boards/${board.board.id}/remote-import`,
    payload: { provider: "redmine", laneId: board.lanes[0].id, url: "https://redmine.example.invalid/issues/7", postBacklinkComment: true },
  });
  assert.equal(response.statusCode, 201, response.body);
  const activity = (await app.inject({ url: `/api/tickets/${response.json().id}/activity` })).json().activity as { action: string }[];
  assert.equal(activity.filter(row => row.action === "remote_backlink_posted").length, 1);
  assert.equal(activity.some(row => row.action === "remote_backlink_failed"), false);
  assert.deepEqual(requests, [
    { url: "https://redmine.example.invalid/issues/7.json", method: "GET" },
    { url: "https://redmine.example.invalid/issues/7.json", method: "PUT" },
  ]);
});
