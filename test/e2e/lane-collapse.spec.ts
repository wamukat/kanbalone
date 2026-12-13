import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createBoard, createCompletionLane, createTicket, startTestApp } from "./helpers.js";

const lane = (page: Page, id: number) => page.locator(`.lane[data-lane-id="${id}"]`);
const toggle = (page: Page, id: number) => lane(page, id).locator("[data-lane-toggle]");
const card = (page: Page, id: number) => page.locator(`.ticket-card[data-ticket-id="${id}"]`);
const boardButton = (page: Page, id: number) => page.locator(`#board-list [data-board-id="${id}"]`);
const boardPath = (base: string, id: number) => `${base}/boards/${id}`;
const positionPath = (id: number) => `/api/tickets/${id}/position`;

async function readTicket(request: APIRequestContext, base: string, id: number) {
  const response = await request.get(`${base}/api/tickets/${id}`);
  expect(response.ok()).toBe(true);
  return response.json();
}

async function storedLaneIds(request: APIRequestContext, base: string, boardId: number, laneId: number) {
  const response = await request.get(`${base}/api/boards/${boardId}/tickets?lane_id=${laneId}&archived=all`);
  expect(response.ok()).toBe(true);
  const payload = await response.json();
  return payload.tickets.sort((left: { position: number }, right: { position: number }) => left.position - right.position)
    .map((ticket: { id: number }) => ticket.id);
}

async function dragToLane(page: Page, ticketId: number, laneId: number, target = toggle(page, laneId)) {
  const movingCard = card(page, ticketId);
  await movingCard.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  const sourceBox = await movingCard.boundingBox();
  const targetBox = await target.boundingBox();
  if (!sourceBox || !targetBox) throw new Error("A visible card and folded lane are required");
  const x = sourceBox.x + sourceBox.width / 2;
  const y = sourceBox.y + sourceBox.height / 2;
  const endX = targetBox.x + targetBox.width / 2;
  const endY = targetBox.y + targetBox.height * 0.73;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x + 14, y, { steps: 4 });
    await page.mouse.move(endX, endY, { steps: 12 });
    await page.mouse.move(endX + 1, endY - 1);
    await expect(lane(page, laneId)).toHaveClass(/is-drag-over/);
  } finally {
    await page.mouse.up();
  }
}

