import { expect, test } from "@playwright/test";
import { createBoard, createCompletionLane, createTicket, startTestApp, updateTicket } from "./helpers.js";

test("Flow shows the branch and join, filters completed cards, and trial steps leave stored tickets alone", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Todo", "Doing"] });
    const doneLane = await createCompletionLane(page.request, baseUrl, board.id);
    const make = (title: string, fields: Record<string, unknown> = {}) =>
      createTicket(page.request, baseUrl, board.id, { title, laneId: lanes[0].id, ...fields });
    const parent = await make("Release");
    const premise = await make("Approved design", { laneId: doneLane.id, parentTicketId: parent.id });
    const source = await make("Prepare", { laneId: lanes[1].id, parentTicketId: parent.id, blockerIds: [premise.id] });
    const left = await make("Update documentation", { parentTicketId: parent.id, blockerIds: [source.id] });
    const right = await make("Check migration", { parentTicketId: parent.id, blockerIds: [source.id] });
    const join = await make("Verify release", { parentTicketId: parent.id, blockerIds: [left.id, right.id] });
    const taskUrl = `${baseUrl}/api/tickets/${source.id}/tasks`;
    expect((await page.request.post(taskUrl, { data: { bodyMarkdown: "Review **inputs**" } })).status()).toBe(201);
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await expect(page.locator("#lane-board")).toContainText("Prepare");
    await page.locator('[data-view-mode="flow"]').click();
    await expect(page).toHaveURL(`${baseUrl}/boards/${board.id}/flow`);
    const byId = (id: number) => page.locator(`[data-flow-ticket="${id}"]`);
    const filter = page.getByRole("checkbox", { name: "Show unfinished only" });
    const trialComplete = page.getByRole("button", { name: "Try completion" });
    await expect(byId(premise.id)).toContainText("Completed");
    await expect(page.locator(".flow-wires .flow-edge-blocker")).toHaveCount(5);
    expect(await byId(left.id).evaluate(card => getComputedStyle(card).gridColumnStart)).toBe(
      await byId(right.id).evaluate(card => getComputedStyle(card).gridColumnStart),
    );
    await page.getByText("Task 1 · Unfinished").click();
    await expect(page.locator(".flow-tasks .markdown")).toContainText("Review inputs");
    await filter.check();
    await expect(byId(premise.id)).toHaveCount(0);
    await expect(page.locator(".flow-wires .flow-edge-blocker")).toHaveCount(4);
    await trialComplete.click();
    await expect(byId(left.id)).toContainText("Current trial ticket");
    await expect(byId(right.id)).toContainText("Ready, waiting for the slot");
    await expect(byId(join.id)).toContainText(`Waiting on #${left.id}, #${right.id}`);
    await trialComplete.click();
    await expect(byId(right.id)).toContainText("Current trial ticket");
    await trialComplete.click();
    await expect(byId(join.id)).toContainText("Current trial ticket");
    await trialComplete.click();
    await expect(page.locator(".flow-empty")).toContainText("No unfinished tickets");
    await filter.uncheck();
    await expect(byId(parent.id)).toContainText("Joined and completed");
    await expect(byId(source.id)).toContainText("Completed in trial");
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${parent.id}`)).json()).toMatchObject({ isResolved: false });
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${source.id}`)).json())
      .toMatchObject({ isResolved: false, laneId: lanes[1].id });
    expect(await (await page.request.get(taskUrl)).json()).toMatchObject({ taskCount: 1, doneTaskCount: 0 });

    await updateTicket(page.request, baseUrl, source.id, { title: "Prepare again" });
    await expect(page.getByText("Board changed. The trial was reset.")).toBeVisible();
    await expect(byId(source.id)).toContainText("Current trial ticket");
    await page.locator("#flow-scope").selectOption(String(parent.id));
    await byId(source.id).getByRole("button").click();
    await page.getByRole("button", { name: "Open ticket", exact: true }).click();
    await expect(page.locator("#editor-header-title")).toHaveText("Prepare again");
    await page.keyboard.press("Escape");
    await expect(page.locator("#flow-board")).toBeVisible();
    await filter.check();
    await page.reload();
    await expect(filter).toBeChecked();
    await expect(byId(premise.id)).toHaveCount(0);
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
