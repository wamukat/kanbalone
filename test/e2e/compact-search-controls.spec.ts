import { expect, test } from "@playwright/test";
import { createBoard, createTag, createTicket, selectBoardFilter, startTestApp } from "./helpers.js";

test("List explains bulk selection and offers a single search recovery without other filters", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Planning", laneNames: ["Todo"] });
    const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Launch" } })).json();
    await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Book a room", groupId: group.id });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    const list = page.getByRole("button", { name: "List", exact: true });
    const tip = page.getByRole("tooltip").filter({ hasText: "Select multiple tickets" });
    await list.hover();
    await expect(tip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tip).toBeHidden();
    await page.mouse.move(0, 0);
    await page.locator('[data-view-mode="kanban"]').focus();
    await page.keyboard.press("Tab");
    await expect(list).toBeFocused();
    await expect(tip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(tip).toBeHidden();
    for (const view of ["list", "group"]) {
      if (view === "group") await page.locator('[data-view-mode="group"]').click();
      const host = page.locator(`#${view}-board`);
      const search = page.locator("#search-input");
      await expect(host.getByText("Book a room", { exact: true })).toBeVisible();
      await search.fill("No match");
      const actions = host.locator(".empty-state, .group-empty").getByRole("button");
      await expect(actions).toHaveCount(1);
      await expect(actions).toHaveAccessibleName("Clear search");
      await actions.click();
      await expect(search).toBeFocused();
      await expect(host.getByText("Book a room", { exact: true })).toBeVisible();
    }
  } finally { await close(); }
});

