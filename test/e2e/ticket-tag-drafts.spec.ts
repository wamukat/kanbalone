import { expect, test } from "@playwright/test";
import { KanbanDb } from "../../src/db.js";

import { createBoard, createTag, createTicket, startTestApp, showCurrentTicket } from "./helpers.js";

test("tag input tracks existing and new options and ignores IME confirmation", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Tags", laneNames: ["Todo"] });
    const tag = await createTag(page.request, baseUrl, board.id, { name: "Design" });
    const ticket = await createTicket(page.request, baseUrl, board.id, { title: "Tag test", laneId: lanes[0].id });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await page.locator("#header-edit-button").click();
    const input = page.getByRole("combobox", { name: "Tags" });
    const active = page.locator('#ticket-tag-options [role=option][aria-selected=true]');
    await input.fill("Des");
    await expect(input).toHaveAttribute("aria-controls", "ticket-tag-options");
    await expect(active).toHaveAccessibleName("Design");
    await input.press("ArrowDown");
    await expect(active).toHaveAccessibleName('Create "Des"');
    await expect(input).toHaveAttribute("aria-activedescendant", (await active.getAttribute("id"))!);
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(input).toHaveValue("Des");
    await input.press("Escape");
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute("aria-expanded", "false");
    await expect(input).not.toHaveAttribute("aria-activedescendant");
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(page.locator(`[data-remove-tag-id="${tag.id}"]`)).toBeVisible();
    await input.fill("設計");
    await input.press("Enter");
    await expect(page.locator(".ticket-tag-chip-draft")).toContainText("設計");
    const saved = page.waitForResponse(r => r.url().endsWith(`/api/tickets/${ticket.id}`) && r.request().method() === "PATCH");
    await page.locator("#save-ticket-button").click();
    expect((await saved).ok()).toBe(true);
    await page.reload();
    await expect(page.locator("#ticket-view-meta")).toContainText("Design");
    await expect(page.locator("#ticket-view-meta")).toContainText("設計");
  } finally { await close(); }
});

