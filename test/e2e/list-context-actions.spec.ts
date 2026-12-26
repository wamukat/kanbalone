import { expect, test } from "@playwright/test";
import { createBoard, createCompletionLane, createTicket, selectBoardFilter, startTestApp } from "./helpers.js";

test("List uses the visible sort order for modifier selection and keeps ordinary title navigation", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "List selection", laneNames: ["Todo"] });
    const tickets: Array<{ id: number }> = [];
    for (const priority of [3, 1, 4, 2, 4]) {
      tickets.push(await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: `Ticket ${priority}`, priority }));
    }
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    await page.getByRole("button", { name: "Priority, not sorted" }).click();
    const row = (index: number) => page.locator(`[data-list-row-ticket-id="${tickets[index].id}"]`);
    const title = (index: number) => row(index).locator(".list-ticket-link");
    const selected = () => page.locator(".list-row.is-selected").evaluateAll(rows => rows.map(row => Number(row.getAttribute("data-list-row-ticket-id"))));

    await row(1).getByRole("checkbox").check();
    await title(0).click({ modifiers: ["Shift"] });
    expect(await selected()).toEqual([tickets[1].id, tickets[3].id, tickets[0].id]);
    await title(4).click({ modifiers: ["ControlOrMeta"] });
    await title(3).click({ modifiers: ["ControlOrMeta"] });
    expect(await selected()).toEqual([tickets[1].id, tickets[0].id, tickets[4].id]);
    await title(0).click({ modifiers: ["ControlOrMeta", "Shift"] });
    expect(await selected()).toEqual([tickets[1].id, tickets[3].id, tickets[0].id, tickets[4].id]);
    await title(4).press("Escape");
    await expect(page.locator(".list-row.is-selected")).toHaveCount(0);
    await title(1).click();
    await expect(page.locator("#editor-dialog")).toBeVisible();
  } finally {
    await close();
  }
});

test("a right-click moves only its displayed selection and keeps the list filter after saving", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Context move", laneNames: ["Todo"] });
    const accepted = await createCompletionLane(page.request, baseUrl, board.id);
    const tickets: Array<{ id: number; shortRef: string }> = [];
    for (const title of ["First", "Second", "Leave in Todo"]) {
      tickets.push(await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title }));
    }
    const row = (index: number) => page.locator(`[data-list-row-ticket-id="${tickets[index].id}"]`);
    const readTicket = async (index: number) => (await page.request.get(`${baseUrl}/api/tickets/${tickets[index].id}`)).json();
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    await selectBoardFilter(page, "lane", "Todo");
    await row(0).getByRole("checkbox").check();
    await row(1).getByRole("checkbox").check();

    await row(2).locator(".list-ticket-link").click({ button: "right" });
    const single = page.getByRole("menu", { name: tickets[2].shortRef, exact: true });
    await expect(single.getByRole("menuitem", { name: "Edit", exact: true })).toBeVisible();
    await expect(row(2).getByRole("checkbox")).toBeChecked();
    await expect(page.locator(".list-row.is-selected")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(single).toBeHidden();
    await expect(row(2).getByRole("checkbox")).toBeChecked();
    await row(2).getByRole("checkbox").uncheck();
    await row(0).getByRole("checkbox").check();
    await row(1).getByRole("checkbox").check();

    await row(1).locator(".list-ticket-link").click({ button: "right" });
    const menu = page.getByRole("menu", { name: "2 selected", exact: true });
    await expect(menu.getByRole("menuitem", { name: "Edit", exact: true })).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "Change lane" }).hover();
    const lanesMenu = page.getByRole("menu", { name: "Change lane", exact: true });
    await expect(lanesMenu.getByRole("menuitem", { name: "Todo (Current)" })).toBeDisabled();
    const persisted = page.waitForResponse(response => response.url().endsWith("/tickets/bulk-move") && response.status() === 200);
    await lanesMenu.getByRole("menuitem", { name: "Accepted (Completion lane)" }).click();
    expect((await persisted).request().postDataJSON()).toMatchObject({
      ticketIds: [tickets[0].id, tickets[1].id], boardId: board.id, laneId: accepted.id,
    });
    await expect(page.locator("#toast")).toContainText("2 tickets moved");
    await expect(page.locator(".list-row")).toHaveCount(1);
    await expect(page.locator(".list-row.is-selected")).toHaveCount(0);
    await expect(page.locator("#editor-dialog")).toBeHidden();
    for (const index of [0, 1]) expect(await readTicket(index)).toMatchObject({ laneId: accepted.id, isResolved: true });
    expect(await readTicket(2)).toMatchObject({ laneId: lanes[0].id, isResolved: false });
    await page.reload();
    await expect(page.locator(".list-row")).toHaveCount(1);
    await expect(row(2)).toBeVisible();
  } finally {
    await close();
  }
});

