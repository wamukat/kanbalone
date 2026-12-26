import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createBoard, createCompletionLane, createTag, createTicket, startTestApp, updateTicket } from "./helpers.js";

async function createGroup(page: Page, baseUrl: string, boardId: number, name: string, descriptionMarkdown?: string) {
  const response = await page.request.post(`${baseUrl}/api/boards/${boardId}/groups`, { data: { name, descriptionMarkdown } });
  expect(response.status()).toBe(201);
  return response.json();
}

test("Group separates progress from search counts and explains the current Group totals", async ({ page }) => {
  test.setTimeout(60_000);
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { board, lanes: [todo, backlog] } = await createBoard(page.request, baseUrl, { name: "Progress", laneNames: ["Todo", "Backlog"] });
    const completionLane = await createCompletionLane(page.request, baseUrl, board.id);
    const exclusionApi = `${baseUrl}/api/boards/${board.id}/progress-excluded-lanes`;
    const exclusion = await page.request.get(exclusionApi);
    expect((await page.request.put(exclusionApi, { headers: { "If-Match": exclusion.headers().etag }, data: { laneIds: [backlog.id] } })).ok()).toBe(true);
    const mixed = await createGroup(page, baseUrl, board.id, "Mixed tickets for a Group with a long name that can be truncated in the search scope");
    const complete = await createGroup(page, baseUrl, board.id, "Complete");
    const archiveOnly = await createGroup(page, baseUrl, board.id, "Archive only");
    const excludedOnly = await createGroup(page, baseUrl, board.id, "Excluded only");
    const empty = await createGroup(page, baseUrl, board.id, "Empty");
    const parent = await createTicket(page.request, baseUrl, board.id, { laneId: completionLane.id, groupId: mixed.id, title: "Family parent" });
    const child = await createTicket(page.request, baseUrl, board.id, { laneId: todo.id, parentTicketId: parent.id, title: "Family child" });
    const open = await createTicket(page.request, baseUrl, board.id, { laneId: todo.id, groupId: mixed.id, title: "Open work" });
    for (const title of ["Completed work one", "Completed work two"]) {
      await createTicket(page.request, baseUrl, board.id, { laneId: completionLane.id, groupId: mixed.id, title });
    }
    for (const title of ["Candidate one", "Candidate two"]) {
      await createTicket(page.request, baseUrl, board.id, { laneId: backlog.id, groupId: mixed.id, title });
    }
    const archived = await createTicket(page.request, baseUrl, board.id, { laneId: backlog.id, groupId: mixed.id, title: "Archived", isArchived: true });
    await createTicket(page.request, baseUrl, board.id, { laneId: completionLane.id, groupId: complete.id, title: "Completed" });
    await createTicket(page.request, baseUrl, board.id, { laneId: backlog.id, groupId: complete.id, title: "Still a candidate" });
    await createTicket(page.request, baseUrl, board.id, { laneId: todo.id, groupId: archiveOnly.id, title: "Archived and still open", isArchived: true });
    await createTicket(page.request, baseUrl, board.id, { laneId: backlog.id, groupId: excludedOnly.id, title: "Candidate only" });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const choice = (id: number) => page.locator(`[data-select-group="${id}"]`);
    const result = page.locator(".group-result-count");
    const progress = page.locator(".group-ticket-count");
    const help = page.getByRole("button", { name: "Group progress breakdown" });
    const breakdown = page.locator(".group-progress-breakdown");
    const search = page.locator("#search-input");
    const checkProgress = async (completed: number, total: number) => {
      const caption = `Progress: ${completed}/${total} complete`;
      await expect(progress).toHaveText(caption);
      await expect(choice(mixed.id)).toHaveAccessibleName(new RegExp(caption));
      await expect(choice(mixed.id).locator("progress")).toHaveAttribute("value", String(completed));
      await expect(choice(mixed.id).locator("progress")).toHaveAttribute("max", String(total));
    };
    await checkProgress(3, 5);
    await expect(result).toHaveText("7 tickets");
    await expect(choice(complete.id)).toHaveCount(0);
    await expect(choice(empty.id).locator("progress")).toHaveCount(0);
    await help.press("Enter");
    await expect(help).toHaveAttribute("aria-expanded", "true");
    await expect(breakdown.locator("dd")).toHaveText(["5", "3", "2", "2", "1", "8"]);
    await expect(breakdown).toContainText("Filters do not affect progress. Parent and child tickets each count once. Tasks are excluded.");
    await page.keyboard.press("Escape");
    await expect(breakdown).toBeHidden();
    await expect(help).toBeFocused();
    await help.click();
    await expect(breakdown).toBeVisible();
    await page.locator("#open-only-filter").click();
    await expect(breakdown).toBeHidden();
    await expect(result).toHaveText("4 matching + 1 reference parent · 7 searchable");
    await expect(page.locator(".group-ticket-context")).toHaveCount(1);
    await page.locator("#include-archived-filter").click();
    await expect(page.locator(`[data-group-ticket="${archived.id}"]`)).toBeVisible();
    await expect(result).toHaveText("5 matching (1 archived) + 1 reference parent · 8 searchable");
    const toolbar = page.locator(".group-ticket-toolbar");
    for (const width of [1024, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await toolbar.evaluate(element => element.getBoundingClientRect().height)).toBe(32);
      expect(await result.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      await expect(toolbar.locator(".ticket-filter-scope")).toBeVisible();
      await expect(toolbar.locator("[data-group-action=add]")).toHaveText("Add existing tickets");
      await expect(toolbar.locator("[data-group-action=new-ticket]")).toHaveText("Create ticket");
    }
    await checkProgress(3, 5);
    await search.fill(`#${child.id}`);
    await expect(result).toHaveText("1 matching + 1 reference parent · 8 searchable");
    await search.fill("No such member");
    await expect(result).toHaveText("0 matching · 8 searchable");
    await expect(page.locator(".group-empty")).toContainText("No matching tickets");
    await page.locator("#reset-filters-button").click();
    await search.fill("Family");
    await expect(result).toHaveText("2 matching · 7 searchable");
    await page.locator("#search-clear-button").click();

    await page.getByRole("button", { name: "All", exact: true }).click();
    for (const { id, caption, breakdownCounts } of [
      { id: empty.id, caption: "No tickets in this Group", breakdownCounts: ["0", "0", "0", "0", "0", "0"] },
      { id: excludedOnly.id, caption: "No tickets in progress scope", breakdownCounts: ["0", "0", "0", "1", "0", "1"] },
      { id: archiveOnly.id, caption: "No tickets in progress scope", breakdownCounts: ["0", "0", "0", "0", "1", "1"] },
      { id: complete.id, caption: "Progress: 1/1 complete", breakdownCounts: ["1", "1", "0", "1", "0", "2"] },
    ]) {
      await choice(id).click();
      await expect(choice(id)).toHaveAttribute("aria-current", "true");
      await expect(choice(id).locator("small")).toContainText(caption);
      await expect(progress).toHaveText(caption);
      await help.click();
      await expect(breakdown.locator("dd")).toHaveText(breakdownCounts);
    }
    await expect(choice(complete.id).locator(".group-choice-completed")).toHaveAttribute("title", "Progress scope complete");
    await expect(choice(excludedOnly.id).locator("progress")).toHaveCount(0);
    await expect(choice(archiveOnly.id).locator("progress")).toHaveCount(0);
    await expect(choice(archiveOnly.id)).toContainText("Inactive");
    await choice(mixed.id).click();
    await checkProgress(3, 5);

    const transition = async (laneName: string) => {
      expect((await page.request.patch(`${baseUrl}/api/tickets/${open.id}/transition`, { data: { laneName } })).ok()).toBe(true);
    };
    await help.press("Enter");
    await transition(completionLane.name);
    await checkProgress(4, 5);
    await expect(help).toBeFocused();
    await expect(breakdown).toBeVisible();
    await expect(breakdown.locator("dd")).toHaveText(["5", "4", "1", "2", "1", "8"]);
    await transition(todo.name);
    await checkProgress(3, 5);
    await transition(backlog.name);
    await checkProgress(3, 4);
    await expect(breakdown.locator("dd")).toHaveText(["4", "3", "1", "3", "1", "8"]);
    await updateTicket(page.request, baseUrl, child.id, { isArchived: true });
    await checkProgress(3, 3);
    await expect(breakdown.locator("dd")).toHaveText(["3", "3", "0", "3", "2", "8"]);
    await updateTicket(page.request, baseUrl, child.id, { isArchived: false });
    await checkProgress(3, 4);
    const saved = await (await page.request.get(`${baseUrl}/api/groups/${mixed.id}`)).json();
    expect(saved).toMatchObject({ totalTicketCount: 8, archivedTicketCount: 1, progressTicketCount: 4, progressResolvedTicketCount: 3, progressOpenTicketCount: 1, progressExcludedTicketCount: 3 });
    await page.reload();
    await checkProgress(3, 4);
    await expect(breakdown).toBeHidden();
    await expect(result).toHaveText("7 tickets");
  } finally { await close(); }
});

