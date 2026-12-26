import { expect, test } from "@playwright/test";
import { createBoard, createCompletionLane, createTicket, startTestApp, showCurrentTicket } from "./helpers.js";

test("Group keeps completed work visible and aligns completion and archive markers in both languages", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Mixed status", laneNames: ["Todo"] });
    const done = await createCompletionLane(page.request, baseUrl, board.id);
    const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Release" } })).json();
    const parent = await createTicket(page.request, baseUrl, board.id, { laneId: done.id, title: "Completed parent", groupId: group.id });
    const child = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Open child", parentTicketId: parent.id });
    const completedChild = await createTicket(page.request, baseUrl, board.id, { laneId: done.id, title: "Completed child", parentTicketId: parent.id });
    const standalone = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Open standalone", groupId: group.id });
    const archived = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Archived open", groupId: group.id, isArchived: true });
    const both = await createTicket(page.request, baseUrl, board.id, { laneId: done.id, title: "Archived completed", groupId: group.id, isArchived: true });
    const savedBefore = await (await page.request.get(`${baseUrl}/api/boards/${board.id}/tickets?groupId=${group.id}&archived=all`)).json();
    const row = (id: number) => page.locator(".group-ticket-row").filter({ has: page.locator(`[data-group-ticket="${id}"]`) });
    const titleBounds = async (id: number) => page.locator(`[data-group-ticket="${id}"]`).boundingBox();
    const left = async (id: number, selector: string) => (await row(id).locator(selector).boundingBox())!.x;
    await page.goto(`${baseUrl}/boards/${board.id}/group`);

    for (const locale of ["en", "ja"]) {
      if (locale === "ja") {
        await page.locator("#board-settings-toggle-button").click();
        await page.locator("#language-select").selectOption(locale);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
      }
      await expect(page.locator(".group-ticket-row")).toHaveCount(4);
      await expect(row(parent.id)).toBeVisible();
      await expect(row(completedChild.id)).toBeVisible();
      await expect(row(child.id)).toBeVisible();
      await expect(row(archived.id)).toHaveCount(0);
      await expect(row(both.id)).toHaveCount(0);

      const resolvedLabel = locale === "ja" ? "完了" : "Resolved";
      const archivedLabel = locale === "ja" ? "アーカイブ済み" : "Archived";
      for (const id of [parent.id, completedChild.id]) {
        await expect(row(id).locator(".ticket-status-icon-resolved")).toHaveAttribute("aria-label", resolvedLabel);
        await expect(row(id).locator(".ticket-status-icon-resolved")).toHaveAttribute("title", resolvedLabel);
      }
      await expect(row(child.id).locator(".ticket-status-icon-resolved")).toHaveCount(0);
      const parentStyle = await row(parent.id).locator(".group-ticket-title").evaluate(e => ({ color: getComputedStyle(e).color, weight: Number(getComputedStyle(e).fontWeight) }));
      const childStyle = await row(child.id).locator(".group-ticket-title").evaluate(e => ({ color: getComputedStyle(e).color, weight: Number(getComputedStyle(e).fontWeight) }));
      expect(childStyle.color).not.toBe(parentStyle.color);
      expect(childStyle.weight).toBe(parentStyle.weight);
      const before = await Promise.all([parent.id, child.id, completedChild.id, standalone.id].map(titleBounds));

      await page.locator("#include-archived-filter").click();
      await expect(page.locator(".group-ticket-row")).toHaveCount(6);
      expect(await Promise.all([parent.id, child.id, completedChild.id, standalone.id].map(titleBounds))).toEqual(before);
      for (const id of [archived.id, both.id]) {
        await expect(row(id).locator(".ticket-status-icon-archived")).toHaveAttribute("aria-label", archivedLabel);
        await expect(row(id).locator(".ticket-status-icon-archived")).toHaveAttribute("title", archivedLabel);
      }
      const doneX = await left(parent.id, ".ticket-status-icon-resolved");
      expect(await left(completedChild.id, ".ticket-status-icon-resolved")).toBeCloseTo(doneX, 1);
      expect(await left(both.id, ".ticket-status-icon-resolved")).toBeCloseTo(doneX, 1);
      const archiveX = await left(archived.id, ".ticket-status-icon-archived");
      expect(await left(both.id, ".ticket-status-icon-archived")).toBeCloseTo(archiveX, 1);
      expect(archiveX).toBeGreaterThan(doneX);
      const laneX = await left(parent.id, ".group-ticket-meta");
      for (const id of [child.id, completedChild.id, standalone.id, archived.id, both.id]) {
        expect(await left(id, ".group-ticket-meta")).toBeCloseTo(laneX, 1);
      }
      await page.locator("#include-archived-filter").click();
      await expect(page.locator(".group-ticket-row")).toHaveCount(4);
      expect(await Promise.all([parent.id, child.id, completedChild.id, standalone.id].map(titleBounds))).toEqual(before);
    }
    expect(await (await page.request.get(`${baseUrl}/api/boards/${board.id}/tickets?groupId=${group.id}&archived=all`)).json()).toEqual(savedBefore);
  } finally { await close(); }
});

