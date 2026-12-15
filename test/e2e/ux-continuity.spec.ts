import { expect, test } from "@playwright/test";
import { createBoard, createTicket, showCurrentTicket, startTestApp } from "./helpers.js";

test("a ticket created outside Kanban search remains reachable with the search intact", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Site", laneNames: ["Todo"] });
    const boardUrl = `${baseUrl}/boards/${board.id}`;
    await page.goto(boardUrl);
    await expect(page.locator(".lane")).toBeVisible();
    const rowsTop = await page.locator("#lane-board").evaluate(el => el.getBoundingClientRect().top);
    await page.locator("#search-input").fill("No matching title");
    await expect(page.locator("#kanban-filter-empty")).toBeVisible();
    await expect(page.locator(".add-ticket-guided")).toHaveCount(0);
    expect(await page.locator("#lane-board").evaluate(el => el.getBoundingClientRect().top)).toBe(rowsTop);
    await page.locator("#search-input").blur();
    await page.keyboard.press("n");
    await page.locator("#ticket-title").fill("Publish");
    await page.locator("#save-ticket-button").click();
    await expect(page.locator("#toast a")).toHaveText("Open #1 · Publish");
    const route = await page.evaluate(() => performance.timeOrigin);
    await page.locator("#toast a").click();
    await showCurrentTicket(page);
    await expect(page.locator("#editor-header-title")).toHaveText("Publish");
    await expect(page.locator("#toast a")).toBeHidden();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(route);
    await page.goto(boardUrl);
    await expect(page.locator("#search-input")).toHaveValue("No matching title");
    await page.locator("#kanban-filter-empty button").click();
    await expect(page.locator(".ticket-card")).toContainText("Publish");
  } finally { await close(); }
});

test("adding an implementation record keeps patch and submit in reach", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Site", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Publish", bodyMarkdown: "Current instructions.\n\n".repeat(30),
    });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await showCurrentTicket(page);
    await page.locator("#implementation-records-tab-button").click();
    await page.locator("[data-add-implementation-record]").click();
    const patch = page.locator("[data-implementation-paste]");
    const send = page.locator("#save-comment-button");
    await expect(patch).toBeFocused();
    await expect(patch).toBeInViewport({ ratio: 1 });
    await expect(send).toBeInViewport({ ratio: 1 });
    await page.locator("[data-implementation-close]").click();
    const comment = page.locator("#comment-body");
    await comment.fill("Ready to review");
    await page.locator(".implementation-attach-toggle").click();
    await expect(patch).toBeFocused();
    await expect(comment).toHaveValue("Ready to review");
    await expect(comment).toBeInViewport({ ratio: 1 });
    await expect(send).toBeInViewport({ ratio: 1 });
    const scroll = page.locator(".editor-scroll");
    const top = await scroll.evaluate(el => el.scrollTop);
    const sendPosition = await send.boundingBox();
    await patch.fill("--- a/sample.txt\n+++ b/sample.txt\n@@ -1 +1 @@\n-before\n+after\n");
    expect(await scroll.evaluate(el => el.scrollTop)).toBe(top);
    expect(await send.boundingBox()).toEqual(sendPosition);
    await send.click();
    await expect(page.locator("#comment-save-state")).toContainText("Implementation record saved");
  } finally { await close(); }
});

test("Escape cancels the active ticket input and lets the reader continue", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Site", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Publish", bodyMarkdown: "Saved" });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await showCurrentTicket(page);
    for (const [trigger, input] of [
      ["#ticket-task-add", "#ticket-task-body"],
      ["#comment-compose-toggle", "#comment-body"],
      ['[data-detail-edit="body"]', "[data-detail-body-input]"],
      ["#header-edit-button", "#ticket-title"],
    ]) {
      await page.locator(trigger).click();
      await page.locator(input).press("Escape");
      await expect(page.locator(input)).toBeHidden();
      await expect(page.locator(trigger)).toBeFocused();
      await expect(page.locator("#editor-dialog")).toBeVisible();
    }
    await page.locator("#ticket-task-add").click();
    await page.keyboard.down("Escape");
    await expect(page.locator("#ticket-task-add")).toBeFocused();
    await page.keyboard.down("Escape");
    await page.keyboard.up("Escape");
    await expect(page.locator("#editor-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).toBeHidden();
    const addBoard = page.locator("#new-board-button");
    if (!await addBoard.isVisible()) await page.locator("#sidebar-reopen-button").click();
    await addBoard.click();
    await page.locator("[data-board-create-input]").press("Escape");
    await expect(addBoard).toBeFocused();
  } finally { await close(); }
});

test("invalid board files report failure and can be selected again", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Site", laneNames: ["Todo"] });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.locator("#board-settings-toggle-button").click();
    const input = page.locator("#import-board-input");
    const feedback = page.locator("#board-import-feedback");
    await input.setInputFiles({ name: "board.json", mimeType: "application/json", buffer: Buffer.from("{") });
    await expect(feedback).toContainText("Could not read this file");
    await expect(input).toHaveValue("");
    await input.setInputFiles({ name: "board.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    await expect(feedback).toContainText("Choose a valid Kanbalone board export");
    await expect(page.locator("#import-board-button")).toBeEnabled();
    expect((await (await page.request.get(`${baseUrl}/api/boards`)).json()).boards).toHaveLength(1);

    const backup = await (await page.request.get(`${baseUrl}/api/boards/${board.id}/export`)).text();
    await page.route(`${baseUrl}/api/boards`, route => route.abort());
    await input.setInputFiles({ name: "board.json", mimeType: "application/json", buffer: Buffer.from(backup) });
    await expect(feedback).toContainText("Board imported. Reload to see it");
    await expect(page.locator("#import-board-button")).toBeDisabled();
    await expect(page.locator("#board-title")).toHaveText("Site");
    expect(page.url()).toBe(`${baseUrl}/boards/${board.id}`);
    expect((await (await page.request.get(`${baseUrl}/api/boards`)).json()).boards).toHaveLength(2);
  } finally { await close(); }
});
