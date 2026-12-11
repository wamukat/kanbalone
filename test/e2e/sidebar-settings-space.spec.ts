import { test, expect, type Locator } from "@playwright/test";
import { createBoard, createTicket, startTestApp } from "./helpers.js";

async function singleLineLabel(button: Locator) {
  await expect(button).toBeVisible();
  await expect.poll(() => button.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const rects = [...range.getClientRects()];
    return { lines: new Set(rects.map(rect => Math.round(rect.top))).size,
      fits: element.scrollWidth <= element.clientWidth };
  })).toEqual({ lines: 1, fits: true });
}

for (const language of ["ja", "en"]) {
  test(`settings overlay has room for ${language} lane actions without shifting navigation`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript(lang => localStorage.setItem("kanbalone:language", lang), language);
    const { baseUrl, close } = await startTestApp(page);
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, {
        name: "制作ボード", laneNames: ["未着手", "進行中", "確認待ち", "完了", "保留"],
      });
      const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[2].id, title: "Review work" });
      await page.goto(`${baseUrl}/boards/${board.id}`);
      const sidebar = page.locator("#sidebar");
      const toggle = page.locator("#board-settings-toggle-button");
      const settings = page.locator("#sidebar-lane-settings");
      await expect(sidebar).toHaveCSS("width", "184px");
      const boardX = await page.locator("#lane-board").evaluate(element => element.getBoundingClientRect().x);
      await toggle.click();
      await expect(sidebar).toHaveCSS("width", "184px");
      const panel = page.locator("#sidebar-board-actions-panel");
      await expect(panel).toHaveCSS("width", "320px");
      await expect(panel).toHaveJSProperty("popover", "manual");
      expect(await panel.evaluate(element => element.matches(":popover-open"))).toBe(true);
      expect(await page.locator("#lane-board").evaluate(element => element.getBoundingClientRect().x)).toBe(boardX);
      await settings.locator("[data-completion-edit]").click();
      const save = settings.locator("[data-completion-save]");
      await singleLineLabel(save);
      await settings.getByRole("checkbox", { name: "確認待ち", exact: true }).check();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await expect(settings.locator("[data-completion-cancel]")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(save).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(settings.locator(".completion-review")).toBeVisible();
      // Long consequence labels may wrap, but must remain inside the form.
      expect(await save.evaluate(button => button.scrollWidth <= button.clientWidth)).toBe(true);
      await settings.locator("[data-completion-cancel]").click();
      expect((await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).isResolved).toBe(false);
      await settings.locator("[data-completion-edit]").click();
      await settings.getByRole("checkbox", { name: "確認待ち", exact: true }).check();
      await save.click();
      await expect(settings.locator(".completion-review")).toBeVisible();
      await save.click();
      await expect(settings.locator("[data-completion-edit]")).toBeVisible();
      expect((await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).isResolved).toBe(true);
      await page.reload();
      await toggle.click();
      await expect(settings.locator(".completion-summary")).toContainText("確認待ち");
      await page.locator("[data-progress-excluded-edit]").click();
      await singleLineLabel(page.locator("#sidebar-progress-settings [data-completion-save]"));
      await page.locator("#sidebar-progress-settings [data-completion-cancel]").click();
      await toggle.click();
      await expect(sidebar).toHaveCSS("width", "184px");
      await expect(page.locator("#sidebar-board-actions-panel")).toHaveAttribute("inert", "");
      await toggle.click();
      await page.locator("#sidebar-toggle-button").click();
      await expect(page.locator(".shell")).toHaveClass(/sidebar-collapsed/);
      await page.locator("#sidebar-reopen-button").click();
      await expect(sidebar).toHaveCSS("width", "184px");
      await expect(panel).toBeHidden();
      await toggle.click();
      await expect(panel).toBeVisible();
      // A desktop near the responsive breakpoint must keep the form usable too.
      await page.setViewportSize({ width: 1024, height: 768 });
      await settings.locator("[data-completion-edit]").click();
      await singleLineLabel(save);
      expect(await sidebar.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      await expect.poll(async () => {
        const bounds = await panel.boundingBox();
        const toolbar = await page.locator(".toolbar").boundingBox();
        return bounds!.y >= toolbar!.y + toolbar!.height;
      }).toBe(true);
      await page.locator("#search-input").click();
      await expect(page.locator("#search-input")).toBeFocused();
      await expect(panel).toBeHidden();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
    } finally { await close(); }
  });
}