test("folded lanes keep their order and browser-local settings across boards, filters and refresh", async ({ page, browser }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const alpha = await createBoard(page.request, baseUrl, { name: "Lane preferences A", laneNames: ["Backlog", "Doing"] });
    const beta = await createBoard(page.request, baseUrl, { name: "Lane preferences B", laneNames: ["Backlog", "Doing"] });
    const [aBacklog, aDoing] = alpha.lanes;
    const [bBacklog, bDoing] = beta.lanes;
    await createTicket(page.request, baseUrl, alpha.board.id, { laneId: aBacklog.id, title: "Show this result" });
    await createTicket(page.request, baseUrl, alpha.board.id, { laneId: aBacklog.id, title: "Other result" });
    const browserWrites: string[] = [];
    page.on("request", request => {
      if (!["GET", "HEAD"].includes(request.method()) && request.url().includes("/api/")) browserWrites.push(request.url());
    });

    await page.goto(boardPath(baseUrl, alpha.board.id));
    await expect(toggle(page, aBacklog.id)).toHaveAttribute("aria-expanded", "true");
    await toggle(page, aBacklog.id).press("Enter");
    await expect(toggle(page, aBacklog.id)).toHaveAttribute("aria-expanded", "false");
    await expect(toggle(page, aBacklog.id)).toBeFocused();
    await expect(lane(page, aBacklog.id).locator(".ticket-list, .ticket-card")).toHaveCount(0);
    await expect(lane(page, aBacklog.id).locator(".lane-title")).toHaveText("Backlog");
    await expect(lane(page, aBacklog.id).locator(".lane-count")).toHaveText("2");
    await expect(lane(page, aBacklog.id).locator(".lane-collapsed-caption")).toHaveCSS("text-orientation", "sideways");
    await expect.poll(async () => (await lane(page, aBacklog.id).boundingBox())?.width).toBe(48);
    expect(await page.locator("#lane-board > .lane[data-lane-id]").evaluateAll(nodes => nodes.map(node => Number(node.getAttribute("data-lane-id")))))
      .toEqual([aBacklog.id, aDoing.id]);

    const search = page.locator("#search-input");
    await search.fill("Show this");
    await expect(lane(page, aBacklog.id).locator(".lane-count")).toHaveText("1");
    await toggle(page, aBacklog.id).focus();
    await createTicket(page.request, baseUrl, alpha.board.id, { laneId: aBacklog.id, title: "Show this new result" });
    await expect(lane(page, aBacklog.id).locator(".lane-count")).toHaveText("2");
    await expect(toggle(page, aBacklog.id)).toBeFocused();
    await page.locator('[data-view-mode="list"]').click();
    await expect(page.locator("#list-board .list-row")).toHaveCount(2);
    await page.locator('[data-view-mode="kanban"]').click();
    await expect(toggle(page, aBacklog.id)).toHaveAttribute("aria-expanded", "false");

    await boardButton(page, beta.board.id).click();
    await expect(toggle(page, bBacklog.id)).toHaveAttribute("aria-expanded", "true");
    await toggle(page, bDoing.id).click();
    await expect(toggle(page, bDoing.id)).toHaveAttribute("aria-expanded", "false");
    await boardButton(page, alpha.board.id).click();
    await expect(toggle(page, aBacklog.id)).toHaveAttribute("aria-expanded", "false");
    await expect(toggle(page, aDoing.id)).toHaveAttribute("aria-expanded", "true");
    await page.reload();
    await expect(toggle(page, aBacklog.id)).toHaveAttribute("aria-expanded", "false");

    const tab = await page.context().newPage();
    try {
      await tab.goto(boardPath(baseUrl, beta.board.id));
      await expect(toggle(tab, bDoing.id)).toHaveAttribute("aria-expanded", "false");
      await expect(toggle(tab, bBacklog.id)).toHaveAttribute("aria-expanded", "true");
    } finally { await tab.close(); }
    const differentProfile = await browser.newContext();
    try {
      const tab = await differentProfile.newPage();
      await tab.goto(boardPath(baseUrl, alpha.board.id));
      await expect(toggle(tab, aBacklog.id)).toHaveAttribute("aria-expanded", "true");
    } finally { await differentProfile.close(); }

    await toggle(page, aBacklog.id).press("Space");
    await expect(toggle(page, aBacklog.id)).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(page, aBacklog.id)).toBeFocused();
    await expect(lane(page, aBacklog.id).locator(".ticket-card")).toHaveCount(2);
    expect(browserWrites).toEqual([]);
  } finally { await close(); }
});

test("lane width animates and reverses from its current size while the preference saves immediately", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Lane motion", laneNames: ["Todo", "Doing"] });
    const laneId = lanes[0].id;
    const storageKey = `kanbalone:lane-collapsed:${board.id}:${laneId}`;
    await page.goto(boardPath(baseUrl, board.id));
    await expect(toggle(page, laneId)).toHaveAttribute("aria-expanded", "true");
    const widths = await page.evaluate(({ laneId, storageKey }) => {
      const currentLane = () => document.querySelector<HTMLElement>(`.lane[data-lane-id="${laneId}"]`)!;
      const trigger = () => currentLane().querySelector<HTMLButtonElement>("[data-lane-toggle]")!;
      const width = () => currentLane().getBoundingClientRect().width;
      const expanded = width();
      trigger().click();
      const collapsedImmediately = trigger().getAttribute("aria-expanded") === "false"
        && localStorage.getItem(storageKey) === "true";
      const collapse = currentLane().getAnimations()[0];
      if (!collapse?.effect) throw new Error("Lane did not animate while collapsing");
      collapse.pause();
      collapse.currentTime = Number(collapse.effect.getTiming().duration) / 2;
      const midway = width();
      trigger().click();
      const expandedImmediately = trigger().getAttribute("aria-expanded") === "true"
        && localStorage.getItem(storageKey) === null;
      return { expanded, collapsedImmediately, midway, expandedImmediately, reversalStart: width() };
    }, { laneId, storageKey });
    expect(widths.collapsedImmediately).toBe(true);
    expect(widths.expandedImmediately).toBe(true);
    expect(widths.midway).toBeGreaterThan(48);
    expect(widths.midway).toBeLessThan(widths.expanded);
    expect(widths.reversalStart).toBeCloseTo(widths.midway, 0);
    await expect.poll(async () => (await lane(page, laneId).boundingBox())?.width).toBe(widths.expanded);
    await expect(toggle(page, laneId)).toBeFocused();

    await page.emulateMedia({ reducedMotion: "reduce" });
    const reducedMotion = await toggle(page, laneId).evaluate(button => {
      if (!(button instanceof HTMLButtonElement)) throw new Error("Lane toggle is missing");
      const id = button.closest(".lane")!.getAttribute("data-lane-id");
      button.click();
      const folded = document.querySelector(`.lane[data-lane-id="${id}"]`)!;
      return { width: folded.getBoundingClientRect().width, animations: folded.getAnimations().length };
    });
    expect(reducedMotion).toEqual({ width: 48, animations: 0 });
    await page.reload();
    await expect(toggle(page, laneId)).toHaveAttribute("aria-expanded", "false");
    expect((await lane(page, laneId).boundingBox())?.width).toBe(48);
  } finally { await close(); }
});