test("Group creation keeps title focus and replays a board update received during refresh", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Group board", laneNames: ["Todo"] });
    await page.addInitScript(() => {
      // Deliver the creation event at a deterministic point in the board read.
      Object.assign(window, { EventSource: class extends EventTarget {
        constructor() {
          super();
          window.addEventListener("deliver-update", () => this.dispatchEvent(new MessageEvent("board_updated", { data: "{}" })));
        }
        close() {}
      } });
    });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await page.getByRole("button", { name: "Add Group", exact: true }).click();
    await page.getByLabel("Group name", { exact: true }).fill("Release");
    let reads = 0;
    await page.route(`${baseUrl}/api/boards/${board.id}`, async route => {
      if (++reads === 1) await page.evaluate(() => window.dispatchEvent(new Event("deliver-update")));
      await route.continue();
    });
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect.poll(() => reads).toBe(2);
    await expect(page.locator(".group-name")).toHaveText("Release");
    await expect(page.locator('[data-group-action="rename-title"]')).toBeFocused();
    const { groups } = await (await page.request.get(`${baseUrl}/api/boards/${board.id}/groups`)).json();
    expect(groups).toHaveLength(1);
    await expect(page).toHaveURL(`${baseUrl}/groups/${groups[0].id}`);
  } finally { await close(); }
});

