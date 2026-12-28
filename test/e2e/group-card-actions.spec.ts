import { expect, test, type Page } from "@playwright/test";
import { createBoard, createTicket, startTestApp } from "./helpers.js";

async function fixture(page: Page) {
  const runtime = await startTestApp(page);
  const { baseUrl } = runtime;
  const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Triage", laneNames: ["Inbox", "Ready"] });
  const makeGroup = async (name: string) => {
    const response = await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name } });
    expect(response.status()).toBe(201);
    return response.json();
  };
  const makeTicket = (title: string, extra = {}) =>
    createTicket(page.request, baseUrl, board.id, { title, laneId: lanes[0].id, ...extra });
  const read = async (id: number) => (await page.request.get(`${baseUrl}/api/tickets/${id}`)).json();
  const view = (name: string) => page.goto(`${baseUrl}/boards/${board.id}${name === "kanban" ? "" : `/${name}`}`);
  const groupRow = (id: number) => page.locator(`[data-group-row-id="${id}"]`);
  const groupTitle = (id: number) => groupRow(id).locator("[data-group-ticket]");
  const dialog = page.locator("#ux-dialog");
  async function reviewGroup(name: string) {
    await dialog.getByRole("searchbox", { name: "Filter Groups by name" }).fill(name);
    await dialog.getByRole("radio", { name, exact: true }).check();
    await dialog.getByRole("button", { name: "Review", exact: true }).click();
    await expect(dialog.locator(".group-impact-list")).toBeVisible();
  }
  return { ...runtime, board, lanes, makeGroup, makeTicket, read, view, groupRow, groupTitle, dialog, reviewGroup };
}

for (const committed of [false, true]) {
  test(`Group row removal reconciles ${committed ? "a lost response" : "a server error"} without retrying`, async ({ page }) => {
    const f = await fixture(page);
    try {
      const group = await f.makeGroup("Delivery");
      const parent = await f.makeTicket("Prepare release", { groupId: group.id });
      const child = await f.makeTicket("Review notes", { parentTicketId: parent.id });
      const other = await f.makeTicket("Check schedule", { groupId: group.id });
      await f.view("group");
      const remove = page.locator(`[data-group-remove="${parent.id}"]`);
      await remove.press("Enter");
      await expect(f.dialog.locator(".group-impact-list li")).toHaveCount(2);
      const evidence = process.env.GROUP_ERROR_EVIDENCE;
      const capture = async (step: string) => {
        if (evidence && !committed) await page.screenshot({
          path: `docs/development/evidence/group-error-focus/${step}-${evidence}.png`, animations: "disabled",
        });
      };
      await capture("confirm");
      let writes = 0;
      await page.route("**/group-memberships", async route => {
        writes++;
        if (!committed) return route.fulfill({ status: 500, json: { error: "Save failed" } });
        expect((await route.fetch()).ok()).toBe(true);
        await route.abort();
      });
      const refreshed = page.waitForResponse(`${f.baseUrl}/api/groups/${group.id}`);
      await page.locator("#ux-submit-button").press("Enter");
      await refreshed;
      await expect(page.locator("#toast")).toContainText("Reload and check Group membership before trying again.");
      await capture("result");
      if (committed) {
        await expect(remove).toHaveCount(0);
        await expect(page.locator(".group-error")).toBeEmpty();
      } else {
        await expect(page.locator(".group-error")).toContainText("Save failed");
        await expect(remove).toBeFocused();
      }
      await page.reload();
      await expect(f.groupTitle(other.id)).toBeVisible();
      await expect(remove).toHaveCount(committed ? 0 : 1);
      for (const ticket of [parent, child]) expect((await f.read(ticket.id)).groupId).toBe(committed ? null : group.id);
      expect((await f.read(child.id)).parentTicketId).toBe(parent.id);
      expect((await f.read(other.id)).groupId).toBe(group.id);
      expect(writes).toBe(1);
    } finally { await f.close(); }
  });
}

test("a late row removal error does not follow the user to another Group", async ({ page }) => {
  const f = await fixture(page);
  try {
    const first = await f.makeGroup("Delivery");
    const second = await f.makeGroup("Planning");
    const ticket = await f.makeTicket("Prepare release", { groupId: first.id });
    const other = await f.makeTicket("Check schedule", { groupId: second.id });
    await f.view("group");
    await page.locator(`[data-select-group="${first.id}"]`).click();
    await page.locator(`[data-group-remove="${ticket.id}"]`).press("Enter");
    const pending = page.waitForEvent("request", request => request.url().endsWith("/group-memberships"));
    const failed = page.waitForResponse("**/group-memberships");
    await page.route("**/group-memberships", async route => {
      await f.groupTitle(other.id).waitFor();
      await route.fulfill({ status: 500, json: { error: "Save failed" } });
    });
    await page.locator("#ux-submit-button").press("Enter");
    await pending;
    const switcher = page.locator(`[data-select-group="${second.id}"]`);
    await switcher.press("Enter");
    await (await failed).finished();
    await expect(f.groupTitle(other.id)).toBeVisible();
    await expect(switcher).toBeFocused();
    await expect(page.locator(".group-error")).toBeEmpty();
    expect((await f.read(ticket.id)).groupId).toBe(first.id);
    expect((await f.read(other.id)).groupId).toBe(second.id);
  } finally { await f.close(); }
});