test("keyboard lane expansion keeps the focused control just inside the board", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, {
      name: "Keyboard lane expansion", laneNames: ["Work", "Folded", "Review", "Done", "Backlog"],
    });
    const target = lanes[4].id;
    const storageKey = (id: number) => `kanbalone:lane-collapsed:${board.id}:${id}`;
    await page.addInitScript(keys => {
      for (const key of keys) if (!sessionStorage.getItem("initialized-lane-motion")) localStorage.setItem(key, "true");
      sessionStorage.setItem("initialized-lane-motion", "true");
    }, [storageKey(lanes[1].id), storageKey(target)]);
    await page.goto(boardPath(baseUrl, board.id));
    const control = toggle(page, target);
    const viewport = page.locator("#lane-board");
    const getScroll = () => viewport.evaluate(element => [element.scrollLeft, element.scrollTop]);
    const rightGap = () => control.evaluate(button => button.closest("#lane-board")!.getBoundingClientRect().right - button.getBoundingClientRect().right);
    await expect(control).toBeInViewport({ ratio: 1 });
    const before = await getScroll();
    await control.press("Enter");
    await expect(control).toHaveAttribute("aria-expanded", "true");
    await expect(control).toBeFocused();
    await expect.poll(() => lane(page, target).evaluate(element => element.getAnimations().length)).toBe(0);
    await expect.poll(rightGap).toBeGreaterThanOrEqual(0);
    expect(await rightGap()).toBeLessThan(5);
    const after = await getScroll();
    expect(after[0]).toBeGreaterThan(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(await page.evaluate(key => localStorage.getItem(key), storageKey(target))).toBeNull();

    // Delay the final animation frame, then move focus before the lane settles.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await control.press("Enter");
    await viewport.evaluate(element => { element.scrollLeft = 0; });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(id => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const animation = animate.apply(this, args);
        if (this.matches(`.lane[data-lane-id="${id}"]`)) animation.pause();
        return animation;
      };
    }, target);
    await control.press("Enter");
    await expect(control).toBeFocused();
    const afterFocus = page.locator("#search-input");
    await afterFocus.evaluate(field => (field as HTMLInputElement).focus({ preventScroll: true }));
    const manual = await getScroll();
    await lane(page, target).evaluate(element => element.getAnimations()[0].finish());
    await expect.poll(() => lane(page, target).evaluate(element => element.getAnimations().length)).toBe(0);
    await expect(afterFocus).toBeFocused();
    expect(await getScroll()).toEqual(manual);

    // A board event can replace both the animating lane and its focused toggle.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await control.press("Enter");
    await viewport.evaluate(element => { element.scrollLeft = 0; });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await control.press("Enter");
    await expect(control).toBeFocused();
    await expect.poll(() => lane(page, target).evaluate(element => element.getAnimations().length)).toBe(1);
    const incoming = await createTicket(page.request, baseUrl, board.id, { laneId: target, title: "Created during expansion" });
    await expect(card(page, incoming.id)).toBeAttached();
    await expect(control).toBeFocused();
    await expect.poll(rightGap).toBeGreaterThanOrEqual(0);
    expect(await rightGap()).toBeLessThan(5);
  } finally { await close(); }
});

