import { expect, test, type Page } from "@playwright/test";
import { createBoard, createTicket, startTestApp, updateTicket, showCurrentTicket } from "./helpers.js";
import { KanbanDb } from "../../src/db.js";

async function seed(page: Page, baseUrl: string, openCount = 140) {
  const boundaryChildId = openCount + 65;
  const tickets = Array.from({ length: openCount + 120 }, (_, index) => {
    const id = index + 1, done = id > openCount;
    return { id, laneId: done ? 2 : 1, position: id,
      title: id === 1 ? "Boundary parent" : id === boundaryChildId ? "Boundary child" : `Ticket ${String(id).padStart(3, "0")}`,
      bodyMarkdown: "Synthetic paging test", priority: id % 7 === 0 ? 4 : 2,
      isResolved: done, isArchived: false, parentTicketId: id === boundaryChildId ? 1 : null,
      groupId: 1, tags: [], comments: [], blockerIds: [] };
  });
  const response = await page.request.post(`${baseUrl}/api/boards/import`, { data: {
    formatVersion: 2, board: { name: "Paging GUI" },
    lanes: [{ id: 1, name: "todo", position: 0, isCompletionLane: false }, { id: 2, name: "done", position: 1, isCompletionLane: true }],
    groups: [{ id: 1, name: "Delivery", descriptionMarkdown: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }], tags: [], tickets,
  } });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}
function ticketCollection(url: string) {
  return /^\/api\/boards\/\d+\/(?:tickets|group-tickets|list-ticket-references)$/.test(new URL(url).pathname);
}
const lane = (page: Page, id: number) => page.locator(`.ticket-list[data-lane-id="${id}"]`);

for (const locale of ["en", "ja"]) {
  test(`all GUI collections use bounded pages and preserve cross-page hierarchy (${locale})`, async ({ page }) => {
    test.setTimeout(60_000);
    const { baseUrl, close } = await startTestApp(page);
    try {
      await page.addInitScript(lang => localStorage.setItem("kanbalone:language", lang), locale);
      const fixture = await seed(page, baseUrl), boardId = fixture.board.id;
      const requested: string[] = [];
      page.on("request", req => { if (ticketCollection(req.url())) requested.push(req.url()); });
      await page.goto(`${baseUrl}/boards/${boardId}/list`);
      await expect(page.locator(".list-row").first()).toBeVisible();
      await page.locator("#search-input").fill("Boundary");
      await expect(page.locator(".list-row")).toHaveCount(2);
      await expect(page.locator(".list-row")).toContainText(["Boundary parent", "Boundary child"]);
      await page.locator('[data-view-mode="group"]').click();
      await expect(page.locator("[data-group-ticket]")).toHaveCount(2);
      await expect(page.locator('.group-ticket-family').filter({ hasText: "Boundary parent" }).locator('.group-ticket-child')).toContainText("Boundary child");
      const groupRequests = requested.map(url => new URL(url)).filter(url => url.pathname.endsWith("/group-tickets"));
      const memberRequests = groupRequests.filter(url => url.searchParams.has("groupId"));
      expect(memberRequests.map(url => url.searchParams.get("limit"))).toEqual(["200", "800"]);
      expect(memberRequests[1]!.searchParams.has("cursor")).toBe(true);
      await page.locator("#search-clear-button").click();
      await expect(page.locator("[data-group-ticket]")).toHaveCount(260);
      for (const url of requested) {
        const parsed = new URL(url);
        const limit = Number(parsed.searchParams.get("limit"));
        expect(limit, url).toBeGreaterThan(0);
        expect(limit, url).toBeLessThanOrEqual(parsed.pathname.endsWith("/tickets") ? 200 : 800);
      }
      const persisted = (await (await page.request.get(`${baseUrl}/api/boards/${boardId}/tickets?archived=all`)).json()).tickets;
      expect(persisted).toHaveLength(260);
      expect(persisted.find((t: { id: number }) => t.id === 205).parentTicketId).toBe(1);
    } finally { await close(); }
  });
}

