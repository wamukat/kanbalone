import { expect, test, type Route } from "@playwright/test";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import { KanbanDb } from "../../src/db.js";
import { createMockGithubAdapter } from "../app-test-helpers.js";
import { buildApp, closeTestApp, createDbFile, showCurrentTicket } from "./helpers.js";

const remote = {
  provider: "github", instanceUrl: "https://github.com", resourceType: "issue", projectKey: "fixture/project",
  issueKey: "7", canonicalIssueId: "107", displayRef: "fixture/project#7",
  url: "https://github.com/fixture/project/issues/7", title: "Imported recovery fixture", bodyMarkdown: "Remote body",
  state: "open", updatedAt: "2026-01-01T00:00:00Z",
};

function fixture() {
  const dbFile = createDbFile(), db = new KanbanDb(dbFile);
  const { board, lanes } = db.createBoard({ name: "Response recovery", laneNames: ["Todo"] });
  let sends = 0, refreshes = 0;
  const adapter = createMockGithubAdapter({ initial: remote,
    refreshed: { ...remote, title: "Refreshed recovery fixture", updatedAt: "2026-01-02T00:00:00Z" },
    onPostComment() { sends++; }, onRefresh() { refreshes++; },
  });
  const app = buildApp({ dbFile, remoteAdapters: { github: adapter }, remoteCredentialProviders: ["github"], remoteCredentialScopes: [] });
  return { db, dbFile, board, lane: lanes[0], app, sends: () => sends, refreshes: () => refreshes,
    readAgain(ticketId: number) {
      const reader = new KanbanDb(dbFile);
      try { return { ticket: reader.getTicket(ticketId), activity: reader.listActivity(ticketId) }; }
      finally { reader.close(); }
    },
    async close() { await closeTestApp(app); db.close(); rmSync(dirname(dbFile), { recursive: true, force: true }); },
  };
}

test("a lost committed import response recovers through preview without another backlink", async ({ page }) => {
  const f = fixture();
  await f.app.listen({ host: "127.0.0.1", port: 0 });
  const origin = f.app.listeningOrigin;
  const importUrl = `${origin}/api/boards/${f.board.id}/remote-import`;
  let committedId = 0;
  const loseResponse = async (route: Route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    committedId = (await response.json()).id;
    await route.abort("failed");
  };
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem("kanbalone:language", "en"));
    await page.goto(`${origin}/boards/${f.board.id}`);
    await page.getByRole("button", { name: "Create ticket", exact: true }).click();
    await page.locator("#ticket-title").fill("Keep recovery draft");
    await page.locator("#remote-import-create-button").click();
    await page.locator("#editor-remote-lane").selectOption(String(f.lane.id));
    await page.locator("#editor-remote-url").fill(remote.url);
    await page.locator("#editor-remote-backlink-comment").check();
    await page.locator("#editor-remote-import-preview-button").click();
    const submit = page.locator("#editor-remote-import-submit-button");
    await expect(submit).toBeEnabled();
    await page.route(importUrl, loseResponse);
    await submit.click();
    await expect(page.locator("#editor-remote-import-error")).toBeVisible();
    expect(committedId).toBeGreaterThan(0);
    expect(f.sends()).toBe(1);
    expect(f.db.listTickets(f.board.id).map(ticket => ticket.id)).toEqual([committedId]);
    const saved = f.readAgain(committedId);
    expect(saved.ticket?.title).toBe(remote.title);
    expect(saved.activity.filter(row => row.action === "remote_imported")).toHaveLength(1);
    expect(saved.activity.filter(row => row.action === "remote_backlink_posted")).toHaveLength(1);
    await page.unroute(importUrl, loseResponse);
    const refused = page.waitForResponse(response => response.url() === importUrl && response.status() === 409);
    await submit.click(); await refused;
    await expect(page.locator("#editor-remote-import-error")).toContainText("already imported");
    expect(f.sends()).toBe(1);
    expect(f.readAgain(committedId)).toEqual(saved);
    await page.locator("#editor-remote-import-preview-button").click();
    const link = page.getByRole("link", { name: `Open ${saved.ticket!.ref} in a new tab` });
    await expect(link).toBeVisible();
    await expect(submit).toBeDisabled();
    const popup = page.waitForEvent("popup");
    await link.click(); const existing = await popup;
    await expect(existing.locator("#editor-header-title")).toHaveText(remote.title);
    await existing.close();
    await page.locator("#editor-remote-import-cancel-button").click();
    await expect(page.locator("#ticket-title")).toHaveValue("Keep recovery draft");
    expect(f.sends()).toBe(1);
    expect(f.db.listTickets(f.board.id)).toHaveLength(1);
  } finally { await page.close(); await f.close(); }
});

test("a lost committed refresh response is read back before another observation", async ({ page }) => {
  const f = fixture();
  const ticket = f.db.createTicket({ boardId: f.board.id, laneId: f.lane.id, title: remote.title, bodyMarkdown: "Retain local notes" });
  f.db.upsertTicketRemoteLink({ ...remote, ticketId: ticket.id, lastSyncedAt: remote.updatedAt });
  await f.app.listen({ host: "127.0.0.1", port: 0 });
  const origin = f.app.listeningOrigin, refreshUrl = `${origin}/api/tickets/${ticket.id}/remote-refresh`;
  const loseResponse = async (route: Route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.abort("failed");
  };
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem("kanbalone:language", "en"));
    await page.goto(`${origin}/tickets/${ticket.id}`);
    await showCurrentTicket(page);
    await page.route(refreshUrl, loseResponse);
    await page.locator("[data-refresh-remote-ticket]").click();
    await expect(page.locator("#toast")).toBeVisible();
    await expect(page.locator("#toast")).toHaveAttribute("data-kind", "error");
    await expect(page.locator("#toast")).not.toHaveText("Remote snapshot refreshed");
    const saved = f.readAgain(ticket.id);
    expect(saved.ticket?.title).toBe("Refreshed recovery fixture");
    expect(saved.ticket?.bodyMarkdown).toBe("Retain local notes");
    expect(saved.ticket?.remote?.title).toBe("Refreshed recovery fixture");
    expect(saved.ticket?.remote?.remoteUpdatedAt).toBe("2026-01-02T00:00:00Z");
    expect(saved.activity.filter(row => row.action === "remote_refreshed")).toHaveLength(1);
    expect(f.refreshes()).toBe(1);
    await page.unroute(refreshUrl, loseResponse);
    await page.reload();
    await expect(page.locator("#editor-header-title")).toHaveText("Refreshed recovery fixture");
    expect(f.readAgain(ticket.id)).toEqual(saved);
    expect(f.refreshes()).toBe(1);
    await showCurrentTicket(page);
    await page.locator("[data-refresh-remote-ticket]").click();
    await expect(page.locator("#toast")).toHaveText("Remote snapshot refreshed");
    expect(f.readAgain(ticket.id).activity.filter(row => row.action === "remote_refreshed")).toHaveLength(2);
    expect(f.refreshes()).toBe(2);
    expect(f.sends()).toBe(0);
  } finally { await page.close(); await f.close(); }
});
