import { expect, test } from "@playwright/test";
import { createBoard, createCompletionLane, createTicket, startTestApp, updateTicket } from "./helpers.js";

test("Flow explains why a board search is paused and keeps it when returning to List", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Release", laneNames: ["Todo"] });
    await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Publish announcement" });
    await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Review sources" });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    const search = page.locator("#search-input");
    const rows = page.locator("[data-list-ticket-id]");
    const flow = page.locator('[data-view-mode="flow"]');
    const scope = page.getByText("Board search and filters do not apply in Flow.");
    await search.fill("announcement");
    await expect(rows).toHaveCount(1);
    await flow.click();
    await expect(page.locator("[data-flow-ticket]")).toHaveCount(2);
    await expect(scope).toBeVisible();
    await page.locator('[data-view-mode="list"]').click();
    await expect(search).toHaveValue("announcement");
    await expect(rows).toHaveCount(1);
    await search.clear();
    await expect(rows).toHaveCount(2);
    await flow.click();
    await expect(page.locator("[data-flow-ticket]")).toHaveCount(2);
    await expect(scope).toHaveCount(0);
  } finally { await close(); }
});

test("Flow gives independent titles more room and reserves space for dependency connectors", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Release", laneNames: ["Todo"] });
    const first = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Arrange a meeting and verify participant availability before sending invitations" });
    const second = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Publish summary" });
    await page.goto(`${baseUrl}/boards/${board.id}/flow`);
    const title = page.locator(`#flow-open-ticket-${first.id}`);
    const width = () => title.evaluate(element => element.getBoundingClientRect().width);
    let independentWidth = 0;
    await expect.poll(async () => {
      independentWidth = await width();
      return independentWidth;
    }).toBeGreaterThan(250);
    await updateTicket(page.request, baseUrl, second.id, { blockerIds: [first.id] });
    await expect(page.locator(`.flow-wires [data-flow-from="${first.id}"][data-flow-to="${second.id}"]`)).toHaveCount(1);
    await expect.poll(async () => {
      const connectedWidth = await width();
      return connectedWidth > 0 && independentWidth - connectedWidth > 100;
    }).toBe(true);
  } finally { await close(); }
});

test("Flow names the next ticket and jumps through a long plan without opening the editor", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Plan", laneNames: ["Work"] });
    for (let i = 0; i < 12; i++) {
      await createTicket(page.request, baseUrl, board.id, { title: `Plan <${i}> & check`, laneId: lanes[0].id });
    }
    await page.goto(`${baseUrl}/boards/${board.id}/flow`);
    const next = page.locator(".flow-card.is-next .flow-card-title");
    await expect(next).toBeVisible();
    await expect(page.locator(".flow-next-title")).toHaveText(await next.innerText());
    const plan = page.locator(".flow-plan");
    await expect(plan).toBeHidden();
    await page.locator("#flow-plan-toggle").click();
    const last = plan.getByRole("button").last();
    const target = page.locator(`#flow-open-ticket-${await last.getAttribute("data-flow-jump")}`);
    await last.click();
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();
    await expect(page.locator(".flow-legend")).toHaveCount(0);
    await page.getByRole("button", { name: "Show in list", exact: true }).press("Enter");
    await expect(next).toBeFocused();
    await expect(next).toBeInViewport();
    await expect(page.locator("#editor-dialog")).toBeHidden();
  } finally { await close(); }
});

