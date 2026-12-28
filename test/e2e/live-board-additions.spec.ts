import { expect, test } from "@playwright/test";
import { createBoard, createTicket, startTestApp } from "./helpers.js";

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

const fixture = (name: string) => ({ name, laneNames: ["Ready"] });

test("three ordinary tabs leave HTTP/1.1 capacity for list reads and user actions", async ({ page, context, request }) => {
  const { baseUrl, close } = await startTestApp(page);
  const tabs = [page, await context.newPage(), await context.newPage()];
  try {
    const { board, lanes } = await createBoard(request, baseUrl, fixture("Studio"));
    await createTicket(request, baseUrl, board.id, { laneId: lanes[0].id, title: "Sample" });
    const detail = baseUrl + "/api/boards/" + board.id;
    const streams: string[] = [];
    let details = 0;
    // Passive observation only. Routing requests can change Chromium's connection use.
    context.on("request", req => {
      if (req.resourceType() === "eventsource") streams.push(req.url());
      if (req.url() === detail) details++;
    });
    for (const tab of tabs) {
      const opened = tab.waitForResponse(r => r.url() === detail + "/events?additions=true" && r.ok());
      await tab.goto(baseUrl + "/boards/" + board.id);
      await opened;
      await expect(tab.locator(".ticket-card")).toContainText("Sample");
    }
    const card = await page.locator(".ticket-card").elementHandle();
    await createBoard(request, baseUrl, fixture("Orchard"));
    for (const tab of tabs) {
      await expect(tab.locator(".board-button")).toHaveText(["Studio", "Orchard"]);
      expect(await tab.evaluate(async () => (await fetch("/api/meta", { cache: "no-store" })).status)).toBe(200);
    }
    expect(streams).toHaveLength(3);
    expect(details).toBe(3);
    expect(await card.evaluate(node => node.isConnected)).toBe(true);
    await page.locator('[data-view-mode="list"]').click();
    await expect(page.locator("#list-board")).toContainText("Sample");
  } finally {
    await Promise.all(tabs.slice(1).map(tab => tab.close()));
    await close();
  }
});

test("retrying a failed initial detail still receives later board additions", async ({ page, request }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(request, baseUrl, fixture("Studio"));
    const detail = baseUrl + "/api/boards/" + board.id;
    await page.route(detail, route => route.fulfill({ status: 503, json: { error: "Detail unavailable" } }), { times: 1 });
    await page.goto(baseUrl);
    await expect(page.locator("#toast")).toContainText("Detail unavailable");
    await page.locator(".board-button").click();
    await expect(page.locator("#board-title")).toHaveText("Studio");
    await createBoard(request, baseUrl, fixture("Orchard"));
    await expect(page.locator(".board-button")).toHaveText(["Studio", "Orchard"]);
    await expect(page).toHaveTitle("Studio — Kanbalone");
  } finally { await close(); }
});

test("a failed board subscription catches up without another detail read", async ({ page, request }) => {
  const { baseUrl, close } = await startTestApp(page);
  const subscribe = gate();
  try {
    const { board } = await createBoard(request, baseUrl, fixture("Studio"));
    const detail = baseUrl + "/api/boards/" + board.id;
    let reads = 0;
    page.on("request", req => { if (req.url() === detail) reads++; });
    await page.route(url => url.pathname === new URL(detail).pathname + "/events", async route => {
      await subscribe.wait;
      await route.fulfill({ status: 503 });
    }, { times: 1 });
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#board-title")).toHaveText("Studio");
    await createBoard(request, baseUrl, fixture("While disconnected"));
    subscribe.release();
    await expect(page.locator(".board-button")).toHaveText(["Studio", "While disconnected"]);
    expect(reads).toBe(1);
  } finally { subscribe.release(); await close(); }
});

test("external additions keep filters, view and draft while sharing one global stream", async ({ page, request }) => {
  const { app, baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(request, baseUrl, fixture("Studio"));
    const url = baseUrl + "/boards/" + board.id + "/list";
    let streams = 0;
    let globalConnections = 0;
    app.server.on("request", (req, res) => {
      if (req.url !== "/api/custom-views/events") return;
      globalConnections++;
      res.once("close", () => { globalConnections--; });
    });
    let lists = 0;
    page.on("request", req => {
      if (req.url() === baseUrl + "/api/custom-views/events") streams++;
      if (req.url() === baseUrl + "/api/boards") lists++;
    });
    await page.goto(url);
    await page.locator("#search-input").fill("sample");
    await expect.poll(() => lists).toBe(2); // Initial snapshot and subscription catch-up.
    await page.locator("#new-board-button").click();
    const input = page.locator("[data-board-create-input]");
    await input.fill("My draft");
    await input.press("ArrowLeft");
    const buttons = page.locator("#board-list .board-button");
    const { board: added, lanes } = await createBoard(request, baseUrl, fixture("Orchard"));
    await createBoard(request, baseUrl, fixture("Garden"));
    await expect(buttons).toHaveText(["Studio", "Orchard", "Garden"]);
    await expect(page.locator(".board-button[aria-current=page]")).toHaveText("Studio");
    await expect(page).toHaveURL(url);
    await expect(page.locator("#search-input")).toHaveValue("sample");
    await expect(input).toBeFocused();
    await page.keyboard.type("!");
    await expect(input).toHaveValue("My draf!t");
    await input.press("Escape");
    const beforeNavigation = lists;
    await page.locator("#activity-nav-link").click();
    await expect(page.locator("#activity-panel")).toBeVisible();
    await expect(page).toHaveTitle("Activity — Kanbalone");
    await expect.poll(() => lists).toBeGreaterThan(beforeNavigation);
    const before = lists;
    await createTicket(request, baseUrl, added.id, { laneId: lanes[0].id, title: "Sample operation" });
    await expect(page.locator("#activity-panel")).toContainText("Sample operation");
    expect(lists).toBe(before);
    await createBoard(request, baseUrl, fixture("Workshop"));
    await expect(buttons).toHaveText(["Studio", "Orchard", "Garden", "Workshop"]);
    await expect(page.locator("#activity-panel")).toBeVisible();
    await expect(page).toHaveTitle("Activity — Kanbalone");
    expect(streams).toBe(1);
    await buttons.first().click();
    await expect(page).toHaveTitle("Studio — Kanbalone");
    await expect.poll(() => globalConnections).toBe(0);
  } finally { await close(); }
});

