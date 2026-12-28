import { expect, test, type Page } from "@playwright/test";
import { createBoard, createTicket, startTestApp } from "./helpers.js";

const capture = process.env.CONTEXT_EVIDENCE;
async function frame(page: Page, name: string) {
  if (capture) await page.screenshot({
    path: `docs/development/evidence/context-groups/${name}-${capture}.png`, animations: "disabled",
  });
}

async function setup(page: Page) {
  const app = await startTestApp(page);
  const { baseUrl } = app;
  const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Planning", laneNames: ["Inbox", "Ready"] });
  const boardPath = `${baseUrl}/api/boards/${board.id}`;
  const group = async (name: string) => (await page.request.post(boardPath + "/groups", { data: { name } })).json();
  const source = await group("Research");
  const target = await group("Launch");
  const ticket = (title: string, extra = {}) => createTicket(page.request, baseUrl, board.id,
    { title, laneId: lanes[0].id, groupId: source.id, ...extra });
  const parent = await ticket("Plan");
  const child = await ticket("Sketch", { parentTicketId: parent.id });
  const other = await ticket("Budget");
  const read = async (id: number) => (await page.request.get(`${baseUrl}/api/tickets/${id}`)).json();
  const visit = (view: string) => page.goto(`${baseUrl}/boards/${board.id}${view ? "/" + view : ""}`);
  return { ...app, source, target, ticket, parent, child, other, read, visit };
}