test("Groups create, describe, search whole parent/child sets and remove with confirmation", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Group board", laneNames: ["Todo"] });
    const parent = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Visible parent" });
    const child = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Visible child", parentTicketId: parent.id });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await expect(page.locator(".group-list-controls")).toHaveCount(0);
    await expect(page.locator(".group-result-count")).toHaveText("2 tickets");
    await expect(page.locator(".group-ticket-count, .group-choice small, .ticket-filter-scope")).toHaveCount(0);
    await page.locator("#search-input").fill("Visible child");
    await expect(page.locator(".group-result-count")).toHaveText("1 matching + 1 reference parent · 2 searchable");
    await page.locator("#search-clear-button").click();
    await expect(page.locator(".group-result-count")).toHaveText("2 tickets");
    await expect(page.getByRole("button", { name: "Add Group", exact: true })).toHaveText("Add Group");
    await page.getByRole("button", { name: "Add Group", exact: true }).click();
    await page.getByLabel("Group name", { exact: true }).fill("Release");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator(".group-name")).toHaveText("Release");
    await expect(page.locator(".group-list-controls")).toBeVisible();
    await expect(page.locator('[data-group-action="rename-title"]')).toBeFocused();
    await page.getByRole("button", { name: "Add description", exact: true }).click();
    await page.locator('[name="description"]').fill("**Scope** and [reference](https://example.com)");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(page.locator(".group-description-preview strong")).toHaveText("Scope");
    await page.locator('[data-group-form="description"]').getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".group-description strong")).toHaveText("Scope");
    await page.getByRole("button", { name: "Add existing tickets", exact: true }).click();
    await page.getByRole("combobox", { name: "Find unassigned tickets" }).fill("Visible child");
    await page.locator(`[data-group-pick="${child.id}"]`).click();
    await page.getByRole("button", { name: "Add 2 tickets", exact: true }).click();
    await expect(page.locator(`[data-group-ticket="${parent.id}"]`)).toBeVisible();
    await expect(page.locator(`[data-group-ticket="${child.id}"]`)).toBeVisible();
    await expect(page.locator("[data-group-remove]")).toHaveCount(1);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.locator("[data-group-remove]").click();
    await expect(page.locator("#ux-fields")).toContainText("Visible parent");
    const textColor = await page.locator("body").evaluate((body) => getComputedStyle(body).color);
    await expect(page.locator("#ux-title")).toHaveCSS("color", textColor);
    await expect(page.locator("#ux-fields .group-impact-list li").first()).toHaveCSS("color", textColor);
    await page.locator("#ux-cancel-button").click();
    await expect(page.locator(".group-ticket-family")).toHaveCount(1);
    await page.locator("[data-group-remove]").click();
    await page.locator("#ux-submit-button").click();
    await expect(page.locator(".group-ticket-family")).toHaveCount(0);
    const saved = await (await page.request.get(`${baseUrl}/api/tickets/${child.id}`)).json();
    expect(saved.groupId).toBeNull(); expect(saved.parentTicketId).toBe(parent.id);
    await page.getByRole("button", { name: "Delete empty Group", exact: true }).click();
    await page.locator("#ux-submit-button").click();
    await expect(page.locator(".group-choice")).toHaveCount(1);
    await expect(page.locator('[data-select-group="ungrouped"]')).toHaveAttribute("aria-current", "true");
    await expect(page.locator(`[data-group-ticket="${child.id}"]`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Show all Groups", exact: true })).toHaveCount(0);
  } finally { await close(); }
});

test("adding existing tickets preserves a Group assigned after selection", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Membership race", laneNames: ["Todo"] });
    const boardUrl = `${baseUrl}/api/boards/${board.id}`;
    const groupUrl = `${boardUrl}/groups`;
    const destination = await page.request.post(groupUrl, { data: { name: "Destination" } });
    const other = await page.request.post(groupUrl, { data: { name: "Concurrent Group" } });
    expect(destination.status()).toBe(201);
    expect(other.status()).toBe(201);
    const destinationId = (await destination.json()).id;
    const otherId = (await other.json()).id;
    const ticket = await createTicket(page.request, baseUrl, board.id, { title: "Selected ticket", laneId: lanes[0].id });
    const membershipUrl = `${boardUrl}/group-memberships`;
    let browserWrites = 0;
    page.on("request", request => {
      if (request.method() === "PATCH" && request.url() === membershipUrl) browserWrites++;
    });
    await page.route(`${membershipUrl}/preview`, async route => {
      // The candidate is selected as ungrouped. Another client writes before the preview reads it.
      const assignment = await page.request.patch(membershipUrl, { data: { ticketIds: [ticket.id], groupId: otherId } });
      expect(assignment.status()).toBe(200);
      await route.continue();
    });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await page.locator(`[data-select-group="${destinationId}"]`).click();
    await page.getByRole("button", { name: "Add existing tickets", exact: true }).click();
    await page.getByRole("combobox", { name: "Find unassigned tickets" }).fill(ticket.title);
    await page.locator(`[data-group-pick="${ticket.id}"]`).click();
    const submit = page.locator('[data-group-form="members"] button[type="submit"]');
    await submit.click();
    await expect(page.getByText("Ticket relationships or Group membership changed. Cancel and search again before adding.", { exact: true })).toBeVisible();
    await expect(submit).toBeEnabled();
    const item = `${baseUrl}/api/tickets/${ticket.id}`;
    expect((await (await page.request.get(item)).json()).groupId).toBe(otherId);
    expect(browserWrites).toBe(0);
    const { activity } = await (await page.request.get(item + "/activity")).json();
    expect(activity.filter((row: { action: string }) => row.action === "ticket_group_changed")).toHaveLength(1);
  } finally { await close(); }
});

