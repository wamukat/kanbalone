import { expect, test, type Page } from "@playwright/test";

import { closeTestApp, buildApp, createDbFile, getFreePort, path, selectBoardFilter, showCurrentTicket } from "./helpers.js";

test.setTimeout(60_000);

async function addRelation(page: Page, type: "blocker" | "parent" | "child") {
  await page.locator("#ticket-relation-add-button").click();
  await page.locator(`[data-relation-add-type="${type}"]`).click();
}

test("board renders and ticket dialog actions are wired", async ({ page }) => {
  const app = buildApp({
    dbFile: createDbFile(),
    staticDir: path.join(process.cwd(), "public"),
  });
  const port = await getFreePort();
  await app.listen({ host: "127.0.0.1", port });

  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    consoleErrors.push(error.message);
  });

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    const boardResponse = await page.request.post(`${baseUrl}/api/boards`, {
      data: { name: "UI Smoke", laneNames: ["todo", "done"] },
    });
    expect(boardResponse.status()).toBe(201);
    const boardPayload = await boardResponse.json();
    const todoLane = boardPayload.lanes[0];

    const ticketResponse = await page.request.post(`${baseUrl}/api/boards/${boardPayload.board.id}/tickets`, {
      data: {
        laneId: todoLane.id,
        title: "Smoke ticket",
        bodyMarkdown: "Body from **browser smoke**",
        priority: 3,
      },
    });
    expect(ticketResponse.status()).toBe(201);

    const completedLane = boardPayload.lanes[1];
    await page.request.patch(`${baseUrl}/api/lanes/${completedLane.id}`, { headers: { "If-Match": (await page.request.get(`${baseUrl}/api/boards/${boardPayload.board.id}/completion-lanes`)).headers().etag }, data: { isCompletionLane: true } });
    const relationTickets = [
      { title: "Parent candidate", priority: 4, isResolved: true },
      { title: "Blocker candidate", priority: 4 },
      { title: "Child candidate", priority: 4 },
      { title: "Archived candidate", priority: 1, isArchived: true },
    ];
    for (const ticket of relationTickets) {
      const relationResponse = await page.request.post(`${baseUrl}/api/boards/${boardPayload.board.id}/tickets`, {
        data: {
          laneId: ticket.isResolved ? completedLane.id : todoLane.id,
          title: ticket.title,
          priority: ticket.priority,
          isArchived: ticket.isArchived ?? false,
        },
      });
      expect(relationResponse.status()).toBe(201);
    }

    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}`);
    await expect(page.locator("#board-title")).toHaveText("UI Smoke");
    await expect(page.locator("#status-filter")).toHaveCount(0);
    await expect(page.locator(".ticket-card")).toHaveCount(4);
    await expect(page.locator("#search-input")).toHaveAttribute("placeholder", "Search keywords or #123");
    await expect(page.locator("#include-archived-filter")).toHaveAttribute("aria-pressed", "false");
    const smokeTicket = await ticketResponse.json();
    await page.locator("#search-input").fill(String(smokeTicket.id));
    await expect(page.locator(".toolbar-search")).toHaveClass(/is-filter-active/);
    await expect(page.locator(".ticket-card")).toHaveCount(1);
    await expect(page.locator(".ticket-card")).toContainText("Smoke ticket");
    await page.locator("#search-input").fill("");
    await expect(page.locator(".toolbar-search")).not.toHaveClass(/is-filter-active/);
    const highPriorityResponse = page.waitForResponse((response) => response.url().includes(`/api/boards/${boardPayload.board.id}/tickets`) && response.status() === 200);
    await page.locator("#priority-filter .filter-menu-edge-toggle").click();
    await expect(page.locator("#priority-filter [data-priority-filter='high'] use[href='/icons.svg#priority-high']")).toHaveCount(1);
    if (!await page.locator("#priority-filter [data-priority-filter='high']").isVisible()) await page.locator("#priority-filter .filter-menu-edge-toggle").click();
    await page.locator("#priority-filter [data-priority-filter='high']").click();
    await highPriorityResponse;
    await expect(page.locator(".ticket-card")).toHaveCount(1);
    await expect(page.locator("#lane-board")).toContainText("Smoke ticket");
    await expect(page.locator("#priority-filter")).toHaveClass(/is-filter-active/);
    const highUrgentPriorityResponse = page.waitForResponse((response) => response.url().includes(`/api/boards/${boardPayload.board.id}/tickets`) && response.status() === 200);
    if (!await page.locator("#priority-filter [data-priority-filter='urgent']").isVisible()) await page.locator("#priority-filter .filter-menu-edge-toggle").click();
    await page.locator("#priority-filter [data-priority-filter='urgent']").click();
    await highUrgentPriorityResponse;
    await expect(page.locator(".ticket-card")).toHaveCount(4);
    await expect(page.locator("#lane-board")).toContainText("Smoke ticket");
    await expect(page.locator("#lane-board")).toContainText("Blocker candidate");
    await expect(page.locator("#lane-board")).toContainText("Child candidate");
    if (!await page.locator("#priority-filter [data-priority-filter='high']").isVisible()) await page.locator("#priority-filter .filter-menu-edge-toggle").click();
    await page.locator("#priority-filter [data-priority-filter='high']").click();
    if (!await page.locator("#priority-filter [data-priority-filter='urgent']").isVisible()) await page.locator("#priority-filter .filter-menu-edge-toggle").click();
    await page.locator("#priority-filter [data-priority-filter='urgent']").click();
    await expect(page.locator(".toolbar-search")).not.toHaveClass(/is-filter-active/);
    await expect(page.locator("#priority-filter")).not.toHaveClass(/is-filter-active/);
    await expect(page.locator(".ticket-card")).toHaveCount(4);
    await expect(page.locator(".board-title-row")).toBeVisible();
    await page.locator("#new-board-button").click();
    await expect(page.locator("[data-board-create-input]")).toBeFocused();
    await expect(page.locator("#new-board-button")).toBeHidden();
    await page.locator("#search-input").click();
    await expect(page.locator("[data-board-create-input]")).toHaveCount(0);
    await expect(page.locator("#new-board-button")).toBeVisible();
    await page.locator("#new-board-button").click();
    await page.locator("[data-board-create-input]").fill("Canceled board");
    await page.locator("[data-board-create-input]").press("Escape");
    await expect(page.getByRole("button", { name: "Canceled board" })).toHaveCount(0);
    await page.locator("#new-board-button").click();
    await page.locator("[data-board-create-input]").fill("Inline Board");
    await page.locator("[data-board-create-input]").press("Enter");
    await expect(page.locator("#board-title")).toHaveText("Inline Board");
    await page.getByRole("button", { name: "UI Smoke" }).click();
    await expect(page.locator("#board-title")).toHaveText("UI Smoke");
    await expect(page.locator("#include-archived-filter")).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".toolbar-search")).not.toHaveClass(/is-filter-active/);
    await expect(page.locator("#board-list .board-button").first()).toHaveText("UI Smoke");
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/boards/reorder") && response.status() === 200),
      page.getByRole("button", { name: "Inline Board" }).dragTo(page.getByRole("button", { name: "UI Smoke" }), {
        targetPosition: { x: 8, y: 4 },
      }),
    ]);
    await expect(page.locator("#board-list .board-button").first()).toHaveText("Inline Board");
    await page.reload();
    await expect(page.locator("#board-list .board-button").first()).toHaveText("Inline Board");
    await page.getByRole("button", { name: "UI Smoke" }).click();
    await expect(page.locator("#board-title")).toHaveText("UI Smoke");
    await page.getByRole("button", { name: "New lane" }).click();
    await expect(page.locator("[data-lane-create-input]")).toBeFocused();
    await page.locator("#search-input").click();
    await expect(page.locator("[data-lane-create-input]")).toHaveCount(0);
    await page.getByRole("button", { name: "New lane" }).click();
    await page.locator("[data-lane-create-input]").fill("Canceled lane");
    await page.locator("[data-lane-create-input]").press("Escape");
    await expect(page.locator(".lane-title", { hasText: "Canceled lane" })).toHaveCount(0);
    await page.getByRole("button", { name: "New lane" }).click();
    await page.locator("[data-lane-create-input]").fill("review");
    await page.locator("[data-lane-create-input]").press("Enter");
    await expect(page.locator(".lane-title", { hasText: "review" })).toBeVisible();
    await expect(page.locator(".ticket-card")).toHaveCount(4);
    const openSidebarSearchOffset = await page.locator(".toolbar-search").evaluate((search) => {
      const firstLane = document.querySelector(".lane:not(.lane-create-column)");
      if (!firstLane) {
        return 0;
      }
      return Math.abs(search.getBoundingClientRect().left - firstLane.getBoundingClientRect().left);
    });
    expect(openSidebarSearchOffset).toBeLessThan(2);
    await expect(page.locator("#sidebar #view-mode-toggle")).toBeVisible();
    await expect(page.locator(".toolbar #view-mode-toggle")).toHaveCount(0);
    await expect(page.locator("#sidebar #view-mode-toggle use[href='/icons.svg#columns-3']")).toHaveCount(1);
    await expect(page.locator("#sidebar #view-mode-toggle use[href='/icons.svg#list']")).toHaveCount(1);
    await expect(page.locator(".main-footer")).toHaveCount(0);
    await expect(page.locator("#sidebar .sidebar-github-link")).toHaveAttribute("href", "https://github.com/wamukat/kanbalone");
    await expect(page.locator("#sidebar .sidebar-github-link use[href='/icons.svg#github']")).toHaveCount(1);
    await expect(page.locator("#sidebar #footer-app-label")).toContainText("Kanbalone");
    await page.setViewportSize({ width: 1280, height: 500 });
    await expect(page.locator("#board-settings-toggle-button use[href='/icons.svg#settings']")).toHaveCount(1);
    await expect(page.locator("#board-settings-toggle-button")).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#sidebar-board-actions-panel")).toHaveAttribute("aria-hidden", "true");
    await expect.poll(async () => page.locator("#sidebar-board-actions-panel").evaluate((panel) => panel.getBoundingClientRect().height)).toBe(0);
    await expect(page.locator("#sidebar-board-section > .sidebar-section-head h3")).toHaveCount(0);
    await page.locator("#board-settings-toggle-button").click();
    await expect(page.locator("#board-settings-toggle-button")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#sidebar-board-actions-panel")).toHaveAttribute("aria-hidden", "false");
    await expect.poll(async () => page.locator("#sidebar-board-actions-panel").evaluate((panel) => panel.getBoundingClientRect().height)).toBeGreaterThan(0);
    await expect(page.locator("#sidebar-board-actions-panel .sidebar-board-panel-title")).toHaveCount(0);
    await expect
      .poll(async () =>
        page.evaluate(() => document.documentElement.scrollHeight <= document.documentElement.clientHeight),
      )
      .toBe(true);
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const panel = document.querySelector("#sidebar-board-actions-panel");
          const deleteButton = document.querySelector("#delete-board-button");
          if (!panel || !deleteButton) {
            return false;
          }
          return deleteButton.getBoundingClientRect().bottom <= panel.getBoundingClientRect().bottom;
        }),
      )
      .toBe(true);
    await expect(page.locator("[data-action='rename-lane']").first()).toBeHidden();
    await page.locator("[data-action='toggle-lane-actions']").first().click();
    await expect(page.locator("[data-action='toggle-lane-actions']").first()).toHaveAttribute("aria-expanded", "true");

    await expect(page.locator("[data-action='rename-lane']").first()).toBeVisible();
    await expect(page.locator("[data-action='delete-lane']").first()).toBeVisible();
    await expect(page.locator("[data-action='delete-lane']").first()).toHaveCSS("color", "rgb(196, 61, 61)");
    await page.locator("#sidebar #view-mode-toggle [data-view-mode='list']").click();
    await expect(page.locator("#list-board")).toBeVisible();
    await expect(page.locator(".list-header")).toContainText("Lane");
    await expect(page.locator(".list-header")).toContainText("Status");
    await expect(page.locator(".list-actions").first().getByRole("status")).toContainText(/\d+ tickets/);
    await expect(page.getByText("Select tickets to edit in bulk", { exact: true })).toHaveCount(0);
    await expect(page.locator(".list-action-button")).toHaveCount(0);
    const smokeTicketPriorityCell = page.locator(".list-row", { hasText: "Smoke ticket" }).locator(".list-priority-cell");
    await expect(smokeTicketPriorityCell.locator(".list-compact-label[aria-hidden='true']")).toHaveText("Priority");
    const smokeTicketPriority = smokeTicketPriorityCell.locator(".ticket-priority-badge.ticket-priority-high");
    await expect(smokeTicketPriority).toHaveText("High");
    await expect(smokeTicketPriority).toHaveAttribute("aria-label", "High priority");
    await expect(smokeTicketPriority.locator("use")).toHaveAttribute("href", "/icons.svg#priority-high");
    const listCheckboxAlignment = await page.evaluate(() => {
      const headerCheckbox = document.querySelector("#list-select-all");
      const rowCheckbox = document.querySelector("[data-list-ticket-id]");
      const header = document.querySelector(".list-header");
      const row = document.querySelector(".list-row");
      if (!headerCheckbox || !rowCheckbox || !header || !row) {
        return null;
      }
      const headerBox = headerCheckbox.getBoundingClientRect();
      const rowBox = rowCheckbox.getBoundingClientRect();
      return {
        leftOffset: Math.abs(headerBox.left - header.getBoundingClientRect().left - (rowBox.left - row.getBoundingClientRect().left)),
        centerOffset: Math.abs(headerBox.left + headerBox.width / 2 - (rowBox.left + rowBox.width / 2)),
        widthOffset: Math.abs(headerBox.width - rowBox.width),
      };
    });
    expect(listCheckboxAlignment).not.toBeNull();
    expect(listCheckboxAlignment?.leftOffset).toBeLessThan(1);
    expect(listCheckboxAlignment?.centerOffset).toBeLessThan(1);
    expect(listCheckboxAlignment?.widthOffset).toBeLessThan(1);
    const emptyListActionsHeight = await page.locator(".list-actions").first().evaluate((element) => element.getBoundingClientRect().height);
    await page.locator(".list-row", { hasText: "Smoke ticket" }).locator("[data-list-ticket-id]").check();
    await expect(page.locator(".list-actions").first()).toContainText("1 selected");
    const selectedListActionsMetrics = await page.locator(".list-actions").first().evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      flexWrap: getComputedStyle(element).flexWrap,
    }));
    expect(Math.abs(selectedListActionsMetrics.height - emptyListActionsHeight)).toBeLessThan(1);
    expect(selectedListActionsMetrics.flexWrap).toBe("nowrap");
    expect(selectedListActionsMetrics.scrollWidth - selectedListActionsMetrics.clientWidth).toBeLessThan(1);
    await expect(page.locator("[data-bulk-resolve='true']")).toHaveCount(0);
    await expect(page.locator("[data-bulk-archive='true'] use[href='/icons.svg#archive']").first()).toHaveCount(1);
    await expect(page.locator("[data-bulk-delete='true'] use[href='/icons.svg#trash-2']").first()).toHaveCount(1);
    await expect(page.locator("[data-bulk-resolve='false']")).toHaveCount(0);
    await expect(page.locator("[data-bulk-archive='false']")).toHaveCount(0);
    await expect(page.locator(".list-row", { hasText: "Parent candidate" }).locator(".list-status-cell .ticket-status-icon-resolved use[href='/icons.svg#check']")).toHaveCount(1);
    await page.locator(".list-row", { hasText: "Parent candidate" }).locator("[data-list-ticket-id]").check();
    await expect(page.locator(".list-actions").first()).toContainText("2 selected");
    await expect(page.locator("[data-bulk-resolve='false']")).toHaveCount(0);
    await page.locator("#sidebar #view-mode-toggle [data-view-mode='kanban']").click();
    await expect(page.locator("#lane-board")).toBeVisible();
    const resolvedCardStatus = page.getByRole("button", { name: "Parent candidate" }).locator("..").locator(".ticket-status-icon-resolved");
    await expect(resolvedCardStatus).toHaveAttribute("aria-label", "Resolved");
    await expect(resolvedCardStatus.locator(".kanban-card-icon")).toHaveCSS("mask-image", /\/group-row-icons\/check\.svg/);
    await expect(page.locator("#export-board-button use[href='/icons.svg#download']")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Import board" }).locator("use[href='/icons.svg#upload']")).toHaveCount(1);
    await expect(page.locator("#board-rename-inline-host")).toContainText("UI Smoke");
    await expect(page.locator("[data-board-rename-start] use[href='/icons.svg#pencil']")).toHaveCount(1);
    await expect(page.locator("#delete-board-button use[href='/icons.svg#trash-2']")).toHaveCount(1);
    await page.locator("#include-archived-filter").click();
    await expect(page.locator("#include-archived-filter")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".ticket-card")).toHaveCount(5);
    await expect(page.locator("#lane-board")).not.toContainText("No matching tickets");
    const archivedCardStatus = page.getByRole("button", { name: "Archived candidate" }).locator("..").locator(".ticket-status-icon-archived");
    await expect(archivedCardStatus).toHaveAttribute("aria-label", "Archived");
    await expect(archivedCardStatus.locator(".kanban-card-icon")).toHaveCSS("mask-image", /\/group-row-icons\/archive\.svg/);
    await page.locator("#sidebar #view-mode-toggle [data-view-mode='list']").click();
    await expect(page.locator(".list-row", { hasText: "Archived candidate" }).locator(".list-status-cell .ticket-status-icon-archived use[href='/icons.svg#archive']")).toHaveCount(1);
    await page.locator(".list-row", { hasText: "Archived candidate" }).locator("[data-list-ticket-id]").check();
    await expect(page.locator("[data-bulk-archive='false'] use[href='/icons.svg#rotate-ccw']").first()).toHaveCount(1);
    await page.locator("#sidebar #view-mode-toggle [data-view-mode='kanban']").click();
    await page.locator("#include-archived-filter").click();
    await expect(page.locator("#include-archived-filter")).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".ticket-card")).toHaveCount(4);

    const bulkDeleteTicketResponse = await page.request.post(`${baseUrl}/api/boards/${boardPayload.board.id}/tickets`, {
      data: {
        laneId: todoLane.id,
        title: "Bulk delete candidate",
        priority: 2,
      },
    });
    expect(bulkDeleteTicketResponse.status()).toBe(201);
    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}/list`);
    await expect(page.locator("#list-board")).toBeVisible();
    const bulkDeleteCandidateRow = page.locator(".list-row", { hasText: "Bulk delete candidate" });
    await expect(bulkDeleteCandidateRow).toBeVisible();
    await bulkDeleteCandidateRow.locator("[data-list-ticket-id]").check();
    const bulkDeleteButton = page.locator(".list-actions [data-bulk-delete='true']").first();
    await expect(bulkDeleteButton).toBeVisible();
    await bulkDeleteButton.click();
    await expect(page.locator("#ux-dialog")).toHaveJSProperty("open", true);
    await expect(page.locator("#ux-message")).toContainText("1 selected ticket");
    await expect(page.locator("#ux-message")).toContainText("Comments and relations on the selected tickets");
    await expect(page.locator("#ux-submit-button")).toHaveText("Delete");
    const bulkDeleteResponse = page.waitForResponse((response) => response.url().includes("/api/tickets/") && response.request().method() === "DELETE");
    await page.locator("#ux-submit-button").click();
    expect((await bulkDeleteResponse).status()).toBe(204);
    await expect(page.locator("#ux-dialog")).not.toHaveJSProperty("open", true);
    await expect(page.getByRole("button", { name: "Bulk delete candidate" })).toHaveCount(0);
    await page.getByRole("button", { name: "Smoke ticket" }).click();
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await expect(page.locator("#editor-header-title")).toHaveText("Smoke ticket");
    await expect(page.locator("#editor-header-title")).toBeVisible();
    await expect(page.locator("#header-edit-button")).toBeVisible();
    await page.locator("#header-edit-button").focus();
    await expect(page.locator("#header-edit-button")).toHaveCSS("outline-style", "none");
    await expect(page.locator("#header-edit-button")).not.toHaveCSS("box-shadow", "none");
    await showCurrentTicket(page);
    await expect(page.locator("#comment-form")).toBeHidden();
    await expect(page.locator("#comment-compose-toggle")).toHaveAttribute("aria-expanded", "false");
    await page.locator("#comment-compose-toggle").click();
    await expect(page.locator("#comment-form")).toBeVisible();
    await expect(page.locator("#comment-compose-toggle")).toHaveAttribute("aria-expanded", "true");
    const commentSubmit = page.locator("#save-comment-button");
    const commentClose = page.locator("#comment-form #comment-compose-toggle + #save-comment-button");
    await expect(commentClose).toHaveCount(1);
    await expect(commentSubmit).toHaveAccessibleName("Post comment");
    await expect(commentSubmit).toHaveText("");
    await expect(commentSubmit.locator("use")).toHaveAttribute("href", "/icons.svg#send");
    const submitSize = () => commentSubmit.evaluate(button => {
      const { width, height } = button.getBoundingClientRect();
      return { width, height };
    });
    const plainSubmitSize = await submitSize();
    const paperclip = page.locator(".implementation-attach-toggle");
    const expectCommentActionRow = async () => {
      const boxes = await Promise.all([paperclip, page.locator("#comment-form #comment-compose-toggle"), commentSubmit].map(control => control.boundingBox()));
      expect(boxes[0]!.y).toBe(boxes[1]!.y);
      expect(boxes[1]!.y).toBe(boxes[2]!.y);
      expect(boxes[0]!.x).toBeLessThan(boxes[1]!.x);
      expect(boxes[1]!.x).toBeLessThan(boxes[2]!.x);
      const row = await paperclip.locator("..").boundingBox();
      expect(boxes[0]!.x).toBe(row!.x);
      expect(boxes[2]!.x + boxes[2]!.width).toBe(row!.x + row!.width);
    };
    await expectCommentActionRow();
    await paperclip.press("Space");
    await expect(paperclip).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("[data-implementation-paste]")).toBeFocused();
    await expectCommentActionRow();
    await expect(commentSubmit).toHaveAccessibleName("Post implementation record");
    await expect(commentSubmit.locator("use")).toHaveAttribute("href", "/icons.svg#send");
    expect(await submitSize()).toEqual(plainSubmitSize);
    await page.getByRole("button", { name: "Close patch input", exact: true }).press("Enter");
    await expect(paperclip).toBeFocused();
    await expect(page.locator("#comment-patch-fields")).toBeHidden();
    await expect(paperclip).toHaveAttribute("aria-expanded", "false");
    await expectCommentActionRow();
    await expect(commentSubmit).toHaveAccessibleName("Post comment");
    expect(await submitSize()).toEqual(plainSubmitSize);
    const commentFormBeforeList = await page.locator("#comment-form").evaluate((form) => {
      const list = document.querySelector("#ticket-comments");
      return Boolean(list && form.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(commentFormBeforeList).toBe(true);

    await page.locator("#comment-body").fill("E2E comment **saved**");
    await page.getByRole("button", { name: "Hide Comment Form" }).press("Enter");
    await expect(page.locator("#comment-form")).toBeHidden();
    const commentEntry = page.locator("#comment-compose-toggle");
    await expect(page.locator("#comment-compose-toggle + #comment-form")).toHaveCount(1);
    await expect(commentEntry).toHaveAccessibleName("Add Comment");
    await expect(commentEntry).toBeFocused();
    await commentEntry.press("Enter");
    await expect(page.locator("#comment-body")).toHaveValue("E2E comment **saved**");
    await expect(page.locator("#comment-body")).toBeFocused();
    await commentSubmit.click();
    await expect(page.locator("#ticket-comments .comment-item")).toContainText("E2E comment saved");
    await expect(page.locator("#comment-save-state")).toHaveText("Comment saved");
    await expect(page.locator("#comment-save-state")).toBeVisible();
    await expect(page.locator("#editor-save-state")).toBeHidden();
    await expect(page.locator("#comment-body")).toHaveValue("");

    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Parent candidate" })).toBeVisible();
    await page.getByRole("button", { name: "Parent candidate" }).click();
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await expect(page.locator("#comment-save-state")).toBeHidden();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Smoke ticket" }).click();
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);

    await showCurrentTicket(page);
    await expect(page.locator("[data-edit-comment-id]")).toBeHidden();
    await page.locator("[data-toggle-comment-actions]").click();
    await expect(page.locator("[data-toggle-comment-actions]")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("[data-edit-comment-id]")).toBeVisible();
    await expect(page.locator("[data-delete-comment-id]")).toBeVisible();
    await expect(page.locator("[data-delete-comment-id]")).toHaveCSS("color", "rgb(196, 61, 61)");
    await page.locator("[data-edit-comment-id]").click();
    await expect(page.locator("[data-comment-edit-form]")).toBeVisible();
    await expect(page.locator("[data-comment-edit-body]")).toHaveValue("E2E comment **saved**");
    await expect(page.locator("#ux-dialog")).not.toHaveJSProperty("open", true);
    await page.locator("[data-comment-edit-body]").fill("Canceled edit");
    await page.locator("[data-cancel-comment-edit]").click();
    await expect(page.locator("[data-comment-edit-form]")).toBeHidden();
    await expect(page.locator("#ticket-comments .comment-item")).toContainText("E2E comment saved");
    await page.locator("[data-toggle-comment-actions]").click();
    await page.locator("[data-edit-comment-id]").click();
    await page.locator("[data-comment-edit-body]").fill("E2E comment edited");
    await page.locator("[data-save-comment-id]").click();
    await expect(page.locator("[data-comment-edit-form]")).toBeHidden();
    await expect(page.locator("#ticket-comments .comment-item")).toContainText("E2E comment edited");
    await expect(page.locator("#comment-save-state")).toHaveText("Saved");
    await expect(page.locator("#editor-save-state")).toBeHidden();

    await expect(page.locator("[data-delete-comment-id]")).toBeHidden();
    await page.locator("[data-toggle-comment-actions]").click();
    await expect(page.locator("[data-delete-comment-id]")).toBeVisible();
    await page.locator("[data-delete-comment-id]").click();
    await expect(page.locator("[data-comment-delete-confirm]")).toBeVisible();
    await expect(page.locator("[data-comment-delete-confirm]")).toContainText("Delete this comment?");
    await expect(page.locator("[data-comment-delete-confirm]")).toHaveCSS("color", "rgb(196, 61, 61)");
    await expect(page.locator("#ux-dialog")).not.toHaveJSProperty("open", true);
    await page.locator("[data-cancel-comment-delete]").click();
    await expect(page.locator("[data-comment-delete-confirm]")).toBeHidden();
    await page.locator("[data-toggle-comment-actions]").click();
    await page.locator("[data-delete-comment-id]").click();
    await expect(page.locator("[data-comment-delete-confirm]")).toBeVisible();
    const deleteCommentResponse = page.waitForResponse((response) => response.url().includes("/api/comments/") && response.request().method() === "DELETE");
    await page.locator("[data-confirm-comment-delete-id]").click();
    const deleteCommentResult = await deleteCommentResponse;
    expect(deleteCommentResult.status()).toBe(204);
    await expect(page.locator("#ux-dialog")).not.toHaveJSProperty("open", true);
    await expect(page.locator("#ticket-comments")).toContainText("No comments yet.");
    await expect(page.locator("#comment-save-state")).toHaveText("Deleted");
    await expect(page.locator("#editor-save-state")).toBeHidden();
    await page.locator("#activity-tab-button").click();
    await expect(page.locator("#activity-section")).toBeVisible();
    await expect(page.locator("#ticket-activity")).toContainText("Comment added");
    await expect(page.locator("#ticket-activity")).toContainText("Comment updated");
    await expect(page.locator("#ticket-activity")).toContainText("Comment deleted");
    await page.locator("#comments-tab-button").click();

    await page.locator("#header-edit-button").click();
    await expect(page.locator("#editor-form")).toBeVisible();
    await expect(page.locator("#save-ticket-button")).toHaveClass(/primary-action/);
    await expect(page.locator("#delete-ticket-button use[href='/icons.svg#trash-2']")).toHaveCount(1);
    await expect(page.locator("#archive-ticket-button use[href='/icons.svg#archive']")).toHaveCount(1);
    await expect(page.locator("#archive-ticket-button")).toContainText("Archive");
    await expect(page.locator("#ticket-resolved-row")).toHaveCount(0);
    const archiveAfterDelete = await page.locator("#delete-ticket-button").evaluate((deleteButton) => {
      const archiveButton = document.querySelector("#archive-ticket-button");
      return Boolean(archiveButton && deleteButton.compareDocumentPosition(archiveButton) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(archiveAfterDelete).toBe(true);
    await expect(page.locator("#ticket-relation-add > span")).toHaveText("Relations");
    const relationsBeforeBlocker = await page.locator("#ticket-relation-add").evaluate((label) => {
      const blocker = document.querySelector("#ticket-blocker-toggle");
      return Boolean(blocker && label.compareDocumentPosition(blocker) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(relationsBeforeBlocker).toBe(true);
    const editActionButtonMetrics = await page.evaluate(() => {
      const deleteBox = document.querySelector("#delete-ticket-button")?.getBoundingClientRect();
      const archiveBox = document.querySelector("#archive-ticket-button")?.getBoundingClientRect();
      return {
        deleteHeight: deleteBox?.height ?? 0,
        archiveHeight: archiveBox?.height ?? 0,
      };
    });
    expect(Math.abs(editActionButtonMetrics.deleteHeight - editActionButtonMetrics.archiveHeight)).toBeLessThan(1);
    await expect(page.locator("#editor-header-title")).toBeHidden();

    await expect(page.locator("#ticket-new-tag-button")).toHaveCount(0);
    await page.locator("#ticket-tag-search").fill("smoke-tag");
    await expect(page.locator("[data-create-tag-from-query='smoke-tag']")).toBeVisible();
    await page.locator("#ticket-tag-search").press("Enter");
    await expect(page.locator("#ux-dialog")).not.toHaveJSProperty("open", true);
    const draftTag = page.locator("[data-remove-tag-draft='smoke-tag']");
    await expect(draftTag).toContainText("Unsaved");
    await expect(page.locator("#ticket-tag-options [data-tag-id]")).toHaveCount(0);
    const sidebarTagBadge = page.locator("#sidebar-tag-list .sidebar-tag-badge", { hasText: "smoke-tag" });
    await expect(sidebarTagBadge).toHaveCount(0);
    const boardTagsUrl = `${baseUrl}/api/boards/${boardPayload.board.id}/tags`;
    const pendingBoardTags = await page.request.get(boardTagsUrl);
    expect(pendingBoardTags.ok()).toBe(true);
    expect((await pendingBoardTags.json()).tags).toEqual([]);

    await draftTag.click();
    await expect(draftTag).toHaveCount(0);

    await page.locator("#ticket-tag-search").fill("smoke-tag");
    await page.locator("#ticket-tag-search").press("Enter");
    await expect(draftTag).toContainText("Unsaved");

    await page.locator("#ticket-tag-search").fill("smoke");
    await expect(page.locator("#ticket-tag-options")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#ticket-tag-options")).toBeHidden();
    await expect(page.locator("#ticket-tag-summary")).toContainText("smoke-tag");

    await page.locator("#ticket-tag-search").fill("smoke");
    await expect(page.locator("#ticket-tag-options")).toBeVisible();
    await addRelation(page, "blocker");
    await page.locator("#ticket-blocker-toggle").click();
    await expect(page.locator("#ticket-tag-options")).toBeHidden();
    await page.locator("#ticket-tag-search").fill("");

    await addRelation(page, "parent");
    await page.locator("#ticket-parent-search").fill("Parent");
    await expect(page.locator("#ticket-parent-options .ticket-picker-meta").first()).toHaveText("Resolved");
    await page.locator("#ticket-parent-search").press("Enter");
    await expect(page.locator("#ticket-parent-summary")).toContainText("Parent candidate");
    await page.locator("[data-remove-parent-id]").click();
    await expect(page.locator("#ticket-parent-summary")).not.toContainText("Parent candidate");
    await expect(page.locator("#ticket-parent-search")).toHaveAttribute("placeholder", "Set parent by ID or title");

    await page.locator("#ticket-blocker-search").fill("Blocker");
    await page.locator("#ticket-blocker-search").press("Enter");
    await expect(page.locator("#ticket-blocker-summary")).toContainText("Blocker candidate");
    await page.keyboard.press("Escape");
    await expect(page.locator("#ticket-blocker-options")).toBeHidden();

    await addRelation(page, "child");
    await page.locator("#ticket-child-search").fill("Child");
    await page.locator("#ticket-child-search").press("Enter");
    await expect(page.locator("#ticket-child-summary")).toContainText("Child candidate");

    await page.locator("#save-ticket-button").click();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view")).toBeVisible();
    await expect(page.locator("#editor-save-state")).toHaveText("Saved");
    await expect(page.locator("#editor-save-state")).toBeVisible();
    const ticketSaveStateInHeaderActions = await page.locator("#editor-save-state").evaluate((state) => state.parentElement?.classList.contains("editor-header-actions"));
    expect(ticketSaveStateInHeaderActions).toBe(true);
    await expect(page.locator("#ticket-relations")).toContainText("Blocked By");
    await expect(page.locator("#ticket-relations")).toContainText("Blocker candidate");
    await expect(page.locator("#ticket-relations")).toContainText("Children");
    await expect(page.locator("#ticket-relations")).toContainText("Child candidate");
    await expect(sidebarTagBadge).toBeVisible();
    await expect(sidebarTagBadge).toHaveClass(/tag-no-color/);
    await expect(sidebarTagBadge).toHaveAttribute("aria-label", "Filter by tag: smoke-tag");
    await expect(sidebarTagBadge.locator("[data-group-tag-edit]")).toBeHidden();
    await expect(page.locator("#sidebar-tag-list .icon-button")).toHaveCount(0);
    const savedBoardTags = await page.request.get(boardTagsUrl);
    expect(savedBoardTags.ok()).toBe(true);
    const { tags } = await savedBoardTags.json();
    expect(tags).toEqual([expect.objectContaining({ name: "smoke-tag", color: "" })]);
    const savedTicket = await page.request.get(`${baseUrl}/api/tickets/${smokeTicket.id}`);
    expect(savedTicket.ok()).toBe(true);
    expect((await savedTicket.json()).tags).toEqual(tags);
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).toBeHidden();
    await selectBoardFilter(page, "tag", "smoke-tag");
    await expect(page.locator("#tag-filter-button")).toHaveClass(/is-filter-active/);
    await expect(page.locator(".list-row")).toHaveCount(1);
    await selectBoardFilter(page, "tag", null);
    await expect(page.locator("#tag-filter-button")).not.toHaveClass(/is-filter-active/);
    await page.locator("#list-board").getByRole("button", { name: `#${smokeTicket.id} Smoke ticket`, exact: true }).click();
    await expect(page.locator("#editor-dialog")).toBeVisible();

    await page.locator("#header-edit-button").click();
    await expect(page.locator("#editor-form")).toBeVisible();
    const savedChip = page.locator("[data-remove-tag-id]", { hasText: "smoke-tag" });
    await expect(savedChip).toHaveClass(/tag-no-color/);
    await expect(savedChip).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await savedChip.click();
    await expect(savedChip).toHaveCount(0);
    await page.locator("#ticket-tag-search").fill("smoke");
    await expect(page.locator("#ticket-tag-options [data-tag-id]", { hasText: "smoke-tag" })).toBeVisible();
    await page.locator("#ticket-tag-search").press("Enter");
    await expect(savedChip).toBeVisible();
    await expect(draftTag).toHaveCount(0);

    await page.locator("#delete-ticket-button").click();
    await expect(page.locator("#ux-dialog")).toHaveJSProperty("open", true);
    await expect(page.locator("#ux-message")).toContainText("Smoke ticket");
    await expect(page.locator("#ux-message")).toContainText("Comments and relations on this ticket");
    await expect(page.locator("#ux-message")).toContainText("This action cannot be undone.");
    await expect(page.locator("#ux-submit-button")).toHaveText("Delete");
    await expect(page.locator("#ux-submit-button")).toHaveClass(/danger-confirm-action/);
    await expect(page.locator("#ux-submit-button use[href='/icons.svg#trash-2']")).toHaveCount(1);

    expect(consoleErrors).toEqual([]);
  } finally {
    await page.close();
    await closeTestApp(app);
  }
});
