import { expect, test, type Page } from "@playwright/test";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import { KanbanDb } from "../../src/db.js";
import { createMockGithubAdapter } from "../app-test-helpers.js";
import { buildApp, closeTestApp, createDbFile, showCurrentTicket } from "./helpers.js";

async function setup(page: Page, locale = "en") {
  const dbFile = createDbFile();
  const db = new KanbanDb(dbFile);
  const board = db.createBoard({ name: "Reconciliation", laneNames: ["Todo"] });
  const ticket = db.createTicket({ boardId: board.board.id, laneId: board.lanes[0].id, title: "Review deployment notes" });
  const other = db.createTicket({ boardId: board.board.id, laneId: board.lanes[0].id, title: "Next ticket" });
  const remote = {
    provider: "github", instanceUrl: "https://example.invalid", resourceType: "issue", projectKey: "fixture/project",
    issueKey: "1", displayRef: "fixture/project#1", url: "https://example.invalid/fixture/1", title: ticket.title,
    bodyMarkdown: "", state: "open", updatedAt: "2026-01-01T00:00:00.000Z",
  };
  db.upsertTicketRemoteLink({ ...remote, ticketId: ticket.id, lastSyncedAt: remote.updatedAt });
  const comment = db.addComment({ ticketId: ticket.id, bodyMarkdown: "Deployment notes are ready." });
  const editable = db.addComment({ ticketId: ticket.id, bodyMarkdown: "Separate editable comment" });
  db.upsertCommentRemoteSync({ commentId: comment.id, status: "pushing" });
  const adapter = createMockGithubAdapter({ initial: remote });
  let sends = 0;
  adapter.postComment = async () => { sends++; throw new Error("A reconciliation must never send"); };
  adapter.fetchComment = async (_link, remoteCommentId) => remoteCommentId === "501"
    ? { remoteCommentId, bodyMarkdown: comment.bodyMarkdown, createdAt: remote.updatedAt }
    : null;
  const app = buildApp({ dbFile, remoteAdapters: { github: adapter }, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const baseUrl = app.listeningOrigin;
  await page.addInitScript(language => localStorage.setItem("kanbalone:language", language), locale);
  const open = async () => {
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await showCurrentTicket(page);
  };
  const close = async () => {
    await page.close();
    await closeTestApp(app);
    db.close();
    rmSync(dirname(dbFile), { recursive: true, force: true });
  };
  return { db, ticket, comment, editable, other, adapter, baseUrl, open, close, sends: () => sends,
    url: `${baseUrl}/api/comments/${comment.id}/reconcile-remote` };
}

async function holdResponse(page: Page, url: string, action: () => Promise<void>, abort = false) {
  let arrived!: () => void;
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { arrived = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(url, async route => {
    const response = await route.fetch();
    arrived();
    await gate;
    if (abort) await route.abort("failed");
    else await route.fulfill({ response });
  }, { times: 1 });
  try { await action(); await waiting; }
  catch (error) { release(); throw error; }
  return async () => {
    const browserResult = abort
      ? page.waitForEvent("requestfailed", request => request.url() === url)
      : page.waitForResponse(url);
    release();
    const result = await browserResult;
    if ("status" in result) expect(result.status()).toBe(200);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  };
}

for (const locale of ["en", "ja"]) {
  test(`reconciliation preserves drafts and persists only after confirmation (${locale})`, async ({ page }) => {
    const f = await setup(page, locale);
    try {
      await f.open();
      const item = page.locator(`[data-comment-id="${f.comment.id}"]`);
      const start = item.locator("[data-open-remote-reconciliation]");
      const review = item.locator("[data-remote-reconciliation]");
      const input = review.locator("[data-remote-reconciliation-id]");
      const submit = review.locator("[type=submit]");
      const sibling = page.locator(`[data-comment-id="${f.editable.id}"]`);
      await sibling.locator("[data-toggle-comment-actions]").click();
      await sibling.locator("[data-edit-comment-id]").click();
      const draft = sibling.locator("[data-comment-edit-body]");
      await draft.fill("Unsent edit to another comment");
      await page.locator("#comment-compose-toggle").click();
      const composer = page.locator("#comment-body");
      await composer.fill("Unsent new comment");

      await start.click();
      await expect(input).toBeFocused();
      await submit.click();
      await expect(review.getByRole("alert")).toBeVisible();
      await input.fill("502");
      await submit.click();
      await expect(review.getByRole("alert")).toBeVisible();
      expect(f.db.getCommentRemoteSync(f.comment.id)?.status).toBe("pushing");
      await input.fill("501");
      await submit.click();
      await expect(review).toContainText(/fixture\/project#1/);
      await expect(submit).toBeFocused();
      await review.locator("[data-cancel-remote-reconciliation]").click();
      await expect(start).toBeFocused();
      expect(f.db.getCommentRemoteSync(f.comment.id)?.status).toBe("pushing");
      await expect(draft).toHaveValue("Unsent edit to another comment");
      await expect(composer).toHaveValue("Unsent new comment");

      f.db.sqlite.exec(`CREATE TRIGGER fail_reconciliation_history BEFORE INSERT ON activity_logs
        WHEN NEW.action = 'remote_comment_reconciled' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`);
      await start.click();
      await input.fill("501");
      await submit.click();
      await expect(review).toContainText(/fixture\/project#1/);
      await submit.click();
      await expect(review.getByRole("alert")).toBeVisible();
      await expect(input).toBeFocused();
      expect(f.db.getCommentRemoteSync(f.comment.id)?.status).toBe("pushing");
      f.db.sqlite.exec("DROP TRIGGER fail_reconciliation_history");
      await submit.click();
      await expect(review).toContainText(/fixture\/project#1/);
      await submit.click();
      await expect(item.locator(".comment-sync-pill-pushed")).toBeVisible();
      await expect(item).toBeFocused();
      await expect(draft).toHaveValue("Unsent edit to another comment");
      await expect(composer).toHaveValue("Unsent new comment");
      await sibling.locator("[data-cancel-comment-edit]").click();
      await composer.fill("");
      await page.reload();
      await showCurrentTicket(page);
      await expect(item.locator(".comment-sync-pill-pushed")).toBeVisible();
      const result = await (await page.request.get(`${f.baseUrl}/api/comments/${f.comment.id}`)).json();
      expect(result.sync.remoteCommentId).toBe("501");
      expect(f.sends()).toBe(0);
    } finally { await f.close(); }
  });
}

test("responses after dismissal or ticket navigation leave the new dialog untouched", async ({ page }) => {
  const f = await setup(page);
  try {
    await f.open();
    const start = page.locator("[data-open-remote-reconciliation]");
    const review = page.locator("[data-remote-reconciliation]");
    const openReview = async () => {
      await start.click();
      await review.locator("[data-remote-reconciliation-id]").fill("501");
    };
    await openReview();
    const submit = review.locator("[type=submit]");
    const releasePreview = await holdResponse(page, f.url, () => submit.click());
    await review.locator("[data-cancel-remote-reconciliation]").click();
    await releasePreview();
    await expect(start).toBeFocused();
    await expect(review).toHaveCount(0);
    expect(f.db.getCommentRemoteSync(f.comment.id)?.status).toBe("pushing");

    await openReview();
    await submit.click();
    await expect(review).toContainText(/fixture\/project#1/);
    const releaseApply = await holdResponse(page, f.url, () => submit.click());
    try {
      await page.keyboard.press("Escape");
      await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", false);
      await page.locator(`.ticket-card[data-ticket-id="${f.other.id}"] .ticket-link`).click();
      await expect(page.locator("#editor-header-title")).toHaveText(f.other.title);
    } finally { await releaseApply(); }
    await expect(page.locator("#editor-header-title")).toHaveText(f.other.title);
    await expect(review).toHaveCount(0);
    await expect(page.locator("#comment-save-state")).toBeHidden();
    expect(f.db.getCommentRemoteSync(f.comment.id)?.status).toBe("pushed");
    expect(f.sends()).toBe(0);
  } finally { await f.close(); }
});

test("a lost apply response reads back the saved association without stealing draft focus", async ({ page }) => {
  const f = await setup(page);
  try {
    await f.open();
    const item = page.locator(`[data-comment-id="${f.comment.id}"]`);
    const sibling = page.locator(`[data-comment-id="${f.editable.id}"]`);
    await sibling.locator("[data-toggle-comment-actions]").click();
    await sibling.locator("[data-edit-comment-id]").click();
    const draft = sibling.locator("[data-comment-edit-body]");
    await draft.fill("Unsent edit");
    await page.locator("#comment-compose-toggle").click();
    const composer = page.locator("#comment-body");
    const review = item.locator("[data-remote-reconciliation]");
    const submit = review.locator("[type=submit]");
    await item.locator("[data-open-remote-reconciliation]").click();
    await review.locator("[data-remote-reconciliation-id]").fill("501");
    const releaseLookup = await holdResponse(page, f.url, () => submit.click());
    try { await composer.fill("Still composing while verifying"); }
    finally { await releaseLookup(); }
    await expect(review).toContainText(/fixture\/project#1/);
    await expect(composer).toBeFocused();
    const releaseApply = await holdResponse(page, f.url, () => submit.click(), true);
    const savedRead = page.waitForResponse(`${f.baseUrl}/api/comments/${f.comment.id}`);
    try {
      expect(f.db.getCommentRemoteSync(f.comment.id)?.remoteCommentId).toBe("501");
      await draft.fill("Still editing during confirmation");
    } finally { await releaseApply(); }
    expect((await (await savedRead).json()).sync.remoteCommentId).toBe("501");
    await expect(review).toHaveCount(0);
    await expect(item.locator(".comment-sync-pill-pushed")).toBeVisible();
    await expect(page.locator("#toast")).toHaveText("Current remote association is comment #501.");
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("Still editing during confirmation");
    await expect(composer).toHaveValue("Still composing while verifying");
    expect(f.sends()).toBe(0);
  } finally { await f.close(); }
});

for (const navigate of [false, true]) {
  test(`a failed apply reads the actual association and respects ticket navigation (${navigate})`, async ({ page }) => {
    const f = await setup(page);
    try {
      await f.open();
      const item = page.locator(`[data-comment-id="${f.comment.id}"]`);
      const review = item.locator("[data-remote-reconciliation]");
      const submit = review.locator("[type=submit]");
      await item.locator("[data-open-remote-reconciliation]").click();
      await review.locator("[data-remote-reconciliation-id]").fill("501");
      await submit.click();
      await expect(review).toContainText(/fixture\/project#1/);
      f.db.upsertCommentRemoteSync({ commentId: f.comment.id, status: "pushed", remoteCommentId: "502", pushedAt: "2026-01-01T00:00:00Z" });
      const releaseRead = await holdResponse(page, `${f.baseUrl}/api/comments/${f.comment.id}`, () => submit.click());
      const refreshedTickets: string[] = [];
      const trackRefresh = (request: import("@playwright/test").Request) => {
        if (request.url() === `${f.baseUrl}/api/tickets/${f.ticket.id}` || request.url() === `${f.baseUrl}/api/tickets/${f.other.id}`) {
          refreshedTickets.push(request.url());
        }
      };
      try {
        if (navigate) {
          await page.keyboard.press("Escape");
          await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", false);
          await page.locator(`.ticket-card[data-ticket-id="${f.other.id}"] .ticket-link`).click();
          await expect(page.locator("#editor-header-title")).toHaveText(f.other.title);
          page.on("request", trackRefresh);
        }
      } finally { await releaseRead(); }
      if (navigate) {
        expect(refreshedTickets).toEqual([]);
        await expect(page.locator("#editor-header-title")).toHaveText(f.other.title);
        await expect(page.locator("#toast")).not.toContainText("#502");
      } else {
        await expect(item.locator(".comment-sync-pill-pushed")).toBeVisible();
        await expect(page.locator("#toast")).toHaveText("Current remote association is comment #502.");
      }
      await expect(review).toHaveCount(0);
      expect(f.sends()).toBe(0);
    } finally { await f.close(); }
  });
}

test("a lost response before commit recovers when a later lookup finds the association stale", async ({ page }) => {
  const f = await setup(page);
  let release!: () => void;
  let entered!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const reached = new Promise<void>(resolve => { entered = resolve; });
  let inflight: Promise<import("@playwright/test").APIResponse> | undefined;
  try {
    await f.open();
    await page.locator("#comment-compose-toggle").click();
    const composer = page.locator("#comment-body");
    await composer.fill("Keep this unfinished comment");
    const item = page.locator(`[data-comment-id="${f.comment.id}"]`);
    const review = item.locator("[data-remote-reconciliation]");
    const submit = review.locator("[type=submit]");
    await item.locator("[data-open-remote-reconciliation]").click();
    await review.locator("[data-remote-reconciliation-id]").fill("501");
    await submit.click();
    await expect(review).toContainText(/fixture\/project#1/);
    const fetchComment = f.adapter.fetchComment!;
    f.adapter.fetchComment = async (...args) => {
      entered();
      await held;
      return fetchComment(...args);
    };
    await page.route(f.url, async route => {
      inflight = route.fetch();
      await reached;
      await route.abort("failed");
    }, { times: 1 });
    const firstRead = page.waitForResponse(`${f.baseUrl}/api/comments/${f.comment.id}`);
    await submit.click();
    expect((await (await firstRead).json()).sync.status).toBe("pushing");
    await expect(review.getByRole("alert")).toBeVisible();
    expect(f.db.getCommentRemoteSync(f.comment.id)?.status).toBe("pushing");
    release();
    const completed = await inflight!;
    expect(completed.status()).toBe(200);
    expect(f.db.getCommentRemoteSync(f.comment.id)?.remoteCommentId).toBe("501");
    await expect(review.locator("[data-remote-reconciliation-id]")).toHaveValue("501");
    const finalRead = page.waitForResponse(`${f.baseUrl}/api/comments/${f.comment.id}`);
    await submit.click();
    expect((await (await finalRead).json()).sync.remoteCommentId).toBe("501");
    await expect(review).toHaveCount(0);
    await expect(item.locator(".comment-sync-pill-pushed")).toBeVisible();
    await expect(page.locator("#toast")).toHaveText("Current remote association is comment #501.");
    await expect(composer).toHaveValue("Keep this unfinished comment");
    expect(f.sends()).toBe(0);
    expect(f.db.listActivity(f.ticket.id).filter(entry => entry.action === "remote_comment_reconciled")).toHaveLength(1);
  } finally {
    release();
    await inflight?.catch(() => undefined);
    await f.close();
  }
});

test("a send conflict is visible with the composer closed", async ({ page }) => {
  const f = await setup(page);
  try {
    await f.open();
    const url = `${f.baseUrl}/api/comments/${f.editable.id}/push-remote`;
    await page.route(url, route => route.fulfill({
      status: 409, json: { error: "The original send finished after the local state changed.", code: "REMOTE_COMMENT_PUSH_CONFLICT" },
    }), { times: 1 });
    await expect(page.locator("#comment-form")).toBeHidden();
    await page.locator(`[data-push-comment-id="${f.editable.id}"]`).click();
    await expect(page.locator("#toast")).toHaveText("The send completed after the local state changed. Check the activity.");
    await expect(page.locator("#comment-form")).toBeHidden();
  } finally { await f.close(); }
});