test("priority selections keep the desktop toolbar stable and empty-result recovery preserves other conditions", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { baseUrl, close } = await startTestApp(page);
  let releaseFailure = () => {};
  try {
    const laneName = "Operations verification and follow-up work";
    const tagName = "Design review and release documentation";
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Search controls", laneNames: [laneName, "Review"] });
    const tag = await createTag(page.request, baseUrl, board.id, { name: tagName });
    const groupResponse = await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Shipping" } });
    expect(groupResponse.status()).toBe(201);
    const group = await groupResponse.json();
    const otherResponse = await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Follow-up" } });
    expect(otherResponse.status()).toBe(201);
    const other = await otherResponse.json();
    for (const [groupId, priority, laneId] of [
      [group.id, 3, lanes[0].id],
      [group.id, 4, lanes[0].id],
      [other.id, 3, lanes[1].id],
    ]) {
      await createTicket(page.request, baseUrl, board.id, { title: `Shipping task ${priority}`, laneId, priority, groupId, tagIds: [tag.id] });
    }
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    const search = page.locator("#search-input");
    const priority = page.locator("#priority-filter-button");
    const panel = page.locator("#priority-filter-options");
    const list = page.locator("#list-board");
    const groupBoard = page.locator("#group-board");
    const geometry = () => page.evaluate(() => {
      const controls = [".toolbar-search", "#lane-filter-button", "#priority-filter-button", "#tag-filter-button",
        "#open-only-filter", "#include-archived-filter", "#reset-filters-button"];
      return {
        controls: controls.map(selector => document.querySelector(selector)!.getBoundingClientRect().toJSON()),
        listTop: document.querySelector("#list-board")!.getBoundingClientRect().top,
      };
    });
    await expect(list.locator(".list-row")).toHaveCount(3);
    await page.evaluate(() => document.fonts.ready);
    const initial = await geometry();
    expect(new Set(initial.controls.map(rect => rect.top)).size).toBe(1);
    await priority.press("Enter");
    await expect(panel.getByRole("checkbox", { name: "Low" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("checkbox", { name: "High" })).toBeFocused();
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await expect(panel.getByRole("checkbox", { name: "Urgent" })).toBeChecked();
    await expect(priority).toHaveAccessibleName("Priority: High, Urgent");
    expect(await geometry()).toEqual(initial);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(priority).toBeFocused();
    await selectBoardFilter(page, "lane", laneName);
    await selectBoardFilter(page, "tag", tagName);
    await expect(page.locator("#lane-filter-button")).toHaveAccessibleName(`Lane: ${laneName}`);
    await expect(page.locator("#tag-filter-button")).toHaveAccessibleName(`Tag: ${tagName}`);
    await expect(list.locator(".list-row")).toHaveCount(2);
    expect(await geometry()).toEqual(initial);

    await search.fill("Nothing will match");
    await expect(list.locator(".empty-state")).toContainText("Nothing will match");
    await expect(list.locator(".list-actions .ticket-filter-scope")).toHaveText("Search scope: entire board");
    await list.getByRole("button", { name: "Clear search term only" }).click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(priority).toHaveAccessibleName("Priority: High, Urgent");
    await expect(list.locator(".list-row")).toHaveCount(2);

    await page.locator('[data-view-mode="group"]').click();
    await expect(groupBoard.locator(".group-ticket-toolbar .ticket-filter-scope")).toHaveText("Search scope: selected Group");
    await expect(groupBoard.locator(".ticket-filter-scope")).toHaveAttribute("title", "Search scope: Shipping");
    await search.fill("Nothing will match");
    await expect(groupBoard.locator(".group-empty")).toContainText("Nothing will match");
    await groupBoard.getByRole("button", { name: "Clear search term only" }).click();
    await expect(search).toBeFocused();
    await expect(groupBoard.locator(".group-ticket-row")).toHaveCount(2);
    await groupBoard.locator(`[data-select-group="${other.id}"]`).click();
    await expect(groupBoard.locator(".ticket-filter-scope")).toHaveAttribute("title", "Search scope: Follow-up");
    await expect(groupBoard.locator(".group-empty")).toContainText("No matching tickets");
    await expect(groupBoard.getByRole("button", { name: "Clear search term only" })).toHaveCount(0);
    await groupBoard.getByRole("button", { name: "Clear search and filters" }).click();
    await expect(groupBoard.locator(".group-ticket-row")).toHaveCount(1);
    await expect(groupBoard.locator(".ticket-filter-scope")).toHaveAttribute("title", "Search scope: Follow-up");
    await expect(page.locator("#reset-filters-button")).toBeHidden();

    const status = groupBoard.locator("[data-group-load-status]");
    const loadError = groupBoard.locator("[data-group-load-error]");
    const counts = groupBoard.locator(".group-result-count:not([data-group-load-status])");
    const progress = groupBoard.locator(".group-ticket-count");
    await expect(progress).toHaveText("Progress: 0/1 complete");
    const failureRequested = new Promise<void>(resolve => { releaseFailure = resolve; });
    await page.route(`**/api/boards/${board.id}/tickets?**`, route => {
      const params = new URL(route.request().url()).searchParams;
      return params.get("groupId") === String(other.id) && params.get("q") === "Unavailable result"
        ? failureRequested.then(() => route.fulfill({ status: 503, json: { error: "Injected Group read failure" } }))
        : route.continue();
    });
    await search.fill("Unavailable result");
    await expect(status).toHaveText("Loading tickets... · Showing previous results");
    await expect(counts).toHaveCount(0);
    await expect(groupBoard.locator(".group-ticket-row")).toHaveCount(1);
    releaseFailure();
    await expect(status).toHaveText("Could not load tickets · Showing previous results");
    await expect(loadError).toContainText("Injected Group read failure");
    await expect(counts).toHaveCount(0);
    await expect(progress).toHaveText("Progress: 0/1 complete");
    await search.fill("Shipping");
    await expect(loadError).toHaveCount(0);
    await expect(status).toHaveCount(0);
    await expect(counts).toHaveText("1 matching · 1 searchable");
    await expect(groupBoard.locator(".group-ticket-row")).toHaveCount(1);

    await search.fill("Nothing will match");
    await expect(groupBoard.locator(".group-empty")).toContainText("No matching tickets");
    await expect(counts).toHaveText("0 matching · 1 searchable");
    await search.fill("Unavailable result");
    await expect(status).toHaveText("Could not load tickets");
    await expect(counts).toHaveCount(0);
    await expect(groupBoard.locator(".group-empty")).toHaveCount(0);
    await expect(groupBoard.getByRole("button", { name: "Clear search term only" })).toHaveCount(0);
  } finally {
    releaseFailure();
    await close();
  }
});

test("Tab highlights the search clear button and Enter restores the list and input focus", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Search", laneNames: ["Todo"] });
    await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Visible again" });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    const search = page.locator("#search-input");
    const clear = page.locator("#search-clear-button");
    const field = page.locator(".toolbar-search");
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator(".list-row")).toContainText("Visible again");
      const bounds = await field.boundingBox();
      await search.fill("No matches");
      await expect(page.locator(".list-row")).toHaveCount(0);
      await search.press("Tab");
      await expect(clear).toBeFocused();
      await expect(clear).toHaveCSS("outline-style", "solid");
      await expect(clear).toHaveCSS("outline-width", "1px");
      await expect(clear).toHaveCSS("width", "24px");
      await expect(clear).toHaveCSS("height", "24px");
      expect(await field.boundingBox()).toEqual(bounds);
      await page.keyboard.press("Enter");
      await expect(clear).toBeHidden();
      await expect(search).toHaveValue("");
      await expect(search).toBeFocused();
      await expect(page.locator(".list-row")).toContainText("Visible again");
    }
  } finally {
    await close();
  }
});

test("a query on a board with no unarchived tickets keeps the creation action and archive access", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Empty search", laneNames: ["Work"] });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    const list = page.locator("#list-board");
    const search = page.locator("#search-input");
    await expect(list.locator(".empty-state")).toContainText("No tickets yet");
    await search.fill("Historic ticket");
    await expect(list.locator(".empty-state")).toContainText("No tickets to show");
    await expect(list.getByRole("button", { name: "Create ticket" })).toBeVisible();
    await expect(list.getByRole("button", { name: "Clear search term only" })).toHaveCount(0);

    await createTicket(page.request, baseUrl, board.id, { title: "Historic ticket", laneId: lanes[0].id, isArchived: true });
    await page.reload();
    await expect(search).toHaveValue("Historic ticket");
    await expect(list.locator(".empty-state")).toContainText("Use Include archived tickets to find archived tickets.");
    await page.locator("#include-archived-filter").click();
    await expect(list.locator(".list-row.archived")).toContainText("Historic ticket");
  } finally {
    await close();
  }
});
