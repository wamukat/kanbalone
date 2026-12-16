import { expect, test, type Locator } from "@playwright/test";
import { createBoard, createTicket, startTestApp } from "./helpers.js";

async function action(button: Locator, label: string, glyph: string) {
  await expect(button).toBeVisible();
  await expect(button).toHaveAccessibleName(label);
  await expect(button.locator("use")).toHaveAttribute("href", "/icons.svg#" + glyph);
  await expect(button.locator("svg")).toHaveAttribute("aria-hidden", "true");
  await expect(button.locator("svg")).toBeVisible();
}

async function metrics(button: Locator) {
  await button.focus();
  await expect(button).toHaveCSS("outline-width", "1px");
  await expect(button).toHaveCSS("box-shadow", /3px/);
  return button.evaluate(el => {
    const s = getComputedStyle(el);
    return [s.height, s.padding, s.gap, s.fontSize, s.fontWeight, s.color, s.border, s.borderRadius, s.backgroundColor, s.outline, s.outlineOffset];
  });
}

test("ticket actions keep their meaning across empty, populated, selected and editing states", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Planning", laneNames: ["Todo", "Review"] });
    await createBoard(page.request, baseUrl, { name: "Next", laneNames: ["Backlog"] });
    const url = baseUrl + "/boards/" + board.id;
    const create = (selector: string) => action(page.locator(selector).first(), "Create ticket", "file-plus-2");
    await page.goto(url);
    await create(".add-ticket-guided");
    await page.locator('[data-view-mode="list"]').click();
    await create("[data-empty-create-ticket]");
    const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Launch" } })).json();
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Book", groupId: group.id });
    await page.goto(url);
    await create(".add-ticket-button");
    await page.locator('[data-view-mode="list"]').click();
    await create("#list-create-ticket");
    await page.keyboard.press("Tab");
    const list = await metrics(page.locator("#list-create-ticket"));
    await page.locator(`[data-list-ticket-id="${ticket.id}"]`).check();
    await action(page.locator("#list-bulk-move"), "Move", "arrow-right");
    await page.locator('[data-view-mode="group"]').click();
    const groupCreate = '[data-group-action="new-ticket"]';
    await create(groupCreate);
    await page.keyboard.press("Tab");
    expect(await metrics(page.locator(groupCreate))).toEqual(list);
    await page.emulateMedia({ forcedColors: "active" });
    await expect(page.locator(groupCreate)).toHaveCSS("outline-width", "2px");
    const name = page.locator('[data-group-action="rename-title"]');
    await name.focus();
    await expect(name).toHaveCSS("outline-width", "2px");
    await expect(name).toHaveCSS("outline-offset", "-2px");
    await page.emulateMedia({ forcedColors: "none" });
    await expect(name).toHaveCSS("outline-width", "1px");
    await action(page.locator('[data-group-action="add"]'), "Add existing tickets", "list-plus");
    await page.goto(baseUrl + "/tickets/" + ticket.id);
    await page.locator("#header-edit-button").click();
    await action(page.locator("#move-ticket-button"), "Move to another board", "arrow-right");
  } finally { await close(); }
});

test("zero results distinguish clearing the term from resetting all criteria across views", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Planning", laneNames: ["Todo"] });
    const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Launch" } })).json();
    await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Book", groupId: group.id });
    await page.goto(baseUrl + "/boards/" + board.id);
    const search = page.locator("#search-input");
    const archived = page.locator("#include-archived-filter");
    const recovery = page.locator(".empty-state-actions:visible");
    for (const view of ["kanban", "list", "group"]) {
      await page.locator(`[data-view-mode="${view}"]`).click();
      await search.fill("Missing");
      await action(recovery.locator("button"), "Clear search", "x");
      await archived.click();
      const clear = recovery.getByRole("button", { name: "Clear search term only" });
      await action(clear, "Clear search term only", "x");
      await action(recovery.getByRole("button", { name: "Clear search and filters" }), "Clear search and filters", "rotate-ccw");
      await clear.click();
      await expect(search).toBeFocused();
      await expect(search).toHaveValue("");
      await expect(archived).toHaveAttribute("aria-pressed", "true");
      await expect(recovery).toHaveCount(0);
      await search.fill("Missing");
      await recovery.getByRole("button", { name: "Clear search and filters" }).click();
      await expect(search).toHaveValue("");
      await expect(archived).toHaveAttribute("aria-pressed", "false");
      await expect(recovery).toHaveCount(0);
    }
    await page.reload();
    await expect(page.locator("#reset-filters-button")).toBeDisabled();
  } finally { await close(); }
});
