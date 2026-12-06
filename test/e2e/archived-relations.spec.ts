import { expect, test } from "@playwright/test";
import { createBoard, createTicket, startTestApp, updateTicket } from "./helpers.js";

test("an archived parent no longer blocks parent selection, and a paused child survives the change", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Relationship status", laneNames: ["Todo"] });
    const make = (title: string, parentTicketId?: number) =>
      createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title, parentTicketId });
    const ancestor = await make("Archived ancestor");
    const destination = await make("Available parent", ancestor.id);
    await updateTicket(page.request, baseUrl, ancestor.id, { isArchived: true });
    const subject = await make("Active subject");
    const child = await make("Paused child", subject.id);
    await updateTicket(page.request, baseUrl, child.id, { isArchived: true });
    await page.goto(`${baseUrl}/tickets/${subject.id}`);
    await page.locator("#header-edit-button").click();
    await page.locator("#ticket-relation-add-button").click();
    await page.locator('[data-relation-add-type="parent"]').click();
    await page.locator("#ticket-parent-search").fill("Available parent");
    await page.locator(`[data-parent-id="${destination.id}"]`).click();
    const saved = page.waitForResponse(response =>
      response.url() === `${baseUrl}/api/tickets/${subject.id}` && response.request().method() === "PATCH" && response.status() === 200);
    await page.locator("#save-ticket-button").click();
    await saved;
    await expect(page.locator("#editor-header-title")).toHaveText(subject.title);
    const read = async (id: number) => (await page.request.get(`${baseUrl}/api/tickets/${id}`)).json();
    expect(await read(subject.id)).toMatchObject({ parentTicketId: destination.id });
    expect(await read(destination.id)).toMatchObject({ parentTicketId: ancestor.id });
    expect(await read(child.id)).toMatchObject({ parentTicketId: subject.id, isArchived: true });
  } finally {
    await close();
  }
});

test("the List shows a live reference parent and family selection skips archived children", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "List hierarchy", laneNames: ["Todo"] });
    const make = (title: string, parentTicketId?: number) =>
      createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title, parentTicketId });
    const archive = await make("Archived ancestor");
    const working = await make("Working parent", archive.id);
    await updateTicket(page.request, baseUrl, archive.id, { isArchived: true });
    const child = await make("Visible child", working.id);
    const paused = await make("Paused child", working.id);
    await updateTicket(page.request, baseUrl, paused.id, { isArchived: true });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    await page.locator("#search-input").fill("Visible child");
    await expect(page.locator(".list-row").filter({ hasText: "Working parent" })).toContainText("Reference parent");
    await page.locator("#search-clear-button").click();
    await page.locator("#include-archived-filter").click();
    await expect(page.locator(`[data-open-ticket-id="${paused.id}"]`)).toBeVisible();
    await page.locator(`[data-select-family-ticket-id="${working.id}"]`).click();
    await expect(page.locator(".list-selection-count").first()).toHaveText("2 selected");
    await expect(page.locator(`input[data-list-ticket-id="${child.id}"]`)).toBeChecked();
    await expect(page.locator(`input[data-list-ticket-id="${paused.id}"]`)).not.toBeChecked();
  } finally {
    await close();
  }
});
