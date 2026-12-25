import { expect, test, type APIRequestContext } from "@playwright/test";
import { createBoard, createCompletionLane, createTicket, showCurrentTicket, startTestApp } from "./helpers.js";

async function createGroup(request: APIRequestContext, baseUrl: string, boardId: number, name: string) {
  const response = await request.post(`${baseUrl}/api/boards/${boardId}/groups`, { data: { name } });
  expect(response.status()).toBe(201);
  return await response.json();
}

test("Group links restore selection across reloads, browser history, and ticket close", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delivery board", laneNames: ["Todo"] });
    const first = await createGroup(page.request, baseUrl, board.id, "First Group");
    const second = await createGroup(page.request, baseUrl, board.id, "Second Group");
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, groupId: second.id, title: "Second Group ticket" });
    const ungrouped = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Unassigned ticket" });
    const boardUrl = `${baseUrl}/boards/${board.id}/group`;
    const groupName = page.locator(".group-name");
    const choice = (id: number | "ungrouped") => page.locator(`[data-select-group="${id}"]`);
    const groupTicket = (id: number) => page.locator(`[data-group-ticket="${id}"]`);
    await page.goto(boardUrl);
    await expect(groupName).toHaveText(first.name);
    await expect(page).toHaveURL(boardUrl);

    await choice(first.id).click();
    await expect(page).toHaveURL(`${baseUrl}/groups/${first.id}`);
    await choice(second.id).click();
    await expect(groupTicket(ticket.id)).toBeVisible();
    await expect(page).toHaveURL(`${baseUrl}/groups/${second.id}`);
    await page.reload();
    await expect(groupName).toHaveText(second.name);

    await choice("ungrouped").click();
    await expect(groupTicket(ungrouped.id)).toBeVisible();
    await expect(page).toHaveURL(boardUrl);
    await page.goBack();
    await expect(groupTicket(ticket.id)).toBeVisible();
    await page.goBack();
    await expect(groupName).toHaveText(first.name);
    await expect(page).toHaveURL(`${baseUrl}/groups/${first.id}`);
    await page.goForward();
    await expect(groupTicket(ticket.id)).toBeVisible();
    await page.goForward();
    await expect(groupTicket(ungrouped.id)).toBeVisible();
    await page.goBack();
    await groupTicket(ticket.id).click();
    await showCurrentTicket(page);
    await expect(page).toHaveURL(`${baseUrl}/tickets/${ticket.id}`);
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).not.toBeVisible();
    await expect(page).toHaveURL(`${baseUrl}/groups/${second.id}`);
    await expect(groupTicket(ticket.id)).toBeFocused();
    const saved = await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json();
    expect(saved.groupId).toBe(second.id);
  } finally {
    await close();
  }
});

test("A direct link shows an inactive Group and handles unavailable links", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Delivery board", laneNames: ["Todo"] });
    const done = await createCompletionLane(page.request, baseUrl, board.id);
    const completed = await createGroup(page.request, baseUrl, board.id, "Completed Group");
    const active = await createGroup(page.request, baseUrl, board.id, "Active Group");
    await createTicket(page.request, baseUrl, board.id, { laneId: done.id, groupId: completed.id, title: "Finished" });
    await page.goto(`${baseUrl}/groups/${completed.id}`);
    await expect(page.locator(".group-name")).toHaveText(completed.name);
    await expect(page.locator('[data-group-action="all"]')).toHaveClass(/active/);
    await page.locator('[data-group-action="active"]').click();
    await expect(page.locator(".group-name")).toHaveText(active.name);
    await expect(page).toHaveURL(`${baseUrl}/boards/${board.id}/group`);
    await page.goBack();
    await expect(page.locator(".group-name")).toHaveText(completed.name);

    for (const invalid of ["999999", "invalid"]) {
      await page.goto(`${baseUrl}/groups/${invalid}`);
      await expect(page.getByText("Group not found", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(`${baseUrl}/boards/${board.id}/group`);
      await expect(page.locator(".group-name")).toHaveText(active.name);
    }
  } finally {
    await close();
  }
});

test("A slow Group route does not override a newer browser navigation", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Delivery board", laneNames: ["Todo"] });
    const first = await createGroup(page.request, baseUrl, board.id, "First Group");
    const second = await createGroup(page.request, baseUrl, board.id, "Second Group");
    await page.goto(`${baseUrl}/groups/${first.id}`);
    await expect(page.locator(".group-name")).toHaveText(first.name);
    await page.locator(`[data-select-group="${second.id}"]`).click();
    await expect(page.locator(".group-name")).toHaveText(second.name);

    const apiUrl = `${baseUrl}/api/groups/${first.id}`;
    const pending = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    await page.route(apiUrl, async route => {
      pending.resolve();
      await released.promise;
      await route.continue();
    });
    try {
      await page.goBack();
      await pending.promise;
      await page.goForward();
      await expect(page.locator('.group-choice.selected')).toHaveAttribute("data-select-group", String(second.id));
      const stale = page.waitForResponse(apiUrl);
      released.resolve();
      await (await stale).finished();
      await expect(page).toHaveURL(`${baseUrl}/groups/${second.id}`);
      await expect(page.locator(".group-name")).toHaveText(second.name);
    } finally {
      released.resolve();
    }
  } finally {
    await close();
  }
});
