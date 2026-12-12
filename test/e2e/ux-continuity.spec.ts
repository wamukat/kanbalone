import { expect, test } from "@playwright/test";
import { createBoard, createTicket, showCurrentTicket, startTestApp } from "./helpers.js";

test("a ticket created outside Kanban search remains reachable with the search intact", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Site", laneNames: ["Todo"] });
    const boardUrl = `${baseUrl}/boards/${board.id}`;
    await page.goto(boardUrl);
    await page.locator("#search-input").fill("No matching title");
    await expect(page.locator("#kanban-filter-empty")).toBeVisible();
    await page.locator("#search-input").blur();
    await page.keyboard.press("n");
    await page.locator("#ticket-title").fill("Publish");
    await page.locator("#save-ticket-button").click();
    await expect(page.locator("#toast a")).toHaveText("Open created ticket");
    await page.locator("#toast a").click();
    await showCurrentTicket(page);
    await expect(page.locator("#editor-header-title")).toHaveText("Publish");
    await page.goto(boardUrl);
    await expect(page.locator("#search-input")).toHaveValue("No matching title");
    await page.locator("#kanban-filter-empty button").click();
    await expect(page.locator(".ticket-card")).toContainText("Publish");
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
