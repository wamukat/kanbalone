import { expect, test, type Page } from "@playwright/test";
import { createBoard, createTicket, startTestApp } from "./helpers.js";

async function openLaneDeletion(page: Page, laneId: number) {
  const lane = page.locator(`.lane[data-lane-id="${laneId}"]`);
  const actions = lane.locator("[data-action='toggle-lane-actions']");
  if (await actions.getAttribute("aria-expanded") !== "true") await actions.click();
  const trigger = lane.locator("[data-action='delete-lane']");
  await trigger.press("Enter");
  await expect(page.locator("#ux-dialog:modal")).toBeVisible();
  return trigger;
}

test("lane deletion preflight blocks live tickets, preserves archived tickets and allows explicit restoration", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, {
      name: "Operations desk", laneNames: ["Review", "Archive", "Handoff"],
    });
    const [review, archive, handoff] = lanes;
    const active = await createTicket(page.request, baseUrl, board.id, { laneId: review.id, title: "Check restore instructions" });
    const archived = await createTicket(page.request, baseUrl, board.id, { laneId: archive.id, title: "Retain prior results", isArchived: true });
    let deleteRequests = 0;
    page.on("request", (request) => {
      if (request.method() === "DELETE" && request.url().includes("/api/lanes/")) deleteRequests++;
    });

    await page.goto(`${baseUrl}/boards/${board.id}`);
    await expect(page.locator(`[data-ticket-id="${active.id}"]`)).toBeVisible();
    await page.locator("#search-input").fill("Unmatched sample");
    await expect(page.locator(`[data-ticket-id="${active.id}"]`)).toHaveCount(0);
    const trigger = await openLaneDeletion(page, review.id);
    await expect(page.getByRole("dialog", { name: "Cannot delete lane" })).toBeVisible();
    await expect(page.locator("#ux-message")).toContainText('Lane "Review" still contains 1 ticket on the board.');
    await expect(page.locator("#ux-message")).toContainText("Move the tickets to another lane");
    await expect(page.locator("#ux-submit-button")).toBeHidden();
    await page.locator("#ux-form").evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect(page.getByRole("dialog", { name: "Cannot delete lane" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();

    await page.locator("#search-input").fill("");
    await expect(page.locator(`[data-ticket-id="${archived.id}"]`)).toHaveCount(0);
    await openLaneDeletion(page, archive.id);
    await expect(page.locator("#ux-message")).toContainText("archived ticket will be kept");
    await expect(page.locator("#ux-submit-button")).toBeEnabled();
    await page.locator("#ux-dismiss-button").click();

    await openLaneDeletion(page, handoff.id);
    await expect(page.locator("#ux-submit-button")).toBeVisible();
    await expect(page.locator("#ux-submit-button")).toBeEnabled();
    await page.locator("#ux-dismiss-button").click();
    expect(deleteRequests).toBe(0);
    const stored = await (await page.request.get(`${baseUrl}/api/tickets/${archived.id}`)).json();
    expect(stored).toMatchObject({ laneId: archive.id, isArchived: true });

    await openLaneDeletion(page, archive.id);
    await page.locator("#ux-submit-button").click();
    await expect(page.locator(`.lane[data-lane-id="${archive.id}"]`)).toHaveCount(0);
    expect(deleteRequests).toBe(1);
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${archived.id}`)).json()).toMatchObject({
      id: archived.id, isArchived: true, laneId: null, archiveOrigin: { lane: { id: archive.id, name: "Archive" } },
    });
    await page.locator("#include-archived-filter").click();
    await page.getByRole("link", { name: `#${archived.id} ${archived.title}` }).click();
    await expect(page.locator("#editor-dialog")).toBeVisible();
    await page.locator('[data-detail-state-pill="archived"]').click();
    await page.getByRole("button", { name: "Restore ticket", exact: true }).click();
    await expect(page.locator("#ux-title")).toHaveText("Choose a restore lane");
    await page.locator(`#restore-lane-${archived.id}`).selectOption(String(handoff.id));
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator("#ux-title")).toHaveText("Review restoration");
    await page.locator("#ux-dismiss-button").click();
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${archived.id}`)).json()).toMatchObject({ isArchived: true, laneId: null });
    await page.getByRole("button", { name: "Restore ticket", exact: true }).click();
    await page.locator(`#restore-lane-${archived.id}`).selectOption(String(handoff.id));
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const finished = page.waitForResponse(response =>
      response.url() === `${baseUrl}/api/tickets/${archived.id}/archive` && response.status() === 200);
    await page.locator("#ux-submit-button").click();
    await finished;
    await expect(page.locator("#ux-dialog")).toBeHidden();
    await page.reload();
    expect(await (await page.request.get(`${baseUrl}/api/tickets/${archived.id}`)).json()).toMatchObject({
      id: archived.id, isArchived: false, laneId: handoff.id,
    });
  } finally {
    await close();
  }
});