test("Flow explains empty and waiting states and links to Kanban", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Flow guide", laneNames: ["Work", "Backlog"] });
    const boardUrl = `${baseUrl}/boards/${board.id}`;
    const exclusionApi = `${baseUrl}/api/boards/${board.id}/progress-excluded-lanes`;
    const exclusion = await page.request.get(exclusionApi);
    expect((await page.request.put(exclusionApi, {
      headers: { "If-Match": exclusion.headers().etag }, data: { laneIds: [lanes[1].id] },
    })).ok()).toBeTruthy();
    await page.goto(boardUrl + "/flow");
    const empty = page.locator(".flow-empty");
    await expect(empty).toContainText("Add a ticket in Kanban to start a flow.");
    await expect(page.locator(".flow-summary")).toHaveCount(0);
    await empty.getByRole("button", { name: "Open Kanban" }).press("Enter");
    await expect(page).toHaveURL(boardUrl);
    await expect(page.locator('[data-view-mode="kanban"]')).toBeFocused();
    const excluded = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[1].id, title: "Outside progress" });
    await page.locator('[data-view-mode="flow"]').click();
    await expect(empty).toContainText("All unarchived tickets are in progress-excluded lanes.");
    await page.getByRole("checkbox", { name: "Show unfinished only" }).check();
    await expect(empty).toContainText("All unarchived tickets are in progress-excluded lanes.");
    const dependent = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Blocked work", blockerIds: [excluded.id],
    });
    await expect(page.locator(".flow-summary")).toHaveText("No ticket ready");
    await expect(page.locator(`#flow-open-ticket-${dependent.id}`)).toHaveAttribute("aria-description", `Waiting on progress-excluded tickets #${excluded.id}`);
    await expect(empty).toHaveCount(0);
  } finally {
    await close();
  }
});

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
    for (const data of [
      { bodyMarkdown: "Review **inputs**" },
      { bodyMarkdown: "Check the draft", done: true },
      { bodyMarkdown: "Confirm output" },
    ]) expect((await page.request.post(taskUrl, { data })).status()).toBe(201);
    const detailRequests: string[] = [];
    page.on("request", request => {
      if (/\/api\/tickets\/\d+$/.test(request.url())) detailRequests.push(request.url());
    });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await expect(page.locator("#lane-board")).toContainText("Prepare");
    await page.locator('[data-view-mode="flow"]').click();
    await expect(page).toHaveURL(`${baseUrl}/boards/${board.id}/flow`);
    const byId = (id: number) => page.locator(`[data-flow-ticket="${id}"]`);
    const tasksFor = (id: number) => page.locator(`[data-flow-task-owner="${id}"]`);
    const filter = page.getByRole("checkbox", { name: "Show unfinished only" });
    await expect(byId(premise.id)).toHaveClass(/\bis-done\b/);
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
    await expect(byId(dependent.id).getByRole("button")).toHaveAttribute("aria-description", `Waiting on progress-excluded tickets #${excluded.id}`);
    await expect(byId(parent.id).getByRole("button")).toHaveAttribute("aria-description", new RegExp(`Waiting on progress-excluded tickets #${excluded.id}`));
    await expect(page.locator(".flow-wires .flow-edge-blocker")).toHaveCount(5);
    await expect(page.getByRole("list", { name: "Planned order" }).locator("li")).toHaveText(
      [source.id, left.id, right.id, join.id].map(id => `#${id}`),
    );
    expect(await byId(left.id).evaluate(card => getComputedStyle(card.parentElement!).gridColumnStart)).toBe(
      await byId(right.id).evaluate(card => getComputedStyle(card.parentElement!).gridColumnStart),
    );
    const saved = await (await page.request.get(boardApi + "/export")).json();
    const title = byId(source.id).getByRole("button", { name: "Prepare", exact: true });
    await expect(byId(source.id)).toHaveText(`#${source.id} Task 3 Prepare`);
    const toggle = page.locator(`#flow-toggle-tasks-${source.id}`);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".flow-task")).toHaveCount(0);
    await expect(page.locator(".flow-edge-task")).toHaveCount(0);
    const scroll = page.locator(".flow-scroll");
    const narrowGraph = await page.addStyleTag({ content: ".flow-scroll { width: 500px; }" });
    await scroll.evaluate(el => { el.scrollLeft = 0; });
    await toggle.press("Enter");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(title).toHaveAttribute("title", /Prepare/);
    await expect(tasksFor(parent.id)).toHaveCount(0);
    await expect(tasksFor(source.id).locator(".flow-task")).toHaveCount(3);
    expect((await tasksFor(source.id).boundingBox())!.x + (await tasksFor(source.id).boundingBox())!.width)
      .toBeLessThanOrEqual((await scroll.boundingBox())!.x + (await scroll.boundingBox())!.width);
    await narrowGraph.evaluate(el => el.parentNode?.removeChild(el));
    await expect(tasksFor(source.id).locator(".flow-task.is-done")).toHaveText(/Task 2.*Check the draft/s);
    await expect(tasksFor(source.id).locator(".flow-task-body")).toHaveText(["Review inputs", "Check the draft", "Confirm output"]);
    expect((await byId(source.id).boundingBox())!.height).toBeLessThan(55);
    expect((await tasksFor(source.id).boundingBox())!.height).toBeGreaterThan((await byId(source.id).boundingBox())!.height);
    const branches = page.locator(`.flow-edge-task[data-flow-from="${source.id}"]`);
    await expect(branches).toHaveCount(3);
    expect(await branches.evaluateAll(paths => paths.map(path => path.getAttribute("data-flow-to")))).toEqual(
      [1, 2, 3].map(number => `task-${source.id}-${number}`),
    );
    await expect(page.locator('[data-flow-from^="task-"]')).toHaveCount(0);
    await expect(page.locator(".flow-detail")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Open ticket", exact: true })).toHaveCount(0);
    await expect(title).not.toHaveAttribute("aria-pressed");
    await filter.check();
    await expect(byId(premise.id)).toHaveCount(0);
    await expect(page.locator(".flow-wires .flow-edge-blocker")).toHaveCount(4);
    await expect(byId(join.id).getByRole("button")).toHaveAttribute("aria-description", `Waiting on #${left.id}, #${right.id}`);
    const task = tasksFor(source.id).locator(".flow-task.is-done");
    await expect(task).toBeAttached();
    await task.hover();
    await expect(page.locator("[data-flow-node].is-highlighted")).toHaveCount(2);
    await expect(task).toHaveClass(/\bis-highlight-source\b/);
    await expect(byId(source.id)).toHaveClass(/\bis-highlighted\b/);
    await expect(page.locator("path.is-highlighted")).toHaveCount(1);
    await expect(branches.nth(1)).toHaveClass(/\bis-highlighted\b/);
    await byId(source.id).locator(".flow-card-id").hover();
    await expect(page.locator(".flow-edge-task.is-highlighted")).toHaveCount(3);
    await expect(byId(left.id)).toHaveClass(/\bis-highlighted\b/);
    await expect(byId(join.id)).not.toHaveClass(/\bis-highlighted\b/);
    expect(detailRequests).toEqual([]);
    await title.click();
    await expect(page.locator("#editor-header-title")).toHaveText("Prepare");
    await expect(page.locator("#ticket-tasks")).toContainText("Review inputs");
    await page.keyboard.press("Escape");
    await expect(title).toBeFocused();
    await task.click();
    await expect(page.locator("#editor-dialog")).toBeVisible();
    await expect(page.locator("#editor-header-title")).toHaveText("Prepare");
    await page.keyboard.press("Escape");
    await expect(task).toBeFocused();
    await expect(page.locator("#flow-board")).toBeVisible();
    const expandedWidth = await page.locator(".flow-graph").evaluate(el => el.getBoundingClientRect().width);
    await toggle.click();
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".flow-task")).toHaveCount(0);
    await expect(branches).toHaveCount(0);
    expect(await page.locator(".flow-graph").evaluate(el => el.getBoundingClientRect().width)).toBeLessThan(expandedWidth);
    await toggle.click();
    await expect(tasksFor(source.id).locator(".flow-task")).toHaveCount(3);
    await page.reload();
    await expect(filter).toBeChecked();
    await expect(byId(premise.id)).toHaveCount(0);
    await expect(byId(excluded.id)).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".flow-task")).toHaveCount(0);
    expect(await (await page.request.get(boardApi + "/export")).json()).toEqual(saved);
    await page.locator('[data-view-mode="kanban"]').click();
    await expect(page.locator("#lane-board")).toContainText("Deferred review");
  } finally {
    await close();
  }
});