test("completion pages preserve expansion and scroll on updates, and priority filters before limit", async ({ page }) => {
  test.setTimeout(60_000);
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    const fixture = await seed(page, baseUrl), boardId = fixture.board.id, doneId = fixture.lanes.find((l: { isCompletionLane: boolean }) => l.isCompletionLane).id;
    const events = page.waitForResponse(r => new URL(r.url()).pathname.endsWith(`/boards/${boardId}/events`));
    await page.goto(`${baseUrl}/boards/${boardId}`); await events;
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(5);
    await page.locator(".completion-show-more").click();
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(55);
    await lane(page, doneId).evaluate(el => { el.scrollTop = 350; });
    const scroll = await lane(page, doneId).evaluate(el => el.scrollTop);
    await updateTicket(page.request, baseUrl, 141, { title: "Renamed completion" });
    await expect(lane(page, doneId).locator('[data-ticket-id="141"]')).toContainText("Renamed completion");
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(55);
    await expect.poll(() => lane(page, doneId).evaluate(el => el.scrollTop)).toBe(scroll);
    const moved = await page.request.patch(`${baseUrl}/api/tickets/140/transition`, { data: { laneName: "done" } });
    expect(moved.ok()).toBe(true);
    await expect(lane(page, doneId).locator(".ticket-card").first()).toHaveAttribute("data-ticket-id", "140");
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(55);
    await expect.poll(() => lane(page, doneId).evaluate(el => el.scrollTop)).toBe(scroll);
    await expect(lane(page, doneId).locator('[data-ticket-id="140"]')).not.toHaveAttribute("data-external-ticket-update", /.+/);
    await page.locator('#priority-filter-button').first().click();
    await page.locator('#priority-filter-options input[value="4"]').click();
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(5);
    const ids = await lane(page, doneId).locator(".ticket-card").evaluateAll(cards => cards.map(c => Number((c as HTMLElement).dataset.ticketId)));
    expect(ids.every(id => id % 7 === 0)).toBe(true);
    const stored = await (await page.request.get(`${baseUrl}/api/tickets/140`)).json();
    expect(stored.laneId).toBe(doneId); expect(stored.isResolved).toBe(true);
  } finally { await close(); }
});

test("failed completion append keeps visible rows and permits retry", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const fixture = await seed(page, baseUrl), doneId = fixture.lanes.find((l: { isCompletionLane: boolean }) => l.isCompletionLane).id;
    await page.goto(`${baseUrl}/boards/${fixture.board.id}`);
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(5);
    let failed = false;
    await page.route("**/api/boards/*/tickets?**", async route => {
      const q = new URL(route.request().url()).searchParams;
      if (!failed && q.has("cursor") && q.get("order") === "completed_desc") {
        failed = true; await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Injected append failure" }) });
      } else await route.continue();
    });
    await page.locator(".completion-show-more").click();
    await expect.poll(() => failed).toBe(true);
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(5);
    await expect(page.locator(".completion-show-more")).toBeEnabled();
    await page.locator(".completion-show-more").click();
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(55);
  } finally { await close(); }
});

test("completion continues when the count shrinks and skips a repeated ticket", async ({ page }) => {
  test.setTimeout(60_000);
  const { baseUrl, dbFile, close } = await startTestApp(page);
  try {
    const fixture = await seed(page, baseUrl);
    const doneId = fixture.lanes.find((l: { isCompletionLane: boolean }) => l.isCompletionLane).id;
    const cards = lane(page, doneId).locator(".ticket-card");
    const more = page.locator(".completion-show-more");
    const cursorResponse = () => page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === `/api/boards/${fixture.board.id}/tickets` &&
        url.searchParams.get("order") === "completed_desc" && url.searchParams.has("cursor");
    });
    await page.goto(`${baseUrl}/boards/${fixture.board.id}`);
    await expect(cards).toHaveCount(5);
    await more.click();
    await expect(cards).toHaveCount(55);
    const [repeat, ...removed] = await cards.evaluateAll(rows => rows.map(row => Number((row as HTMLElement).dataset.ticketId)));
    // Change the saved fixture directly so SSE does not refresh the reader.
    const db = new KanbanDb(dbFile);
    try {
      db.sqlite.transaction(() => {
        db.sqlite.prepare("UPDATE tickets SET resolved_at = '1900-01-01T00:00:00.000Z' WHERE id = ?").run(repeat);
        const deleteRow = db.sqlite.prepare("DELETE FROM tickets WHERE id = ?");
        for (const id of removed) deleteRow.run(id);
      })();
    } finally { db.close(); }

    const pending = cursorResponse();
    await more.click();
    const middle = await pending;
    expect(middle.status()).toBe(200);
    const middlePage = await middle.json();
    expect(middlePage.page.total).toBe(66);
    expect(middlePage.page.nextCursor).toBeTruthy();
    await expect(cards).toHaveCount(105);
    await expect(page.locator(`.lane[data-lane-id="${doneId}"] .lane-count`)).toHaveText("66");
    await expect(more).toBeVisible();

    const finalPending = cursorResponse();
    await more.click();
    const last = await finalPending;
    expect(last.status()).toBe(200);
    const lastPage = await last.json();
    expect(lastPage.tickets.some((ticket: { id: number }) => ticket.id === repeat)).toBe(true);
    expect(lastPage.page.nextCursor).toBe(null);
    await expect(cards).toHaveCount(120);
    await expect(lane(page, doneId).locator(`.ticket-card[data-ticket-id="${repeat}"]`)).toHaveCount(1);
    await expect(more).toBeHidden();
  } finally { await close(); }
});

