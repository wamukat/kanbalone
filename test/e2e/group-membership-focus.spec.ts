import { test, expect, type Page } from "@playwright/test";
import { startTestApp, createBoard, createTicket } from "./helpers.js";

async function keyboardActivate(page: Page, selector: string) {
  const target = page.locator(selector);
  await expect(target).toBeVisible();
  await expect(target).toBeEnabled();
  for (let i = 0; i < 100; i++) {
    if (await target.evaluate(el => el === document.activeElement)) {
      await page.keyboard.press("Enter");
      return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error(`Keyboard target unreachable: ${selector}`);
}

for (const locale of ["ja-JP", "en-US"]) {
  test(`Group picker filters long lists and requires an explicit choice (${locale})`, async ({ browser }) => {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    const { baseUrl, close } = await startTestApp(page);
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Groups", laneNames: ["Todo"] });
      const path = `${baseUrl}/api/boards/${board.id}/groups`;
      for (let i = 0; i < 8; i++) {
        expect((await page.request.post(path, { data: { name: `地区 ${i} 大阪` } })).ok()).toBeTruthy();
      }
      const name = "地区 9 金沢 KZ <east>";
      const group = await (await page.request.post(path, { data: { name } })).json();
      const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Notes" });
      const read = async () => (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json();
      await page.goto(`${baseUrl}/tickets/${ticket.id}`);
      const add = page.locator("[data-ticket-add-to-group]");
      await add.click();
      const fields = page.locator("#ux-fields");
      const filter = fields.getByRole("searchbox");
      const review = page.locator("#ux-submit-button");
      await expect(filter).toBeFocused();
      await expect(fields.getByRole("radio")).toHaveCount(9);
      await filter.fill(" ｋｚ ");
      await expect(fields.getByRole("radio")).toHaveCount(1);
      await fields.getByRole("radio", { name }).check();
      await expect(review).toBeEnabled();
      await filter.fill("missing");
      await expect(fields.getByRole("status")).toHaveText(locale === "ja-JP" ? "一致するグループがありません" : "No matching Groups");
      await expect(review).toBeDisabled();
      await filter.clear();
      await expect(fields.getByRole("radio")).toHaveCount(9);
      await expect(fields.getByRole("radio", { name })).not.toBeChecked();
      await filter.fill("金沢");
      await filter.press("Enter");
      await expect(review).toBeDisabled();
      await filter.press("Tab");
      await expect(fields.getByRole("radio", { name })).toBeFocused();
      await page.keyboard.press("Space");
      await review.click();
      await expect(fields.locator(".group-impact-list")).toContainText("Notes");
      await expect(page.locator("#ux-message")).toContainText(name);
      expect((await read()).groupId).toBeNull();
      await review.click();
      await expect(page.locator(`[data-ticket-group="${group.id}"]`)).toBeFocused();
      expect((await read()).groupId).toBe(group.id);
    } finally { await close(); await context.close(); }
  });

  test(`Group membership keeps a visible focus after success and cancellation (${locale})`, async ({ browser }) => {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    const { baseUrl, close } = await startTestApp(page);
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Group focus", laneNames: ["Todo"] });
      const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Focus group" } })).json();
      const parent = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Parent" });
      const child = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Child", parentTicketId: parent.id });
      const peer = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Child peer" });
      await page.goto(`${baseUrl}/boards/${board.id}/group`);
      const add = page.locator('[data-group-action="add"]');
      await keyboardActivate(page, '[data-group-action="add"]');
      const input = page.locator("#group-ticket-search");
      const childOption = page.locator(`#group-option-${child.id}`);
      const peerOption = page.locator(`#group-option-${peer.id}`);
      await expect(input).toBeFocused();
      await page.keyboard.type("Child");
      await expect(childOption).toHaveAttribute("aria-selected", "true");
      await expect(peerOption).toHaveAttribute("aria-selected", "false");
      const renderedChild = await childOption.elementHandle();
      await page.keyboard.press("ArrowUp");
      await expect(input).toHaveAttribute("aria-activedescendant", `group-option-${peer.id}`);
      await expect(peerOption).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowDown");
      await expect(input).toHaveAttribute("aria-activedescendant", `group-option-${child.id}`);
      await expect(childOption).toHaveAttribute("aria-selected", "true");
      expect(await renderedChild.evaluate(element => element.isConnected)).toBe(true);
      await page.keyboard.press("Escape");
      await expect(input).toBeFocused();
      await expect(input).toHaveAttribute("aria-expanded", "false");
      expect(await input.getAttribute("aria-activedescendant")).toBeNull();
      await page.keyboard.type("Child");
      await page.keyboard.press("Enter");
      await keyboardActivate(page, '[data-group-action="cancel-add"]');
      await expect(add).toBeFocused();
      expect((await (await page.request.get(`${baseUrl}/api/tickets/${child.id}`)).json()).groupId).toBeNull();
      await keyboardActivate(page, '[data-group-action="add"]');
      await expect(page.locator('#group-ticket-search')).toBeFocused();
      await page.keyboard.type("Child");
      await expect(page.locator(`[data-group-pick="${child.id}"]`)).toBeVisible();
      await page.keyboard.press("Enter");
      await keyboardActivate(page, '[data-group-form="members"] button[type="submit"]');
      await expect(page.locator('[data-group-remove]')).toHaveCount(1);
      await expect(add).toBeFocused();
      await keyboardActivate(page, '[data-group-remove]');
      await keyboardActivate(page, '#ux-cancel-button');
      await expect(page.locator('[data-group-remove]')).toBeFocused();
      expect((await (await page.request.get(`${baseUrl}/api/tickets/${child.id}`)).json()).groupId).toBe(group.id);
      expect((await (await page.request.get(`${baseUrl}/api/tickets/${peer.id}`)).json()).groupId).toBeNull();
      await keyboardActivate(page, '[data-group-remove]');
      await keyboardActivate(page, '#ux-submit-button');
      await expect(page.locator('[data-group-remove]')).toHaveCount(0);
      await expect(add).toBeFocused();
      for (const id of [parent.id, child.id]) {
        const saved = await (await page.request.get(`${baseUrl}/api/tickets/${id}`)).json();
        expect(saved.groupId).toBeNull();
        expect(saved.parentTicketId).toBe(id === child.id ? parent.id : null);
      }
    } finally { await close(); await context.close(); }
  });

  test(`Ticket detail reviews and saves the family in an existing Group (${locale})`, async ({ browser }) => {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    const { baseUrl, close } = await startTestApp(page);
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Release board", laneNames: ["Todo"] });
      const path = `${baseUrl}/api/boards/${board.id}`;
      const group = await (await page.request.post(`${path}/groups`, { data: { name: "Next release" } })).json();
      const parent = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Parent" });
      const child = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Child", parentTicketId: parent.id });
      const archived = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Archived", isArchived: true });

      await page.goto(`${baseUrl}/tickets/${archived.id}`);
      await expect(page.locator(".ticket-group-meta")).toBeVisible();
      await expect(page.locator("[data-ticket-add-to-group]")).toHaveCount(0);
      await page.goto(`${baseUrl}/tickets/${child.id}`);
      const add = page.getByRole("button", { name: locale === "ja-JP" ? "グループに追加" : "Add to Group", exact: true });
      const select = page.locator('#ux-fields select[name="group-id"]');
      const readTicket = async (id: number) => (await page.request.get(`${baseUrl}/api/tickets/${id}`)).json();
      await add.click();
      await expect(select).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(add).toBeFocused();

      const review = async () => {
        await add.click();
        await select.selectOption(String(group.id));
        await page.locator("#ux-submit-button").click();
        await expect(page.locator("#ux-fields .group-impact-list li")).toHaveText([`#${parent.id} Parent`, `#${child.id} Child`]);
      };
      await review();
      await page.locator("#ux-cancel-button").click();
      await expect(add).toBeFocused();
      expect((await readTicket(child.id)).groupId).toBeNull();

      await review();
      const concurrentChild = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "New child", parentTicketId: parent.id });
      const stale = page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith("/group-memberships"));
      await page.locator("#ux-submit-button").click();
      expect((await stale).status()).toBe(409);
      await expect(page.locator("#ux-error")).toBeVisible();
      for (const id of [parent.id, child.id, concurrentChild.id]) expect((await readTicket(id)).groupId).toBeNull();
      await page.locator("#ux-cancel-button").click();
      await expect(add).toBeFocused();

      await page.locator("#comment-compose-toggle").click();
      const draft = page.locator("#comment-body");
      await draft.fill("Keep this draft");
      await add.click();
      await select.selectOption(String(group.id));
      await page.locator("#ux-submit-button").click();
      await expect(page.locator("#ux-fields .group-impact-list li")).toHaveCount(3);
      await page.locator("#ux-submit-button").click();
      const link = page.locator(`[data-ticket-group="${group.id}"]`);
      await expect(link).toBeFocused();
      await page.locator("#activity-tab-button").click();
      await expect(page.locator("#ticket-activity")).toContainText(locale === "ja-JP" ? "グループの所属を変更しました" : "Group membership changed");
      await expect(draft).toHaveValue("Keep this draft");
      await page.locator("#comments-tab-button").click();
      await draft.fill("");
      for (const id of [parent.id, child.id, concurrentChild.id]) {
        const saved = await readTicket(id);
        expect(saved.groupId).toBe(group.id);
        expect(saved.parentTicketId).toBe(id === parent.id ? null : parent.id);
      }
      await page.reload();
      await expect(link).toHaveText(group.name);
      await link.click();
      await expect(page.locator(`[data-select-group="${group.id}"]`)).toHaveAttribute("aria-current", "true");
      await expect(page.locator(`[data-group-ticket="${child.id}"]`)).toBeVisible();
    } finally { await close(); await context.close(); }
  });
}
