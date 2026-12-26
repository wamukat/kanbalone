import { expect, test, type Page } from "@playwright/test";

import { createBoard, createCompletionLane, createTicket, startTestApp, updateTicket } from "./helpers.js";

const destination = (page: Page, name: string) => page.locator(`.ticket-section-nav [data-ticket-jump="${name}"]`);

test("direct links keep section navigation and drafts inside the ticket dialog", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Reading board", laneNames: ["Todo"] });
    const completed = await createCompletionLane(page.request, baseUrl, board.id);
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      title: "Release review",
      laneId: lanes[0].id,
      bodyMarkdown: "Release overview\n\n" + "A separate paragraph of review context.\n\n".repeat(60),
    });
    const child = await createTicket(page.request, baseUrl, board.id, {
      title: "Draft notes", laneId: completed.id, parentTicketId: ticket.id,
    });
    await createTicket(page.request, baseUrl, board.id, {
      title: "Check links", laneId: lanes[0].id, parentTicketId: ticket.id,
    });
    const url = `${baseUrl}/tickets/${ticket.id}`;
    const api = `${baseUrl}/api/tickets/${ticket.id}`;
    expect((await page.request.post(api + "/tasks", { data: { bodyMarkdown: "Review Task" } })).status()).toBe(201);
    await page.goto(url);
    const originalWindowScroll = await page.evaluate(() => window.scrollY);
    await expect.poll(async () => (await page.locator("#editor-dialog").boundingBox())?.width).toBe(720);
    const scroll = page.locator("#editor-dialog .editor-scroll");
    const jump = async (name: string) => destination(page, name).press("Enter");
    await expect(page.locator("#ticket-visit-toggle")).toBeHidden();
    await expect(page.locator(".ticket-section-nav a")).toHaveCount(4);
    await jump("relations");
    await expect(page.locator("#ticket-relations")).toBeFocused();
    await expect(page.locator("#ticket-relations")).toBeInViewport();
    await expect.poll(() => scroll.evaluate(element => element.scrollTop)).toBeGreaterThan(100);
    await page.getByRole("link", { name: "Children: 1 of 2 completed" }).press("Enter");
    await expect(page.locator("#ticket-child-relations")).toBeFocused();
    await page.locator(`#ticket-child-relations a[href="/tickets/${child.id}"]`).press("Enter");
    await expect(page.locator("#editor-header-title")).toHaveText(child.title);
    await expect(page.locator("#ticket-task-progress")).toBeHidden();
    await expect(page.locator("#ticket-task-add")).toBeEnabled();
    await jump("tasks");
    await expect(page.locator("#ticket-task-add")).toBeFocused();
    await expect(page.locator("#ticket-task-add")).toBeInViewport();
    await page.goBack();
    await expect(page.locator("#editor-header-title")).toHaveText(ticket.title);
    await expect(page.locator("#ticket-task-progress")).toHaveText("0/1");

    await jump("body");
    await expect(page.locator("#ticket-view-body")).toBeFocused();
    await page.getByRole("button", { name: "Edit body only", exact: true }).click();
    const body = page.locator("[data-detail-body-input]");
    await body.fill("Draft body text");
    await jump("tasks");
    await expect(page.locator("#ticket-tasks-heading")).toBeFocused();
    const task = page.locator('#ticket-task-list [data-task-number="1"]');
    await task.locator("[data-task-edit-content]").click();
    const taskBody = page.locator("#ticket-task-body");
    await taskBody.fill("Draft Task text");

    await jump("records");
    const comments = page.locator("#comments-tab-button");
    await expect(comments).toBeFocused();
    await page.locator("#comment-compose-toggle").click();
    await page.locator("#comment-body").fill("Draft comment");
    await page.getByRole("button", { name: "Attach patch" }).click();
    const paste = page.locator("[data-implementation-paste]");
    await paste.fill("Draft patch text");
    const records = page.locator("#implementation-records-tab-button");
    await records.click();
    await jump("body");
    await expect(body).toBeFocused();
    await expect(body).toHaveValue("Draft body text");
    await jump("records");
    await expect(records).toBeFocused();
    await expect(records).toHaveAttribute("aria-selected", "true");
    const history = page.locator("#activity-tab-button");
    await history.click();
    await jump("tasks");
    await expect(taskBody).toHaveValue("Draft Task text");
    await jump("records");
    await expect(history).toBeFocused();
    await expect(history).toHaveAttribute("aria-selected", "true");
    await comments.click();
    await expect(page.locator("#comment-body")).toHaveValue("Draft comment");
    await expect(paste).toHaveValue("Draft patch text");
    const handle = (await page.locator("#editor-dialog-resize-handle").boundingBox())!;
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 240, y);
    await page.mouse.up();
    await expect.poll(async () => (await page.locator("#editor-dialog").boundingBox())!.width).toBeLessThan(720);
    expect(await page.locator("#ticket-visit-controls").evaluate(bar => {
      const bounds = bar.getBoundingClientRect();
      return [...bar.querySelectorAll("nav a")].every(link => {
        const rect = link.getBoundingClientRect();
        return rect.width > 0 && rect.left >= bounds.left && rect.right <= bounds.right;
      });
    })).toBe(true);
    await jump("records");
    await expect(comments).toBeFocused();
    await expect(page.locator("#comment-body")).toHaveValue("Draft comment");
    await expect(page).toHaveURL(url);
    expect(await page.evaluate(() => window.scrollY)).toBe(originalWindowScroll);
    expect(await (await page.request.get(api)).json()).toMatchObject({ bodyMarkdown: ticket.bodyMarkdown, comments: [] });
    expect(await (await page.request.get(api + "/tasks")).json()).toMatchObject({ tasks: [{ bodyMarkdown: "Review Task", done: false }] });
  } finally { await close(); }
});

