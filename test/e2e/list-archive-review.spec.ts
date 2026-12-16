import { expect, test } from "@playwright/test";
import { createBoard, createTicket, startTestApp } from "./helpers.js";

test("bulk archive reports success and reviews only the original targets still archived on their board", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Source", laneNames: ["Todo"] });
    const other = await createBoard(page.request, baseUrl, { name: "Other board", laneNames: ["Inbox"] });
    const path = `${baseUrl}/api/boards/${board.id}/tickets`;
    const [first, second, unrelated] = await Promise.all(["First", "Second", "Unrelated"].map(title =>
      createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title })));
    const archived = await page.request.post(path + "/bulk-archive", { data: { ticketIds: [unrelated.id], isArchived: true } });
    expect(archived.ok()).toBeTruthy();
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    for (const id of [first.id, second.id]) await page.locator(`[data-list-ticket-id="${id}"]`).check();
    await page.locator('[data-bulk-archive="true"]').click();
    await expect(page.getByText("2 tickets archived", { exact: false })).toBeVisible();
    await expect(page.locator("[data-list-ticket-id]")).toHaveCount(0);
    await expect(await (await page.request.get(path + "?archived=true")).json()).toMatchObject({
      tickets: expect.arrayContaining([{ id: first.id }, { id: second.id }, { id: unrelated.id }].map(ticket => expect.objectContaining(ticket))),
    });

    const restored = await page.request.post(path + "/bulk-archive", { data: { ticketIds: [second.id], isArchived: false } });
    expect(restored.ok()).toBeTruthy();
    await page.getByRole("button", { name: "Other board", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/boards/${other.board.id}(?:/|$)`));
    const review = page.getByRole("button", { name: "Review tickets" });
    await review.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Review archived tickets" });
    await expect(dialog.getByRole("link")).toHaveCount(1);
    await expect(dialog.getByRole("link")).toHaveAttribute("href", `/tickets/${first.id}`);
    await expect(dialog.getByText("Tickets no longer archived on the original board: 1")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(review).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog.locator("#ux-dismiss-button")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(review).toBeFocused();
    await review.click();
    await dialog.getByRole("link").click();
    await expect(page.locator("#editor-dialog")).toBeVisible();
    await page.reload();
    await expect(page.locator("#editor-dialog")).toBeVisible();
    expect((await (await page.request.get(`${baseUrl}/api/tickets/${first.id}`)).json()).isArchived).toBe(true);
    expect((await (await page.request.get(`${baseUrl}/api/tickets/${second.id}`)).json()).isArchived).toBe(false);
    await page.locator('[data-detail-state-pill="archived"]').click();
    const saved = page.waitForResponse(response => response.url() === `${baseUrl}/api/tickets/${first.id}/archive`
      && response.request().method() === "PATCH");
    const [response] = await Promise.all([saved, page.getByRole("button", { name: "Restore ticket", exact: true }).click()]);
    expect(response.ok()).toBeTruthy();
    expect((await (await page.request.get(`${baseUrl}/api/tickets/${first.id}`)).json()).isArchived).toBe(false);
    expect((await (await page.request.get(`${baseUrl}/api/tickets/${unrelated.id}`)).json()).isArchived).toBe(true);
  } finally { await close(); }
});

test("failed bulk archive keeps the selection and a failed review can be retried", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Source", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { title: "Ticket to archive", laneId: lanes[0].id });
    const path = `${baseUrl}/api/boards/${board.id}/tickets`;
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    const selection = page.locator(`[data-list-ticket-id="${ticket.id}"]`);
    await selection.check();
    await page.route(path + "/bulk-archive", route => route.fulfill({ status: 500, json: { error: "Archive failed" } }), { times: 1 });
    await page.locator('[data-bulk-archive="true"]').click();
    await expect(page.getByText("Archive failed")).toBeVisible();
    await expect(selection).toBeChecked();
    expect(await (await (await page.request.get(path + "?archived=true")).json()).tickets).toEqual([]);

    await page.locator('[data-bulk-archive="true"]').click();
    await expect(page.getByText("1 ticket archived", { exact: false })).toBeVisible();
    await page.route(url => url.origin + url.pathname === path && url.searchParams.get("archived") === "true",
      route => route.fulfill({ status: 500, json: { error: "Review failed" } }), { times: 1 });
    const review = page.getByRole("button", { name: "Review tickets" });
    const dialog = page.getByRole("dialog", { name: "Review archived tickets" });
    await review.click();
    await expect(dialog.getByText("Could not load the archived tickets.", { exact: false })).toBeVisible();
    await dialog.locator("#ux-dismiss-button").click();
    await review.click();
    await expect(dialog.getByRole("link")).toHaveAttribute("href", `/tickets/${ticket.id}`);
    await expect(page.locator("#toast .toast-action")).toBeHidden();
    await dialog.getByRole("link").click();
    await expect(page.locator("#editor-dialog")).toBeVisible();
    await expect(page.locator("#toast .toast-action")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).toBeHidden();
    await expect(review).toBeVisible();
    await review.click();
    await expect(dialog.getByRole("link")).toHaveCount(1);
    expect((await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).isArchived).toBe(true);
  } finally { await close(); }
});