test("Group retries a concurrent transfer before publishing progress across Groups", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let release = () => {};
  const retry = new Promise<void>(resolve => { release = resolve; });
  try {
    // The in-flight load must detect the write without an independent SSE refresh.
    await page.addInitScript(() => Object.defineProperty(window, "EventSource", {
      value: class { static CLOSED = 2; readyState = 1; addEventListener() {} close() {} },
    }));
    const { board, lanes: [todo] } = await createBoard(page.request, baseUrl, { name: "Group snapshot", laneNames: ["Todo"] });
    const group = await createGroup(page, baseUrl, board.id, "Release");
    const sibling = await createGroup(page, baseUrl, board.id, "Review");
    await createTicket(page.request, baseUrl, board.id, { laneId: todo.id, groupId: group.id, title: "Release checklist" });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: todo.id, groupId: sibling.id, title: "Release notes" });
    const membership = { ticketIds: [ticket.id], groupId: group.id };
    const membershipApi = `${baseUrl}/api/boards/${board.id}/group-memberships`;
    const preview = await page.request.post(`${membershipApi}/preview`, { data: membership });
    expect(preview.ok()).toBe(true);
    const { expectedToken } = await preview.json();
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const progress = page.locator(".group-ticket-count");
    const result = page.locator(".group-result-count");
    const sidebarProgress = (id: number) => page.locator(`[data-select-group="${id}"] small`);
    await expect(result).toHaveText("1 ticket");
    await expect(progress).toHaveText("Progress: 0/1 complete");
    await expect(sidebarProgress(sibling.id)).toHaveText("Progress: 0/1 complete");

    let stampReads = 0;
    const observedStamps: number[] = [];
    const boardApi = `/api/boards/${board.id}`;
    await page.route(url => url.pathname === `${boardApi}/tickets` && url.searchParams.has("ungrouped"), async route => {
      const response = await route.fetch();
      stampReads += 1;
      await route.fulfill({ response });
    });
    await page.route(url => url.pathname === `${boardApi}/groups`, async route => {
      observedStamps.push(stampReads);
      const read = observedStamps.length;
      const response = await route.fetch();
      if (read === 1) expect((await page.request.put(membershipApi, { data: { ...membership, expectedToken } })).ok()).toBe(true);
      if (read === 2) await retry;
      await route.fulfill({ response });
    });
    await page.locator("#search-input").fill("Release");
    await expect.poll(() => observedStamps).toEqual([1, 2]);
    await expect(result).toHaveText("Loading tickets... · Showing previous results");
    await expect(progress).toHaveText("Progress: 0/1 complete");
    await expect(sidebarProgress(sibling.id)).toHaveText("Progress: 0/1 complete");
    release();
    await expect(result).toHaveText("2 matching · 2 searchable");
    await expect(progress).toHaveText("Progress: 0/2 complete");
    await expect(sidebarProgress(group.id)).toHaveText("Progress: 0/2 complete");
    await expect(sidebarProgress(sibling.id)).toHaveText("No tickets in this Group");
    expect(observedStamps).toEqual([1, 2]);
    await page.getByRole("button", { name: "Group progress breakdown" }).click();
    await expect(page.locator(".group-progress-breakdown dd")).toHaveText(["2", "0", "2", "0", "0", "2"]);
  } finally {
    release();
    await close();
  }
});