test("collection restarts once on stale cursor without losing or duplicating Group tickets", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const fixture = await seed(page, baseUrl);
    let conflicts = 0;
    await page.route(url => url.pathname === `/api/boards/${fixture.board.id}/group-tickets`, async route => {
      const q = new URL(route.request().url()).searchParams;
      if (q.has("cursor") && conflicts === 0) {
        conflicts++; await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "ticket list changed; restart pagination" }) });
      } else await route.continue();
    });
    await page.goto(`${baseUrl}/boards/${fixture.board.id}/group`);
    await expect(page.locator("[data-group-ticket]")).toHaveCount(260);
    expect(conflicts).toBe(1);
    const ids = await page.locator("[data-group-ticket]").evaluateAll(rows => rows.map(r => (r as HTMLElement).dataset.groupTicket));
    expect(new Set(ids).size).toBe(260);
  } finally { await close(); }
});

test("legacy completion criteria do not restrict paged Kanban or List collections", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const fixture = await seed(page, baseUrl, 210), boardId = fixture.board.id;
    const [todo, done] = fixture.lanes;
    await page.addInitScript(id => {
      localStorage.setItem("kanbalone:ui-preferences", JSON.stringify({
        version: 1, activeBoardId: id, boards: { [id]: { filters: { status: ["open"] } } },
      }));
    }, boardId);
    const requests: URL[] = [];
    page.on("request", req => { if (ticketCollection(req.url())) requests.push(new URL(req.url())); });
    await page.goto(`${baseUrl}/boards/${boardId}`);
    await expect(lane(page, done.id).locator(".ticket-card")).toHaveCount(5);
    await expect(lane(page, todo.id)).toHaveAttribute("data-kanban-window", "210");
    await expect(lane(page, todo.id).locator(".ticket-card").first()).toContainText("Boundary parent");
    await page.locator(".completion-show-more").click();
    await expect(lane(page, done.id).locator(".ticket-card")).toHaveCount(55);
    await page.locator("#search-input").fill("Boundary");
    await expect(page.locator(".ticket-card")).toHaveCount(2);
    await expect(lane(page, done.id).locator(".ticket-card")).toContainText("Boundary child");
    await page.locator("#search-clear-button").click();
    await expect(lane(page, done.id).locator(".ticket-card")).toHaveCount(5);

    await page.locator('[data-view-mode="list"]').click();
    await expect(page.locator(".list-row").first()).toContainText("Ticket 007");
    await page.locator(".list-viewport").evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(page.locator(".list-row").last()).toContainText("Ticket 330");
    expect(requests.some(url => url.searchParams.get("order") === "completed_desc" && url.searchParams.has("cursor"))).toBe(true);
    expect(requests.some(url => url.pathname.endsWith("/tickets")
      && !url.searchParams.has("lane_id") && url.searchParams.has("cursor"))).toBe(true);
    for (const url of requests) {
      expect(url.searchParams.has("resolved"), url.href).toBe(false);
      const limit = Number(url.searchParams.get("limit"));
      expect(limit, url.href).toBeGreaterThan(0);
      expect(limit, url.href).toBeLessThanOrEqual(url.pathname.endsWith("/tickets") ? 200 : 800);
    }
  } finally { await close(); }
});

