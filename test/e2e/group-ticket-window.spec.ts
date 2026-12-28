import { expect, test, type Page } from "@playwright/test";
import { createCompletionLane, startTestApp, updateTicket } from "./helpers.js";

const title = (page: Page, id: number) => page.locator(`[data-group-ticket="${id}"]`);
const remove = (page: Page, id: number) => page.locator(`[data-group-remove="${id}"]`);
const viewport = (page: Page) => page.locator("#group-board");

async function openGroup(page: Page, baseUrl: string, { giant = true, ungrouped = false, activeFamily = false } = {}) {
  const count = giant ? 1201 : 1000;
  const date = "2026-01-01T00:00:00.000Z";
  const imported = await page.request.post(`${baseUrl}/api/boards/import`, { data: {
    formatVersion: 2,
    board: { name: "Virtual Group tickets" },
    lanes: [{ id: 1, name: "Todo", position: 0, isCompletionLane: false }],
    groups: ungrouped ? [] : [{ id: 1, name: "Delivery", descriptionMarkdown: "", createdAt: date, updatedAt: date }],
    tags: [{ id: 1, name: "Engineering releases and delivery", color: "#557766" }],
    tickets: Array.from({ length: count }, (_, index) => {
      const id = index + 1;
      return {
        id, laneId: 1, position: index, priority: 2, groupId: ungrouped ? null : 1,
        title: [10, 600, 1201].includes(id) ? `Release 2026 ticket ${id}`
          : id % 39 === 0 ? "Wrap this title across narrower Group content. ".repeat(4) + id
          : `Delivery ticket ${id}`,
        bodyMarkdown: activeFamily && id > 1 ? "Child workflow" : "",
        isResolved: false, isArchived: giant ? id === 1 && !activeFamily : id === count,
        parentTicketId: giant && id > 1 ? 1 : null,
        tags: id % 11 === 0 ? [1] : [], comments: [], blockerIds: [],
      };
    }),
  } });
  expect(imported.status(), await imported.text()).toBe(201);
  const { board } = await imported.json();
  const sse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/api/boards/${board.id}/events`));
  await page.goto(`${baseUrl}/boards/${board.id}/group`);
  await sse;
  return board.id as number;
}

async function scrollToEnd(page: Page) {
  await viewport(page).evaluate(root => { root.scrollTop = root.scrollHeight; });
  await expect(title(page, 1201)).toBeInViewport();
}
async function scrollToStart(page: Page) {
  await viewport(page).evaluate(root => { root.scrollTop = 0; });
  await expect(title(page, 2)).toBeInViewport();
}
async function assertSmallWindow(page: Page) {
  expect(await page.locator(".group-ticket-window-row").count()).toBeLessThan(80);
}

test("large Group preserves parent-child geometry and native keyboard order across virtual windows", async ({ page, browserName }) => {
  test.setTimeout(60_000);
  const { baseUrl, close } = await startTestApp(page);
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  const shiftTab = browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab";
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openGroup(page, baseUrl, { activeFamily: true });
    await page.locator("#search-input").fill("Child workflow");
    await expect(page.locator('[data-group-row-id="1"]')).toHaveClass(/group-ticket-context/);
    await expect(title(page, 1)).toHaveCount(0);
    await expect(title(page, 2).locator("xpath=ancestor::*[contains(@class,'group-ticket-child')]")).toHaveCount(1);
    await assertSmallWindow(page);
    await expect(title(page, 1201)).toHaveCount(0);

    await page.locator('[data-group-action="new-ticket"]').focus();
    await page.keyboard.press(tab);
    await expect(title(page, 2)).toBeFocused();
    const task = await page.request.post(`${baseUrl}/api/tickets/1201/tasks`, { data: { bodyMarkdown: "Verify the final ticket" } });
    expect(task.status()).toBe(201);
    await scrollToEnd(page);
    await expect(page.locator('[data-group-row-id="1201"] .ticket-task-count')).toHaveText("0/1 done");
    await expect(title(page, 2)).toBeFocused();
    await assertSmallWindow(page);
    await expect(title(page, 3)).toHaveCount(0);
    await page.keyboard.press(tab);
    await expect(title(page, 3)).toBeFocused();
    await expect(title(page, 3)).toBeInViewport();

    await scrollToEnd(page);
    await title(page, 1201).focus();
    await scrollToStart(page);
    await expect(title(page, 1201)).toBeFocused();
    await expect(title(page, 1200)).toHaveCount(0);
    await page.keyboard.press(shiftTab);
    await expect(title(page, 1200)).toBeFocused();
    await expect(title(page, 1200)).toBeInViewport();
    await assertSmallWindow(page);

    await viewport(page).evaluate(root => { root.scrollTop = (root.scrollHeight - root.clientHeight) / 2; });
    const anchor = async () => viewport(page).evaluate(async root => {
      const readAnchor = () => {
        const top = root.getBoundingClientRect().top + root.clientTop;
        const item = Array.from(root.querySelectorAll(".group-ticket-window-row"))
          .find(row => row.getBoundingClientRect().bottom > top && row.getBoundingClientRect().top < top + root.clientHeight);
        return { id: item?.getAttribute("data-group-window-id"), offset: (item?.getBoundingClientRect().top ?? 0) - top };
      };
      let current = readAnchor();
      let unchanged = 0;
      for (let frame = 0; frame < 24 && unchanged < 3; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const observed = readAnchor();
        unchanged = observed.id === current.id && observed.offset === current.offset ? unchanged + 1 : 0;
        current = observed;
      }
      if (unchanged < 3 || !current.id) throw new Error("Group scroll position did not settle");
      return current;
    });
    const before = await anchor();
    expect(Number(before.id)).toBeGreaterThan(400);
    expect(Number(before.id)).toBeLessThan(800);
    await page.setViewportSize({ width: 1120, height: 900 });
    const resized = await anchor();
    expect(resized.id).toBe(before.id);
    expect(Math.abs(resized.offset - before.offset)).toBeLessThanOrEqual(1.5);
    await scrollToEnd(page);
    await anchor();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(title(page, 1201)).toBeInViewport();
    const bottomGap = () => viewport(page).evaluate(root => root.scrollHeight - root.clientHeight - root.scrollTop);
    await expect.poll(bottomGap).toBeLessThanOrEqual(2);

    await viewport(page).hover();
    await page.mouse.wheel(0, -280);
    await page.setViewportSize({ width: 1120, height: 900 });
    await expect.poll(bottomGap).toBeGreaterThan(100);
    await anchor();
    expect(await bottomGap()).toBeGreaterThan(100);

    await scrollToStart(page);
    const farScroll = await viewport(page).evaluate(async root => {
      const canvas = root.querySelector(".group-ticket-window")!;
      const visible = () => {
        const clip = root.getBoundingClientRect();
        return [...canvas.children].filter(row => {
          const box = row.getBoundingClientRect();
          return box.bottom > clip.top && box.top < clip.bottom;
        }).length;
      };
      const width = canvas.clientWidth;
      root.style.inlineSize = `${root.clientWidth - 120}px`;
      const newWidth = canvas.clientWidth;
      root.scrollTop = (root.scrollHeight - root.clientHeight) / 2;
      const beforePaint = visible();
      // Queue the normal scroll handler before sampling this frame's mounted rows.
      root.dispatchEvent(new Event("scroll"));
      const afterPaint = await new Promise<number>(resolve => requestAnimationFrame(() => resolve(visible())));
      return { width, newWidth, beforePaint, afterPaint };
    });
    expect(farScroll.newWidth).toBeLessThan(farScroll.width);
    expect(farScroll.beforePaint).toBe(0);
    expect(farScroll.afterPaint).toBeGreaterThan(0);
  } finally { await close(); }
});

test("Group filters receive SSE, restore search focus after deleting the final match and after a failed membership write", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const boardId = await openGroup(page, baseUrl, { activeFamily: true });
    const input = page.locator("#search-input");
    await input.fill("#600");
    await input.press("Enter");
    await expect(title(page, 600)).toBeInViewport();
    await title(page, 600).focus();
    await updateTicket(page.request, baseUrl, 600, { title: "Updated elsewhere" });
    await expect(title(page, 600)).toContainText("Updated elsewhere");
    await expect(title(page, 600)).toBeFocused();
    await expect(title(page, 600)).toBeInViewport();
    const deleted = await page.request.delete(`${baseUrl}/api/tickets/600`);
    expect(deleted.ok()).toBe(true);
    await expect(title(page, 600)).toHaveCount(0);
    await expect(input).toBeFocused();

    await page.locator("#search-clear-button").click();
    await scrollToStart(page);
    const removeFamily = remove(page, 1);
    await removeFamily.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#ux-dialog")).toBeVisible();
    await page.route(`**/api/boards/${boardId}/group-memberships`, route =>
      route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Save failed" }) }));
    await page.locator("#ux-submit-button").press("Enter");
    await expect(page.locator(".group-error")).toContainText("Save failed");
    await expect(removeFamily).toBeFocused();
    const ticketUrl = `${baseUrl}/api/tickets/2`;
    const saved = await (await page.request.get(ticketUrl)).json();
    expect(saved.groupId).toBe(1);
    expect(saved.parentTicketId).toBe(1);
    await page.reload();
    await expect(title(page, 2)).toBeVisible();
    const reloaded = await (await page.request.get(ticketUrl)).json();
    expect(reloaded.groupId).toBe(saved.groupId);
    expect(reloaded.parentTicketId).toBe(saved.parentTicketId);
  } finally { await close(); }
});

test("Group opts into row windows at one thousand displayed rows and restores the small view when folding archives", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await openGroup(page, baseUrl, { giant: false });
    await expect(page.locator(".group-ticket-row")).toHaveCount(999);
    await expect(page.locator(".group-ticket-window")).toHaveCount(0);
    await expect(page.locator("#search-input")).toBeVisible();
    const show = page.locator("#include-archived-filter");
    await expect(show).toHaveAttribute("aria-pressed", "false");
    await show.focus();
    await page.keyboard.press("/");
    await expect(page.locator("#search-input")).toBeFocused();
    await show.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".group-ticket-window")).toHaveCount(1);
    await viewport(page).evaluate(root => { root.scrollTop = root.scrollHeight; });
    await expect(title(page, 1000)).toBeInViewport();
    await assertSmallWindow(page);
    const hide = show;
    await expect(hide).toHaveAttribute("aria-pressed", "true");
    await expect(hide).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator(".group-ticket-window")).toHaveCount(0);
    await expect(page.locator(".group-ticket-row")).toHaveCount(999);
    await expect(show).toHaveAttribute("aria-pressed", "false");
    await expect(show).toBeFocused();
    const archived = await (await page.request.get(`${baseUrl}/api/tickets/1000`)).json();
    expect(archived.isArchived).toBe(true);
    expect(archived.groupId).toBe(1);
  } finally { await close(); }
});

for (const language of ["en", "ja"] as const) {
  test(`No Group searches offscreen tickets in the shared toolbar (${language})`, async ({ page }) => {
    const { baseUrl, close } = await startTestApp(page);
    try {
      await page.setViewportSize({ width: 1280, height: 760 });
      await page.emulateMedia({ colorScheme: language === "ja" ? "dark" : "light" });
      await page.addInitScript(lang => localStorage.setItem("kanbalone:language", lang), language);
      await openGroup(page, baseUrl, { ungrouped: true });
      const input = page.locator("#search-input");
      await expect(title(page, 1201)).toHaveCount(0);

      await title(page, 2).focus();
      await page.keyboard.press("/");
      await expect(input).toBeFocused();
      await expect(input).toHaveValue("");
      await input.fill("2026");
      await expect(page.locator(".group-ticket-window")).toHaveCount(0);
      await expect(page.locator("[data-group-ticket]")).toHaveCount(3);
      for (const id of [10, 600, 1201]) await expect(title(page, id)).toBeVisible();
      await expect(page.locator('[data-group-row-id="1"] button, [data-group-row-id="1"] a')).toHaveCount(0);
      await title(page, 600).click();
      await expect(page.locator("#ticket-title")).toHaveValue("Release 2026 ticket 600");
      await page.keyboard.press("Escape");
      await expect(title(page, 600)).toBeFocused();
      await expect(title(page, 600)).toBeInViewport();
      await page.locator("#search-clear-button").click();
      await expect(input).toHaveValue("");
      await expect(page.locator(".group-ticket-window")).toHaveCount(1);
      await expect(title(page, 1201)).toHaveCount(0);

      await input.fill("#1");
      await expect(page.locator(".group-empty")).toContainText(language === "ja" ? "条件に一致するチケットがありません" : "No matching tickets");
      await expect(title(page, 1)).toHaveCount(0);
      await expect(remove(page, 1)).toHaveCount(0);
    } finally { await close(); }
  });
}

test("Group filtering preserves completion tint and keyboard focus in forced colors", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const boardId = await openGroup(page, baseUrl, { activeFamily: true });
    const done = await createCompletionLane(page.request, baseUrl, boardId);
    await updateTicket(page.request, baseUrl, 10, { laneId: done.id });
    const completedRow = page.locator('.group-ticket-row[data-group-row-id="10"]');
    await expect(completedRow).toHaveClass(/group-ticket-resolved/);
    const tint = await completedRow.evaluate(row => getComputedStyle(row).backgroundColor);
    expect(tint).not.toBe("rgba(0, 0, 0, 0)");
    await page.locator("#search-input").fill("Release 2026");
    await expect(page.locator("[data-group-ticket]")).toHaveCount(3);
    await expect(completedRow).toHaveCSS("background-color", tint);
    await page.emulateMedia({ forcedColors: "active" });
    await title(page, 10).focus();
    await expect(title(page, 10)).toBeFocused();
    await expect(title(page, 10)).toHaveCSS("outline-style", "solid");
    await title(page, 10).press("Tab");
    await expect(title(page, 600)).toBeFocused();
  } finally { await close(); }
});

test("Japanese search preserves IME input and caret when an SSE update rebuilds the Group header", async ({ page }) => {
  test.setTimeout(60_000);
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.addInitScript(() => localStorage.setItem("kanbalone:language", "ja"));
    await openGroup(page, baseUrl);
    const input = page.locator("#search-input");
    await input.dispatchEvent("compositionstart", { data: "リリース" });
    await input.fill("Release 2026");
    await input.dispatchEvent("keydown", { key: "ArrowDown", isComposing: true });
    await input.dispatchEvent("keydown", { key: "Escape", isComposing: true });
    await expect(input).toHaveValue("Release 2026");
    await expect(page.locator(".group-ticket-window")).toHaveCount(1);
    await input.dispatchEvent("compositionend", { data: "リリース" });
    await input.press("Enter");
    await expect(page.locator("[data-group-ticket]")).toHaveCount(3);
    const count = page.locator(".group-ticket-count");
    const countBefore = await count.textContent();
    await input.evaluate((element: HTMLInputElement) => {
      element.setSelectionRange(2, 7, "backward");
      element.dataset.blurred = "false";
      element.addEventListener("blur", () => { element.dataset.blurred = "true"; }, { once: true });
    });
    await updateTicket(page.request, baseUrl, 700, { isArchived: true });
    await expect(count).not.toHaveText(countBefore ?? "");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("Release 2026");
    await expect(input).toHaveAttribute("data-blurred", "false");
    expect(await input.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd, element.selectionDirection]))
      .toEqual([2, 7, "backward"]);
    await expect(page.locator("[data-group-ticket]")).toHaveCount(3);
    await expect(title(page, 600)).toBeVisible();
  } finally { await close(); }
});

test("virtual Group restores blocker focus after reference updates and details", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openGroup(page, baseUrl, { activeFamily: true });
    await updateTicket(page.request, baseUrl, 2, { blockerIds: [3] });
    const row = page.locator('[data-group-row-id="2"]');
    const blocker = row.locator('[data-open-ticket-id="3"]');
    await expect(blocker).toBeVisible(); await blocker.focus();
    await updateTicket(page.request, baseUrl, 2, { title: 'Updated while reading a dependency' });
    await expect(title(page, 2)).toContainText('Updated while reading');
    await expect(blocker).toBeFocused();
    await blocker.press('Enter'); await expect(page.locator('#header-edit-button')).toBeVisible();
    await page.keyboard.press('Escape'); await expect(blocker).toBeFocused();
    const response = await page.request.post(`${baseUrl}/api/tickets/2/change-request-links`, {data:{url:'https://github.com/example/project/pull/42'}});
    expect(response.ok()).toBe(true);
    await expect(row.locator(".list-remote-ref-row")).toContainText("example/project#42");
    await expect(blocker).toBeFocused();
    await updateTicket(page.request, baseUrl, 2, { title: 'Updated while reading a PR' });
    await expect(title(page, 2)).toContainText('Updated while reading a PR');
    await expect(blocker).toBeFocused();
    await blocker.press('Tab'); await expect(title(page, 3)).toBeFocused();
  } finally { await close(); }
});
