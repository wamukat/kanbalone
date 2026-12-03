import { expect, test, type Page } from "@playwright/test";
import { createBoard, createCompletionLane, createTicket, startTestApp, updateTicket } from "./helpers.js";

const cue = "[data-external-ticket-update]";
const card = (page: Page, id: number) => page.locator(`.ticket-card[data-ticket-id="${id}"]`);
const row = (page: Page, id: number) => page.locator(`[data-list-row-ticket-id="${id}"]`);
const rail = (page: Page, id: number) => page.locator(`.lane-collapsed-button[data-lane-id="${id}"]`);

async function openBoard(page: Page, url: string, id: number, view = "") {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const stream = page.waitForResponse(response => new URL(response.url()).pathname === `/api/boards/${id}/events` && response.ok());
  await page.goto(`${url}/boards/${id}${view}`);
  await stream;
}

async function editFromDocument(tab: Page, id: number, title: string) {
  return tab.evaluate(async ({ id, title }) => {
    const moduleUrl = "/app-api.js";
    const { api, apiMutationOrigin } = await import(moduleUrl);
    await api(`/api/tickets/${id}`, { method: "PATCH", body: JSON.stringify({ title }) });
    return apiMutationOrigin as string;
  }, { id, title });
}

async function holdNextBoardRead(page: Page, baseUrl: string, boardId: number) {
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const paused = new Promise<void>(resolve => { release = resolve; });
  await page.route(`${baseUrl}/api/boards/${boardId}`, async route => {
    try {
      const response = await route.fetch();
      entered();
      await paused;
      await route.fulfill({ response });
    } catch (error) {
      if (!route.request().failure()) throw error;
    }
  }, { times: 1 });
  return { started, release };
}

for (const view of ["kanban", "list", "group"] as const) {
  test(`external changes extend one visible ${view} cue without flashing unrelated tickets`, async ({ page }) => {
    const { baseUrl, close } = await startTestApp(page);
    try {
      if (view === "group") await page.emulateMedia({ reducedMotion: "reduce" });
      const { board, lanes: [lane] } = await createBoard(page.request, baseUrl, { name: "Visible updates", laneNames: ["Todo"] });
      const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lane.id, title: "Target ticket" });
      const neighbor = await createTicket(page.request, baseUrl, board.id, { laneId: lane.id, title: "Other ticket" });
      const inView = (id: number) => view === "kanban" ? card(page, id)
        : view === "list" ? row(page, id) : page.locator(`[data-group-row-id="${id}"]`);
      const target = inView(ticket.id);
      await openBoard(page, baseUrl, board.id, view === "kanban" ? "" : `/${view}`);
      await expect(target).toContainText("Target ticket");
      await expect(inView(neighbor.id)).toContainText("Other ticket");
      const targetBox = await target.boundingBox();
      const neighborBox = await inView(neighbor.id).boundingBox();
      await expect(page.locator(cue)).toHaveCount(0);
      await page.evaluate(() => {
        document.body.dataset.cueEntrances = "0";
        document.addEventListener("animationstart", event => {
          if (event.animationName === "external-ticket-update-in") {
            document.body.dataset.cueEntrances = String(Number(document.body.dataset.cueEntrances) + 1);
          }
        });
      });

      for (const number of [1, 2, 3]) {
        await updateTicket(page.request, baseUrl, ticket.id, { title: `Target ticket ${number}` });
        await expect(target).toContainText(`Target ticket ${number}`);
        await expect(target).toHaveAttribute("data-external-ticket-update", "active");
        await expect(target.locator(".external-ticket-update-label")).toHaveText("Updated");
        await expect(target.locator(".external-ticket-update-layer")).toHaveCSS("position", "absolute");
        expect(await target.boundingBox()).toEqual(targetBox);
        expect(await inView(neighbor.id).boundingBox()).toEqual(neighborBox);
        await expect(inView(neighbor.id)).not.toHaveAttribute("data-external-ticket-update", /.+/);
        // The first cue would have expired by the check below if later edits did not extend it.
        if (number < 3) await page.waitForTimeout(650);
      }
      await page.waitForTimeout(1900);
      await expect(target).toHaveAttribute("data-external-ticket-update", /^(active|fading)$/);
      await expect(page.locator("body")).toHaveAttribute("data-cue-entrances", view === "group" ? "0" : "1");
      await expect(page.locator(cue)).toHaveCount(0);
      await expect(target.locator(".external-ticket-update-label")).toHaveCount(0);
      await page.reload();
      await expect(target).toContainText("Target ticket 3");
      await expect(page.locator(cue)).toHaveCount(0);
    } finally { await close(); }
  });
}