test("native drops into folded occupied, empty and completion lanes save at the front", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Folded destinations", laneNames: ["Source", "Occupied", "Empty"] });
    const [source, occupied, empty] = lanes;
    const done = await createCompletionLane(page.request, baseUrl, board.id);
    const hidden = await createTicket(page.request, baseUrl, board.id, { laneId: occupied.id, title: "Filtered first" });
    const visible = await createTicket(page.request, baseUrl, board.id, { laneId: occupied.id, title: "Match existing" });
    const existingDone = await createTicket(page.request, baseUrl, board.id, { laneId: done.id, title: "Match already complete" });
    const moving: Array<{ id: number }> = [];
    for (const title of ["Match occupied", "Match empty", "Match complete"]) {
      moving.push(await createTicket(page.request, baseUrl, board.id, { laneId: source.id, title }));
    }
    const writes: Array<{ path: string; body: unknown }> = [];
    page.on("request", request => {
      if (request.method() === "PATCH" && new URL(request.url()).pathname.endsWith("/position")) {
        writes.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
      }
    });

    await page.goto(boardPath(baseUrl, board.id));
    await expect(card(page, visible.id)).toBeVisible();
    for (const target of [occupied, empty, done]) await toggle(page, target.id).click();
    await page.locator("#search-input").fill("Match");
    await expect(lane(page, occupied.id).locator(".lane-count")).toHaveText("1");
    await dragToLane(page, moving[0].id, occupied.id);
    await expect(lane(page, occupied.id).locator(".lane-count")).toHaveText("2");
    expect(await storedLaneIds(page.request, baseUrl, board.id, occupied.id)).toEqual([moving[0].id, hidden.id, visible.id]);

    await dragToLane(page, moving[1].id, empty.id);
    await expect(lane(page, empty.id).locator(".lane-count")).toHaveText("1");
    expect(await storedLaneIds(page.request, baseUrl, board.id, empty.id)).toEqual([moving[1].id]);
    await dragToLane(page, moving[2].id, done.id);
    await expect(lane(page, done.id).locator(".lane-count")).toHaveText("2");
    await expect(lane(page, source.id).locator(".lane-count")).toHaveText("0");
    expect(await readTicket(page.request, baseUrl, moving[2].id)).toMatchObject({ laneId: done.id, isResolved: true, position: 0 });
    expect(await storedLaneIds(page.request, baseUrl, board.id, done.id)).toEqual([moving[2].id, existingDone.id]);
    expect(writes).toEqual([occupied, empty, done].map((target, index) => ({
      path: positionPath(moving[index].id),
      body: expect.objectContaining({
        laneId: target.id, position: 0, beforeTicketId: null, afterTicketId: null,
        expectedSourceLaneId: source.id, expectedSourcePosition: 0,
      }),
    })));

    for (const target of [occupied, empty, done]) await expect(toggle(page, target.id)).toHaveAttribute("aria-expanded", "false");
    await page.reload();
    for (const target of [occupied, empty, done]) await expect(toggle(page, target.id)).toHaveAttribute("aria-expanded", "false");
    await page.locator("#search-clear-button").click();
    await expect(lane(page, occupied.id).locator(".lane-count")).toHaveText("3");
    await toggle(page, occupied.id).click();
    await expect(lane(page, occupied.id).locator(".ticket-card").first()).toHaveAttribute("data-ticket-id", String(moving[0].id));
    const ordinaryAnchor = await createTicket(page.request, baseUrl, board.id, { laneId: source.id, title: "Ordinary destination anchor" });
    await expect(card(page, ordinaryAnchor.id)).toBeVisible();
    await dragToLane(page, moving[0].id, source.id, card(page, ordinaryAnchor.id));
    await expect.poll(async () => (await readTicket(page.request, baseUrl, moving[0].id)).laneId).toBe(source.id);
    expect(await storedLaneIds(page.request, baseUrl, board.id, source.id)).toEqual([ordinaryAnchor.id, moving[0].id]);
    expect(writes).toHaveLength(4);
    expect(writes[3]).toMatchObject({ path: positionPath(moving[0].id), body: { laneId: source.id, position: 1,
      afterTicketId: ordinaryAnchor.id, beforeTicketId: null, expectedSourceLaneId: occupied.id, expectedSourcePosition: 0,
    } });
    await expect(toggle(page, empty.id)).toHaveAttribute("aria-expanded", "false");
    await toggle(page, empty.id).click();
    await expect(card(page, moving[1].id)).toBeVisible();
    await toggle(page, done.id).click();
    await expect(lane(page, done.id).locator(".ticket-card").first()).toHaveAttribute("data-ticket-id", String(moving[2].id));
  } finally { await close(); }
});