test("settings overlay follows view/sidebar visibility and respects nested Escape", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Settings board", laneNames: ["Todo", "Done"] });
    for (let index = 0; index < 20; index++) {
      await createBoard(page.request, baseUrl, { name: `Other board ${index}`, laneNames: ["Todo"] });
    }
    const response = await page.request.post(`${baseUrl}/api/custom-views`, { data: {
      name: "Saved view", scope: "all", boardIds: [],
      rules: [{ boardId: board.id, mode: "all", tagIds: [] }],
      completion: "open", showBody: false, showLatestComment: false,
    } });
    expect(response.status()).toBe(201);
    await page.goto(`${baseUrl}/boards/${board.id}`);
    const panel = page.locator("#sidebar-board-actions-panel");
    const toggle = page.locator("#board-settings-toggle-button");
    await toggle.click();
    await expect(panel.locator("[data-settings-close]")).toBeFocused();
    await panel.locator("[data-board-rename-start]").click();
    await page.locator("#board-rename-input").fill("Unsaved name");
    await page.keyboard.press("Escape");
    await expect(page.locator("#board-rename-input")).toHaveCount(0);
    await expect(panel).toBeVisible();
    await panel.locator("[data-section-help]").click();
    await expect(page.locator("#operation-updater-help")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#operation-updater-help")).toBeHidden();
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(toggle).toBeFocused();
    await toggle.click();
    await page.getByRole("link", { name: "Saved view", exact: true }).click();
    await expect(page.locator(".shell")).toHaveClass(/custom-view-active/);
    await expect(panel).toBeHidden();
    expect(await panel.evaluate(element => element.matches(":popover-open"))).toBe(false);
    await page.getByRole("button", { name: "Settings board", exact: true }).click();
    await expect(panel).toBeHidden();
    await toggle.click();
    await expect(panel).toBeVisible();
    await expect(page.locator("#sidebar")).toHaveCSS("width", "184px");
    await page.setViewportSize({ width: 800, height: 700 });
    await expect(panel).not.toHaveAttribute("popover");
    await expect(panel).toBeVisible();
    await page.setViewportSize({ width: 1024, height: 700 });
    await expect.poll(() => panel.evaluate(element => element.matches(":popover-open"))).toBe(true);
    const bounds = await panel.boundingBox();
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(700);
    await page.locator("#sidebar").evaluate(element => { element.scrollTop = 0; });
    await panel.locator("[data-settings-close]").click();
    await expect(panel).toBeHidden();
    await expect(toggle).toBeFocused();
    await expect(toggle).toBeInViewport();
  } finally { await close(); }
});

test("settings retain the inline fallback without native popovers", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLElement.prototype, "showPopover", { value: undefined, configurable: true });
  });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Fallback", laneNames: ["Todo"] });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.locator("#board-settings-toggle-button").click();
    const panel = page.locator("#sidebar-board-actions-panel");
    await expect(panel).toBeVisible();
    await expect(panel).not.toHaveAttribute("popover");
    await expect(panel.locator("[data-settings-close]")).toBeHidden();
    await panel.locator("[data-completion-edit]").click();
    await expect(panel.getByRole("checkbox", { name: "Todo", exact: true })).toBeVisible();
    await page.locator("#board-settings-toggle-button").click();
    await expect(panel).toHaveAttribute("inert", "");
  } finally { await close(); }
});

test("outside dismissal cancels unsaved names and preserves nested confirmation ownership", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Settings draft", laneNames: ["Todo"] });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    const panel = page.locator("#sidebar-board-actions-panel");
    const toggle = page.locator("#board-settings-toggle-button");
    await toggle.click();
    await panel.locator("[data-board-rename-start]").click();
    await page.locator("#board-rename-input").fill("Unsaved draft");
    await page.locator("#search-input").click();
    await expect(panel).toBeHidden();
    await expect(page.locator("#search-input")).toBeFocused();
    expect((await (await page.request.get(`${baseUrl}/api/boards/${board.id}`)).json()).board.name).toBe("Settings draft");
    await toggle.click();
    await expect(page.locator("#board-rename-input")).toHaveCount(0);
    await expect(panel.locator("#board-rename-inline-host .sidebar-board-name-text")).toHaveText("Settings draft");
    await expect(panel).toBeVisible();
    await page.locator("#delete-board-button").click();
    await expect(page.locator("#ux-dialog")).toBeVisible();
    await page.locator("#confirm-board-name").fill("Do not delete");
    await page.locator("#ux-cancel-button").click();
    await expect(page.locator("#ux-dialog")).toBeHidden();
    await expect(panel).toBeVisible();
    await panel.locator("[data-settings-close]").click();
    await expect(panel).toBeHidden();
    await expect(toggle).toBeFocused();
    await toggle.click();
    await page.mouse.click(900, 500);
    await expect(panel).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  } finally { await close(); }
});