test("Group range selection follows displayed rows and context actions save only that range", async ({ page }) => {
  const f = await fixture(page);
  try {
    const group = await f.makeGroup("Release work");
    const first = await f.makeTicket("First", { groupId: group.id });
    const second = await f.makeTicket("Second", { groupId: group.id });
    const third = await f.makeTicket("Third", { groupId: group.id });
    await f.view("group");
    await expect(f.groupTitle(first.id)).toBeVisible();
    expect((await f.groupRow(first.id).locator(".ticket-hierarchy-copy").boundingBox())?.width ?? 0).toBeGreaterThan(140);
    await f.groupRow(first.id).getByRole("checkbox").check();
    await f.groupTitle(third.id).click({ modifiers: ["Shift"] });
    await expect(page.locator(".group-ticket-row.is-selected")).toHaveCount(3);
    await f.groupTitle(second.id).click({ modifiers: ["ControlOrMeta"] });
    await expect(page.locator(".group-ticket-row.is-selected")).toHaveCount(2);
    await f.groupTitle(third.id).press("Shift+F10");
    await expect(page.getByRole("menu", { name: "2 selected", exact: true })).toBeVisible();
    await page.getByRole("menuitem", { name: "Change priority" }).hover();
    await page.getByRole("menuitem", { name: "High", exact: true }).click();
    await expect(page.locator("#toast")).toContainText("Priority changed for 2 tickets");
    await expect(f.groupRow(first.id).locator(".ticket-priority-high")).toBeVisible();
    await expect(f.groupRow(third.id).locator(".ticket-priority-high")).toBeVisible();
    expect((await f.read(second.id)).priority).toBe(2);
    for (const ticket of [first, third]) {
      expect(await f.read(ticket.id)).toMatchObject({ groupId: group.id, priority: 3 });
    }
    await page.reload();
    await expect(f.groupRow(first.id).locator(".ticket-priority-high")).toBeVisible();
    await f.groupTitle(second.id).click();
    await expect(page.locator("#editor-dialog")).toBeVisible();
  } finally { await f.close(); }
});

test("Group bulk assignment reviews hidden relatives and retains No Group after the last assignment", async ({ page }) => {
  const f = await fixture(page);
  try {
    const group = await f.makeGroup("Release destination");
    const parent = await f.makeTicket("Related parent");
    const child = await f.makeTicket("Triage child", { parentTicketId: parent.id });
    const single = await f.makeTicket("Triage standalone");
    await f.view("group");
    await page.locator('[data-select-group="ungrouped"]').click();
    await page.locator("#search-input").fill("Triage ");
    await expect(f.groupRow(parent.id)).toHaveClass(/group-ticket-context/);
    await expect(f.groupRow(parent.id).getByRole("checkbox")).toHaveCount(0);
    await f.groupRow(child.id).getByRole("checkbox").check();
    await f.groupTitle(single.id).click({ modifiers: ["Shift"] });
    await f.groupTitle(single.id).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Add to Group…" }).click();
    await f.reviewGroup(group.name);
    await expect(f.dialog).toContainText("2 selected · 1 additional parent/child tickets");
    await expect(f.dialog.locator(".group-impact-list li")).toHaveCount(3);
    await f.dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.locator(".group-ticket-row.is-selected")).toHaveCount(2);
    expect((await f.read(child.id)).groupId).toBeNull();
    await page.locator(".group-ticket-toolbar [data-context-add-group]").click();
    await f.reviewGroup(group.name);
    await f.dialog.getByRole("button", { name: "Add to Group", exact: true }).click();
    await expect(f.dialog).toBeHidden();
    await expect(page.locator('[data-select-group="ungrouped"]')).toHaveAttribute("aria-current", "true");
    await expect(page.getByText("No unassigned tickets.", { exact: true })).toBeVisible();
    await expect(page.locator("#search-input")).toHaveValue("Triage ");
    for (const ticket of [parent, child, single]) expect((await f.read(ticket.id)).groupId).toBe(group.id);
  } finally { await f.close(); }
});