test("a folded lane signals two moved tickets once and hands the remaining time to both cards", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes: [source, destination] } = await createBoard(page.request, baseUrl, {
      name: "Folded updates", laneNames: ["Source", "Destination"],
    });
    const target = await createTicket(page.request, baseUrl, board.id, { laneId: source.id, title: "Moving ticket" });
    const second = await createTicket(page.request, baseUrl, board.id, { laneId: source.id, title: "Second moving ticket" });
    const existing = await createTicket(page.request, baseUrl, board.id, { laneId: destination.id, title: "Existing ticket" });
    await openBoard(page, baseUrl, board.id);
    const toggle = page.locator(`.lane[data-lane-id="${destination.id}"] [data-lane-toggle]`);
    await toggle.click();
    await expect(rail(page, destination.id)).toContainText("1");
    await page.evaluate(() => {
      document.body.dataset.cueEntranceTargets = "[]";
      document.addEventListener("animationstart", event => {
        if (event.animationName !== "external-ticket-update-in") return;
        const node = (event.target as Element).closest<HTMLElement>("[data-external-ticket-update]");
        const entered = JSON.parse(document.body.dataset.cueEntranceTargets!);
        document.body.dataset.cueEntranceTargets = JSON.stringify([...entered, node?.dataset.ticketId ?? "strip"]);
      });
    });
    const moved = await page.request.post(`${baseUrl}/api/boards/${board.id}/tickets/bulk-move`, {
      data: { boardId: board.id, laneId: destination.id, ticketIds: [target.id, second.id] },
    });
    expect(moved.ok()).toBe(true);
    expect((await moved.json()).tickets.map((ticket: { laneId: number }) => ticket.laneId))
      .toEqual([destination.id, destination.id]);
    await expect(card(page, target.id)).toHaveCount(0);
    await expect(card(page, second.id)).toHaveCount(0);
    await expect(rail(page, destination.id)).toHaveAttribute("data-external-ticket-update", "active");
    await expect(rail(page, destination.id)).toHaveAttribute("aria-expanded", "false");
    await expect(rail(page, destination.id).locator(".lane-count")).toHaveText("3");
    await expect(page.locator(cue)).toHaveCount(1);
    await expect(page.locator("body")).toHaveAttribute("data-cue-entrance-targets", '["strip"]');
    await page.waitForTimeout(1350);
    await rail(page, destination.id).press("Enter");
    await expect(toggle).toBeFocused();
    await expect(card(page, target.id)).toHaveAttribute("data-external-ticket-update", "active");
    await expect(card(page, second.id)).toHaveAttribute("data-external-ticket-update", "active");
    await expect(card(page, existing.id)).not.toHaveAttribute("data-external-ticket-update", /.+/);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(page.locator("body")).toHaveAttribute("data-cue-entrance-targets", '["strip"]');
    // Expiry falls before a fresh three seconds from expansion.
    await expect(page.locator(cue)).toHaveCount(0, { timeout: 2400 });
    await page.reload();
    const destinationLane = page.locator(`.lane[data-lane-id="${destination.id}"]`);
    for (const ticket of [target, second]) await expect(destinationLane.locator(card(page, ticket.id))).toBeVisible();
    await expect(page.locator(cue)).toHaveCount(0);
  } finally { await close(); }
});