test("failed and stale drops keep folded lane contents consistent", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Folded lane conflicts", laneNames: ["Source", "Folded", "Elsewhere"] });
    const [source, target, remote] = lanes;
    const keeper = await createTicket(page.request, baseUrl, board.id, { laneId: source.id, title: "Keep this" });
    const moving = await createTicket(page.request, baseUrl, board.id, { laneId: source.id, title: "Guarded move" });
    const peer = await createTicket(page.request, baseUrl, board.id, { laneId: target.id, title: "Existing target" });
    const path = positionPath(moving.id);
    await page.goto(boardPath(baseUrl, board.id));
    await expect(card(page, peer.id)).toBeVisible();
    await toggle(page, target.id).click();

    await page.route(`**${path}`, route => route.fulfill({ status: 503, json: { error: "Injected position failure" } }));
    await dragToLane(page, moving.id, target.id);
    await expect(page.locator("#toast")).toHaveText("Injected position failure");
    await expect(card(page, moving.id)).toBeVisible();
    await expect(lane(page, source.id).locator(".ticket-card")).toHaveCount(2);
    await expect(lane(page, target.id).locator(".lane-count")).toHaveText("1");
    expect(await storedLaneIds(page.request, baseUrl, board.id, source.id)).toEqual([keeper.id, moving.id]);
    expect(await storedLaneIds(page.request, baseUrl, board.id, target.id)).toEqual([peer.id]);
    await page.unroute(`**${path}`);

    await page.route(`**${path}`, async route => {
      const competing = await page.request.patch(baseUrl + path, { data: { laneId: remote.id, position: 0 } });
      expect(competing.ok()).toBe(true);
      const response = await route.fetch();
      expect(response.status()).toBe(409);
      await route.fulfill({ response });
    });
    await dragToLane(page, moving.id, target.id);
    await expect(page.locator("#toast")).toHaveText(/ticket position changed; refresh the board/i);
    await expect(page.locator("#toast")).toHaveAttribute("data-kind", "error");
    await expect(lane(page, remote.id).locator(`[data-ticket-id="${moving.id}"]`)).toBeVisible();
    await expect(lane(page, source.id).locator(".ticket-card")).toHaveCount(1);
    await expect(toggle(page, target.id)).toHaveAttribute("aria-expanded", "false");
    await expect(lane(page, target.id).locator(".lane-count")).toHaveText("1");
    expect(await storedLaneIds(page.request, baseUrl, board.id, target.id)).toEqual([peer.id]);
    expect(await readTicket(page.request, baseUrl, moving.id)).toMatchObject({ laneId: remote.id, position: 0 });

    await page.reload();
    await expect(toggle(page, target.id)).toHaveAttribute("aria-expanded", "false");
    await expect(lane(page, remote.id).locator(`[data-ticket-id="${moving.id}"]`)).toBeVisible();
  } finally { await close(); }
});