test("priority-filtered List preserves the label and link of a blocker outside the filter", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const fixture = await seed(page, baseUrl);
    await updateTicket(page.request, baseUrl, 2, { priority: 3, blockerIds: [240] });
    await updateTicket(page.request, baseUrl, 240, { priority: 1 });
    await page.goto(`${baseUrl}/boards/${fixture.board.id}/list`);
    await expect(page.locator(".list-row").first()).toBeVisible();
    await page.locator('#priority-filter-button').first().click();
    const referenceRequests: URL[] = [];
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.pathname === `/api/boards/${fixture.board.id}/list-ticket-references`) referenceRequests.push(url);
    });
    await page.locator('#priority-filter-options input[value="3"]').click();
    await expect(page.locator(".list-row")).toHaveCount(1);
    await expect(page.locator(".list-row")).toContainText("Ticket 002");
    expect(referenceRequests.map(url => url.searchParams.get("limit"))).toEqual(["200", "800"]);
    expect(referenceRequests[1]!.searchParams.has("cursor")).toBe(true);
    await expect(page.locator('.list-row [data-open-ticket-id="240"]')).toHaveText("#240");
    await expect(page.locator('.list-row [data-open-ticket-id="240"]')).toHaveAttribute("title", "Ticket 240 (Resolved)");
    await page.keyboard.press("Escape");
    await expect(page.locator("#priority-filter-options")).toBeHidden();
    await expect(page.locator("#priority-filter-button")).toBeFocused();
    await page.locator('.list-row [data-open-ticket-id="240"]').click();
    await expect(page.locator("#editor-header-title")).toHaveText("Ticket 240");
    await page.keyboard.press("Escape");
    await expect(page.locator(".list-row")).toHaveCount(1);
    await expect(page.locator(".list-row")).toContainText("Ticket 002");
  } finally { await close(); }
});

test("saving a List ticket comment keeps its archived blocker label with lightweight references", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Comment references", laneNames: ["Todo"] });
    const laneId = lanes[0].id;
    const blocker = await createTicket(page.request, baseUrl, board.id, { laneId, title: "Archived blocker" });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId, title: "Blocked ticket" });
    await updateTicket(page.request, baseUrl, ticket.id, { blockerIds: [blocker.id] });
    await updateTicket(page.request, baseUrl, blocker.id, { isArchived: true });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    await page.locator(`.list-ticket-link[data-open-ticket-id="${ticket.id}"]`).click();
    const blockerLink = page.locator(`.list-relation-ticket-link[data-open-ticket-id="${blocker.id}"]`);
    await expect(blockerLink).toHaveAttribute("title", "Archived blocker (Open, Archived)");
    await showCurrentTicket(page);
    await page.locator("#comment-compose-toggle").click();
    await page.locator("#comment-body").fill("Comment refresh check");

    const projectionReads: URL[] = [];
    const boardPath = `/api/boards/${board.id}`;
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.pathname === `${boardPath}/list-ticket-references` ||
          (url.pathname.startsWith(`${boardPath}/`) && url.searchParams.get("archived") === "all")) {
        projectionReads.push(url);
      }
    });
    await page.locator("#save-comment-button").click();
    await expect(page.locator("#comment-save-state")).toHaveText("Comment saved");
    await expect(page.locator("#ticket-comments")).toContainText("Comment refresh check");
    await expect(blockerLink).toHaveAttribute("title", "Archived blocker (Open, Archived)");
    expect(projectionReads.map(url => [url.pathname, url.searchParams.get("archived")]))
      .toEqual([[`${boardPath}/list-ticket-references`, null]]);
    const persisted = await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json();
    expect(persisted.comments.map((comment: { bodyMarkdown: string }) => comment.bodyMarkdown)).toContain("Comment refresh check");
    expect(persisted.blockerIds).toEqual([blocker.id]);
  } finally { await close(); }
});

test("stale completion continuation recovers without collapsing expanded rows or moving the viewport", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const fixture = await seed(page, baseUrl), doneId = fixture.lanes.find((l: { isCompletionLane: boolean }) => l.isCompletionLane).id;
    await page.goto(`${baseUrl}/boards/${fixture.board.id}`);
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(5);
    await page.locator(".completion-show-more").click();
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(55);
    let conflicts = 0;
    await page.route("**/api/boards/*/tickets?**", async route => {
      const q = new URL(route.request().url()).searchParams;
      if (q.has("cursor") && q.get("order") === "completed_desc" && conflicts === 0) {
        conflicts++; await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "ticket list changed; restart pagination" }) });
      } else await route.continue();
    });
    // Keyboard focus scrolls the existing bottom action into view; preserving this position
    // matters when a failed cursor causes a complete reload behind the same action.
    await page.locator(".completion-show-more").focus();
    const scroll = await lane(page, doneId).evaluate(el => el.scrollTop);
    await page.keyboard.press("Enter");
    await expect(lane(page, doneId).locator(".ticket-card")).toHaveCount(105);
    expect(conflicts).toBe(1);
    await expect.poll(() => lane(page, doneId).evaluate(el => el.scrollTop)).toBe(scroll);
    const ids = await lane(page, doneId).locator(".ticket-card").evaluateAll(rows => rows.map(r => (r as HTMLElement).dataset.ticketId));
    expect(new Set(ids).size).toBe(105);
  } finally { await close(); }
});
