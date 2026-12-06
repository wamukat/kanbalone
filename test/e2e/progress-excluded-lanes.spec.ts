import { test, expect } from "@playwright/test";
import { createBoard, createTicket, startTestApp } from "./helpers.js";

test("progress exclusion keeps existing Group details and rows alive while the board settings persist", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes: [backlog, done] } = await createBoard(page.request, baseUrl, { name: "Progress rules", laneNames: ["Backlog", "Done"] });
    const boardApi = `${baseUrl}/api/boards/${board.id}`;
    const completion = await page.request.get(boardApi + "/completion-lanes");
    expect((await page.request.put(boardApi + "/completion-lanes", {
      headers: { "If-Match": completion.headers().etag }, data: { laneIds: [done.id] },
    })).status()).toBe(200);
    const group = await (await page.request.post(boardApi + "/groups", { data: { name: "Current Group" } })).json();
    const candidate = await createTicket(page.request, baseUrl, board.id, { laneId: backlog.id, title: "Candidate work", groupId: group.id });
    await createTicket(page.request, baseUrl, board.id, { laneId: done.id, title: "Completed work", groupId: group.id });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const progress = page.locator(".group-ticket-count");
    await expect(progress).toHaveText("Progress: 1/2 complete");
    await page.getByRole("button", { name: "Board settings", exact: true }).click();
    const settings = page.locator("#sidebar-progress-settings");
    await settings.getByRole("button", { name: "Edit progress-excluded lanes" }).click();
    await expect(settings.getByRole("checkbox", { name: "Done (Completion lane)" })).toBeDisabled();
    await settings.getByRole("checkbox", { name: "Backlog", exact: true }).check();
    await expect(progress).toHaveText("Progress: 1/2 complete");
    await settings.getByRole("button", { name: "Save", exact: true }).click();
    await expect(progress).toHaveText("Progress: 1/1 complete");
    await expect(page.locator(`[data-group-row-id="${candidate.id}"] [data-progress-excluded]`)).toBeVisible();
    await expect(page.locator(`[data-select-group="${group.id}"]`)).toHaveCount(0);
    await page.locator("#include-archived-filter").click();
    await expect(progress).toHaveText("Progress: 1/1 complete");
    await expect(page.locator(".group-result-count")).toHaveText("2 matching · 2 searchable");
    const saved = await (await page.request.get(boardApi + "/progress-excluded-lanes")).json();
    expect(saved.laneIds).toEqual([backlog.id]);
    const ticket = await (await page.request.get(`${baseUrl}/api/tickets/${candidate.id}`)).json();
    expect(ticket).toMatchObject({ laneId: backlog.id, groupId: group.id, isArchived: false, isResolved: false });
  } finally {
    await close();
  }
});