test("a normal drop with a folded neighbor cannot overwrite a concurrent source move", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Guarded ordinary lanes", laneNames: ["Source", "Target", "Folded", "Elsewhere"] });
    const [source, target, folded, remote] = lanes;
    const moving = await createTicket(page.request, baseUrl, board.id, { laneId: source.id, title: "Ordinary move" });
    const first = await createTicket(page.request, baseUrl, board.id, { laneId: target.id, title: "First target" });
    const second = await createTicket(page.request, baseUrl, board.id, { laneId: target.id, title: "Second target" });
    const path = positionPath(moving.id);
    await page.goto(boardPath(baseUrl, board.id));
    await expect(card(page, second.id)).toBeVisible();
    await toggle(page, folded.id).click();
    await expect(toggle(page, folded.id)).toHaveAttribute("aria-expanded", "false");

    await page.route(`**${path}`, async route => {
      expect(route.request().postDataJSON()).toMatchObject({
        laneId: target.id, position: 1, beforeTicketId: second.id, afterTicketId: first.id,
        expectedSourceLaneId: source.id, expectedSourcePosition: 0, expectedAnchorOrder: "after-before",
      });
      const competing = await page.request.patch(baseUrl + path, { data: { laneId: remote.id, position: 0 } });
      expect(competing.ok()).toBe(true);
      const rejected = await route.fetch();
      expect(rejected.status()).toBe(409);
      await route.fulfill({ response: rejected });
    });
    await dragToLane(page, moving.id, target.id, card(page, first.id));
    await expect(page.locator("#toast")).toHaveText(/ticket position changed; refresh the board/i);
    await expect(lane(page, remote.id).locator(`[data-ticket-id="${moving.id}"]`)).toBeVisible();
    await expect(lane(page, target.id).locator(`[data-ticket-id="${moving.id}"]`)).toHaveCount(0);
    await expect(lane(page, target.id).locator(".lane-count")).toHaveText("2");
    expect(await storedLaneIds(page.request, baseUrl, board.id, target.id)).toEqual([first.id, second.id]);
    expect(await readTicket(page.request, baseUrl, moving.id)).toMatchObject({ laneId: remote.id, position: 0 });
  } finally { await close(); }
});

test("a delayed folded lane rejection stays on the originating board", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let releaseReply = () => {};
  let noteInterception = () => {};
  const held = new Promise<void>(resolve => { releaseReply = resolve; });
  const intercepted = new Promise<void>(resolve => { noteInterception = resolve; });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const origin = await createBoard(page.request, baseUrl, { name: "Delayed origin", laneNames: ["Source", "Target"] });
    const next = await createBoard(page.request, baseUrl, { name: "Next board", laneNames: ["Visible", "Folded"] });
    const moving = await createTicket(page.request, baseUrl, origin.board.id, { laneId: origin.lanes[0].id, title: "Move on origin" });
    const keeper = await createTicket(page.request, baseUrl, next.board.id, { laneId: next.lanes[1].id, title: "Stay on next board" });
    const path = positionPath(moving.id);
    await page.route(`**${path}`, async route => {
      noteInterception();
      await held;
      await route.fulfill({ status: 503, json: { error: "Late position rejection" } });
    });
    await page.goto(boardPath(baseUrl, origin.board.id));
    await toggle(page, origin.lanes[1].id).click();
    await dragToLane(page, moving.id, origin.lanes[1].id);
    await intercepted;
    await boardButton(page, next.board.id).click();
    await expect(card(page, keeper.id)).toBeVisible();
    await toggle(page, next.lanes[1].id).click();
    const nextBoardReads: string[] = [];
    page.on("request", request => {
      if (request.method() === "GET" && new URL(request.url()).pathname === `/api/boards/${next.board.id}`) nextBoardReads.push(request.url());
    });
    const lateReply = page.waitForResponse(response => response.url().endsWith(path));
    releaseReply();
    expect((await lateReply).status()).toBe(503);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    await expect(toggle(page, next.lanes[1].id)).toBeFocused();
    await expect(lane(page, next.lanes[1].id).locator(".lane-count")).toHaveText("1");
    await expect(page.locator("#toast")).not.toContainText("Late position rejection");
    expect(nextBoardReads).toEqual([]);
    expect(await readTicket(page.request, baseUrl, moving.id)).toMatchObject({ laneId: origin.lanes[0].id });
    await boardButton(page, origin.board.id).click();
    await expect(toggle(page, origin.lanes[1].id)).toHaveAttribute("aria-expanded", "false");
    await expect(lane(page, origin.lanes[1].id).locator(".lane-count")).toHaveText("0");
    await expect(card(page, moving.id)).toBeVisible();
  } finally { releaseReply(); await close(); }
});