test("the list context menu offers keyboard actions and handles rejected and uncertain moves", async ({ page, context }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Context recovery", laneNames: ["Todo", "Review"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Recover a move" });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    const title = page.locator(".list-ticket-link");
    const menu = page.getByRole("menu", { name: ticket.shortRef, exact: true });
    await title.press("Shift+F10");
    await expect(menu.getByRole("menuitem", { name: "Edit", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.locator("#toast")).toContainText("Ticket link copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseUrl}/tickets/${ticket.id}`);
    await expect(title).toBeFocused();
    await title.press("Shift+F10");
    await page.keyboard.press("Enter");
    await expect(page.locator("#ticket-title")).toBeVisible();
    await expect(page.locator("#ticket-title")).toHaveValue("Recover a move");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Close ticket", exact: true }).click();
    await expect(page.locator("#editor-dialog")).toBeHidden();

    let requests = 0;
    await page.route("**/tickets/bulk-move", async route => {
      requests += 1;
      if (requests === 1) await route.fulfill({ status: 409, json: { error: "Move rejected for this test" } });
      else {
        expect((await route.fetch()).ok()).toBe(true);
        await route.abort();
      }
    });
    const trigger = page.getByRole("button", { name: `Actions for ticket #${ticket.id}` });
    const lane = page.getByRole("menuitem", { name: "Review", exact: true });
    await trigger.focus();
    await trigger.click();
    await menu.getByRole("menuitem", { name: "Change lane" }).click();
    await lane.click();
    await expect(page.locator("#toast")).toContainText("Move rejected for this test");
    await expect(page.getByRole("checkbox", { name: /Select ticket #/ })).toBeChecked();
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).toMatchObject({ laneId: lanes[0].id });
    await trigger.click();
    await menu.getByRole("menuitem", { name: "Change lane" }).click();
    await lane.click();
    await expect(page.locator("#toast")).toContainText("Move result unknown");
    await expect(page.getByRole("checkbox", { name: /Select ticket #/ })).not.toBeChecked();
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).toMatchObject({ laneId: lanes[1].id });
    expect(requests).toBe(2);
  } finally {
    await close();
  }
});

test("a pending direct move blocks other list actions and restores row focus when it completes", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let releaseMove = () => {};
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Pending list move", laneNames: ["Todo", "Review"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Moving row" });
    const held = new Promise<void>(resolve => { releaseMove = resolve; });
    await page.route("**/tickets/bulk-move", async route => {
      await held;
      await route.continue();
    });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    const title = page.locator(".list-ticket-link");
    await title.press("Shift+F10");
    const menu = page.getByRole("menu", { name: ticket.shortRef, exact: true });
    await menu.getByRole("menuitem", { name: "Change lane" }).click();
    const request = page.waitForRequest(request => request.url().endsWith("/tickets/bulk-move"));
    await page.getByRole("menuitem", { name: "Review", exact: true }).click();
    await request;
    await expect(page.locator("#list-board")).toHaveAttribute("inert", "");
    await page.keyboard.press("m");
    await title.dispatchEvent("keydown", { key: "m" });
    await title.dispatchEvent("click");
    await page.locator("[data-bulk-archive='true']").dispatchEvent("click");
    await expect(page.locator("#ux-dialog")).toBeHidden();
    await expect(page.locator("#editor-dialog")).toBeHidden();
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).toMatchObject({
      laneId: lanes[0].id, isArchived: false,
    });

    releaseMove();
    await expect(page.locator("#toast")).toContainText("1 ticket moved");
    await expect(page.locator("#list-board")).not.toHaveAttribute("inert", "");
    await expect(title).toBeFocused();
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).toMatchObject({
      laneId: lanes[1].id, isArchived: false,
    });
  } finally {
    releaseMove();
    await close();
  }
});

test("switching to Kanban cannot race an outstanding List move with a card drag", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let releaseMove = () => {};
  const held = new Promise<void>(resolve => { releaseMove = resolve; });
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Switch views", laneNames: ["Todo", "Review", "Later"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Switching views" });
    await page.route("**/tickets/bulk-move", async route => {
      await held;
      await route.continue();
    });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    await page.locator(".list-ticket-link").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Change lane" }).click();
    const started = page.waitForRequest(request => request.url().endsWith("/tickets/bulk-move"));
    await page.getByRole("menuitem", { name: "Review", exact: true }).click();
    await started;
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    const card = page.locator(`.ticket-card[data-ticket-id="${ticket.id}"]`);
    await expect(card).toBeVisible();
    await expect(page.locator("#lane-board")).toHaveAttribute("inert", "");
    const draggable = () => card.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(rect.x + 10, rect.y + 10));
    });
    expect(await draggable()).toBe(false);
    releaseMove();
    await expect(page.locator(`.ticket-list[data-lane-id="${lanes[1].id}"] .ticket-card`)).toBeVisible();
    await expect(page.locator("#lane-board")).not.toHaveAttribute("inert", "");
    expect(await draggable()).toBe(true);
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).toMatchObject({ laneId: lanes[1].id });
  } finally {
    releaseMove();
    await close();
  }
});