test("an older completion ticket lights a visible folded strip only while it matches", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes: [todo] } = await createBoard(page.request, baseUrl, { name: "Older completion", laneNames: ["Todo"] });
    const ordinary = await createTicket(page.request, baseUrl, board.id, { laneId: todo.id, title: "Included ordinary" });
    const lane = await createCompletionLane(page.request, baseUrl, board.id);
    const oldest = await createTicket(page.request, baseUrl, board.id, { laneId: lane.id, title: "Included oldest" });
    for (let i = 0; i < 5; i++) {
      await createTicket(page.request, baseUrl, board.id, { laneId: lane.id, title: `Included recent ${i}` });
    }
    await openBoard(page, baseUrl, board.id);
    await expect(card(page, oldest.id)).toHaveCount(0);
    await page.locator(`.lane[data-lane-id="${lane.id}"] [data-lane-toggle]`).click();
    await page.locator("#search-input").fill("Included");
    await expect(rail(page, lane.id).locator(".lane-count")).toHaveText("6");
    await updateTicket(page.request, baseUrl, oldest.id, { priority: 4 });
    await expect(rail(page, lane.id)).toHaveAttribute("data-external-ticket-update", "active");
    await page.waitForTimeout(1000);
    await updateTicket(page.request, baseUrl, ordinary.id, { title: "Included ordinary refreshed" });
    await expect(card(page, ordinary.id)).toContainText("Included ordinary refreshed");
    await expect(card(page, ordinary.id)).toHaveAttribute("data-external-ticket-update", "active");
    await expect(rail(page, lane.id)).toHaveAttribute("data-external-ticket-update", "active");
    await expect(rail(page, lane.id).locator(".lane-count")).toHaveText("6");
    await expect(rail(page, lane.id)).not.toHaveAttribute("data-external-ticket-update", /.+/, { timeout: 2600 });
    await updateTicket(page.request, baseUrl, oldest.id, { priority: 3 });
    await expect(rail(page, lane.id)).toHaveAttribute("data-external-ticket-update", "active");
    await updateTicket(page.request, baseUrl, oldest.id, { title: "Excluded oldest" });
    await expect(rail(page, lane.id).locator(".lane-count")).toHaveText("5");
    await expect(rail(page, lane.id)).not.toHaveAttribute("data-external-ticket-update", /.+/);
    await expect(page.locator("#search-input")).toHaveValue("Included");
  } finally { await close(); }
});

test("an unresolved older completion lookup follows the latest render and ignores the superseded response", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const first = { entered: () => {}, release: () => {}, finished: () => {}, cursor: "" };
  const second = { entered: () => {}, release: () => {}, finished: () => {}, cursor: "" };
  const holds = [first, second].map(request => ({
    entered: new Promise<void>(resolve => { request.entered = resolve; }),
    paused: new Promise<void>(resolve => { request.release = resolve; }),
    finished: new Promise<void>(resolve => { request.finished = resolve; }),
  }));
  try {
    const { board, lanes: [todo] } = await createBoard(page.request, baseUrl, { name: "Superseded completion", laneNames: ["Todo"] });
    const ordinary = await createTicket(page.request, baseUrl, board.id, { laneId: todo.id, title: "Ordinary" });
    const lane = await createCompletionLane(page.request, baseUrl, board.id);
    const oldest = await createTicket(page.request, baseUrl, board.id, { laneId: lane.id, title: "Oldest" });
    for (let i = 0; i < 5; i++) {
      await createTicket(page.request, baseUrl, board.id, { laneId: lane.id, title: `Recent ${i}` });
    }
    await openBoard(page, baseUrl, board.id);
    await expect(card(page, oldest.id)).toHaveCount(0);
    await page.locator(`.lane[data-lane-id="${lane.id}"] [data-lane-toggle]`).click();
    const folded = rail(page, lane.id);
    await expect(folded.locator(".lane-count")).toHaveText("6");
    await page.route(url => url.pathname === `/api/boards/${board.id}/tickets`
      && url.searchParams.get("lane_id") === String(lane.id) && url.searchParams.has("cursor"), async route => {
      // Keep interception installed while either gated response is pending.
      if (second.cursor) return route.continue();
      const request = first.cursor ? second : first;
      request.cursor = new URL(route.request().url()).searchParams.get("cursor")!;
      const hold = request === first ? holds[0] : holds[1];
      const response = await route.fetch();
      request.entered();
      try {
        await hold.paused;
        await route.fulfill({ response });
      } catch (error) {
        const superseded = request === first && (route.request().failure()
          || (error instanceof Error && error.message.includes("Route is already handled!")));
        if (!superseded) throw error;
      } finally { request.finished(); }
    });
    await updateTicket(page.request, baseUrl, oldest.id, { priority: 4 });
    await holds[0].entered;
    await expect(folded).not.toHaveAttribute("data-external-ticket-update", /.+/);
    await updateTicket(page.request, baseUrl, ordinary.id, { title: "Newer unrelated board data" });
    await expect(card(page, ordinary.id)).toHaveAttribute("data-external-ticket-update", "active");
    await holds[1].entered;
    expect(first.cursor).not.toBe(second.cursor);
    first.release();
    await holds[0].finished;
    await expect(folded).not.toHaveAttribute("data-external-ticket-update", /.+/);
    second.release();
    await expect(folded).toHaveAttribute("data-external-ticket-update", "active");
    await expect(folded.locator(".lane-count")).toHaveText("6");
    const stored = await (await page.request.get(`${baseUrl}/api/tickets/${oldest.id}`)).json();
    expect(stored.priority).toBe(4);
  } finally {
    first.release();
    second.release();
    await close();
  }
});