test("pending folded drops serialize each board independently", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const releases: Array<() => void> = [];
  try {
    const boards = await Promise.all(["A", "B"].map(name => createBoard(page.request, baseUrl, {
      name: `Independent ${name}`, laneNames: ["Source", "Target", "Folded"],
    })));
    const tickets = await Promise.all(boards.map(board => createTicket(page.request, baseUrl, board.board.id, {
      laneId: board.lanes[0].id, title: `Move ${board.board.name}`,
    })));
    const intercepted: number[] = [];
    for (const ticket of tickets) {
      const held = new Promise<void>(resolve => releases.push(resolve));
      await page.route(`**${positionPath(ticket.id)}`, async route => {
        intercepted.push(ticket.id);
        await held;
        await route.fulfill({ status: 503, json: { error: "Held board write" } });
      });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(boardPath(baseUrl, boards[0].board.id));
    await toggle(page, boards[0].lanes[2].id).click();
    await dragToLane(page, tickets[0].id, boards[0].lanes[2].id);
    await expect.poll(() => intercepted.length).toBe(1);
    await boardButton(page, boards[1].board.id).click();
    await toggle(page, boards[1].lanes[2].id).click();
    await dragToLane(page, tickets[1].id, boards[1].lanes[1].id,
      lane(page, boards[1].lanes[1].id).locator(".ticket-list"));
    await expect.poll(() => intercepted.length).toBe(2);
    const oldReply = page.waitForResponse(response => response.url().endsWith(positionPath(tickets[0].id)));
    releases[0]();
    await oldReply;
    // A finishing, or expanding B's last strip, must not unlock B's pending write.
    await toggle(page, boards[1].lanes[2].id).click();
    await expect(page.locator(".lane-collapsed")).toHaveCount(0);
    const rejected = await card(page, tickets[1].id).evaluate(element => {
      const event = new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(rejected).toBe(true);
    expect(intercepted).toEqual(tickets.map(ticket => ticket.id));
    const nextReply = page.waitForResponse(response => response.url().endsWith(positionPath(tickets[1].id)));
    releases[1]();
    await nextReply;
    await expect(lane(page, boards[1].lanes[0].id).locator(`[data-ticket-id="${tickets[1].id}"]`)).toBeVisible();
    for (let index = 0; index < boards.length; index += 1) {
      expect(await readTicket(page.request, baseUrl, tickets[index].id)).toMatchObject({ laneId: boards[index].lanes[0].id });
    }
  } finally { releases.forEach(release => release()); await close(); }
});

test("folding a virtual lane removes its card window and reopening restores its scroll position", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const imported = await page.request.post(`${baseUrl}/api/boards/import`, { data: {
      formatVersion: 2,
      board: { name: "Virtual folded lane" },
      lanes: [{ id: 1, name: "Many tickets", position: 0, isCompletionLane: false }],
      groups: [],
      tags: [],
      tickets: Array.from({ length: 206 }, (_, position) => ({
        id: position + 1, laneId: 1, title: `Ticket ${position + 1}`, priority: 2, position, groupId: null,
        isResolved: false, isArchived: false, parentTicketId: null, bodyMarkdown: "", blockerIds: [], tags: [], comments: [],
      })),
    } });
    expect(imported.status(), await imported.text()).toBe(201);
    const { board, lanes } = await imported.json();
    const laneId = lanes[0].id;
    const list = lane(page, laneId).locator(".ticket-list");
    await page.goto(boardPath(baseUrl, board.id));
    await expect(list).toHaveAttribute("data-kanban-window", "206");
    await list.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect(card(page, 206)).toBeInViewport();
    await toggle(page, laneId).click();
    await expect(list).toHaveCount(0);
    await expect(lane(page, laneId).locator(".lane-count")).toHaveText("206");
    await expect(page.locator("#lane-board .ticket-card")).toHaveCount(0);
    await toggle(page, laneId).click();
    await expect(list).toHaveAttribute("data-kanban-window", "206");
    await expect(card(page, 206)).toBeInViewport();
    expect(await lane(page, laneId).locator(".ticket-card").count()).toBeLessThan(50);
  } finally { await close(); }
});
