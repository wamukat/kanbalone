import { expect, test, type Page } from "@playwright/test";
import { createBoard, startTestApp } from "./helpers.js";

async function expectAppearance(page: Page, scheme: "light" | "dark") {
  await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    scheme === "dark" ? "rgb(17, 22, 19)" : "rgb(247, 248, 247)",
  );
}

test("appearance follows the system or saves an explicit choice without losing a board name draft", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ colorScheme: "light" });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Appearance board", laneNames: ["Todo", "Done"] });
    const url = `${baseUrl}/boards/${board.id}`;
    await page.goto(url);
    const sidebar = page.locator("#sidebar");
    const toggle = page.locator("#board-settings-toggle-button");
    const panel = page.locator("#sidebar-board-actions-panel");
    const appearance = panel.getByRole("combobox", { name: "Appearance" });
    await toggle.click();
    await expect(appearance).toHaveValue("system");
    await expectAppearance(page, "light");
    const boardX = await page.locator("#lane-board").evaluate(element => element.getBoundingClientRect().x);
    const timeOrigin = await page.evaluate(() => performance.timeOrigin);

    await panel.locator("[data-board-rename-start]").click();
    const name = page.locator("#board-rename-input");
    await name.fill("Board renamed with dark appearance");
    await appearance.focus();
    // Focus and pointer clicks both participate in cancelling an inline name edit.
    await appearance.dispatchEvent("click");
    await appearance.selectOption("dark");
    await expectAppearance(page, "dark");
    await expect(panel).toHaveCSS("background-color", "rgb(23, 29, 25)");
    await expect(name).toHaveValue("Board renamed with dark appearance");
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
    await expect(sidebar).toHaveCSS("width", "184px");
    await expect(panel).toHaveCSS("width", "320px");
    expect(await page.locator("#lane-board").evaluate(element => element.getBoundingClientRect().x)).toBe(boardX);

    await name.press("Enter");
    await expect(page.locator("#board-title")).toHaveText("Board renamed with dark appearance");
    expect((await (await page.request.get(`${baseUrl}/api/boards/${board.id}`)).json()).board.name)
      .toBe("Board renamed with dark appearance");

    await page.emulateMedia({ colorScheme: "dark" });
    await appearance.selectOption("light");
    await expectAppearance(page, "light");
    await page.reload();
    await expectAppearance(page, "light");
    await expect(page.locator("#board-title")).toHaveText("Board renamed with dark appearance");
    await toggle.click();
    await expect(appearance).toHaveValue("light");
    await appearance.selectOption("system");
    await expectAppearance(page, "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expectAppearance(page, "light");
  } finally { await close(); }
});

test("the stored appearance applies before the main app starts", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => localStorage.setItem("kanbalone:appearance", "dark"));
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.route("**/app.js", route => route.abort());
    await page.goto(baseUrl);
    await expectAppearance(page, "dark");
  } finally { await close(); }
});

test("when browser storage is blocked the appearance can still change in the current tab", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => {
    const { getItem, setItem } = Storage.prototype;
    Storage.prototype.getItem = function (key) {
      if (key === "kanbalone:appearance") throw new DOMException("Blocked", "SecurityError");
      return getItem.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (key === "kanbalone:appearance") throw new DOMException("Blocked", "SecurityError");
      setItem.call(this, key, value);
    };
  });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Blocked storage", laneNames: ["Todo"] });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.locator("#board-settings-toggle-button").click();
    const appearance = page.getByRole("combobox", { name: "Appearance" });
    await expect(appearance).toHaveValue("system");
    await expectAppearance(page, "light");
    await expect(page.locator("#appearance-save-notice")).toBeEmpty();
    await appearance.selectOption("dark");
    await expectAppearance(page, "dark");
    await expect(appearance).toHaveAccessibleDescription("Appearance could not be saved. It applies to this tab only.");
    await page.reload();
    await expectAppearance(page, "light");
  } finally { await close(); }
});
