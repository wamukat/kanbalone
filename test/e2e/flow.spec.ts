import { expect, test } from "@playwright/test";
import { createBoard, createCompletionLane, createTicket, startTestApp, updateTicket } from "./helpers.js";

test("Flow shows saved progress and hides excluded cards after a lane setting changes", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Todo", "Doing", "Backlog"] });
    const boardApi = `${baseUrl}/api/boards/${board.id}`;
    const doneLane = await createCompletionLane(page.request, baseUrl, board.id);
    const make = (title: string, fields: Record<string, unknown> = {}) =>
      createTicket(page.request, baseUrl, board.id, { title, laneId: lanes[0].id, ...fields });
    const parent = await make("Release");
    const premise = await make("Approved design", { laneId: doneLane.id, parentTicketId: parent.id });
    const source = await make("Prepare", { laneId: lanes[1].id, parentTicketId: parent.id, blockerIds: [premise.id] });
    const left = await make("Update documentation", { parentTicketId: parent.id, blockerIds: [source.id] });
    const right = await make("Check migration", { parentTicketId: parent.id, blockerIds: [source.id] });
    const join = await make("Verify release", { parentTicketId: parent.id, blockerIds: [left.id, right.id] });
    const excluded = await make("Deferred review", { laneId: lanes[2].id, parentTicketId: parent.id });
    const dependent = await make("Publish", { blockerIds: [excluded.id] });
    const taskUrl = `${baseUrl}/api/tickets/${source.id}/tasks`;
    expect((await page.request.post(taskUrl, { data: { bodyMarkdown: "Review **inputs**" } })).status()).toBe(201);
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await expect(page.locator("#lane-board")).toContainText("Prepare");
    await page.locator('[data-view-mode="flow"]').click();
    await expect(page).toHaveURL(`${baseUrl}/boards/${board.id}/flow`);
    const byId = (id: number) => page.locator(`[data-flow-ticket="${id}"]`);
    const filter = page.getByRole("checkbox", { name: "Show unfinished only" });
    await expect(byId(premise.id)).toContainText("Completed");
    await expect(page.getByRole("button", { name: "Try completion" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Reset trial" })).toHaveCount(0);
    await expect(page.locator("#flow-scope")).toHaveCount(0);
    await expect(byId(excluded.id)).toBeAttached();
    await expect(page.locator(".flow-wires .flow-edge-blocker")).toHaveCount(6);
    const exclusionApi = boardApi + "/progress-excluded-lanes";
    const exclusion = await page.request.get(exclusionApi);
    expect((await page.request.put(exclusionApi, {
      headers: { "If-Match": exclusion.headers().etag }, data: { laneIds: [lanes[2].id] },
    })).status()).toBe(200);
    await expect(byId(excluded.id)).toHaveCount(0);
    await expect(byId(dependent.id)).toContainText(`Waiting on progress-excluded tickets #${excluded.id}`);
    await expect(byId(parent.id)).toContainText("1/6 children complete");
    await expect(byId(parent.id)).toContainText(`Waiting on progress-excluded tickets #${excluded.id}`);
    await expect(page.locator(".flow-wires .flow-edge-blocker")).toHaveCount(5);
    await expect(page.getByRole("list", { name: "Planned order" }).locator("li")).toHaveText(
      [source.id, left.id, right.id, join.id].map(id => `#${id}`),
    );
    expect(await byId(left.id).evaluate(card => getComputedStyle(card).gridColumnStart)).toBe(
      await byId(right.id).evaluate(card => getComputedStyle(card).gridColumnStart),
    );
    const saved = await (await page.request.get(boardApi + "/export")).json();
    await byId(source.id).getByRole("button").click();
    await page.getByText("Task 1 · Unfinished").click();
    await expect(page.locator(".flow-tasks .markdown")).toContainText("Review inputs");
    await filter.check();
    await expect(byId(premise.id)).toHaveCount(0);
    await expect(page.locator(".flow-wires .flow-edge-blocker")).toHaveCount(4);
    await expect(byId(join.id)).toContainText(`Waiting on #${left.id}, #${right.id}`);
    await page.getByRole("button", { name: "Open ticket", exact: true }).click();
    await expect(page.locator("#editor-header-title")).toHaveText("Prepare");
    await page.keyboard.press("Escape");
    await expect(page.locator("#flow-board")).toBeVisible();
    await page.reload();
    await expect(filter).toBeChecked();
    await expect(byId(premise.id)).toHaveCount(0);
    await expect(byId(excluded.id)).toHaveCount(0);
    expect(await (await page.request.get(boardApi + "/export")).json()).toEqual(saved);
    await page.locator('[data-view-mode="kanban"]').click();
    await expect(page.locator("#lane-board")).toContainText("Deferred review");
  } finally {
    await close();
  }
});

test("Flow catches up with board writes before its initial event subscription", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let releaseSubscription!: () => void;
  const subscription = new Promise<void>(resolve => { releaseSubscription = resolve; });
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Subscription", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { title: "Before", laneId: lanes[0].id });
    await page.route(`${baseUrl}/api/boards/${board.id}/events`, async route => {
      await subscription;
      await route.continue();
    });
    await page.goto(`${baseUrl}/boards/${board.id}/flow`, { waitUntil: "domcontentloaded" });
    const card = page.locator(`[data-flow-ticket="${ticket.id}"]`);
    await expect(card).toContainText("Before");
    await updateTicket(page.request, baseUrl, ticket.id, { title: "After" });
    releaseSubscription();
    await expect(card).toContainText("After");
  } finally {
    releaseSubscription();
    await close();
  }
});