test("Group creates tickets through existing editor and opens from ticket details", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Editor Group", laneNames: ["Todo"] });
    const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Beta" } })).json();
    await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Alpha" } });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await page.locator("#group-sort-groups-name").click();
    await expect(page.locator(".group-choice").first()).toContainText("Alpha");
    await page.reload();
    await expect(page.locator("#group-sort-groups-name")).toHaveAttribute("aria-label", "Name, sorted ascending");
    await page.locator("#group-sort-groups-name").click();
    await expect(page.locator(".group-choice").first()).toContainText("Beta");
    await expect(page.locator("#group-sort-groups-name")).toBeFocused();
    await page.locator("#group-sort-groups-createdAt").click();
    await expect(page.locator(".group-choice").first()).toContainText("Beta");
    await page.locator("#group-sort-groups-createdAt").click();
    await expect(page.locator(".group-choice").first()).toContainText("Alpha");
    await page.locator(`[data-select-group="${group.id}"]`).click();
    await page.getByRole("button", { name: "Create ticket", exact: true }).click();
    await expect(page.locator(".editor-group-context")).toContainText("Beta");
    await page.locator("#ticket-title").fill("Created in Beta");
    await page.locator("#save-ticket-button").click();
    await expect(page.locator("#editor-dialog")).not.toBeVisible();
    await expect(page.locator(".group-ticket-title")).toContainText("Created in Beta");
    await page.locator("[data-group-ticket]").click();
    await showCurrentTicket(page);
    await expect(page.locator("[data-ticket-group]")).toHaveText("Beta");
    await page.locator("[data-ticket-group]").click();
    await expect(page.locator("#editor-dialog")).not.toBeVisible();
    await expect(page.locator(".group-name")).toHaveText("Beta");
  } finally { await close(); }
});

test("editor Group conflicts cancel atomically and select a Group for all affected tickets", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Conflicts", laneNames: ["Todo"] });
    const makeGroup = async (name: string) => (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name } })).json();
    const a = await makeGroup("Group A"), b = await makeGroup("Group B");
    const parent = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Parent A", groupId: a.id });
    const child = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Child B", groupId: b.id });
    await page.goto(`${baseUrl}/tickets/${parent.id}`);
    await page.locator("#header-edit-button").click();
    await page.locator("#ticket-title").fill("Parent changed atomically");
    await page.locator("#ticket-relation-add-button").click();
    await page.locator('[data-relation-add-type="child"]').click();
    await page.locator("#ticket-child-search").fill("Child B");
    await expect(page.locator(`#ticket-child-options [data-child-id="${child.id}"]`)).toBeVisible();
    await page.locator("#ticket-child-search").press("Enter");
    await page.locator("#save-ticket-button").click();
    await expect(page.locator("#ux-title")).toContainText("Which Group");
    await page.keyboard.press("Control+Enter");
    await expect(page.locator("#ux-dialog")).toBeVisible();
    await expect(page.locator("#ux-submit-button")).toBeHidden();
    await page.locator("#ux-cancel-button").click();
    let saved = await (await page.request.get(`${baseUrl}/api/tickets/${parent.id}`)).json();
    expect(saved.title).toBe("Parent A"); expect(saved.children).toEqual([]);
    await page.locator("#save-ticket-button").click();
    await page.locator(`[data-resolve-group="${b.id}"]`).click();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view-meta [data-ticket-group]")).toHaveText("Group B");
    saved = await (await page.request.get(`${baseUrl}/api/tickets/${parent.id}`)).json();
    expect(saved.title).toBe("Parent changed atomically"); expect(saved.children.map((t: {id: number}) => t.id)).toEqual([child.id]); expect(saved.groupId).toBe(b.id);
  } finally { await close(); }
});

