import { expect, test, type Page } from "@playwright/test";
import { createBoard, createTicket, startTestApp, updateTicket } from "./helpers.js";

const search = (page: Page) => page.locator("#search-input");
const selected = (page: Page) => page.locator(".list-selection-count").first();
const checkbox = (page: Page, id: number) => page.locator(`.list-row [data-list-ticket-id="${id}"]`);
const listRow = (page: Page, id: number) => page.locator(`[data-list-row-ticket-id="${id}"]`);

test("List remembers multiple Groups and No Group without narrowing other views", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Planning", laneNames: ["Ready"] });
    const path = baseUrl + "/api/boards/" + board.id;
    for (const name of ["Alpha", "No Group"]) {
      const group = await (await page.request.post(path + "/groups", { data: { name } })).json();
      await createTicket(page.request, baseUrl, board.id, { title: name + " task", laneId: lanes[0].id, groupId: group.id });
    }
    const other = await createTicket(page.request, baseUrl, board.id, { title: "Unassigned", laneId: lanes[0].id });
    await page.goto(baseUrl + "/boards/" + board.id + "/list");
    await checkbox(page, other.id).check();
    const rows = page.locator("[data-list-row-ticket-id]");
    const picker = page.locator("#group-filter-button");
    const choice = (name: string) => page.locator("#group-filter-options").getByRole("checkbox", { name, exact: true });
    await picker.click();
    await choice("Alpha").check();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Alpha task");
    await choice("No Group").check();
    await expect(rows).toHaveCount(2);
    await expect(checkbox(page, other.id)).not.toBeChecked();
    await page.reload();
    await expect(rows).toHaveCount(2);
    await picker.click();
    await page.locator("#group-filter-options").getByRole("checkbox", { name: /^No Group \(#\d+\)$/ }).check();
    await expect(rows).toHaveCount(3);
    await choice("No Group").uncheck();
    await expect(listRow(page, other.id)).toHaveCount(0);
    await search(page).fill("Unassigned");
    await expect(rows).toHaveCount(0);
    await search(page).clear();
    await expect(rows).toHaveCount(2);
    await page.locator('[data-view-mode="group"]').click();
    await expect(picker).toBeHidden();
    await page.locator('[data-select-group="ungrouped"]').click();
    await expect(page.locator('[data-group-ticket="' + other.id + '"]')).toBeVisible();
    await page.locator('[data-view-mode="list"]').click();
    await expect(rows).toHaveCount(2);
    await page.locator("#reset-filters-button").click();
    await expect(rows).toHaveCount(3);
  } finally { await close(); }
});

test("List selection cannot revive after view navigation or browser history", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Selection lifecycle", laneNames: ["Waiting"] });
    const first = await createTicket(page.request, baseUrl, board.id, { title: "Initially selected", laneId: lanes[0].id });
    const other = await createTicket(page.request, baseUrl, board.id, { title: "Other work", laneId: lanes[0].id });
    const writes: string[] = [];
    page.on("request", request => {
      if (request.url().includes("/api/") && !["GET", "HEAD"].includes(request.method())) writes.push(request.url());
    });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    await checkbox(page, first.id).check();
    await page.locator('[data-view-mode="group"]').click();
    await search(page).fill("Other work");
    await expect(page.locator(".group-ticket-row")).toHaveCount(1);
    await page.locator("#reset-filters-button").click();
    await page.locator('[data-view-mode="list"]').click();
    await expect(checkbox(page, first.id)).not.toBeChecked();
    await checkbox(page, first.id).check();
    await page.goBack();
    await expect(page.locator("#group-board")).toBeVisible();
    await search(page).fill("Other work");
    await expect(page.locator(".group-ticket-row")).toHaveCount(1);
    await page.locator("#reset-filters-button").click();
    await page.goForward();
    await expect(checkbox(page, first.id)).not.toBeChecked();
    await checkbox(page, first.id).check();
    await checkbox(page, other.id).check();
    await search(page).fill("Other work");
    await expect(selected(page)).toHaveText("1 selected");
    await page.locator("#reset-filters-button").click();
    await expect(checkbox(page, first.id)).not.toBeChecked();
    await expect(checkbox(page, other.id)).toBeChecked();
    await page.locator('[data-view-mode="kanban"]').click();
    await page.locator('[data-view-mode="list"]').click();
    await expect(checkbox(page, other.id)).not.toBeChecked();
    expect(writes).toEqual([]);
  } finally { await close(); }
});