test("Flow hover and keyboard focus emphasize only the card's incident edges", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Connections", laneNames: ["Todo"] });
    const doneLane = await createCompletionLane(page.request, baseUrl, board.id);
    const make = (title: string, fields: Record<string, unknown> = {}) =>
      createTicket(page.request, baseUrl, board.id, { title, laneId: lanes[0].id, ...fields });
    const parent = await make("Parent");
    const before = await make("Before", { laneId: doneLane.id, parentTicketId: parent.id });
    const middle = await make("Middle", { parentTicketId: parent.id, blockerIds: [before.id] });
    const after = await make("After", { parentTicketId: parent.id, blockerIds: [middle.id] });
    const indirect = await make("Indirect dependency", { blockerIds: [after.id] });
    await page.goto(`${baseUrl}/boards/${board.id}/flow`);

    const byId = (id: number) => page.locator(`[data-flow-ticket="${id}"]`);
    const highlightedCards = page.locator(".flow-card.is-highlighted");
    const highlightedPaths = page.locator(".flow-wires path.is-highlighted");
    const edge = (from: number, to: number) =>
      page.locator(`[data-flow-from="${from}"][data-flow-to="${to}"]`);
    const title = byId(middle.id).getByRole("button");
    const filter = page.getByRole("checkbox", { name: "Show unfinished only" });
    await expect(edge(middle.id, parent.id)).toHaveCount(1);
    await byId(middle.id).locator(".flow-card-id").hover();
    await expect(byId(middle.id)).toHaveClass(/\bis-highlight-source\b/);
    await expect(highlightedCards).toHaveCount(4);
    for (const id of [before.id, after.id, parent.id]) await expect(byId(id)).toHaveClass(/\bis-highlighted\b/);
    await expect(byId(indirect.id)).not.toHaveClass(/\bis-highlighted\b/);
    await expect(highlightedPaths).toHaveCount(3);
    for (const path of [edge(before.id, middle.id), edge(middle.id, after.id), edge(middle.id, parent.id)]) {
      await expect(path).toHaveClass(/\bis-highlighted\b/);
      await expect(path).toHaveCSS("marker-end", /flow-highlight-arrow/);
    }
    await expect(edge(before.id, parent.id)).not.toHaveClass(/\bis-highlighted\b/);
    await expect(edge(before.id, parent.id)).toHaveCSS("opacity", "0.25");
    await page.locator(".flow-summary").hover();
    await expect(highlightedCards).toHaveCount(0);
    await expect(highlightedPaths).toHaveCount(0);
    await expect(edge(before.id, parent.id)).toHaveCSS("opacity", "1");

    await title.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(title).toBeFocused();
    await expect(highlightedPaths).toHaveCount(3);
    const originalPath = await edge(middle.id, parent.id).elementHandle();
    await page.setViewportSize({ width: 1100, height: 780 });
    await page.waitForFunction(path => !path?.isConnected, originalPath);
    await originalPath?.dispose();
    await expect(highlightedPaths).toHaveCount(3);
    const editor = page.locator("#editor-dialog");
    for (const key of ["Enter", "Space"]) {
      await page.keyboard.press(key);
      await expect(editor).toBeVisible();
      await expect(page.locator("#editor-header-title")).toHaveText("Middle");
      await page.keyboard.press("Escape");
      await expect(editor).not.toBeVisible();
      await expect(title).toBeFocused();
    }

    await filter.check();
    await expect(byId(before.id)).toHaveCount(0);
    await expect(highlightedPaths).toHaveCount(0);
    await byId(parent.id).locator(".flow-card-id").hover();
    await expect(highlightedCards).toHaveCount(3);
    await expect(highlightedPaths).toHaveCount(2);
    await expect(edge(middle.id, after.id)).not.toHaveClass(/\bis-highlighted\b/);
    await expect(byId(indirect.id)).not.toHaveClass(/\bis-highlighted\b/);
    await page.locator('[data-view-mode="kanban"]').click();
    await page.locator('[data-view-mode="flow"]').click();
    await expect(byId(parent.id)).toBeAttached();
    await expect(highlightedCards).toHaveCount(0);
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
    await page.route(url => url.pathname === `/api/boards/${board.id}/events`, async route => {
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

test("Flow bounds Task reads and retries only the visible group after a board change", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let releaseOldBoard!: () => void;
  const oldBoardGate = new Promise<void>(resolve => { releaseOldBoard = resolve; });
  try {
    const first = await createBoard(page.request, baseUrl, { name: "Old board", laneNames: ["Todo"] });
    const next = await createBoard(page.request, baseUrl, { name: "New board", laneNames: ["Todo", "Backlog"] });
    const tasksUrl = (id: number) => `${baseUrl}/api/tickets/${id}/tasks`;
    const makeTask = async (id: number, text: string) => {
      const response = await page.request.post(tasksUrl(id), { data: { bodyMarkdown: text } });
      expect(response.status()).toBe(201);
      return response.json();
    };
    const oldIds = new Set<number>();
    for (let i = 0; i < 6; i++) {
      const ticket = await createTicket(page.request, baseUrl, first.board.id, { laneId: first.lanes[0].id, title: `Old ${i}` });
      oldIds.add(ticket.id);
      await makeTask(ticket.id, `Old Task ${i}`);
    }
    const boardUrl = `${baseUrl}/api/boards/${next.board.id}`;
    const excludedLane = next.lanes[1].id;
    const included = await createTicket(page.request, baseUrl, next.board.id, { laneId: next.lanes[0].id, title: "Included" });
    const excluded = await createTicket(page.request, baseUrl, next.board.id, { laneId: excludedLane, title: "Excluded" });
    await makeTask(excluded.id, "Hidden contents");
    const item = await makeTask(included.id, "Initial body");
    const exclusion = await page.request.get(boardUrl + "/progress-excluded-lanes");
    expect((await page.request.put(boardUrl + "/progress-excluded-lanes", {
      headers: { "If-Match": exclusion.headers().etag }, data: { laneIds: [excludedLane] },
    })).status()).toBe(200);
    const requests: number[] = [];
    let firstRead = true;
    await page.route(/\/api\/tickets\/\d+\/tasks$/, async route => {
      const id = Number(new URL(route.request().url()).pathname.split("/")[3]);
      requests.push(id);
      if (oldIds.has(id)) {
        await oldBoardGate;
        await route.continue().catch(() => { /* The old view aborts its reads. */ });
      } else if (id === included.id && firstRead) {
        firstRead = false;
        await route.fulfill({ status: 503, json: { error: "Unavailable" } });
      } else await route.continue();
    });
    await page.goto(`${baseUrl}/boards/${first.board.id}/flow`);
    await expect(page.locator("[data-flow-toggle-tasks]")).toHaveCount(6);
    expect(requests).toEqual([]);
    for (const id of oldIds) await page.locator(`#flow-toggle-tasks-${id}`).click();
    await expect.poll(() => requests.filter(id => oldIds.has(id)).length).toBe(4);
    // Remove queued owners first, then close the stacks whose GETs are still pending.
    for (const id of [...oldIds].reverse()) await page.locator(`#flow-toggle-tasks-${id}`).click();
    await expect(page.locator(".flow-task-stack")).toHaveCount(0);
    await page.locator(`.board-button[data-board-id="${next.board.id}"]`).click();
    await page.locator('[data-view-mode="flow"]').click();
    await page.locator(`#flow-toggle-tasks-${included.id}`).click();
    const graph = page.locator(".flow-graph");
    const retry = page.getByRole("button", { name: `Retry Tasks for #${included.id}` });
    await expect(retry).toBeVisible();
    releaseOldBoard();
    await retry.click();
    const newTask = graph.locator(".flow-task");
    await expect(newTask).toHaveCount(1);
    await expect(newTask).toContainText("Initial body");
    expect(requests.filter(id => oldIds.has(id))).toHaveLength(4);
    expect(requests).not.toContain(excluded.id);
    expect(requests.filter(id => id === included.id)).toHaveLength(2);

    expect((await page.request.patch(`${tasksUrl(included.id)}/${item.number}`, {
      data: { expectedRevision: item.revision, bodyMarkdown: "Edited body without a count change" },
    })).status()).toBe(200);
    await expect(newTask).toContainText("Edited body without a count change");
  } finally {
    releaseOldBoard();
    await close();
  }
});