test("inactive Group detail links reveal All and duplicate names stay editable", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Inactive Group", laneNames: ["Todo"] });
    const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Old work" } })).json();
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Archived work", groupId: group.id, isArchived: true });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await expect(page.locator(".group-choice")).toHaveCount(0);
    await expect(page.locator(".group-choices")).toContainText("No active Groups");
    await expect(page.locator(".group-content-panel")).not.toContainText("Create a Group");
    await page.getByRole("button", { name: "Show all Groups", exact: true }).click();
    await expect(page.locator(".group-choice")).toHaveCount(1);
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await showCurrentTicket(page);
    await page.locator("[data-ticket-group]").click();
    await expect(page.getByRole("button", { name: "All", exact: true })).toHaveClass("active");
    await expect(page.locator(".group-name")).toHaveText("Old work");
    await page.locator("#include-archived-filter").click();
    await expect(page.locator(`[data-group-ticket="${ticket.id}"]`)).toBeVisible();
    await page.getByRole("button", { name: "Add Group", exact: true }).click();
    await page.getByLabel("Group name", { exact: true }).fill("Old work");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator(".group-error")).not.toBeEmpty();
    await expect(page.getByLabel("Group name", { exact: true })).toHaveValue("Old work");
    await page.getByLabel("Group name", { exact: true }).fill("New work");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.locator(".group-name")).toHaveText("New work");
    await page.screenshot({ path: "/tmp/kanbalone-group-ui.png", fullPage: true });
  } finally { await close(); }
});

test("Group description save shortcuts preserve newline, IME and failed drafts", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let release = () => {};
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Shortcut board", laneNames: ["Todo"] });
    const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Scope" } })).json();
    const endpoint = `${baseUrl}/api/groups/${group.id}`;
    let writes = 0;
    page.on("request", request => { if (request.url() === endpoint && request.method() === "PATCH") writes++; });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await page.locator('[data-group-action="edit-description"]').click();
    const draft = page.locator('[name="description"]');
    await draft.fill("First line");
    await draft.press("Enter");
    await expect(draft).toHaveValue("First line\n");
    for (const flags of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }, { shiftKey: true }, { altKey: true }]) {
      await draft.dispatchEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, ...flags });
    }
    await draft.dispatchEvent("compositionstart");
    await draft.press("Meta+Enter");
    await draft.dispatchEvent("compositionend");
    await expect(draft).toBeVisible();
    expect(writes).toBe(0);
    await draft.fill("Saved with Command");
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route(endpoint, async route => {
      await pending;
      await route.continue();
    }, { times: 1 });
    await draft.press("Meta+Enter");
    await expect(draft).toHaveJSProperty("readOnly", true);
    await draft.press("x");
    await draft.press("Meta+Enter");
    await expect(draft).toHaveValue("Saved with Command");
    expect(writes).toBe(1);
    release();
    await expect(draft).toHaveCount(0);
    await expect(page.locator('[data-group-action="edit-description"]')).toBeFocused();
    await page.reload();
    await expect(page.locator(".group-description")).toContainText("Saved with Command");
    expect((await (await page.request.get(endpoint)).json()).descriptionMarkdown).toBe("Saved with Command");
    await page.locator('[data-group-action="edit-description"]').click();
    await draft.fill("Failed draft");
    await page.route(endpoint, async route => {
      if (route.request().method() === "PATCH") await route.fulfill({ status: 500, json: { error: "Injected save failure" } });
      else await route.continue();
    });
    await draft.press("Control+Enter");
    await expect(page.locator(".group-error")).toContainText("Injected save failure");
    await expect(draft).toHaveValue("Failed draft");
    await expect(draft).toBeEditable();
    expect((await (await page.request.get(endpoint)).json()).descriptionMarkdown).toBe("Saved with Command");
    await page.unroute(endpoint);
    await draft.press("Control+Enter");
    await expect(draft).toHaveCount(0);
    await expect(page.locator('[data-group-action="edit-description"]')).toBeFocused();
    expect(writes).toBe(3);
    await page.reload();
    await expect(page.locator(".group-description")).toContainText("Failed draft");
    expect((await (await page.request.get(endpoint)).json()).descriptionMarkdown).toBe("Failed draft");
    await page.locator('[data-group-action="edit-description"]').click();
    await draft.fill("Cancel this draft");
    await page.locator('[data-group-action="cancel-description"]').click();
    await expect(draft).toHaveCount(0);
    expect(writes).toBe(3);
  } finally { release(); await close(); }
});