test("Group renders each member's tags and refreshes after tag-only changes", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Tags", laneNames: ["Todo"] });
    const group = await createGroup(page, baseUrl, board.id, "Tagged family");
    const label = await createTag(page.request, baseUrl, board.id, { name: "Release", color: "#336699" });
    const longLabel = await createTag(page.request, baseUrl, board.id, { name: "非常に長いラベルの表示と折り返しを確認するための実装作業のラベル", color: "" });
    const parent = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, groupId: group.id, title: "Parent", tagIds: [label.id] });
    const child = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, parentTicketId: parent.id, title: "Child ticket", tagIds: [label.id, longLabel.id] });
    const standalone = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, groupId: group.id, title: "Without tags" });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const title = (id: number) => page.locator(`[data-group-ticket="${id}"]`);
    const row = (id: number) => page.locator(".group-ticket-row").filter({ has: title(id) });
    await expect(row(parent.id).locator(".tag")).toHaveCount(1);
    await expect(row(child.id).locator(".tag")).toHaveCount(2);
    await expect(row(standalone.id).locator(".group-ticket-tags")).toHaveCount(0);
    const longTag = row(child.id).locator(".tag-no-color");
    await expect(longTag).toHaveAttribute("title", longLabel.name);
    await expect(longTag.locator(".visually-hidden")).toHaveText(longLabel.name);
    await expect(longTag.locator('[aria-hidden="true"]')).toHaveText(longLabel.name);
    await expect(row(child.id).locator(".group-ticket-tags").getByRole("button")).toHaveCount(0);
    expect(await row(child.id).evaluate(element => {
      const tags = element.querySelector(".group-ticket-tags")!.getBoundingClientRect();
      const lane = element.querySelector(".group-ticket-meta")!.getBoundingClientRect();
      return tags.left < tags.right && tags.right <= lane.left;
    })).toBe(true);

    await title(child.id).focus();
    const changed = await page.request.patch(`${baseUrl}/api/tags/${label.id}`, { data: { name: "Shipping", color: "#684ba1" } });
    expect(changed.ok()).toBe(true);
    await expect(row(parent.id).locator(".tag")).toHaveAttribute("title", "Shipping");
    await expect(row(child.id).locator('.tag[title="Shipping"]')).toHaveCSS("background-color", "rgb(104, 75, 161)");
    await expect(title(child.id)).toBeFocused();
    await updateTicket(page.request, baseUrl, child.id, { tagIds: [longLabel.id] });
    await expect(row(child.id).locator(".tag")).toHaveCount(1);
    await expect(row(child.id).locator(".tag")).toHaveAttribute("title", longLabel.name);
    await page.reload();
    await expect(row(child.id).locator(".tag")).toHaveAttribute("title", longLabel.name);
    const saved = await (await page.request.get(`${baseUrl}/api/tickets/${child.id}`)).json();
    expect(saved.tags.map((tag: { id: number }) => tag.id)).toEqual([longLabel.id]);
  } finally { await close(); }
});