test.describe("Flow archive focus", () => {
  test.use({ locale: "en-US", viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  for (const moveFocus of [false, true]) {
    test(moveFocus ? "keeps focus moved during refresh" : "returns to the visible filter after refresh", async ({ page }) => {
      const f = await setup(page);
      let resume!: () => void;
      const held = new Promise<void>(resolve => { resume = resolve; });
      try {
        await f.visit("flow");
        const title = page.locator(`#flow-open-ticket-${f.other.id}`);
        const switcher = page.locator('[data-view-mode="flow"]');
        const filter = page.locator("#flow-unfinished");
        await title.press("Shift+F10");
        const archive = page.getByRole("menuitem", { name: "Archive 1 ticket" });
        await page.keyboard.press("End");
        await expect(archive).toBeFocused();
        if (!moveFocus) await frame(page, "flow-focus-menu");
        const snapshot = "**/api/boards/*/tickets?archived=all*";
        await page.route(snapshot, async route => {
          await held;
          await route.continue();
        });
        const refreshing = page.waitForRequest(snapshot);
        await page.keyboard.press("Enter");
        await refreshing;
        await expect(page.locator("#flow-board")).toHaveAttribute("aria-busy", "true");
        if (moveFocus) {
          await switcher.focus();
          await expect(switcher).toBeFocused();
        }
        resume();
        await expect(title).toHaveCount(0);
        await expect(page.locator("#flow-board")).not.toHaveAttribute("aria-busy", "true");
        expect((await f.read(f.other.id)).isArchived).toBe(true);
        await expect(filter).toBeVisible();
        if (!moveFocus) await frame(page, "flow-focus-result");
        await expect(moveFocus ? switcher : filter).toBeFocused();
        await page.reload();
        await expect(page.locator(`#flow-open-ticket-${f.child.id}`)).toBeVisible();
        await expect(title).toHaveCount(0);
      } finally {
        resume();
        await f.close();
      }
    });
  }
});

test("direct reassignment skips unchanged tickets and keeps archived children in their original Group", async ({ page }) => {
  const f = await setup(page);
  try {
    const archived = await f.ticket("Filed", { isArchived: true, parentTicketId: f.parent.id });
    const same = await f.ticket("Already there", { groupId: f.target.id });
    await f.visit("list");
    const row = (id: number) => page.locator(`[data-list-row-ticket-id="${id}"]`);
    for (const t of [f.parent, same]) await row(t.id).getByRole("checkbox").check();
    await row(f.parent.id).locator(".list-ticket-link").press("Shift+F10");
    await page.getByRole("menuitem", { name: "Change Group…" }).click();
    await page.getByRole("radio", { name: f.target.name }).check();
    await page.locator("#ux-submit-button").click();
    await expect(page.locator(".group-impact-list li")).toHaveText([/#\d+ Plan/, /#\d+ Sketch/]);
    await expect(page.locator("#ux-dialog")).toContainText("1 selected · 1 additional");
    await page.locator("#ux-submit-button").click();
    await expect(page.locator("#ux-dialog")).toBeHidden();
    for (const t of [f.parent, f.child, same]) expect((await f.read(t.id)).groupId).toBe(f.target.id);
    expect((await f.read(archived.id)).groupId).toBe(f.source.id);
  } finally { await f.close(); }
});

test("a filtered Group move reviews hidden children and rejects a destination renamed during review", async ({ page }) => {
  const f = await setup(page);
  try {
    const match = await f.ticket("Plan notes");
    await f.visit("group");
    await page.locator(`[data-select-group="${f.source.id}"]`).click();
    await page.locator("#search-input").fill("Plan");
    const row = (id: number) => page.locator(`[data-group-row-id="${id}"]`);
    await expect(row(f.child.id)).toHaveCount(0);
    for (const t of [f.parent, match]) await row(t.id).getByRole("checkbox").check();
    await row(match.id).locator("[data-group-ticket]").press("Shift+F10");
    await page.getByRole("menuitem", { name: "Change Group…" }).click();
    await page.getByRole("radio", { name: f.target.name }).check();
    await page.locator("#ux-submit-button").click();
    await expect(page.locator(".group-impact-list li")).toHaveCount(3);
    await expect(page.locator(".group-impact-list")).toContainText("Sketch");
    const response = await page.request.patch(`${f.baseUrl}/api/groups/${f.target.id}`, {
      data: { name: "Revised", expectedRevision: f.target.revision },
    });
    expect(response.ok()).toBe(true);
    await page.locator("#ux-submit-button").click();
    await expect(page.locator("#ux-dialog [role=alert]")).toContainText("Cancel and review again");
    await frame(page, "change-stale");
    await page.keyboard.press("Escape");
    for (const t of [f.parent, f.child, match]) expect((await f.read(t.id)).groupId).toBe(f.source.id);
  } finally { await f.close(); }
});

test("a lost Group move response refreshes without replaying the write", async ({ page }) => {
  const f = await setup(page);
  try {
    await f.visit("group");
    await page.locator(`[data-select-group="${f.source.id}"]`).click();
    const row = page.locator(`[data-group-row-id="${f.parent.id}"]`);
    await row.locator("[data-group-ticket]").press("Shift+F10");
    await page.getByRole("menuitem", { name: "Change Group…" }).click();
    await page.getByRole("radio", { name: f.target.name }).check();
    await page.locator("#ux-submit-button").click();
    await expect(page.locator(".group-impact-list li")).toHaveCount(2);
    let writes = 0;
    await page.route("**/group-memberships", async route => {
      writes++;
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort();
    });
    await page.locator("#ux-submit-button").click();
    await expect(page.locator("#ux-dialog")).toContainText("Group membership result unknown");
    await frame(page, "change-lost-response");
    await page.keyboard.press("Escape");
    await expect(row).toHaveCount(0);
    expect(writes).toBe(1);
    expect((await f.read(f.child.id)).groupId).toBe(f.target.id);
    expect((await f.read(f.other.id)).groupId).toBe(f.source.id);
  } finally { await f.close(); }
});

for (const locale of ["en-US", "ja-JP"]) test.describe(locale, () => {
  test.use({ locale, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const ja = locale === "ja-JP";
  test("Flow card menu keeps Tasks and graph controls separate", async ({ page }) => {
    const f = await setup(page);
    try {
      const name = "flow-" + locale;
      const task = await page.request.post(`${f.baseUrl}/api/tickets/${f.other.id}/tasks`, {
        data: { bodyMarkdown: "Check estimate" },
      });
      expect(task.status()).toBe(201);
      await f.ticket("Approve", { blockerIds: [f.other.id] });
      await f.visit("flow");
      const title = page.locator("#flow-open-ticket-" + f.other.id);
      const toggle = page.locator("#flow-toggle-tasks-" + f.other.id);
      await toggle.click();
      await expect(page.locator(".flow-task")).toBeVisible();
      const menu = page.getByRole("menu");
      for (const control of [toggle, page.locator(".flow-task"), page.locator(".flow-graph"), page.locator(".flow-wires path").first()]) {
        await control.dispatchEvent("contextmenu", { bubbles: true });
        await expect(menu).toHaveCount(0);
      }
      await title.focus();
      await frame(page, name + "-input");
      await title.press("Shift+F10");
      if (capture !== "before") await expect(menu).toBeVisible();
      await frame(page, name + "-keyboard");
      if (capture === "before") return;
      await page.keyboard.press("Escape");
      await expect(title).toBeFocused();
      await title.click({ button: "right" });
      await page.getByRole("menuitem", { name: ja ? "グループから解除…" : "Remove from Group…" }).click();
      await expect(page.locator(".group-impact-list li")).toHaveCount(1);
      await frame(page, name + "-review");
      await page.locator("#ux-submit-button").click();
      await expect(page.locator("#ux-dialog")).toBeHidden();
      expect((await f.read(f.other.id)).groupId).toBeNull();
      await expect(page.locator(".flow-task")).toBeVisible();
      await expect(page.locator(".flow-wires .flow-edge-blocker")).toHaveCount(1);
      await title.press("Shift+F10");
      await expect(page.getByRole("menuitem", { name: ja ? "グループに追加…" : "Add to Group…" })).toBeVisible();
      await frame(page, name + "-refreshed");
      await page.keyboard.press("Escape");
      await title.press("Enter");
      await expect(page.locator("#editor-dialog")).toBeVisible();
    } finally { await f.close(); }
  });
  for (const adding of [true, false]) test(`row shortcut ${adding ? "add" : "remove"}`, async ({ page }) => {
    const f = await setup(page);
    try {
      const name = `row-${adding ? "add" : "remove"}-${locale}`;
      const checked = adding ? await f.ticket("Notes", { groupId: null }) : f.other;
      const shortcut = adding ? await f.ticket("Draft", { groupId: null }) : f.parent;
      await f.visit("group");
      await page.locator(`[data-select-group="${adding ? "ungrouped" : f.source.id}"]`).click();
      const row = (id: number) => page.locator(`[data-group-row-id="${id}"]`);
      await row(checked.id).getByRole("checkbox").check();
      const button = row(shortcut.id).locator(adding ? "[data-context-add-group]" : "[data-group-remove]");
      await button.hover();
      await frame(page, name + "-hover");
      if (capture !== "before") {
        await expect(button).toHaveAccessibleName(ja ? /この行/ : /this row/i);
        await expect(button).toHaveAttribute("title", await button.getAttribute("aria-label") ?? "");
      }
      await button.click();
      if (adding) {
        await page.getByRole("radio", { name: f.target.name }).check();
        await page.locator("#ux-submit-button").click();
      }
      await expect(page.locator(".group-impact-list li")).toHaveCount(adding ? 1 : 2);
      await frame(page, name + "-review");
      await page.locator("#ux-submit-button").click();
      await expect(row(shortcut.id)).toHaveCount(0);
      await expect(row(checked.id).getByRole("checkbox")).toBeChecked();
      expect((await f.read(checked.id)).groupId).toBe(adding ? null : f.source.id);
      expect((await f.read(shortcut.id)).groupId).toBe(adding ? f.target.id : null);
      await frame(page, name + "-saved");
    } finally { await f.close(); }
  });
  test("Kanban single and Group bulk removal use the reviewed family", async ({ page }) => {
    const f = await setup(page);
    try {
      await f.visit("");
      const remove = page.getByRole("menuitem", { name: ja ? "グループから解除…" : "Remove from Group…" });
      await page.locator(`.ticket-card[data-ticket-id="${f.parent.id}"] .ticket-link`).press("Shift+F10");
      await remove.click();
      await expect(page.locator(".group-impact-list li")).toHaveCount(2);
      await page.keyboard.press("Escape");
      await f.visit("group");
      await page.locator(`[data-select-group="${f.source.id}"]`).click();
      const row = (id: number) => page.locator(`[data-group-row-id="${id}"]`);
      for (const t of [f.parent, f.child]) await row(t.id).getByRole("checkbox").check();
      await row(f.child.id).locator("[data-group-ticket]").press("Shift+F10");
      await remove.click();
      await expect(page.locator(".group-impact-list li")).toHaveCount(2);
      await page.locator("#ux-submit-button").click();
      await expect(row(f.parent.id)).toHaveCount(0);
      expect((await f.read(f.child.id)).groupId).toBeNull();
      expect((await f.read(f.other.id)).groupId).toBe(f.source.id);
    } finally { await f.close(); }
  });
  for (const action of ["remove", "change"]) test(`${action} selected families`, async ({ page }) => {
    const f = await setup(page);
    try {
      const change = action === "change";
      const name = `${action}-${locale}`;
      await f.visit("list");
      const row = (id: number) => page.locator(`[data-list-row-ticket-id="${id}"]`);
      for (const t of [f.parent, f.other]) await row(t.id).getByRole("checkbox").check();
      await frame(page, name + "-input");
      const open = () => row(f.parent.id).locator(".list-ticket-link").click({ button: "right" });
      await open();
      await expect(page.getByRole("menu")).toBeVisible();
      await frame(page, name + "-menu");
      if (capture === "before") return;
      const review = async () => {
        if (change) {
          await page.getByRole("menuitem", { name: ja ? "グループを変更…" : "Change Group…" }).click();
          await page.getByRole("radio", { name: f.target.name }).check();
          await frame(page, name + "-picker");
          await page.locator("#ux-submit-button").click();
        } else {
          await page.getByRole("menuitem", { name: ja ? "グループから解除…" : "Remove from Group…" }).click();
        }
        await expect(page.locator(".group-impact-list li")).toHaveCount(3);
        await expect(page.locator(".group-impact-list")).toContainText("Sketch");
      };
      await review();
      await frame(page, name + "-review");
      await page.keyboard.press("Escape");
      await expect(page.locator("#ux-dialog")).toBeHidden();
      expect((await f.read(f.child.id)).groupId).toBe(f.source.id);
      await frame(page, name + "-cancel");
      await open();
      await review();
      await page.locator("#ux-submit-button").click();
      await expect(page.locator("#ux-dialog")).toBeHidden();
      await page.reload();
      await expect(row(f.parent.id)).toBeVisible();
      for (const t of [f.parent, f.child, f.other]) expect((await f.read(t.id)).groupId).toBe(change ? f.target.id : null);
      await frame(page, name + "-reload");
    } finally { await f.close(); }
  });
});