test("the editor preserves legacy tag reasons until an explicit repair saves", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { baseUrl, dbFile, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Local", laneNames: ["Todo"] });
    const other = await createBoard(page.request, baseUrl, { name: "Other", laneNames: ["Todo"] });
    const local = await createTag(page.request, baseUrl, board.id, { name: "Release" });
    const foreign = await createTag(page.request, baseUrl, other.board.id, { name: "External review " + "W".repeat(120) });
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      title: "Review deployment checklist", laneId: lanes[0].id, bodyMarkdown: "Initial", tagIds: [local.id],
    });
    const second = await createTicket(page.request, baseUrl, board.id, { title: "Unrelated ticket", laneId: lanes[0].id });
    const db = new KanbanDb(dbFile);
    try {
      db.sqlite.prepare("INSERT INTO ticket_tags (ticket_id, tag_id) VALUES (?, ?)").run(ticket.id, foreign.id);
      const addReason = db.sqlite.prepare("INSERT INTO ticket_tag_reasons (ticket_id, tag_id, reason, updated_at) VALUES (?, ?, ?, ?)");
      addReason.run(ticket.id, foreign.id, "Keep foreign reason", ticket.updatedAt);
      addReason.run(ticket.id, local.id, "Keep local reason", ticket.updatedAt);
    } finally {
      db.close();
    }
    const url = `${baseUrl}/api/tickets/${ticket.id}`;
    const reasons = async () => (await (await page.request.get(`${url}/tag-reasons`)).json()).tags;
    const initial = await reasons();
    const localReason = initial.find((entry: { tag: { id: number } }) => entry.tag.id === local.id);
    const saved = () => page.waitForResponse(response => response.url() === url && response.request().method() === "PATCH");
    const edit = () => page.locator("#header-edit-button").click();
    const save = page.locator("#save-ticket-button");
    const stage = page.getByRole("button", { name: "Remove tags from other boards" });
    const undo = page.getByRole("button", { name: "Keep tags from other boards" });
    const help = page.locator("#ticket-tag-repair-help");
    const editor = page.locator("#editor-dialog");
    const body = page.locator("#ticket-body");
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await edit();
    await expect(page.locator("#ticket-tag-foreign-names")).toHaveText(foreign.name);
    const width = await page.locator(".editor-scroll").evaluate(element => ({ visible: element.clientWidth, content: element.scrollWidth }));
    expect(width.content).toBeLessThanOrEqual(width.visible);
    await stage.click();
    await expect(help).toContainText("Saving will remove these tags and their reasons");
    expect(await reasons()).toEqual(initial);
    await undo.click();
    await page.locator("#cancel-edit-button").click();
    await expect(page.locator("#ticket-view-meta")).toContainText(foreign.name);
    await edit();
    await expect(stage).toBeVisible();
    expect(await reasons()).toEqual(initial);

    const search = page.locator("#ticket-tag-search");
    await search.fill("Draft needing repair");
    await search.press("Enter");
    await save.click();
    await expect(page.locator("#toast")).toContainText("choose to remove the tags");
    expect(await reasons()).toEqual(initial);
    await page.getByRole("button", { name: "Remove unsaved tag: Draft needing repair" }).click();
    await body.fill("Revised body");
    const requests: string[] = [];
    const record = (request: import("@playwright/test").Request) => {
      if (request.url() === url || request.url() === `${url}/change-preview`) requests.push(request.method());
    };
    page.on("request", record);
    const bodySaved = saved();
    await save.click();
    const savedRequest = (await bodySaved).request();
    expect(savedRequest.postDataJSON()).not.toHaveProperty("tagIds");
    expect(savedRequest.headers()["if-match"]).toBeTruthy();
    await expect(page.locator("#ticket-view-meta")).toContainText(foreign.name);
    await expect(page.locator("#header-edit-button")).toBeFocused();
    expect(await reasons()).toEqual(initial);

    page.off("request", record);
    expect(requests.filter(method => method !== "GET")).toEqual(["PATCH"]);
    expect((await (await page.request.get(url)).json()).bodyMarkdown).toBe("Revised body");
    await page.keyboard.press("Escape");
    await expect(editor).toBeHidden();
    await page.getByText(second.title, { exact: true }).click();
    await edit();
    await expect(stage).toBeHidden();

    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await edit();
    await stage.click();
    await page.route(url, async route => {
      if (route.request().method() === "PATCH") await route.fulfill({ status: 503, json: { error: "Simulated save failure" } });
      else await route.continue();
    });
    await save.click();
    await expect(page.locator("#editor-save-state")).toHaveText("Save failed");
    await expect(undo).toBeVisible();
    expect(await reasons()).toEqual(initial);
    await page.unroute(url);
    const repaired = saved();
    await save.click();
    const response = await repaired;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON().tagIds).toEqual([local.id]);
    await page.reload();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view-meta")).toContainText(local.name);
    await expect(page.locator("#ticket-view-meta")).not.toContainText(foreign.name);
    expect(await reasons()).toEqual([localReason]);
  } finally {
    await close();
  }
});