test("a tab suppresses its own origin and defers another tab's update while viewing a ticket", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const other = await page.context().newPage();
  try {
    const { board, lanes: [lane] } = await createBoard(page.request, baseUrl, { name: "Browser origins", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lane.id, title: "Original" });
    const neighbor = await createTicket(page.request, baseUrl, board.id, { laneId: lane.id, title: "Neighbor" });
    await openBoard(page, baseUrl, board.id, "/list");
    await openBoard(other, baseUrl, board.id, "/list");
    await expect(row(page, ticket.id)).toContainText("Original");
    await other.bringToFront();
    const ownOrigin = await editFromDocument(page, ticket.id, "Edited in the other document");
    await expect(row(other, ticket.id)).toHaveAttribute("data-external-ticket-update", "active");

    await page.bringToFront();
    expect(await editFromDocument(page, ticket.id, "Edited here")).toBe(ownOrigin);
    await expect(row(page, ticket.id)).toContainText("Edited here");
    await expect(page.locator(cue)).toHaveCount(0);
    await row(page, ticket.id).locator(".list-ticket-link").click();
    await expect(page.locator("#editor-dialog")).toBeVisible();
    const otherOrigin = await editFromDocument(other, neighbor.id, "Edited by the other tab");
    expect(otherOrigin).not.toBe(ownOrigin);
    expect(ownOrigin).toMatch(/^[0-9a-f-]{36}$/);
    expect(otherOrigin).toMatch(/^[0-9a-f-]{36}$/);
    await expect(row(page, neighbor.id)).toContainText("Neighbor");
    await expect(page.locator(cue)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).toBeHidden();
    await expect(row(page, neighbor.id)).toContainText("Edited by the other tab");
    await expect(row(page, neighbor.id)).toHaveAttribute("data-external-ticket-update", "active");
    await expect(row(page, ticket.id)).not.toHaveAttribute("data-external-ticket-update", /.+/);
  } finally {
    await other.close();
    await close();
  }
});

test("a card drop preserves an external update when its explicit refresh supersedes the SSE read", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes: [source, destination] } = await createBoard(page.request, baseUrl, {
      name: "Drop during an external update", laneNames: ["Source", "Destination"],
    });
    const target = await createTicket(page.request, baseUrl, board.id, { laneId: source.id, title: "External target" });
    const local = await createTicket(page.request, baseUrl, board.id, { laneId: source.id, title: "Local move" });
    await openBoard(page, baseUrl, board.id);
    await expect(card(page, local.id)).toBeVisible();
    const held = await holdNextBoardRead(page, baseUrl, board.id);
    try {
      await updateTicket(page.request, baseUrl, target.id, { title: "External title saved" });
      await held.started;
      const newList = page.locator(`.ticket-list[data-lane-id="${destination.id}"]`);
      const saved = page.waitForResponse(response =>
        response.url().endsWith(`/api/tickets/${local.id}/position`) && response.request().method() === "PATCH" && response.ok());
      await card(page, local.id).dragTo(newList);
      await saved;
      await expect(card(page, target.id)).toContainText("External title saved");
      await expect(card(page, target.id)).toHaveAttribute("data-external-ticket-update", "active");
      await expect(newList.locator(card(page, local.id))).toBeVisible();
      await expect(card(page, local.id)).not.toHaveAttribute("data-external-ticket-update", /.+/);
    } finally { held.release(); }
    const stored = async (id: number) => (await page.request.get(`${baseUrl}/api/tickets/${id}`)).json();
    expect((await stored(target.id)).title).toBe("External title saved");
    expect((await stored(local.id)).laneId).toBe(destination.id);
  } finally { await close(); }
});