test("lane deletion closes on success and converts a newly occupied lane to a dismiss-only notice", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => localStorage.setItem("kanbalone:language", "ja"));
  const { baseUrl, close } = await startTestApp(page);
  let releaseDelete!: () => void;
  const deleteGate = new Promise<void>((resolve) => { releaseDelete = resolve; });
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, {
      name: "Operations desk", laneNames: ["Review", "引き継ぎ"],
    });
    const [empty, changed] = lanes;
    await page.goto(`${baseUrl}/boards/${board.id}`);
    const heading = page.locator("#ux-title");
    const submit = page.locator("#ux-submit-button");
    await openLaneDeletion(page, empty.id);
    await expect(heading).toHaveText("レーンを削除");
    await expect(page.locator("#ux-dismiss-button")).toBeFocused();
    await submit.click();
    await expect(page.locator(`.lane[data-lane-id="${empty.id}"]`)).toHaveCount(0);
    expect((await page.request.get(`${baseUrl}/api/lanes/${empty.id}/ticket-counts`)).status()).toBe(404);

    const conflictUrl = `${baseUrl}/api/lanes/${changed.id}`;
    let deleteRequests = 0;
    await page.route(conflictUrl + "?*", async (route) => {
      if (route.request().method() === "DELETE") {
        deleteRequests++;
        await deleteGate;
      }
      await route.continue();
    });
    await openLaneDeletion(page, changed.id);
    await expect(heading).toHaveText("レーンを削除");
    const responsePromise = page.waitForResponse(response => response.url().startsWith(conflictUrl + "?") && response.request().method() === "DELETE");
    await submit.click();
    await expect(submit).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.locator("#ux-dialog:modal")).toBeVisible();
    const added = await createTicket(page.request, baseUrl, board.id, { laneId: changed.id, title: "確認後に追加したチケット" });
    releaseDelete();
    expect((await responsePromise).status()).toBe(409);
    await expect(heading).toHaveText("レーンを削除できません");
    await expect(page.locator("#ux-message")).toContainText("確認を開いた後にチケットが追加されました。");
    await expect(page.locator("#ux-message")).toContainText("チケットが 1 件あります");
    await expect(submit).toBeHidden();
    await expect(page.locator("#ux-dismiss-button")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#ux-dialog")).not.toBeVisible();
    expect(deleteRequests).toBe(1);

    await page.reload();
    await expect(page.locator(`.lane[data-lane-id="${changed.id}"]`)).toBeVisible();
    const stored = await (await page.request.get(`${baseUrl}/api/tickets/${added.id}`)).json();
    expect(stored.laneId).toBe(changed.id);
  } finally {
    releaseDelete();
    await close();
  }
});

test("lane deletion dismisses a stale confirmation when navigating back to a different board", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const first = await createBoard(page.request, baseUrl, { name: "Operations desk", laneNames: ["Review"] });
    const second = await createBoard(page.request, baseUrl, { name: "Release desk", laneNames: ["Publish"] });
    let deleteRequests = 0;
    page.on("request", (request) => {
      if (request.method() === "DELETE" && request.url().includes("/api/lanes/")) deleteRequests++;
    });
    await page.goto(`${baseUrl}/boards/${first.board.id}`);
    await page.getByRole("button", { name: "Release desk", exact: true }).click();
    await openLaneDeletion(page, second.lanes[0].id);
    await expect(page.locator("#ux-submit-button")).toBeEnabled();
    await page.goBack();
    await expect(page.locator(`.lane[data-lane-id="${first.lanes[0].id}"]`)).toBeVisible();
    await expect(page.locator("#ux-dialog")).not.toBeVisible();
    expect(deleteRequests).toBe(0);
    expect((await page.request.get(`${baseUrl}/api/lanes/${second.lanes[0].id}/ticket-counts`)).status()).toBe(200);
  } finally {
    await close();
  }
});

test("List bulk restore reviews every destination and displays renewed blocking", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes: [retired, todo] } = await createBoard(page.request, baseUrl, { name: "Batch restore", laneNames: ["Retired", "Todo"] });
    const blocker = await createTicket(page.request, baseUrl, board.id, { laneId: retired.id, title: "Blocker" });
    const child = await createTicket(page.request, baseUrl, board.id, { laneId: retired.id, title: "Blocked", blockerIds: [blocker.id] });
    const path = `${baseUrl}/api/boards/${board.id}/tickets/bulk-archive`;
    expect((await page.request.post(path, { data: { isArchived: true, ticketIds: [blocker.id, child.id] } })).status()).toBe(200);
    expect((await page.request.delete(`${baseUrl}/api/lanes/${retired.id}?expectedArchivedTicketCount=2`)).status()).toBe(204);
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    await page.locator("#include-archived-filter").click();
    await page.locator("#list-select-all").check();
    await page.locator('[data-bulk-archive="false"]').first().click();
    for (const ticket of [blocker, child]) await page.locator(`#restore-lane-${ticket.id}`).selectOption(String(todo.id));
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator("#ux-fields")).toContainText(`#${child.id} will be blocked by #${blocker.id}.`);
    const finished = page.waitForResponse(response => response.url() === path && response.status() === 200);
    await page.locator("#ux-submit-button").click();
    const tickets = (await (await finished).json()).tickets;
    expect(tickets.map((ticket: { laneId: number }) => ticket.laneId)).toEqual([todo.id, todo.id]);
    expect(tickets.find((ticket: { id: number }) => ticket.id === child.id)).toMatchObject({
      isArchived: false, unresolvedBlockerCount: 1,
    });
  } finally {
    await close();
  }
});