test("Task counts stay unknown after a failed list read until the list recovers", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let releaseRead = () => {};
  const heldRead = new Promise<void>(resolve => { releaseRead = resolve; });
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Task loading", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { title: "Task load failure", laneId: lanes[0].id });
    const endpoint = `${baseUrl}/api/tickets/${ticket.id}/tasks`;
    expect((await page.request.post(endpoint, { data: { bodyMarkdown: "Previously saved Task" } })).status()).toBe(201);
    let failList = true;
    let holdList = false;
    await page.route(endpoint, async route => {
      if (holdList) await heldRead;
      if (failList) await route.fulfill({ status: 500, json: { error: "Injected load failure" } });
      else await route.continue();
    });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    const progress = page.locator("#ticket-task-progress");
    await expect(page.locator("#ticket-task-error")).toContainText("Tasks could not be loaded.");
    await expect(progress).toBeHidden();
    await expect(destination(page, "relations")).toBeHidden();
    await destination(page, "tasks").press("Enter");
    await expect(page.locator("#ticket-tasks-heading")).toBeFocused();
    const reload = page.locator("#ticket-task-reload");
    await expect(reload).toBeInViewport();
    failList = false;
    await reload.click();
    await expect(progress).toHaveText("0/1");

    failList = true;
    const failedRefresh = page.waitForResponse(response => response.url() === endpoint && response.status() === 500);
    await updateTicket(page.request, baseUrl, ticket.id, { bodyMarkdown: "Background update" });
    await failedRefresh;
    await expect(progress).toBeHidden();
    // A write emits its own refresh. Hold that read so another failure cannot
    // hide a count incorrectly published by the isolated successful write.
    holdList = true;
    const done = page.locator('#ticket-task-list [data-task-number="1"] [data-task-done]');
    await Promise.all([
      page.waitForResponse(response => response.url() === endpoint + "/1"
        && response.request().method() === "PATCH" && response.ok()),
      done.click(),
    ]);
    await expect(done).toBeChecked();
    await expect(page.locator("#ticket-task-status")).toHaveText("Task updated.");
    await expect(progress).toBeHidden();
    expect(await (await page.request.get(endpoint)).json()).toMatchObject({ doneTaskCount: 1, taskCount: 1 });

    failList = false;
    holdList = false;
    releaseRead();
    await updateTicket(page.request, baseUrl, ticket.id, { bodyMarkdown: "Successful background refresh" });
    await expect(progress).toHaveText("1/1");
  } finally { releaseRead(); await close(); }
});