test("Group description and Markdown preview use the same theme-aware link styles", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const href = "https://example.com/group";
    const description = `See [the reference](${href}).`;
    const { board } = await createBoard(page.request, baseUrl, { name: "Links", laneNames: ["Todo"] });
    const group = await createGroup(page, baseUrl, board.id, "References", description);
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const link = (container: string) => page.locator(container).getByRole("link", { name: "the reference" });
    for (const [theme, accent, hover] of [
      ["light", "rgb(31, 111, 95)", "rgb(24, 89, 77)"],
      ["dark", "rgb(84, 184, 159)", "rgb(113, 201, 180)"],
    ] as const) {
      await page.emulateMedia({ colorScheme: theme });
      const body = link(".group-description-body");
      await expect(body).toHaveAttribute("href", href);
      await expect(body).toHaveCSS("color", accent);
      await expect(body).toHaveCSS("text-decoration-line", "underline");
      await body.hover();
      await expect(body).toHaveCSS("color", hover);
      await page.locator('[data-section-help][aria-label="Group progress breakdown"]').press("Tab");
      await expect(body).toBeFocused();
      await expect(body).toHaveCSS("outline-color", accent);
      await expect(body).toHaveCSS("outline-style", "solid");

      await page.locator('[data-group-action="edit-description"]').click();
      await page.locator('[data-group-action="preview-description"]').click();
      await page.mouse.move(0, 0); // Check normal color independently of the pointer left by Preview.
      const preview = link(".group-description-preview");
      await expect(preview).toHaveAttribute("href", href);
      await expect(preview).toHaveCSS("color", accent);
      await expect(preview).toHaveCSS("text-decoration-line", "underline");
      await preview.hover();
      await expect(preview).toHaveCSS("color", hover);
      await page.locator('[name="description"]').press("Tab");
      await expect(preview).toBeFocused();
      await expect(preview).toHaveCSS("outline-color", accent);
      await expect(preview).toHaveCSS("outline-style", "solid");
      await page.locator('[data-group-action="cancel-description"]').click();
    }
    const saved = await (await page.request.get(`${baseUrl}/api/groups/${group.id}`)).json();
    expect(saved.descriptionMarkdown).toBe(description);
  } finally { await close(); }
});