test("Group row shortcut assigns just its own ticket while other rows stay selected", async ({ page }) => {
  const f = await fixture(page);
  try {
    const group = await f.makeGroup("Destination");
    const checked = await f.makeTicket("Checked");
    const shortcut = await f.makeTicket("Shortcut");
    await f.view("group");
    await page.locator('[data-select-group="ungrouped"]').click();
    await f.groupRow(checked.id).getByRole("checkbox").check();
    await f.groupRow(shortcut.id).getByRole("button", { name: "Add to Group…" }).click();
    await f.reviewGroup(group.name);
    await expect(f.dialog.locator(".group-impact-list li")).toHaveText([`#${shortcut.id} Shortcut`]);
    await f.dialog.getByRole("button", { name: "Add to Group", exact: true }).click();
    await expect(f.groupRow(shortcut.id)).toHaveCount(0);
    await expect(f.groupTitle(checked.id)).toBeFocused();
    await expect(f.groupRow(checked.id).getByRole("checkbox")).toBeChecked();
    expect((await f.read(checked.id)).groupId).toBeNull();
  } finally { await f.close(); }
});

test("Kanban card assignment retains the lane and rejects a moved Group after preview", async ({ page }) => {
  const f = await fixture(page);
  try {
    const earlier = await f.makeGroup("First destination");
    const later = await f.makeGroup("Other destination");
    const ticket = await f.makeTicket("Triage from Kanban");
    await f.view("kanban");
    const card = page.locator(`.ticket-card[data-ticket-id="${ticket.id}"]`);
    await card.getByRole("button", { name: ticket.title, exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Add to Group…" }).click();
    await f.reviewGroup(earlier.name);
    expect((await page.request.patch(`${f.baseUrl}/api/boards/${f.board.id}/group-memberships`, {
      data: { ticketIds: [ticket.id], groupId: later.id },
    })).ok()).toBe(true);
    await f.dialog.getByRole("button", { name: "Add to Group", exact: true }).click();
    await expect(f.dialog.getByRole("alert")).toContainText("Group membership changed");
    await f.dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await f.read(ticket.id)).toMatchObject({ groupId: later.id, laneId: f.lanes[0].id });
    const fresh = await f.makeTicket("Second card");
    const freshTitle = page.locator(`.ticket-card[data-ticket-id="${fresh.id}"] .ticket-link`);
    await freshTitle.press("Shift+F10");
    await page.getByRole("menuitem", { name: "Add to Group…" }).click();
    await f.reviewGroup(earlier.name);
    await f.dialog.getByRole("button", { name: "Add to Group", exact: true }).click();
    await expect(f.dialog).toBeHidden();
    await expect(freshTitle).toBeInViewport();
    expect(await f.read(fresh.id)).toMatchObject({ groupId: earlier.id, laneId: f.lanes[0].id });
  } finally { await f.close(); }
});

test("Group keeps the selection when a failed write leaves the tickets unassigned", async ({ page }) => {
  const f = await fixture(page);
  try {
    const group = await f.makeGroup("Destination");
    const ticket = await f.makeTicket("Still unassigned");
    await f.view("group");
    await page.locator('[data-select-group="ungrouped"]').click();
    await f.groupTitle(ticket.id).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Add to Group…" }).click();
    await f.reviewGroup(group.name);
    let attempts = 0;
    await page.route("**/group-memberships", route => {
      attempts++;
      return route.fulfill({ status: 500, json: { error: "Write failed" } });
    });
    await f.dialog.getByRole("button", { name: "Add to Group", exact: true }).click();
    await expect(f.dialog).toContainText("Group addition result unknown");
    await page.keyboard.press("Escape");
    await expect(f.groupRow(ticket.id).getByRole("checkbox")).toBeChecked();
    expect((await f.read(ticket.id)).groupId).toBeNull();
    expect(attempts).toBe(1);
  } finally { await f.close(); }
});

test("List toolbar assigns selected unassigned tickets and keeps the current filter", async ({ page }) => {
  const f = await fixture(page);
  try {
    const group = await f.makeGroup("Destination");
    const first = await f.makeTicket("Triage first");
    const second = await f.makeTicket("Triage second");
    const other = await f.makeTicket("Unrelated");
    await f.view("list");
    await page.locator("#search-input").fill("Triage");
    const checks = page.locator("#list-board [data-list-ticket-id]");
    await expect(checks).toHaveCount(2);
    await page.locator("#list-select-all").check();
    await page.locator("#list-bulk-add-group").click();
    await f.reviewGroup(group.name);
    await f.dialog.getByRole("button", { name: "Add to Group", exact: true }).click();
    await expect(f.dialog).toBeHidden();
    await expect(checks).toHaveCount(2);
    await expect(page.locator("#search-input")).toHaveValue("Triage");
    await expect(page.locator("#list-bulk-add-group")).toHaveCount(0);
    for (const ticket of [first, second]) expect((await f.read(ticket.id)).groupId).toBe(group.id);
    expect((await f.read(other.id)).groupId).toBeNull();
  } finally { await f.close(); }
});