test("List select all writes exactly the server matches, including offscreen rows", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const matchedIds = [2, 4, ...Array.from({ length: 130 }, (_, index) => index + 6)];
    const imported = await page.request.post(`${baseUrl}/api/boards/import`, { data: {
      formatVersion: 2, board: { name: "Filtered families" },
      lanes: [{ id: 1, name: "Waiting", position: 0, isCompletionLane: false }],
      groups: [],
      tags: [],
      tickets: Array.from({ length: 135 }, (_, index) => {
        const id = index + 1;
        return {
          id, title: `Ticket ${id}`, laneId: 1, priority: 2, position: id, groupId: null,
          isResolved: false, isArchived: id === 1,
          parentTicketId: id === 2 || id === 3 ? 1 : id === 5 ? 4 : null,
          bodyMarkdown: matchedIds.includes(id) ? "body keyword" : "Other", tags: [], comments: [], blockerIds: [],
        };
      }),
    } });
    expect(imported.status(), await imported.text()).toBe(201);
    const { board } = await imported.json();
    const listUrl = `${baseUrl}/boards/${board.id}/list`;
    await page.goto(listUrl);
    await search(page).fill("body keyword");
    await expect(page.locator(".list-result-count")).toHaveText("132 of 134 tickets match");
    await expect(listRow(page, 1)).toHaveCount(0);
    await expect(listRow(page, 2)).not.toHaveAttribute("data-reference-parent");
    await expect(listRow(page, 3)).toHaveCount(0);
    await expect(listRow(page, 4)).toContainText("1 hidden child ticket");
    await expect(listRow(page, 135)).toHaveCount(0);

    await listRow(page, 4).locator("[data-select-family-ticket-id]").click();
    await expect(selected(page)).toHaveText("1 selected");
    await expect(checkbox(page, 4)).toBeChecked();
    await page.locator("#list-select-all").click();
    await expect(selected(page)).toHaveText("132 selected");
    const archive = page.waitForResponse(response =>
      response.url() === `${baseUrl}/api/boards/${board.id}/tickets/bulk-archive` && response.request().method() === "POST");
    await page.locator('[data-bulk-archive="true"]').first().click();
    const saved = await archive;
    expect(saved.status()).toBe(200);
    expect(saved.request().postDataJSON().ticketIds.slice().sort((a: number, b: number) => a - b)).toEqual(matchedIds);
    await expect(page.locator("#list-board")).toContainText("No matching tickets");
    await page.reload();
    await expect(search(page)).toHaveValue("body keyword");
    await expect(page.locator("#list-board")).toContainText("No matching tickets");
    const exported = await (await page.request.get(`${baseUrl}/api/boards/${board.id}/export`)).json();
    expect(exported.tickets.filter((ticket: { isArchived: boolean }) => ticket.isArchived)
      .map((ticket: { id: number }) => ticket.id).sort((a: number, b: number) => a - b)).toEqual([1, ...matchedIds]);
  } finally { await close(); }
});

test("List confirmation rejects a selection pruned by another client's update", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Concurrent list", laneNames: ["Waiting", "Started"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { title: "Keep visible", laneId: lanes[0].id });
    const unmatched = await createTicket(page.request, baseUrl, board.id, { title: "Separate work", laneId: lanes[0].id });
    const browserWrites: string[] = [];
    page.on("request", request => {
      if (!["GET", "HEAD"].includes(request.method()) && request.url().includes("/api/")) browserWrites.push(request.url());
    });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    await expect(listRow(page, unmatched.id)).toBeVisible();
    await search(page).fill("visible");
    await expect(listRow(page, unmatched.id)).toHaveCount(0);
    await checkbox(page, ticket.id).check();
    await page.locator("[data-bulk-move-board]").first().click();
    await expect(page.locator("#ux-dialog")).toBeVisible();
    await updateTicket(page.request, baseUrl, ticket.id, { title: "Filtered externally" });
    await expect(listRow(page, ticket.id)).toHaveCount(0);
    await expect(page.locator("#toast")).toContainText("1 selected ticket");
    await page.locator("#ux-submit-button").click();
    await expect(page.locator("#toast")).toHaveText("Selection or filters changed. Select the tickets again.");
    expect(browserWrites).toEqual([]);
    await page.locator("#search-clear-button").click();
    await expect(checkbox(page, ticket.id)).not.toBeChecked();
    const stored = await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json();
    expect(stored).toMatchObject({ laneId: lanes[0].id, title: "Filtered externally", isArchived: false });
  } finally { await close(); }
});