test("first board opens after a failed subscription and missed writes reconcile on reopen", async ({ page, request }) => {
  const { app, baseUrl, close } = await startTestApp(page);
  const subscribe = gate();
  try {
    await page.route(baseUrl + "/api/custom-views/events", async route => {
      await subscribe.wait;
      await route.fulfill({ status: 503 });
    }, { times: 1 });
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".shell")).toHaveClass(/no-boards/);
    await page.locator("#new-board-button").click();
    const input = page.locator("[data-board-create-input]");
    await input.fill("Still editing");
    const { board } = await createBoard(request, baseUrl, fixture("First"));
    await page.route(baseUrl + "/api/boards/" + board.id, route => route.fulfill({ status: 503 }), { times: 1 });
    subscribe.release();
    await expect(page.locator("#board-title")).toHaveText("First");
    await expect(page).toHaveURL(baseUrl + "/boards/" + board.id);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("Still editing");
    await input.press("Escape");
    await page.locator(".add-ticket-button").first().click();
    await page.locator("#ticket-title").fill("Draft ticket");
    await page.context().setOffline(true);
    app.server.closeAllConnections();
    await createBoard(request, baseUrl, fixture("During outage"));
    await page.context().setOffline(false);
    await expect(page.locator(".board-button")).toHaveText(["First", "During outage"], { timeout: 15000 });
    await expect(page.locator("#ticket-title")).toBeFocused();
    await expect(page.locator("#ticket-title")).toHaveValue("Draft ticket");
    await page.locator("#save-ticket-button").click();
    await expect(page.locator(".ticket-card")).toContainText("Draft ticket");
    const saved = await request.get(baseUrl + "/api/boards/" + board.id + "/tickets");
    expect((await saved.json()).tickets).toMatchObject([{ title: "Draft ticket" }]);
  } finally { subscribe.release(); await close(); }
});

test("writes during initial and in-flight snapshots survive a failed list read", async ({ page, request }) => {
  const { baseUrl, close } = await startTestApp(page);
  const initial = gate();
  const release = gate();
  try {
    let reads = 0;
    await page.route(baseUrl + "/api/boards", async route => {
      const response = await route.fetch();
      if (++reads === 1) {
        initial.release();
        await release.wait;
      } else if (reads === 2) {
        await createBoard(request, baseUrl, fixture("During read"));
      } else if (reads === 3) {
        return route.fulfill({ status: 503 });
      }
      await route.fulfill({ response });
    });
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await initial.wait;
    await createBoard(request, baseUrl, fixture("During startup"));
    release.release();
    await expect(page.locator(".board-button")).toHaveText(["During startup", "During read"]);
    expect(reads).toBe(4);
    await expect(page.locator("#board-title")).toHaveText("During startup");
  } finally { release.release(); await close(); }
});

test("delayed live reads cannot roll back local creation or reorder", async ({ page, request }) => {
  const { baseUrl, close } = await startTestApp(page);
  const release = gate();
  const sampled = gate();
  const reordered = gate();
  const finish = gate();
  try {
    await createBoard(request, baseUrl, fixture("A"));
    await createBoard(request, baseUrl, fixture("B"));
    const api = baseUrl + "/api/boards";
    await page.goto(baseUrl);
    await expect(page.locator("#board-title")).toHaveText("A");
    await page.route(api, async route => {
      const response = await route.fetch();
      sampled.release();
      await release.wait;
      await route.fulfill({ response });
    }, { times: 1 });
    await createBoard(request, baseUrl, fixture("External"));
    await sampled.wait;
    await page.locator("#new-board-button").click();
    const input = page.locator("[data-board-create-input]");
    await input.fill("Local");
    await input.press("Enter");
    await expect(page.locator("#board-title")).toHaveText("Local");
    release.release();
    await page.route(api + "/reorder", async route => {
      const response = await route.fetch();
      reordered.release();
      await finish.wait;
      await route.fulfill({ response });
    });
    const buttons = page.locator(".board-button");
    await buttons.last().dragTo(buttons.first(), { targetPosition: { x: 8, y: 4 } });
    await reordered.wait;
    await createBoard(request, baseUrl, fixture("Later"));
    finish.release();
    const names = ["Local", "A", "B", "External", "Later"];
    await expect(buttons).toHaveText(names);
    await expect(page.locator("#board-title")).toHaveText("Local");
    expect((await (await request.get(api)).json()).boards.map((b: { name: string }) => b.name)).toEqual(names);
  } finally { release.release(); finish.release(); await close(); }
});
