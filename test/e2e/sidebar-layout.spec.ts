import { expect, test } from "@playwright/test";

import { createBoard, createTag, startTestApp } from "./helpers.js";

// Allow a layout scrollbar to appear in headless Chromium.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test("long board labels retain their suffix and tab titles follow navigation", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const names = ["プロダクト改善プロジェクト・国内版", "プロダクト改善プロジェクト・海外版", "International delivery team West", "Short"];
    for (const name of names) await createBoard(page.request, baseUrl, { name, laneNames: ["Todo"] });
    const shared = ["プロダクト版国内版のリリース確認 2026", "プロダクト版海外版のリリース確認 2026"];
    for (const name of shared) await createBoard(page.request, baseUrl, { name, laneNames: ["Todo"] });
    await page.goto(baseUrl + "/boards/1");
    for (const name of shared) {
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toHaveText(name);
      await expect(button.locator("span")).toHaveCount(0);
      await expect(button).toHaveCSS("text-overflow", "ellipsis");
    }
    for (const name of names) {
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toHaveText(name);
      if (name !== "Short") {
        await expect(button.locator("span")).toHaveCSS("text-overflow", "ellipsis");
        expect(await button.evaluate(el => el.lastChild?.textContent)).toBe(name.slice(-4));
        expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
      await button.click();
      await expect(page).toHaveTitle(name + " — Kanbalone");
    }
    await page.goBack();
    await expect(page).toHaveTitle(names[2] + " — Kanbalone");
  } finally { await close(); }
});

test("opening the tag editor preserves the surrounding sidebar layout", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 510 });
  const { baseUrl, close } = await startTestApp(page);

  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Sidebar Board", laneNames: ["todo"] });
    await createTag(page.request, baseUrl, board.id, { name: "Edited tag", color: "#336699" });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    const badge = page.getByRole("button", { name: "Edit tag: Edited tag" });
    await page.getByRole("button", { name: "Manage tags" }).click();
    await expect(badge).toBeVisible();

    const sidebar = page.locator("#sidebar");
    const measure = () => sidebar.evaluate((element) => {
      const addBoard = element.querySelector("#new-board-button")!.getBoundingClientRect();
      const boardRow = element.querySelector(".board-button")!.getBoundingClientRect();
      return {
        overflowing: element.scrollHeight > element.clientHeight,
        addBoard: { width: addBoard.width, height: addBoard.height },
        boardRow: { left: boardRow.left, top: boardRow.top + element.scrollTop, width: boardRow.width },
      };
    });

    const closed = await measure();
    expect(closed.overflowing).toBe(false);
    expect(closed.addBoard.height).toBe(closed.addBoard.width);
    await badge.click();
    await expect(page.locator("[data-sidebar-tag-edit-form]")).toBeVisible();
    const editing = await measure();
    expect(editing).toEqual({ ...closed, overflowing: true });

    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(badge).toBeVisible();
    expect(await measure()).toEqual(closed);
  } finally {
    await close();
  }
});

test("opening board settings at the end of a long sidebar reveals its controls", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { baseUrl, close } = await startTestApp(page);

  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Settings board", laneNames: ["todo"] });
    for (let i = 1; i <= 27; i++) {
      await createBoard(page.request, baseUrl, { name: `Other board ${i}`, laneNames: ["todo"] });
    }
    await page.goto(`${baseUrl}/boards/${board.id}`);
    const gear = page.getByRole("button", { name: "Board settings" });
    await gear.scrollIntoViewIfNeeded();
    const sidebar = page.locator("#sidebar");
    await sidebar.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await gear.click();
    await expect(gear).toBeInViewport({ ratio: 1 });
    await expect(page.locator("[data-board-rename-start]")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#language-select")).toBeInViewport({ ratio: 1 });
    await gear.press("Enter");
    await expect(gear).toHaveAttribute("aria-expanded", "false");
    await expect(gear).toBeFocused();
    await expect(gear).toBeInViewport({ ratio: 1 });
  } finally {
    await close();
  }
});
