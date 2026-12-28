import { expect, test, type Page } from "@playwright/test";
import { createBoard, createTicket, startTestApp, updateTicket } from "./helpers.js";

test.use({ locale: "en-US", viewport: { width: 1440, height: 900 }, colorScheme: "light" });

async function frame(page: Page, step: string) {
  const stage = process.env.FLOW_MENU_EVIDENCE;
  if (stage) await page.screenshot({
    path: `docs/development/evidence/flow-initial-menu/${step}-${stage}.png`, animations: "disabled",
  });
}

test("Flow keeps the open priority submenu anchored when subscription catch-up shifts the card", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Planning", laneNames: ["Inbox", "Ready"] });
    const add = (title: string, index: number) => createTicket(page.request, baseUrl, board.id, {
      title, laneId: lanes[index].id, priority: 2,
    });
    const draft = await add("Draft", 0);
    await add("Review", 1);
    await add("Schedule", 0);
    await add("Publish", 1);
    await page.route(url => url.pathname === `/api/boards/${board.id}/events`, async route => {
      await held;
      await route.continue();
    });
    await page.goto(`${baseUrl}/boards/${board.id}/flow`, { waitUntil: "domcontentloaded" });
    const card = page.locator(`[data-flow-ticket="${draft.id}"]`);
    await card.locator(".flow-card-title").press("Shift+F10");
    const menu = page.getByRole("menu", { name: draft.shortRef, exact: true });
    const priority = menu.getByRole("menuitem", { name: "Change priority" });
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
    await expect(priority).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("End");
    const child = page.getByRole("menu", { name: "Change priority" });
    const urgent = child.getByRole("menuitem", { name: "Urgent" });
    await expect(urgent).toBeFocused();
    const focused = await urgent.elementHandle();
    const bottom = () => card.evaluate(row => row.getBoundingClientRect().bottom);
    const start = await bottom();
    await frame(page, "anchor-open");
    const added = await add("Approve", 1);
    release();
    await expect(page.locator(`#flow-open-ticket-${added.id}`)).toBeVisible();
    await expect(page.locator(".flow-notice")).toHaveCount(0);
    await frame(page, "anchor-shift");
    expect(await bottom()).toBeGreaterThan(start);
    expect(await focused.evaluate(button => document.activeElement === button)).toBe(true);
    const parentBox = (await menu.boundingBox())!;
    const childBox = (await child.boundingBox())!;
    expect.soft(parentBox.y).toBeCloseTo(await bottom(), 0);
    expect.soft(childBox.y).toBeCloseTo((await priority.boundingBox())!.y, 0);
    expect(childBox.x).toBeCloseTo(parentBox.x + parentBox.width, 0);
    await page.keyboard.press("Enter");
    await expect(page.locator("#toast")).toContainText("Priority changed for 1 ticket");
    await expect(card.locator(".flow-card-title")).toBeFocused();
    const read = async (id: number) => (await page.request.get(`${baseUrl}/api/tickets/${id}`)).json();
    expect((await read(draft.id)).priority).toBe(4);
    expect((await read(added.id)).priority).toBe(2);
  } finally {
    release();
    await close();
  }
});