test("the ticket editor discards only draft tags and keeps them on failed save", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Tag drafts", laneNames: ["Todo"] });
    const shared = await createTag(page.request, baseUrl, board.id, { name: "Shared tag" });
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      title: "Ticket with a shared tag", laneId: lanes[0].id, tagIds: [shared.id],
    });
    const tagUrl = `${baseUrl}/api/boards/${board.id}/tags`;
    const ticketUrl = `${baseUrl}/api/tickets/${ticket.id}`;
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    const search = page.locator("#ticket-tag-search");
    const draft = page.locator(".ticket-tag-chip-draft");
    const addDraft = async () => {
      await search.fill("Review notes");
      await search.press("Enter");
      await expect(draft).toContainText("Unsaved");
      await expect(page.locator("#ticket-tag-draft-help")).toBeVisible();
    };
    await page.locator("#header-edit-button").click();
    await addDraft();
    expect((await (await page.request.get(tagUrl)).json()).tags).toEqual([shared]);
    await page.getByRole("button", { name: "Remove tag: Shared tag" }).click();
    await page.locator("#cancel-edit-button").click();
    await page.locator("#ux-dismiss-button").click();
    await expect(draft).toContainText("Review notes");
    await page.locator("#cancel-edit-button").click();
    await page.locator("#ux-submit-button").click();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view-meta")).toContainText("Shared tag");
    expect((await (await page.request.get(ticketUrl)).json()).tags).toEqual([shared]);
    expect((await (await page.request.get(tagUrl)).json()).tags).toEqual([shared]);

    await page.locator("#header-edit-button").click();
    await expect(draft).toHaveCount(0);
    await addDraft();
    let rejectSave = true;
    await page.route(ticketUrl, async (route) => {
      if (route.request().method() === "PATCH" && rejectSave) {
        rejectSave = false;
        await route.fulfill({ status: 503, json: { error: "Simulated save failure" } });
      } else {
        await route.continue();
      }
    });
    await page.locator("#save-ticket-button").click();
    await expect(page.locator("#editor-save-state")).toHaveText("Save failed");
    await expect(draft).toContainText("Review notes");
    await expect(page.locator("#sidebar-tag-list")).not.toContainText("Review notes");
    expect((await (await page.request.get(tagUrl)).json()).tags).toEqual([shared]);

    await page.locator("#save-ticket-button").click();
    await expect(page.locator("#ticket-view-meta")).toContainText("Review notes");
    await expect(page.locator("#sidebar-tag-list")).toContainText("Review notes");
    await page.reload();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view-meta")).toContainText("Review notes");
    await page.locator("#header-edit-button").click();
    await expect(draft).toHaveCount(0);
    await search.fill("Refresh-safe tag");
    await search.press("Enter");
    await page.route(`${baseUrl}/api/boards/${board.id}`, (route) =>
      route.fulfill({ status: 503, json: { error: "Simulated board refresh failure" } }));
    await page.locator("#save-ticket-button").click();
    await expect(page.locator("#ticket-view-meta")).toContainText("Refresh-safe tag");
    await page.locator("#header-edit-button").click();
    await expect(page.locator("#ticket-tag-summary")).toContainText("Refresh-safe tag");
    await expect(draft).toHaveCount(0);
  } finally {
    await close();
  }
});

test("the new-ticket form saves pending names with the ticket and closes even if board refresh fails", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Drafts on creation", laneNames: ["Todo"] });
    const collection = `${baseUrl}/api/boards/${board.id}/tickets`;
    const tagUrl = `${baseUrl}/api/boards/${board.id}/tags`;
    const boardUrl = `${baseUrl}/api/boards/${board.id}`;
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.getByRole("button", { name: "Create ticket" }).click();
    await page.locator("#ticket-title").fill("New ticket with a draft");
    const search = page.locator("#ticket-tag-search");
    await search.fill("New board tag");
    await page.getByRole("option", { name: 'Create "New board tag"' }).click();
    await expect(page.locator(".ticket-tag-chip-draft")).toContainText("New board tag");
    expect((await (await page.request.get(tagUrl)).json()).tags).toEqual([]);

    await page.route(boardUrl, (route) => route.fulfill({ status: 503, json: { error: "Simulated board refresh failure" } }));
    const saved = page.waitForResponse((response) => response.url() === collection && response.request().method() === "POST");
    await page.locator("#save-ticket-button").click();
    const response = await saved;
    expect(response.status()).toBe(201);
    const ticket = await response.json();
    expect(ticket.tags).toEqual([expect.objectContaining({ name: "New board tag" })]);
    await expect(page.locator("#editor-dialog")).not.toHaveJSProperty("open", true);
    await expect(page.locator("#toast")).toHaveText("Ticket saved, but the view could not refresh. Reload to continue.");
    expect((await (await page.request.get(collection)).json()).tickets).toHaveLength(1);
    expect((await (await page.request.get(tagUrl)).json()).tags).toEqual(ticket.tags);
  } finally {
    await close();
  }
});