test("a delayed List archive response leaves selection on the next board intact", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let release = () => {};
  const pending = new Promise<void>(resolve => { release = resolve; });
  try {
    const source = await createBoard(page.request, baseUrl, { name: "Source", laneNames: ["Waiting"] });
    const target = await createBoard(page.request, baseUrl, { name: "Target", laneNames: ["Waiting"] });
    const original = await createTicket(page.request, baseUrl, source.board.id, { title: "Archive original", laneId: source.lanes[0].id });
    const next = await createTicket(page.request, baseUrl, target.board.id, { title: "Keep selection", laneId: target.lanes[0].id });
    const path = `/api/boards/${source.board.id}/tickets/bulk-archive`;
    await page.route(`**${path}`, async route => {
      const response = await route.fetch();
      await pending;
      await route.fulfill({ response });
    });
    await page.goto(`${baseUrl}/boards/${target.board.id}/list`);
    await expect(checkbox(page, next.id)).toBeVisible();
    await page.goto(`${baseUrl}/boards/${source.board.id}/list`);
    await checkbox(page, original.id).check();
    await page.locator('[data-bulk-archive="true"]').first().click();
    await expect.poll(async () => (await (await page.request.get(`${baseUrl}/api/tickets/${original.id}`)).json()).isArchived).toBe(true);
    await page.locator(`#board-list [data-board-id="${target.board.id}"]`).click();
    await checkbox(page, next.id).check();
    const response = page.waitForResponse(resp => resp.url().endsWith(path) && resp.request().method() === "POST");
    release();
    expect((await response).status()).toBe(200);
    await expect(page).toHaveURL(`${baseUrl}/boards/${target.board.id}/list`);
    await expect(checkbox(page, next.id)).toBeChecked();
    await expect(selected(page)).toHaveText("1 selected");
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${next.id}`)).json()).toMatchObject({ isArchived: false });
  } finally { release(); await close(); }
});

test("legacy open-only migrates once per board and an explicit boolean takes precedence", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const cases = [
      { legacy: "true", current: undefined, expected: true },
      { legacy: "false", current: undefined, expected: false },
      { legacy: undefined, current: undefined, expected: false },
      { legacy: "true", current: false, expected: false },
      { legacy: "false", current: true, expected: true },
    ];
    const boards = [];
    for (const [index, item] of cases.entries()) {
      const { board, lanes } = await createBoard(page.request, baseUrl, { name: `Migration ${index}`, laneNames: ["Todo"] });
      await createTicket(page.request, baseUrl, board.id, { title: "Open", laneId: lanes[0].id });
      boards.push({ ...item, id: board.id as number });
    }
    await page.goto(`${baseUrl}/boards/${boards[0].id}/list`);
    await expect(page.locator(".list-row")).toHaveCount(1);
    await page.evaluate(items => {
      const boards = Object.fromEntries(items.map(({ id, legacy, current }) => {
        const key = `kanbalone:group-open-only:${id}`;
        if (legacy === undefined) localStorage.removeItem(key);
        else localStorage.setItem(key, legacy);
        return [id, { viewMode: "list", filters: { openOnly: current } }];
      }));
      localStorage.setItem("kanbalone:ui-preferences", JSON.stringify({ version: 1, activeBoardId: items[0].id, boards }));
    }, boards);
    for (const { id, expected } of boards) {
      await page.goto(`${baseUrl}/boards/${id}/list`);
      await expect(page.locator(".list-row")).toHaveCount(1);
      await expect(page.locator("#open-only-filter")).toHaveAttribute("aria-pressed", String(expected));
      const saved = await page.evaluate(boardId =>
        JSON.parse(localStorage.getItem("kanbalone:ui-preferences")!).boards[String(boardId)].filters.openOnly, id);
      expect(saved).toBe(expected);
    }

    const original = boards[0].id;
    await page.goto(`${baseUrl}/boards/${original}/group`);
    await expect(page.locator("#open-only-filter")).toHaveAttribute("aria-pressed", "true");
    await page.locator("#reset-filters-button").click();
    await page.reload();
    await expect(page.locator("#open-only-filter")).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate(id => localStorage.getItem(`kanbalone:group-open-only:${id}`), original)).toBe("true");
  } finally { await close(); }
});

test("Group writes keep a search that hides the newly created or added ticket", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Filtered group", laneNames: ["Todo"] });
    const response = await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Release" } });
    expect(response.status()).toBe(201);
    const group = await response.json();
    const matching = await createTicket(page.request, baseUrl, board.id, { title: "Selected package", laneId: lanes[0].id, groupId: group.id });
    const unassigned = await createTicket(page.request, baseUrl, board.id, { title: "Added outside search", laneId: lanes[0].id });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await search(page).fill("Selected package");
    await expect(page.locator(".group-result-count")).toHaveText("1 matching · 1 searchable");

    await page.getByRole("button", { name: "Create ticket", exact: true }).click();
    await page.locator("#ticket-title").fill("Created outside search");
    const created = page.waitForResponse(resp =>
      resp.url().endsWith(`/api/boards/${board.id}/tickets`) && resp.request().method() === "POST");
    await page.locator("#save-ticket-button").click();
    const saved = await (await created).json();
    expect(saved.groupId).toBe(group.id);
    await expect(page.locator("#toast")).toContainText("Ticket created. It is hidden by the current filters.");
    await expect(page.locator("#toast a")).toHaveAttribute("href", `/tickets/${saved.id}`);
    await expect(page.locator(`[data-group-ticket="${saved.id}"]`)).toHaveCount(0);

    await page.getByRole("button", { name: "Add existing tickets", exact: true }).click();
    await page.locator("#group-ticket-search").fill("Added outside search");
    await page.locator(`[data-group-pick="${unassigned.id}"]`).click();
    await page.getByRole("button", { name: "Add ticket", exact: true }).click();
    await expect(page.locator("#toast")).toHaveText("Tickets added. Some are hidden by the current filters.");
    await expect(page.locator(".group-result-count")).toHaveText("1 matching · 3 searchable");
    await expect(page.locator("[data-group-ticket]")).toHaveAttribute("data-group-ticket", String(matching.id));
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${unassigned.id}`)).json()).toMatchObject({ groupId: group.id });
    await page.reload();
    await expect(search(page)).toHaveValue("Selected package");
    await expect(page.locator(".group-result-count")).toHaveText("1 matching · 3 searchable");
  } finally { await close(); }
});
