import { expect, test } from "@playwright/test";
import { KanbanDb } from "../../src/db.js";
import { createMockGithubAdapter } from "../app-test-helpers.js";
import { buildApp, closeTestApp, createDbFile } from "./helpers.js";

for (const language of ["en", "ja"]) test(`remote retry requires review and cancellation sends nothing (${language})`, async ({ page }) => {
  const dbFile = createDbFile();
  const db = new KanbanDb(dbFile);
  const board = db.createBoard({ name: "Remote retry", laneNames: ["Todo"] });
  const ticket = db.createTicket({ boardId: board.board.id, laneId: board.lanes[0].id, title: "Review deployment notes" });
  const otherTicket = db.createTicket({ boardId: board.board.id, laneId: board.lanes[0].id, title: "Next ticket" });
  const remote = { provider: "github", instanceUrl: "https://example.invalid", resourceType: "issue", projectKey: "fixture/project", issueKey: "1", displayRef: "fixture/project#1", url: "https://example.invalid/fixture/1", title: ticket.title, bodyMarkdown: "", state: "open", updatedAt: "2026-01-01T00:00:00.000Z" };
  db.upsertTicketRemoteLink({ ...remote, ticketId: ticket.id, lastSyncedAt: remote.updatedAt });
  const comment = db.addComment({ ticketId: ticket.id, bodyMarkdown: "Deployment notes are ready." });
  const adapter = createMockGithubAdapter({ initial: remote });
  let effects = 0;
  let sentBody = "";
  adapter.postComment = async (_remote, body) => {
    sentBody = body;
    effects++;
    if (effects === 1) throw new Error("mock accepted, response lost");
    return { remoteCommentId: "mock-2", pushedAt: "2026-01-01T00:00:00.000Z" };
  };
  const app = buildApp({ dbFile, remoteAdapters: { github: adapter }, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const baseUrl = app.listeningOrigin;
  try {
    await page.addInitScript(locale => localStorage.setItem("kanbalone:language", locale), language);
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await page.locator(`[data-push-comment-id="${comment.id}"]`).click();
    const review = page.getByRole("button", { name: language === "ja" ? "確認して再送" : "Review before retry", exact: true });
    await expect(review).toBeVisible();
    await expect(page.locator("#toast")).toContainText(language === "ja" ? "再送前に外部の投稿状況" : "Remote comment push failed");
    expect(effects).toBe(1);
    await review.click();
    const warning = page.locator(".comment-item [role=alert]");
    await expect(warning).toBeVisible();
    expect(effects).toBe(1);
    const cancel = warning.getByRole("button", { name: language === "ja" ? "キャンセル" : "Cancel", exact: true });
    await expect(cancel).toBeFocused();
    await cancel.click();
    await expect(warning).toHaveCount(0);
    await expect(review).toBeFocused();
    expect(effects).toBe(1);
    expect(db.getComment(comment.id)?.sync.status).toBe("push_failed");
    const item = page.locator(`[data-comment-id="${comment.id}"]`);
    const openEdit = async () => {
      await item.locator("[data-toggle-comment-actions]").click();
      await item.locator("[data-edit-comment-id]").click();
    };
    const draft = item.locator("[data-comment-edit-body]");
    await openEdit();
    await draft.fill("Unsaved draft must stay local");
    await review.click();
    await expect(warning).toHaveCount(0);
    await expect(draft).toHaveValue("Unsaved draft must stay local");
    await expect(draft).toBeFocused();
    expect(effects).toBe(1);
    expect(db.getComment(comment.id)?.bodyMarkdown).toBe("Deployment notes are ready.");
    await item.locator("[data-cancel-comment-edit]").click();
    await review.click();
    await expect(warning).toBeVisible();
    await openEdit();
    await expect(warning).toHaveCount(0);
    await draft.fill("Saved revision to send");
    await review.click();
    await expect(draft).toHaveValue("Saved revision to send");
    expect(effects).toBe(1);
    await item.locator("[data-save-comment-id]").click();
    await expect(item.locator("[data-comment-edit-form]")).toBeHidden();
    expect(db.getComment(comment.id)?.bodyMarkdown).toBe("Saved revision to send");
    if (language === "en") {
      let markHeld!: () => void;
      let release!: () => void;
      const held = new Promise<void>(resolve => { markHeld = resolve; });
      const responseGate = new Promise<void>(resolve => { release = resolve; });
      const pushUrl = `${baseUrl}/api/comments/${comment.id}/push-remote`;
      await page.route(pushUrl, async route => {
        const response = await route.fetch();
        markHeld();
        await responseGate;
        await route.fulfill({ response });
      }, { times: 1 });
      let lateRefreshes = 0;
      const observeRefresh = (request: import("@playwright/test").Request) => {
        if (request.url() === `${baseUrl}/api/tickets/${otherTicket.id}`) lateRefreshes++;
      };
      try {
        await review.click();
        await held;
        await page.keyboard.press("Escape");
        await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", false);
        await page.locator(`.ticket-card[data-ticket-id="${otherTicket.id}"] .ticket-link`).click();
        await expect(page.locator("#editor-header-title")).toHaveText(otherTicket.title);
        page.on("request", observeRefresh);
        const lateResponse = page.waitForResponse(pushUrl);
        release();
        expect((await lateResponse).status()).toBe(409);
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        expect(lateRefreshes).toBe(0);
        await expect(warning).toHaveCount(0);
        expect(effects).toBe(1);
      } finally {
        release();
        page.off("request", observeRefresh);
      }
      await page.keyboard.press("Escape");
      await page.locator(`.ticket-card[data-ticket-id="${ticket.id}"] .ticket-link`).click();
      await expect(page.locator("#ticket-view")).toBeVisible();
      await expect(warning).toHaveCount(0);
    }
    await review.click();
    await warning.getByRole("button", { name: language === "ja" ? "外部を確認済み・再送する" : "I checked remote; retry", exact: true }).click();
    await expect(review).toHaveCount(0);
    expect(effects).toBe(2);
    expect(sentBody).toBe("Saved revision to send");
    expect(db.getComment(comment.id)?.sync.remoteCommentId).toBe("mock-2");
    await page.reload();
    await expect(page.locator("#ticket-view")).toBeVisible();
    await expect(page.locator(".comment-sync-pill-pushed")).toBeVisible();
    expect((await (await page.request.get(`${baseUrl}/api/comments/${comment.id}`)).json()).sync.remoteCommentId).toBe("mock-2");
  } finally { await page.close(); await closeTestApp(app); db.close(); }
});