test("No Group is a conditional view of unassigned tickets with ordinary ticket creation", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Unassigned view", laneNames: ["Todo"] });
    const group = await createGroup(page, baseUrl, board.id, "Delivery");
    const groupTicket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, groupId: group.id, title: "Grouped work" });
    const groupUrl = `${baseUrl}/boards/${board.id}/group`;
    const view = page.locator('[data-select-group="ungrouped"]');
    await page.goto(groupUrl);
    await expect(page.locator(".group-name")).toHaveText("Delivery");
    await expect(view).toHaveCount(0);

    const parent = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Unassigned parent" });
    const child = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, parentTicketId: parent.id, title: "Unassigned child" });
    await updateTicket(page.request, baseUrl, parent.id, { isArchived: true });
    await expect(view).toContainText("1 ticket");
    await expect(page.locator(".group-choice").last()).toHaveAttribute("data-select-group", "ungrouped");
    await view.press("Enter");
    await expect(view).toHaveAttribute("aria-current", "true");
    await expect(view).toBeFocused();
    await expect(page.locator(".group-detail-heading")).toContainText("No Group");
    await expect(page.locator(".group-progress-summary")).toHaveCount(0);
    await expect(page.locator(".group-ticket-context")).toHaveCount(0);
    const ticketTitle = (id: number) => page.locator(`[data-group-ticket="${id}"]`);
    await expect(ticketTitle(child.id)).toBeVisible();
    await expect(ticketTitle(groupTicket.id)).toHaveCount(0);
    await expect(page.locator('[data-group-action="rename-title"], [data-group-action="add"], [data-group-remove]')).toHaveCount(0);
    await page.locator("#include-archived-filter").click();
    await expect(ticketTitle(parent.id)).toBeVisible();
    await page.getByRole("button", { name: "All", exact: true }).click();
    await expect(view).toHaveAttribute("aria-current", "true");
    await ticketTitle(child.id).press("n");
    await expect(page.locator("#ticket-title")).toBeFocused();
    await expect(page.locator(".editor-group-context")).toHaveText(`New ticket · ${board.name}`);
    await page.keyboard.press("Escape");
    await expect(ticketTitle(child.id)).toBeFocused();
    await page.getByRole("button", { name: "Create ticket", exact: true }).click();
    await page.locator("#ticket-title").fill("Created without a Group");
    const createdResponse = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(`/api/boards/${board.id}/tickets`));
    await page.locator("#save-ticket-button").click();
    const created = await (await createdResponse).json();
    expect(created.groupId).toBeNull();
    await expect(ticketTitle(created.id)).toBeVisible();
    await expect(view).toHaveText("No Group");
    await expect(page.locator(".group-result-count")).toHaveText("3 matching (1 archived) · 3 searchable");

    const url = `${baseUrl}/api/boards/${board.id}/group-memberships`;
    const membership = { ticketIds: [child.id, created.id], groupId: group.id };
    const preview = await page.request.post(`${url}/preview`, { data: membership });
    expect(preview.ok()).toBe(true);
    const { expectedToken } = await preview.json();
    await ticketTitle(child.id).focus();
    const response = await page.request.put(url, { data: { ...membership, expectedToken } });
    expect(response.ok()).toBe(true);
    await expect(view).toHaveCount(0);
    await expect(page.locator(`[data-select-group="${group.id}"]`)).toBeFocused();
    await expect(ticketTitle(child.id)).toBeVisible();
    await page.reload();
    await expect(ticketTitle(child.id)).toBeVisible();
    await expect(view).toHaveCount(0);
    const saved = await (await page.request.get(`${baseUrl}/api/tickets/${child.id}`)).json();
    expect(saved).toMatchObject({ parentTicketId: parent.id, groupId: group.id });
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${parent.id}`)).json()).toMatchObject({ isArchived: true, groupId: null });
    const groups = await (await page.request.get(`${baseUrl}/api/boards/${board.id}/groups?status=all`)).json();
    expect(groups.groups.map((entry: { id: number }) => entry.id)).toEqual([group.id]);
  } finally { await close(); }
});

test("Group candidate failures appear only for the Group that requested them", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let releaseFailure!: () => void;
  const delayed = new Promise<void>(resolve => { releaseFailure = resolve; });
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Membership review", laneNames: ["Todo"] });
    const group = await createGroup(page, baseUrl, board.id, "Delivery");
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Unassigned work" });
    const groupUrl = `${baseUrl}/boards/${board.id}/group`;
    const ticketUrl = `${baseUrl}/api/tickets/${ticket.id}`;
    const readTicket = async () => (await page.request.get(ticketUrl)).json();
    const original = await readTicket();
    const isCandidateRequest = (url: URL) => url.pathname === `/api/boards/${board.id}/tickets`
      && url.searchParams.get("ungrouped") === "true"
      && url.searchParams.get("order") === "position_asc";
    const message = "Membership candidates unavailable";
    let requests = 0;
    await page.route(isCandidateRequest, async route => {
      if (++requests === 2) await delayed;
      await route.fulfill({ status: 503, json: { error: message } });
    });
    await page.goto(groupUrl);
    const groupChoice = page.locator(`[data-select-group="${group.id}"]`);
    const add = page.getByRole("button", { name: "Add existing tickets" });
    const alert = page.locator(".group-error[role=alert]");
    const noGroup = page.locator('[data-select-group="ungrouped"]');
    const row = page.locator(`[data-group-ticket="${ticket.id}"]`);
    await expect(groupChoice).toHaveAttribute("aria-current", "true");
    await add.click();
    await expect(alert).toHaveText(message);

    const requested = page.waitForRequest(request => isCandidateRequest(new URL(request.url())));
    const failed = page.waitForResponse(response => isCandidateRequest(new URL(response.url())));
    await add.click();
    await requested;
    await noGroup.click();
    await expect(noGroup).toHaveAttribute("aria-current", "true");
    await expect(row).toBeVisible();
    releaseFailure();
    const response = await failed;
    expect(response.status()).toBe(503);
    await response.finished();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(alert).toBeEmpty();
    await expect(noGroup).toHaveAttribute("aria-current", "true");
    expect(await readTicket()).toEqual(original);
    await page.reload();
    await noGroup.click();
    await expect(row).toBeVisible();
    expect(await readTicket()).toMatchObject({ groupId: null });
  } finally {
    releaseFailure();
    await close();
  }
});