for (const scenario of ["direct", "during refresh", "before subscription", "unchanged", "escape", "wheel", "focus", "navigate", "disappear"]) {
  test(`Flow initial menu: ${scenario}`, async ({ page }) => {
    const { baseUrl, close } = await startTestApp(page);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Planning", laneNames: ["Inbox", "Ready"] });
      const url = `${baseUrl}/boards/${board.id}`;
      const api = `${baseUrl}/api/boards/${board.id}`;
      const tickets = [];
      for (const title of ["Draft", "Review", "Schedule", "Publish"]) {
        tickets.push(await createTicket(page.request, baseUrl, board.id, {
          title, laneId: lanes[tickets.length % 2].id, priority: 2,
        }));
      }
      const first = tickets[0];
      await page.goto(url + "/list");
      await expect(page.locator("[data-list-row-ticket-id]")).toHaveCount(4);
      await page.goto(url + "/group");
      await expect(page.locator("[data-group-row-id]")).toHaveCount(4);
      if (scenario === "wheel") {
        for (let i = 1; i <= 18; i++) {
          await createTicket(page.request, baseUrl, board.id, { title: `Note ${i}`, laneId: lanes[0].id, priority: 2 });
        }
      }

      const early = scenario === "before subscription" || scenario === "unchanged";
      const direct = scenario === "direct";
      let reads = 0;
      if (early) await page.route(url => url.pathname === new URL(api).pathname + "/events", async route => {
        await held;
        await route.continue();
      });
      if (!direct && !early) await page.route(api + "/tickets?archived=all*", async route => {
        if (++reads === 2) await held;
        await route.continue();
      });
      if (direct) page.on("response", response => {
        if (response.url().startsWith(api + "/tickets?archived=all")) reads++;
      });
      await page.goto(url + "/flow", { waitUntil: "domcontentloaded" });
      const title = page.locator(`#flow-open-ticket-${first.id}`);
      const notice = page.locator(".flow-notice");
      const menu = page.getByRole("menu");
      if (!early && !direct) await expect(notice).toHaveText("Refreshing flow…");
      await title.focus();
      if (scenario === "during refresh") await frame(page, "title");
      await page.keyboard.press("Shift+F10");
      if (direct) {
        await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
      } else if (early) {
        await expect(menu).toBeVisible();
        if (scenario === "unchanged") {
          await page.keyboard.press("ArrowDown");
          await expect(menu.getByRole("menuitem", { name: "Copy ticket link" })).toBeFocused();
        } else {
          await updateTicket(page.request, baseUrl, first.id, { title: "Revised draft", priority: 3 });
        }
      } else {
        await expect(menu).toHaveCount(0);
      }
      if (scenario === "escape") await page.keyboard.press("Escape");
      if (scenario === "wheel") {
        await title.hover();
        await page.mouse.wheel(0, 80);
        await expect.poll(() => page.locator(".flow-scroll").evaluate(el => el.scrollTop)).toBeGreaterThan(0);
        await expect(title).toBeFocused();
        await frame(page, "wheel-pending");
      }
      if (scenario === "focus") await page.locator("#flow-unfinished").focus();
      if (scenario === "navigate") await page.locator('[data-view-mode="list"]').click();
      if (scenario === "disappear") expect((await page.request.delete(`${baseUrl}/api/tickets/${first.id}`)).ok()).toBe(true);
      const oldTitle = early ? await title.elementHandle() : null;
      release();
      if (scenario === "navigate") {
        await expect(page.locator("[data-list-row-ticket-id]")).toHaveCount(4);
        await expect(menu).toHaveCount(0);
        return;
      }
      if (oldTitle) await oldTitle.waitForElementState("hidden");
      if (scenario === "before subscription") await expect(title).toHaveText("Revised draft");
      await expect(notice).toHaveCount(0);
      if (scenario === "unchanged") {
        await expect(menu.getByRole("menuitem", { name: "Copy ticket link" })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(title).toBeFocused();
        return;
      }
      if (scenario === "disappear") await expect(title).toHaveCount(0);
      if (scenario === "wheel") {
        await frame(page, "wheel-redraw");
        await expect(menu).toHaveCount(0);
        await expect(title).toBeFocused();
        await page.keyboard.press("Shift+F10");
        await expect(menu.getByRole("menuitem", { name: "Edit" })).toBeFocused();
        return;
      }
      if (scenario !== "during refresh" && !early && !direct) {
        await expect(menu).toHaveCount(0);
        await expect(scenario === "escape" ? title : page.locator("#flow-unfinished")).toBeFocused();
        return;
      }
      if (scenario === "during refresh") await frame(page, "first-gesture");
      await expect(menu).toHaveCount(1);
      await expect(menu).toHaveAccessibleName(first.shortRef);
      await expect(menu.getByRole("menuitem", { name: "Edit" })).toBeFocused();
      for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
      await expect(menu.getByRole("menuitem", { name: "Change priority" })).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("menuitem", { name: early ? "High (Current)" : "Medium (Current)" })).toBeDisabled();
      await page.keyboard.press("End");
      if (scenario === "during refresh") await frame(page, "choice");
      const saved = page.waitForResponse(api + "/tickets/bulk-priority");
      await page.keyboard.press("Enter");
      expect((await saved).ok()).toBe(true);
      await expect(page.locator("#toast")).toContainText("Priority changed for 1 ticket");
      if (scenario === "during refresh") await frame(page, "saved");
      for (const ticket of tickets) {
        const read = await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`);
        expect((await read.json()).priority).toBe(ticket.id === first.id ? 4 : 2);
      }
    } finally {
      release();
      await close();
    }
  });
}