test("queued refreshes keep distinct external IDs and discard old-board highlights after navigation", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes: [lane] } = await createBoard(page.request, baseUrl, { name: "Queued updates", laneNames: ["Todo"] });
    const next = await createBoard(page.request, baseUrl, { name: "New board", laneNames: ["Next lane"] });
    const visibleNext = await createTicket(page.request, baseUrl, next.board.id, { laneId: next.lanes[0].id, title: "New board ticket" });
    const insert = (title: string) => createTicket(page.request, baseUrl, board.id, { laneId: lane.id, title });
    const first = await insert("First");
    const own = await insert("Own");
    const second = await insert("Second");
    await openBoard(page, baseUrl, board.id, "/list");
    await row(page, own.id).getByRole("checkbox").check();
    const search = page.locator("#search-input");
    await search.focus();

    const held = await holdNextBoardRead(page, baseUrl, board.id);
    try {
      await updateTicket(page.request, baseUrl, first.id, { title: "External first" });
      await held.started;
      await editFromDocument(page, own.id, "Own edit in queue");
      await updateTicket(page.request, baseUrl, second.id, { title: "External second" });
      await expect(page.locator(cue)).toHaveCount(0);
    } finally { held.release(); }
    await expect(row(page, first.id)).toHaveAttribute("data-external-ticket-update", "active");
    await expect(row(page, second.id)).toHaveAttribute("data-external-ticket-update", "active");
    await expect(row(page, own.id)).toContainText("Own edit in queue");
    await expect(row(page, own.id)).not.toHaveAttribute("data-external-ticket-update", /.+/);
    await expect(row(page, own.id).getByRole("checkbox")).toBeChecked();
    await expect(search).toBeFocused();

    const stale = await holdNextBoardRead(page, baseUrl, board.id);
    try {
      await updateTicket(page.request, baseUrl, first.id, { title: "Saved on the old board" });
      await stale.started;
      await page.locator(`#board-list [data-board-id="${next.board.id}"]`).click();
      await expect(card(page, visibleNext.id)).toContainText("New board ticket");
      await expect(page.locator(cue)).toHaveCount(0);
    } finally { stale.release(); }
    await page.locator(`#board-list [data-board-id="${board.id}"]`).click();
    await expect(row(page, first.id)).toContainText("Saved on the old board");
    await expect(page.locator(cue)).toHaveCount(0);
  } finally { await close(); }
});

test("List leaves virtual positions intact and skips overscan and reference rows", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const imported = await page.request.post(`${baseUrl}/api/boards/import`, { data: {
      formatVersion: 2, board: { name: "Virtual update visibility" },
      lanes: [{ id: 1, name: "Todo", position: 0, isCompletionLane: false }],
      groups: [], tags: [],
      tickets: Array.from({ length: 120 }, (_, index) => ({
        id: index + 1, title: index === 1 ? "Only child" : `Ticket ${index + 1}`,
        laneId: 1, position: index, priority: 2, groupId: null, parentTicketId: index === 1 ? 1 : null,
        isResolved: false, isArchived: false, bodyMarkdown: "", tags: [], comments: [], blockerIds: [],
      })),
    } });
    expect(imported.status()).toBe(201);
    const { board } = await imported.json();
    await openBoard(page, baseUrl, board.id, "/list");
    await expect(row(page, 1)).toBeVisible();
    const viewport = page.locator(".list-viewport");
    const overscan = await viewport.evaluate(element => {
      const bottom = element.getBoundingClientRect().bottom;
      const candidate = [...element.querySelectorAll<HTMLElement>("[data-list-row-ticket-id]")]
        .find(item => item.getBoundingClientRect().top > bottom + 10);
      return Number(candidate?.dataset.listRowTicketId);
    });
    expect(Number.isSafeInteger(overscan)).toBe(true);
    await updateTicket(page.request, baseUrl, overscan, { title: "Updated offscreen" });
    await expect(row(page, overscan)).toContainText("Updated offscreen");
    await expect(page.locator(cue)).toHaveCount(0);
    expect(await viewport.evaluate(element => element.scrollTop)).toBe(0);

    const box = await row(page, 1).boundingBox();
    await updateTicket(page.request, baseUrl, 1, { title: "Updated visible" });
    await expect(row(page, 1)).toHaveAttribute("data-external-ticket-update", "active");
    await expect(row(page, 1)).toHaveCSS("position", "absolute");
    expect(await row(page, 1).boundingBox()).toEqual(box);
    await page.locator("#search-input").fill("Only child");
    await expect(row(page, 1)).toHaveAttribute("data-reference-parent", "true");
    await updateTicket(page.request, baseUrl, 1, { title: "Updated context" });
    await expect(row(page, 1)).toContainText("Updated context");
    await expect(page.locator(cue)).toHaveCount(0);
  } finally { await close(); }
});
