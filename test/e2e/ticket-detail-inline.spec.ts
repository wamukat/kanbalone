import { expect, test, type Page } from "@playwright/test";

import { createBoard, createTag, createTicket, startTestApp, showCurrentTicket } from "./helpers.js";

async function addRelation(page: Page, type: "blocker" | "related" | "parent" | "child") {
  await page.locator("#ticket-relation-add-button").click();
  await page.locator(`[data-relation-add-type="${type}"]`).click();
}

test("header context wraps and keeps Group navigation separate from dialog dragging", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Header context", laneNames: ["In progress"] });
    const name = "チケット詳細の所属情報と操作アイコンの一貫性を確認する".repeat(3);
    const groupResponse = await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name } });
    expect(groupResponse.status()).toBe(201);
    const group = await groupResponse.json();
    const tag = await createTag(page.request, baseUrl, board.id, { name: "UI" });
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Header context", groupId: group.id, tagIds: [tag.id], bodyMarkdown: "Original body",
    });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await expect(page.locator(".editor-header .ticket-group-meta a")).toHaveText(name.trim());
    await expect(page.locator(".editor-header .ticket-tags-meta")).toContainText("UI");
    const bounds = await page.locator(".editor-dialog-heading").boundingBox();
    const link = page.locator("[data-ticket-group]");
    const linkBounds = await link.boundingBox();
    expect(linkBounds!.x + linkBounds!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
    expect(linkBounds!.height).toBeGreaterThan(24);
    await expect(page.locator("#ticket-view-body")).toBeVisible();
    expect((await page.request.patch(`${baseUrl}/api/tickets/${ticket.id}`, { data: { priority: 3 } })).ok()).toBe(true);
    await page.reload();
    await page.locator(".editor-dialog-heading-top .visit-marker").click();
    await expect(page.locator("#visit-preview")).toContainText("Priority");
    await page.keyboard.press("Escape");
    await expect(page.locator(".editor-header .ticket-lane-meta")).toBeVisible();
    await showCurrentTicket(page);
    await page.locator("[data-detail-edit='body']").click();
    await page.locator("[data-detail-body-input]").fill("Unsaved draft");
    const before = await page.locator("#editor-dialog").boundingBox();
    await link.click();
    await expect(page.locator("#ux-title")).toHaveText("Discard changes?");
    await page.locator("#ux-dismiss-button").click();
    await expect(page.locator("[data-detail-body-input]")).toHaveValue("Unsaved draft");
    expect(await page.locator("#editor-dialog").boundingBox()).toEqual(before);
    await link.focus();
    await link.press("Enter");
    await page.locator("#ux-submit-button").click();
    await expect(page.locator("#editor-dialog")).not.toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/boards/${board.id}/group`));
    const saved = await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json();
    expect(saved.bodyMarkdown).toBe("Original body");
    expect(saved.group.id).toBe(group.id);
    expect(saved.tags.map((item: { id: number }) => item.id)).toEqual([tag.id]);
  } finally {
    await close();
  }
});

test("ticket detail supports focused inline updates", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Inline Detail Board",
      laneNames: ["Todo", "Review"],
    });
    const [todoLane, reviewLane] = boardPayload.lanes;
    await page.request.patch(`${baseUrl}/api/lanes/${todoLane.id}`, { headers: { "If-Match": (await page.request.get(`${baseUrl}/api/boards/${boardPayload.board.id}/completion-lanes`)).headers().etag }, data: { isCompletionLane: true } });
    const ticket = await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: todoLane.id,
      title: "Inline detail ticket",
      bodyMarkdown: "Original **body**",
      priority: 2,
      isArchived: true,
    });

    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view")).toBeVisible();
    await expect(page.locator(".editor-header #ticket-view-meta")).toBeVisible();
    await expect(page.locator("#ticket-view #ticket-view-meta")).toHaveCount(0);
    await expect(page.locator(".ticket-group-meta")).toContainText("Unassigned");
    await expect(page.locator(".ticket-tags-meta")).toHaveCount(0);

    await page.locator("[data-detail-edit='title']").click();
    await page.locator("[data-detail-title-input]").fill("Cancelled inline title");
    await page.locator("#activity-tab-button").click();
    await expect(page.locator("[data-detail-title-input]")).toHaveCount(0);
    await expect(page.locator("#editor-header-title")).toContainText("Inline detail ticket");

    await page.locator("[data-detail-edit='title']").click();
    await page.locator("[data-detail-title-input]").fill("Inline title updated");
    const titleResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/tickets/${ticket.id}`) &&
        response.request().method() === "PATCH",
    );
    await page.locator("[data-detail-title-input]").press("Enter");
    expect((await titleResponse).status()).toBe(200);
    await expect(page.locator("#editor-header-title")).toContainText("Inline title updated");

    await page.locator("[data-detail-edit='priority']").click();
    await page.locator("#activity-tab-button").click();
    await expect(page.locator("[data-detail-priority-select]")).toHaveCount(0);
    await expect(page.locator("#editor-header-priority")).toContainText("Medium");

    await page.locator("[data-detail-edit='priority']").click();
    const priorityResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/tickets/${ticket.id}`) &&
        response.request().method() === "PATCH",
    );
    await page.locator("[data-detail-priority-select]").selectOption("4");
    expect((await priorityResponse).status()).toBe(200);
    await expect(page.locator("#editor-header-priority")).toContainText("Urgent");

    await expect(page.locator("#ticket-view-meta")).toContainText("Lane: Archived from Todo");
    await expect(page.locator("[data-detail-edit='lane']")).toHaveCount(0);

    await expect(page.locator("[data-detail-state-action='resolved']")).toHaveCount(0);
    const restoreResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/tickets/${ticket.id}/archive`) &&
        response.request().method() === "PATCH",
    );
    await page.locator("[data-detail-state-pill='archived']").click();
    await expect(page.locator("[data-detail-state-action='archived']")).toHaveText("Restore");
    await page.locator("[data-detail-state-action='archived']").click();
    expect((await restoreResponse).status()).toBe(200);
    await expect(page.locator("[data-detail-state-pill='archived']")).toHaveCount(0);
    await expect(page.locator(".ticket-lane-meta")).toContainText("Lane: Todo");

    await page.locator("#header-edit-button").click();
    await expect(page.locator("#ticket-view-meta")).toBeHidden();
    await page.locator("#ticket-lane").selectOption(String(reviewLane.id));
    await page.locator("#save-ticket-button").click();
    await expect(page.locator(".editor-header #ticket-view-meta")).toBeVisible();
    await expect(page.locator(".ticket-lane-meta")).toContainText("Review");
    await expect(page.locator(".ticket-state-pill-resolved")).toHaveCount(0);

    await page.locator("[data-detail-edit='body']").click();
    await page.locator("[data-detail-body-input]").fill("Updated body\n\n- via detail");
    const bodyResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/tickets/${ticket.id}`) &&
        response.request().method() === "PATCH",
    );
    await page.locator("[data-detail-body-input]").press("Control+Enter");
    expect((await bodyResponse).status()).toBe(200);
    await expect(page.locator("#ticket-view-body")).toContainText("Updated body");
    await expect(page.locator("[data-detail-body-input]")).toHaveCount(0);
  } finally {
    await close();
  }
});

test("many tags leave ticket content reachable in a resized desktop dialog", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Dense context", laneNames: ["Work"] });
    const tagIds: number[] = [];
    for (let index = 0; index < 16; index++) {
      tagIds.push((await createTag(page.request, baseUrl, board.id, { name: `表示確認用の長いタグ名と説明-${index}` })).id);
    }
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Dense context", bodyMarkdown: "Reachable body", tagIds });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await showCurrentTicket(page);
    const handle = (await page.locator("#editor-dialog-resize-handle").boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x - 800, handle.y - 800);
    await page.mouse.up();
    const dialog = (await page.locator("#editor-dialog").boundingBox())!;
    const scroller = (await page.locator(".editor-scroll").boundingBox())!;
    expect(scroller.height).toBeGreaterThan(100);
    expect(scroller.y + scroller.height).toBeLessThanOrEqual(dialog.y + dialog.height);
    const meta = page.locator(".editor-dialog-heading-top");
    expect(await meta.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    const metaBounds = (await meta.boundingBox())!;
    await page.mouse.move(metaBounds.x + metaBounds.width - 2, metaBounds.y + 2);
    await page.mouse.down();
    await page.mouse.move(metaBounds.x + metaBounds.width - 2, metaBounds.y + 22);
    await page.mouse.up();
    expect(await page.locator("#editor-dialog").boundingBox()).toEqual(dialog);
    await meta.hover();
    await page.mouse.wheel(0, 500);
    await expect.poll(() => meta.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await page.locator("[data-detail-edit='body']").click();
    await expect(page.locator("[data-detail-body-input]")).toHaveValue("Reachable body");
  } finally {
    await close();
  }
});

test("ticket activity tab renders structured events once", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Structured Event Board",
      laneNames: ["Todo"],
    });
    const [todoLane, reviewLane] = boardPayload.lanes;
    await page.request.patch(`${baseUrl}/api/lanes/${todoLane.id}`, { headers: { "If-Match": (await page.request.get(`${baseUrl}/api/boards/${boardPayload.board.id}/completion-lanes`)).headers().etag }, data: { isCompletionLane: true } });
    const ticket = await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: todoLane.id,
      title: "Structured event target",
    });
    const eventResponse = await page.request.post(`${baseUrl}/api/tickets/${ticket.id}/events`, {
      data: {
        source: "a2o",
        kind: "branch_pushed",
        title: "Branch pushed",
        summary: "Task branch is ready",
        severity: "success",
      },
    });
    expect(eventResponse.status()).toBe(201);

    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await showCurrentTicket(page);
    await page.locator("#activity-tab-button").click();
    await expect(page.locator("#ticket-activity")).toContainText("Branch pushed");
    await expect(page.locator("#ticket-activity")).toContainText("Task branch is ready");
    await expect(page.locator("#ticket-activity")).toContainText("a2o / branch_pushed / success");
    await expect(page.locator("#ticket-activity .activity-message", { hasText: "Branch pushed" })).toHaveCount(1);
  } finally {
    await close();
  }
});