test("live Group updates retain draft caret and reject outdated description saves", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Live draft", laneNames: ["Todo"] });
    const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Draft" } })).json();
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await page.getByRole("button", { name: "Add description", exact: true }).click();
    const draft = page.locator('[name="description"]');
    await draft.fill("Local draft");
    await draft.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(3, 3));
    await page.request.patch(`${baseUrl}/api/groups/${group.id}`, { data: { descriptionMarkdown: "Other user's draft", expectedRevision: group.revision } });
    // A rename on the same response makes receipt of the live refresh observable.
    const current = await (await page.request.get(`${baseUrl}/api/groups/${group.id}`)).json();
    await page.request.patch(`${baseUrl}/api/groups/${group.id}`, { data: { name: "Updated remotely", expectedRevision: current.revision } });
    await expect(page.locator(".group-name")).toHaveText("Updated remotely");
    await expect(draft).toHaveValue("Local draft");
    await expect(draft).toBeFocused();
    expect(await draft.evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe(3);
    // Name editing must not replace or upgrade the older description draft.
    await expect(page.locator('[data-group-action="rename-title"]')).toHaveCount(0);
    await expect(page.locator('[data-group-form="rename"]')).toHaveCount(0);
    await draft.press("Meta+Enter");
    await expect(page.locator(".group-error")).not.toBeEmpty();
    await expect(draft).toHaveValue("Local draft");
    const saved = await (await page.request.get(`${baseUrl}/api/groups/${group.id}`)).json();
    expect(saved.descriptionMarkdown).toBe("Other user's draft");
  } finally { await close(); }
});

test("delete confirmation keeps its original Group target across live deletion", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Delete race", laneNames: ["Todo"] });
    const a = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Original" } })).json();
    const b = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Other" } })).json();
    await page.goto(`${baseUrl}/groups/${a.id}`);
    await expect(page.locator(".group-name")).toHaveText("Original");
    await page.getByRole("button", { name: "Delete empty Group", exact: true }).click();
    expect((await page.request.delete(`${baseUrl}/api/groups/${a.id}`, { headers: { "If-Match": `"${a.revision}"` } })).status()).toBe(204);
    await expect(page.locator(".group-name")).toHaveText("Other");
    await expect(page).toHaveURL(`${baseUrl}/boards/${board.id}/group`);
    await page.locator("#ux-submit-button").click();
    await expect(page.locator("#toast")).toContainText("not found");
    expect((await page.request.get(`${baseUrl}/api/groups/${b.id}`)).status()).toBe(200);
  } finally { await close(); }
});

test("Group ticket area remains scrollable on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Mobile", laneNames: ["Todo"] });
    const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Long Group" } })).json();
    for (let i = 0; i < 15; i++) await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: `Ticket ${i}`, groupId: group.id });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await expect(page.locator("[data-group-ticket]")).toHaveCount(15);
    const last = page.locator("[data-group-ticket]").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    expect(await page.locator("#group-board").evaluate(e => e.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally { await close(); }
});
