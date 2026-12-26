import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { createBoard, createTicket, showCurrentTicket, startTestApp } from "./helpers.js";

test("Activity updates at the top and queues new operations while reading older rows and an expanded diff", async ({ page }) => {
  const { app, baseUrl, dbFile, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 640 });
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Review"] });
    const older = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Release checklist" });
    const current = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Weekly report", bodyMarkdown: "**Draft**", updater: "Codex",
    });
    async function addComment(ticket: number, bodyMarkdown: string, updater = "Codex") {
      const saved = await app.inject({
        method: "POST", url: `/api/tickets/${ticket}/comments`, payload: { bodyMarkdown, updater },
      });
      expect(saved.statusCode).toBe(201);
    }
    for (let n = 0; n < 20; n++) await addComment(older.id, "Historical note " + n);
    const db = new Database(dbFile);
    try {
      db.prepare("UPDATE activity_logs SET created_at = ? WHERE action = 'comment_added'").run("2000-01-01T00:00:00.000Z");
    } finally {
      db.close();
    }
    expect((await app.inject({
      method: "PATCH", url: `/api/tickets/${current.id}`, payload: { bodyMarkdown: "**Ready**", updater: "Codex" },
    })).statusCode).toBe(200);
    const activityUrl = `${baseUrl}/activity?boardId=${board.id}&updater=Codex`;
    const stream = page.waitForResponse(baseUrl + "/api/custom-views/events");
    await page.goto(activityUrl);
    await stream;
    const feed = page.locator("#activity-panel");
    const button = page.locator("#activity-new");
    const scroll = () => feed.evaluate(node => node.scrollTop);
    await expect(feed.getByText("Historical note 0", { exact: true })).toBeAttached();
    await addComment(current.id, "Automatically displayed");
    await expect(feed.getByText("Automatically displayed", { exact: true })).toBeVisible();
    await expect(button).toBeHidden();
    expect(await scroll()).toBe(0);

    await feed.evaluate(node => { node.scrollTop = 400; });
    const reading = await scroll();
    expect(reading).toBeGreaterThan(0);
    await Promise.all([
      addComment(current.id, "Queued first"),
      addComment(current.id, "Queued second"),
      addComment(current.id, "Queued third"),
      addComment(current.id, "Excluded by operator", "Reviewer"),
    ]);
    await expect(button).toHaveText("3 new activities");
    await expect(button).toBeInViewport();
    await expect(feed.getByText("Queued third", { exact: true })).toHaveCount(0);
    expect(await scroll()).toBe(reading);
    await button.press("Enter");
    await expect(button).toBeHidden();
    await expect(feed.getByText("Queued third", { exact: true })).toBeVisible();
    await expect(feed.getByText("Excluded by operator", { exact: true })).toHaveCount(0);
    expect(await scroll()).toBe(0);

    await feed.getByRole("button", { name: "Show diff" }).click();
    await feed.getByText("Show Markdown changes", { exact: true }).click();
    const raw = feed.locator(".activity-feed-text-body .activity-text-details");
    await expect(raw).toHaveAttribute("open", "");
    await feed.getByRole("heading", { name: "Activity" }).focus();
    await feed.evaluate(node => { node.scrollTop = 0; });
    await addComment(current.id, "Queued while reading a diff");
    await expect(button).toHaveText("1 new activity");
    await expect(raw).toHaveAttribute("open", "");
    expect(await scroll()).toBe(0);

    const link = feed.locator(`[data-activity-ticket="${current.id}"]`).first();
    await link.click();
    await showCurrentTicket(page);
    await addComment(current.id, "Queued during ticket review");
    await expect(button).toHaveText("2 new activities");
    await page.getByRole("button", { name: "Back to activity", exact: true }).click();
    await expect(page).toHaveURL(activityUrl);
    await expect(link).toBeFocused();
    await button.click();
    await expect(raw).toHaveAttribute("open", "");
    await expect(feed.getByText("Queued during ticket review", { exact: true })).toBeVisible();
  } finally {
    await close();
  }
});

test("Applying queued comments keeps unavailable ticket links disabled", async ({ page }) => {
  const { app, baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Review"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Old link" });
    const url = `/api/tickets/${ticket.id}`;
    async function comment(bodyMarkdown: string) {
      expect((await app.inject({ method: "POST", url: url + "/comments", payload: { bodyMarkdown } })).statusCode).toBe(201);
    }
    await comment("Original comment");
    await page.goto(baseUrl + "/activity?kind=comment");
    const link = page.locator(`[data-activity-ticket="${ticket.id}"]`);
    await link.focus();
    await comment("Queued comment");
    const button = page.locator("#activity-new");
    await expect(button).toBeVisible();
    expect((await app.inject({ method: "DELETE", url })).statusCode).toBe(204);
    await link.click();
    await expect(link).toHaveCount(0);
    await button.click();
    await expect(page.getByText("Queued comment", { exact: true })).toBeVisible();
    await expect(link).toHaveCount(0);
  } finally {
    await close();
  }
});

test("Activity catches up across pages after an initial 503 and after reconnect", async ({ page }) => {
  const { app, baseUrl, close } = await startTestApp(page);
  let connect!: () => void;
  const open = new Promise<void>(resolve => { connect = resolve; });
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Review"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Activity during a gap" });
    const comments = `/api/tickets/${ticket.id}/comments`;
    async function addComment(bodyMarkdown: string) {
      const saved = await app.inject({ method: "POST", url: comments, payload: { bodyMarkdown, updater: "Codex" } });
      expect(saved.statusCode).toBe(201);
    }
    await page.route(baseUrl + "/api/custom-views/events", async route => {
      await open;
      await route.fulfill({ status: 503 });
    }, { times: 1 });
    await page.goto(baseUrl + "/activity?kind=comment", { waitUntil: "domcontentloaded" });
    const feed = page.locator("#activity-panel");
    await expect(feed.getByRole("status")).toHaveText("No activity matches these filters.");
    await Promise.all(Array.from({ length: 53 }, (_, index) => addComment("During initial gap " + index)));
    await expect(feed.locator("[data-activity-operation]")).toHaveCount(0);
    connect();
    await expect(feed.locator("[data-activity-operation]")).toHaveCount(53);
    await expect(feed.locator("[data-activity-entry]")).toHaveCount(1);

    await page.context().setOffline(true);
    app.server.closeAllConnections();
    await addComment("During reconnect");
    await page.context().setOffline(false);
    await expect(feed.getByText("During reconnect", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(feed.locator("[data-activity-operation]")).toHaveCount(54);
  } finally {
    connect();
    await close();
  }
});

test("Activity renders Markdown previews, historical blocks and source-only changes", async ({ page }) => {
  const { app, baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Review"] });
    const target = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Linked ticket" });
    const markdown = `## Test environments\n\n- **macOS**\n- [Linux](/tickets/${target.id})\n\n- [x] Ready\n\n![Preview diagram](/fixture-diagram.png)`;
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Markdown ticket", bodyMarkdown: markdown,
    });
    const ticketUrl = `/api/tickets/${ticket.id}`;
    const task = await app.inject({ method: "POST", url: ticketUrl + "/tasks", payload: { bodyMarkdown: "**Test** `Linux`" } });
    expect(task.statusCode).toBe(201);
    const taskUrl = ticketUrl + "/tasks/" + task.json().number;
    expect((await app.inject({
      method: "PATCH", url: taskUrl, payload: { bodyMarkdown: "**Verify** `Linux`", expectedRevision: 1 },
    })).statusCode).toBe(200);
    expect((await app.inject({
      method: "PATCH", url: taskUrl, payload: { bodyMarkdown: "__Verify__ `Linux`", expectedRevision: 2 },
    })).statusCode).toBe(200);

    let imageRequests = 0;
    await page.route(url => url.pathname === "/api/activity", async route => {
      const url = new URL(route.request().url());
      url.searchParams.set("limit", "4");
      await route.continue({ url: String(url) });
    });
    await page.route("**/fixture-diagram.png", async route => {
      imageRequests++;
      await route.abort();
    });
    await page.goto(baseUrl + "/activity");
    const feed = page.getByRole("region", { name: "Activity" });
    const creation = feed.locator("[data-activity-creation]");
    const preview = creation.locator("[data-activity-text-body]");
    const toggle = creation.getByRole("button", { name: "Full text" });
    await expect(preview.locator("strong")).toHaveText("macOS");
    await expect(preview).toContainText("Test environments");
    await expect(preview).not.toContainText("##");
    await expect(preview.locator("img")).toHaveCount(0);
    expect(imageRequests).toBe(0);
    await preview.getByRole("link", { name: "Linux" }).click();
    await showCurrentTicket(page);
    await expect(page.locator("#editor-header-title")).toHaveText(target.title);
    await page.getByRole("button", { name: "Back to activity", exact: true }).click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(preview.getByRole("heading", { name: "Test environments" })).toBeVisible();
    await expect(preview.locator("li")).toHaveCount(3);
    await expect(preview.locator("img")).toHaveAttribute("src", "/fixture-diagram.png");
    await expect(preview.getByRole("img", { name: "Completed" })).toBeVisible();
    await expect(preview.locator("input, [data-task-offset]")).toHaveCount(0);
    await expect(preview).not.toContainText("kanbalone-");

    const updates = feed.locator("[data-activity-operation]").filter({ hasText: "Updated Task #1" });
    await expect(updates.locator(".activity-change-before strong")).toHaveText("Test");
    await expect(updates.locator(".activity-change-after strong")).toHaveText("Verify");
    await updates.getByRole("button", { name: "Show diff" }).click();
    await expect(updates.locator(".activity-feed-rendered-diff strong")).toHaveText(["Verify", "Verify"]);
    await updates.getByText("Show Markdown changes", { exact: true }).click();
    await feed.getByRole("button", { name: "Load earlier activity" }).click();
    await expect(feed.locator("[data-activity-operation]")).toHaveCount(5);
    await expect(updates.locator(".activity-text-details pre").first()).toBeVisible();
    await expect(updates.locator(".activity-text-details pre")).toHaveText(["**Verify** `Linux`", "__Verify__ `Linux`"]);
    const stored = await app.inject(ticketUrl + "/tasks/1");
    expect(stored.json().bodyMarkdown).toBe("__Verify__ `Linux`");
  } finally {
    await close();
  }
});

test("Activity shows recorded Group, Task and text changes and keeps the action filter on return", async ({ page }) => {
  const { app, baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "開発", laneNames: ["確認中"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "履歴を改善する", bodyMarkdown: "元の本文", priority: 2, updater: "Codex",
    });
    const ticketUrl = `/api/tickets/${ticket.id}`;
    const groupsUrl = `/api/boards/${board.id}/groups`;
    const membershipUrl = `/api/boards/${board.id}/group-memberships`;
    const from = await app.inject({ method: "POST", url: groupsUrl, payload: { name: "リリース準備" } });
    const to = await app.inject({ method: "POST", url: groupsUrl, payload: { name: "UI改善" } });
    expect([from.statusCode, to.statusCode]).toEqual([201, 201]);
    for (const groupId of [from.json().id, to.json().id, null]) {
      const payload = { ticketIds: [ticket.id], groupId };
      const preview = await app.inject({ method: "POST", url: membershipUrl + "/preview", payload });
      expect(preview.statusCode).toBe(200);
      const saved = await app.inject({
        method: "PATCH", url: membershipUrl, payload: { ...payload, expectedToken: preview.json().expectedToken, updater: "Codex" },
      });
      expect(saved.statusCode).toBe(200);
    }
    expect((await app.inject({
      method: "PATCH", url: `/api/groups/${from.json().id}`, payload: { name: "別のグループ名", expectedRevision: 1 },
    })).statusCode).toBe(200);

    const createdTask = await app.inject({
      method: "POST", url: ticketUrl + "/tasks", payload: { bodyMarkdown: "動作確認", updater: "Codex" },
    });
    expect(createdTask.statusCode).toBe(201);
    const taskUrl = ticketUrl + "/tasks/" + createdTask.json().number;
    const operations = [{ done: true }, { done: false }, { bodyMarkdown: "<img src=x> 実機で動作確認" }];
    for (const [idx, operation] of operations.entries()) {
      const saved = await app.inject({
        method: "PATCH", url: taskUrl, payload: { ...operation, expectedRevision: idx + 1, updater: "Codex" },
      });
      expect(saved.statusCode).toBe(200);
    }
    expect((await app.inject({ method: "DELETE", url: taskUrl, payload: { expectedRevision: 4, updater: "Codex" } })).statusCode).toBe(204);
    const createdComment = await app.inject({
      method: "POST", url: ticketUrl + "/comments", payload: { bodyMarkdown: "前のコメント", updater: "Codex" },
    });
    expect(createdComment.statusCode).toBe(201);
    expect((await app.inject({
      method: "PATCH", url: `/api/comments/${createdComment.json().id}`,
      payload: { bodyMarkdown: "次のコメント\n第二行 <img src=x>", updater: "Codex" },
    })).statusCode).toBe(200);
    expect((await app.inject({
      method: "PATCH", url: ticketUrl, payload: { bodyMarkdown: "変更した本文", priority: 3, updater: "Codex" },
    })).statusCode).toBe(200);

    const persisted = await app.inject(ticketUrl);
    expect(persisted.json()).toMatchObject({ groupId: null, priority: 3, bodyMarkdown: "変更した本文" });
    expect((await app.inject(ticketUrl + "/tasks")).json().tasks).toEqual([]);

    await page.addInitScript(() => localStorage.setItem("kanbalone:language", "ja"));
    await page.setViewportSize({ width: 1440, height: 960 });
    const path = `${baseUrl}/activity?boardId=${board.id}&updater=Codex`;
    await page.goto(path);
    const feed = page.getByRole("region", { name: "アクティビティ" });
    const items = feed.locator("[data-activity-operation]");
    const count = feed.locator("#activity-count");
    await expect(feed.getByRole("columnheader", { name: "変更内容" })).toBeVisible();
    await expect(items.filter({ hasText: "未所属" })).toHaveCount(2);
    await expect(items.filter({ hasText: "リリース準備" })).toHaveCount(2);
    await expect(items.filter({ hasText: "別のグループ名" })).toHaveCount(0);
    await expect(items.filter({ hasText: "タスク #1 を完了" })).toContainText("動作確認");
    await expect(items.filter({ hasText: "タスク #1 を再開" })).toContainText("動作確認");
    const inline = items.filter({ hasText: "タスク #1 を更新" });
    await expect(inline.locator(".activity-change-before bdi")).toHaveText("動作確認");
    await expect(inline.locator(".activity-change-after bdi")).toHaveText("<img src=x> 実機で動作確認");
    await expect(inline.locator("img")).toHaveCount(0);
    const deleted = items.filter({ hasText: "タスク #1 を削除" });
    await deleted.getByRole("button", { name: "削除時の内容を見る" }).click();
    await expect(deleted.locator(".markdown")).toHaveText("<img src=x> 実機で動作確認");
    const body = items.filter({ hasText: "本文を更新" });
    await expect(body).toContainText("優先度");
    await body.getByRole("button", { name: "差分を表示" }).click();
    await expect(body.locator(".activity-feed-rendered-diff .markdown")).toHaveText(["元の本文", "変更した本文"]);

    const action = feed.getByRole("combobox", { name: "操作", exact: true });
    await action.selectOption("comment");
    await expect(page).toHaveURL(path + "&kind=comment");
    await expect(count).toHaveText("2 件の操作を表示");
    await expect(items).toHaveCount(2);
    const diff = items.filter({ hasText: `コメント #${createdComment.json().id} を編集` });
    await diff.getByRole("button", { name: "差分を表示" }).click();
    await expect(diff.locator(".activity-feed-rendered-diff .markdown")).toHaveText(
      ["前のコメント", "次のコメント 第二行 <img src=x>"], { useInnerText: true },
    );
    await expect(diff.locator("img")).toHaveCount(0);
    const link = feed.locator(`[data-activity-ticket="${ticket.id}"]`);
    await link.click();
    await showCurrentTicket(page);
    await page.getByRole("button", { name: "アクティビティに戻る", exact: true }).click();
    await expect(page).toHaveURL(path + "&kind=comment");
    await expect(action).toHaveValue("comment");
    await expect(link).toBeFocused();
    await expect(diff.getByRole("button", { name: "閉じる" })).toHaveAttribute("aria-expanded", "true");
  } finally {
    await close();
  }
});

test("Activity opens from both entries and keeps filters, loaded rows and position when reviewing a ticket", async ({ page }) => {
  const { app, baseUrl, close, dbFile } = await startTestApp(page);
  try {
    const source = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Todo", "Review"] });
    const target = await createBoard(page.request, baseUrl, { name: "Planning", laneNames: ["Ready"] });
    const ticket = await createTicket(page.request, baseUrl, source.board.id, {
      laneId: source.lanes[0].id, title: "Review the release", updater: "Codex",
    });
    const archived = await createTicket(page.request, baseUrl, target.board.id, {
      laneId: target.lanes[0].id, title: "Removed ticket", updater: "Claude",
    });
    const deleteResult = await app.inject({
      method: "DELETE", url: `/api/tickets/${archived.id}`, payload: { updater: "Claude" },
    });
    expect(deleteResult.statusCode).toBe(204);
    for (let i = 0; i < 99; i++) {
      const result = await app.inject({
        method: "POST", url: `/api/tickets/${ticket.id}/comments`, payload: { bodyMarkdown: `Completed step ${i}`, updater: "Codex" },
      });
      expect(result.statusCode).toBe(201);
    }
    const moved = await app.inject({
      method: "POST", url: `/api/tickets/${ticket.id}/move`,
      payload: { boardId: target.board.id, laneId: target.lanes[0].id, updater: "Codex" },
    });
    expect(moved.statusCode).toBe(200);
    const groupResult = await app.inject({
      method: "POST", url: `/api/boards/${target.board.id}/groups`, payload: { name: "Release planning" },
    });
    expect(groupResult.statusCode).toBe(201);
    const groupId = groupResult.json().id;
    const membership = { ticketIds: [ticket.id], groupId };
    const membershipUrl = `/api/boards/${target.board.id}/group-memberships`;
    const preview = await app.inject({ method: "POST", url: membershipUrl + "/preview", payload: membership });
    expect(preview.statusCode).toBe(200);
    const saved = await app.inject({
      method: "PATCH", url: membershipUrl, payload: { ...membership, expectedToken: preview.json().expectedToken },
    });
    expect(saved.statusCode).toBe(200);

    // Keep the original 100-row navigation scenario separate from grouping.
    const sqlite = new Database(dbFile);
    try {
      const ids = sqlite.prepare("SELECT id FROM activity_logs ORDER BY id").pluck().all();
      const setTime = sqlite.prepare("UPDATE activity_logs SET created_at = ? WHERE id = ?");
      const start = Date.now() - 4 * 60 * 60 * 1_000;
      ids.forEach((id, i) => setTime.run(new Date(start + i * 61_000).toISOString(), id));
    } finally {
      sqlite.close();
    }

    const originalBoard = `${baseUrl}/boards/${source.board.id}`;
    const scoped = `${baseUrl}/activity?boardId=${source.board.id}`;
    const filtered = scoped + "&updater=Codex";
    const feed = page.getByRole("region", { name: "Activity" });
    const boardSelect = feed.getByLabel("Board");
    const operatorSelect = feed.getByLabel("Operator");
    const rows = feed.locator("[data-activity-entry]");
    const modal = page.locator("#editor-dialog");

    await page.goto(originalBoard);
    await page.locator("#board-activity-link").click();
    await expect(page).toHaveURL(scoped);
    await expect(feed.getByRole("columnheader")).toHaveText(["Time", "Operator", "Change details", "Ticket"]);
    await expect(boardSelect).toHaveValue(String(source.board.id));

    await page.locator("#activity-nav-link").click();
    await expect(page).toHaveURL(`${baseUrl}/activity`);
    await operatorSelect.selectOption("Claude");
    await expect(rows).toHaveCount(2);
    await expect(feed.getByRole("columnheader", { name: "Board", exact: true })).toBeVisible();
    await expect(rows.first()).toContainText(target.board.name);
    await expect(rows.first()).toContainText("Removed ticket");
    await expect(rows.getByRole("link")).toHaveCount(0);

    await boardSelect.selectOption(String(source.board.id));
    await expect(feed.getByRole("status")).toHaveText("No activity matches these filters.");
    await operatorSelect.selectOption("Codex");
    await expect(page).toHaveURL(filtered);
    await page.reload();
    await expect(operatorSelect).toHaveValue("Codex");
    await expect(rows).toHaveCount(50);
    await feed.getByRole("button", { name: "Load earlier activity" }).click();
    await expect(rows).toHaveCount(100);
    await expect(rows.nth(50).getByRole("link")).toBeFocused();
    const oldest = rows.last().getByRole("link");
    await oldest.focus();
    const originalTop = (await oldest.boundingBox())!.y;
    await expect(oldest).toBeFocused();
    const scroll = await feed.evaluate(el => el.scrollTop);
    expect(scroll).toBeGreaterThan(0);
    await oldest.press("Enter");
    await showCurrentTicket(page);
    await expect(page.locator("#editor-header-title")).toHaveText(ticket.title);
    await expect(page).toHaveURL(`${baseUrl}/tickets/${ticket.id}`);

    await page.locator("#comment-compose-toggle").click();
    const draft = page.locator("#comment-body");
    await draft.fill("Keep my draft");
    await page.goBack();
    await expect(page.locator("#ux-title")).toHaveText("Discard changes?");
    await page.locator("#ux-cancel-button").click();
    await expect(page).toHaveURL(`${baseUrl}/tickets/${ticket.id}`);
    await expect(draft).toHaveValue("Keep my draft");
    await page.getByRole("button", { name: "Back to activity", exact: true }).click();
    await page.locator("#ux-submit-button").click();
    await expect(modal).toBeHidden();
    await expect(page).toHaveURL(filtered);
    await expect(rows).toHaveCount(100);
    await expect(oldest).toBeFocused();
    expect(await feed.evaluate(el => el.scrollTop)).toBe(scroll);
    const comments = await app.inject(`/api/tickets/${ticket.id}/comments`);
    expect(comments.json().comments).toHaveLength(99);

    await page.goForward();
    await showCurrentTicket(page);
    await modal.locator(`[data-ticket-group="${groupId}"]`).click();
    await expect(page).toHaveURL(`${baseUrl}/groups/${groupId}`);
    await expect(page.locator("#board-title")).toHaveText(target.board.name);
    await expect(page).toHaveTitle("Planning — Kanbalone");
    await expect(page.locator(`[data-group-ticket="${ticket.id}"]`)).toBeVisible();
    // A new operation pushes the original row onto a third page.
    await createTicket(page.request, baseUrl, source.board.id, {
      laneId: source.lanes[0].id, title: "New activity", updater: "Codex",
    });
    await page.goBack();
    await showCurrentTicket(page);
    await page.getByRole("button", { name: "Back to activity", exact: true }).click();
    await expect(page).toHaveURL(filtered);
    await expect(rows).toHaveCount(101);
    await expect(oldest).toBeFocused();
    expect(Math.abs((await oldest.boundingBox())!.y - originalTop)).toBeLessThan(2);
  } finally {
    await close();
  }
});

test("Activity stacks every operation in the latest 60 seconds for each ticket and operator", async ({ page }) => {
  const { app, baseUrl, close, dbFile } = await startTestApp(page);
  try {
    const source = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Todo"] });
    const target = await createBoard(page.request, baseUrl, { name: "Planning", laneNames: ["Ready"] });
    const group = await app.inject({
      method: "POST", url: `/api/boards/${target.board.id}/groups`, payload: { name: "Release planning" },
    });
    expect(group.statusCode).toBe(201);
    const groupId = group.json().id;
    const ticket = await createTicket(page.request, baseUrl, target.board.id, {
      laneId: target.lanes[0].id, title: "Check the release", groupId,
    });
    const other = await createTicket(page.request, baseUrl, source.board.id, {
      laneId: source.lanes[0].id, title: "Update the guide",
    });
    const sqlite = new Database(dbFile);
    function addOperation(
      at: number, ticketId: number, boardId: number, updater: string | null, action: string, message: string,
    ) {
      const createdAt = new Date(Date.UTC(2026, 0, 15, 12) + at).toISOString();
      const result = sqlite.prepare(`
        INSERT INTO activity_logs (board_id, ticket_id, subject_ticket_id, updater, action, message, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(boardId, ticketId, ticketId, updater, action, message, createdAt);
      return { id: Number(result.lastInsertRowid), createdAt };
    }
    try {
      sqlite.exec("DELETE FROM activity_logs");
      const latest = addOperation(120_000, ticket.id, target.board.id, "Codex", "ticket_updated", "Ticket updated");
      addOperation(115_000, other.id, source.board.id, "Codex", "ticket_updated", "Ticket updated");
      addOperation(110_000, ticket.id, target.board.id, "Claude", "comment_added", "Comment added");
      const second = addOperation(106_000, ticket.id, source.board.id, "Codex", "comment_added", "Comment added");
      addOperation(81_000, other.id, source.board.id, "Codex", "comment_added", "Comment added");
      const boundary = addOperation(60_000, ticket.id, source.board.id, "Codex", "comment_added", "Comment added");
      const outside = addOperation(59_999, ticket.id, source.board.id, "Codex", "ticket_archived", "Ticket archived");
      addOperation(50_000, ticket.id, source.board.id, null, "ticket_updated", "Ticket updated");
      addOperation(48_000, ticket.id, source.board.id, null, "comment_added", "Comment added");
      const oldest = addOperation(1_000, ticket.id, source.board.id, "Codex", "comment_added", "Comment added");

      await page.route(url => url.pathname === "/api/activity", async route => {
        const url = new URL(route.request().url());
        url.searchParams.set("limit", "3");
        await route.continue({ url: String(url) });
      });
      await page.goto(`${baseUrl}/activity`);
      const feed = page.getByRole("region", { name: "Activity" });
      const rows = feed.locator("[data-activity-entry]");
      const more = feed.getByRole("button", { name: "Load earlier activity" });
      const row = (id: number) => feed.locator(`[data-activity-entry="${id}"]`);
      const operations = (id: number) => row(id).locator("[data-activity-operation]");
      const operationIds = (id: number) => operations(id).evaluateAll(items =>
        items.map(item => Number(item.getAttribute("data-activity-operation"))));

      await expect(rows).toHaveCount(3);
      await expect(row(latest.id).locator("time")).toHaveAttribute("datetime", latest.createdAt);
      await more.click();
      await expect(operations(latest.id)).toHaveCount(3);
      expect(await operationIds(latest.id)).toEqual([latest.id, second.id, boundary.id]);
      await expect(operations(latest.id)).toHaveText([
        "Ticket updated (Planning)", "Comment added (Delivery)", "Comment added (Delivery)",
      ]);
      await expect(row(latest.id).getByRole("cell").last().locator("bdi")).toHaveText(["Planning", "Delivery"]);
      await expect(rows).toHaveCount(3);
      await expect(operations(latest.id).nth(1)).toBeFocused();
      await expect(operations(latest.id).nth(1)).toBeInViewport();
      await more.click();
      await expect(rows).toHaveCount(5);
      await expect(rows.last()).toContainText("Unrecorded");
      await expect(rows.last().locator("[data-activity-operation]")).toHaveCount(2);
      await more.click();
      await expect(operations(outside.id)).toHaveCount(2);
      expect(await operationIds(outside.id)).toEqual([outside.id, oldest.id]);
      await expect(more).toBeHidden();
      await expect(operations(outside.id).last()).toBeFocused();
      await expect(operations(outside.id).last()).toBeInViewport();

      // The user returns via browser history after a new operation takes over
      // the group's leading ID. Focus still follows the original operation.
      await row(latest.id).getByRole("link").click();
      await showCurrentTicket(page);
      await page.locator(`[data-ticket-group="${groupId}"]`).click();
      await expect(page).toHaveURL(`${baseUrl}/groups/${groupId}`);
      const newer = addOperation(120_500, ticket.id, target.board.id, "Codex", "ticket_updated", "Ticket updated");
      await page.goBack();
      await showCurrentTicket(page);
      await page.getByRole("button", { name: "Back to activity", exact: true }).click();
      await expect(page).toHaveURL(`${baseUrl}/activity`);
      await expect(row(newer.id).getByRole("link")).toBeFocused();
      expect(await operationIds(newer.id)).toEqual([newer.id, latest.id, second.id]);

      await feed.getByLabel("Board").selectOption(String(source.board.id));
      await feed.getByLabel("Operator").selectOption("Codex");
      await expect(page).toHaveURL(`${baseUrl}/activity?boardId=${source.board.id}&updater=Codex`);
      await expect(rows.first()).toContainText(other.title);
      await expect(row(second.id)).toContainText(ticket.title);
      await expect(feed.getByRole("columnheader", { name: "Board", exact: true })).toHaveCount(0);
    } finally {
      sqlite.close();
    }
  } finally {
    await close();
  }
});

test("An older activity response cannot replace the selected board filter", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let releaseResponse!: () => void;
  const release = new Promise<void>(resolve => { releaseResponse = resolve; });
  try {
    const source = await createBoard(page.request, baseUrl, { name: "First", laneNames: ["Todo"] });
    const target = await createBoard(page.request, baseUrl, { name: "Second", laneNames: ["Todo"] });
    await createTicket(page.request, baseUrl, source.board.id, { laneId: source.lanes[0].id, title: "Earlier response" });
    await createTicket(page.request, baseUrl, target.board.id, { laneId: target.lanes[0].id, title: "Current response" });
    let startResponse!: () => void;
    const started = new Promise<void>(resolve => { startResponse = resolve; });
    await page.route(url => url.pathname === "/api/activity" && url.searchParams.get("boardId") === String(source.board.id), async route => {
      const response = await route.fetch();
      startResponse();
      await release;
      await route.fulfill({ response });
    });

    await page.goto(`${baseUrl}/activity`);
    const feed = page.getByRole("region", { name: "Activity" });
    const board = feed.getByLabel("Board");
    const rows = feed.locator("[data-activity-entry]");
    await expect(rows).toHaveCount(2);
    await board.selectOption(String(source.board.id));
    await started;
    await board.selectOption(String(target.board.id));
    await expect(rows).toHaveText([/Current response/]);
    releaseResponse();
    await expect(rows).toHaveText([/Current response/]);
    await expect(page).toHaveURL(`${baseUrl}/activity?boardId=${target.board.id}`);
  } finally {
    releaseResponse();
    await close();
  }
});

test("Activity previews recorded comments and keeps independent disclosures when loading more and returning from a ticket", async ({ page }) => {
  const { app, baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Review"] });
    const group = await app.inject({
      method: "POST", url: `/api/boards/${board.id}/groups`, payload: { name: "Review" },
    });
    const groupId = group.json().id;
    const earlier = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Prepare the release", updater: "Codex", groupId,
    });
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Review the release", updater: "Codex",
    });
    const url = `/api/tickets/${ticket.id}/comments`;
    const original = '<img src=x onerror="alert(1)">\n\n' + "Check the proposed release before publishing.\n".repeat(50) + "Original ending.";
    const medium = "Inspect the notes and confirm the links. ".repeat(3).trim();
    const short = "Looks good.";
    async function add(bodyMarkdown: string) {
      const response = await app.inject({
        method: "POST", url, payload: { bodyMarkdown, updater: "Codex" },
      });
      expect(response.statusCode).toBe(201);
      return response.json().id;
    }
    const longId = await add(original);
    const mediumId = await add(medium);
    const shortId = await add(short);
    const edited = await app.inject({
      method: "PATCH", url: `/api/comments/${longId}`, payload: { bodyMarkdown: "Edited later.", updater: "Reviewer" },
    });
    expect(edited.statusCode).toBe(200);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route(url => url.pathname === "/api/activity", async route => {
      const url = new URL(route.request().url());
      url.searchParams.set("limit", "3");
      await route.continue({ url: String(url) });
    });
    const activity = `${baseUrl}/activity?updater=Codex`;
    await page.goto(activity);
    const feed = page.getByRole("region", { name: "Activity" });
    const comment = (id: number) => feed.locator("[data-activity-comment]").filter({
      has: page.getByText(`Comment added #${id}`, { exact: true }),
    });
    const toggle = (id: number) => comment(id).locator("[data-activity-comment-toggle]");
    const text = (id: number) => comment(id).locator("[data-activity-comment-text]");
    await expect(feed.locator("[data-activity-entry]")).toHaveCount(1);
    await expect(text(shortId)).toHaveText(short);
    await expect(toggle(shortId)).toBeHidden();
    await expect(toggle(longId)).toHaveText("Full text");
    await expect(toggle(mediumId)).toBeVisible();
    await expect(text(longId)).not.toContainText("Original ending.");
    expect(await text(longId).evaluate(el => getComputedStyle(el).whiteSpace)).toBe("nowrap");

    await text(longId).click();
    await expect(toggle(longId)).toBeFocused();
    await expect(toggle(longId)).toHaveAttribute("aria-expanded", "true");
    await expect(text(longId).locator(".markdown")).toContainText("Original ending.");
    await expect(text(longId).locator("img")).toHaveCount(0);
    expect(await text(longId).evaluate(el => getComputedStyle(el).whiteSpace)).toBe("pre-wrap");
    await toggle(mediumId).press("Space");
    await expect(toggle(mediumId)).toHaveAttribute("aria-expanded", "true");
    await expect(text(mediumId)).toHaveText(medium);
    await expect(toggle(longId)).toHaveAttribute("aria-expanded", "true");

    await feed.getByRole("button", { name: "Load earlier activity" }).click();
    await expect(feed.locator("[data-activity-operation]")).toHaveCount(6);
    await expect(toggle(longId)).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(mediumId)).toHaveAttribute("aria-expanded", "true");

    const link = feed.locator(`[data-activity-ticket="${earlier.id}"]`).first();
    await link.click();
    await showCurrentTicket(page);
    await page.locator(`[data-ticket-group="${groupId}"]`).click();
    await expect(page).toHaveURL(`${baseUrl}/groups/${groupId}`);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(url => url.pathname.startsWith(`/api/tickets/${ticket.id}/activity/`), async route => {
      await held;
      await route.continue();
    });
    try {
      await page.goBack();
      await showCurrentTicket(page);
      await expect(page.locator("[data-activity-comment-text]").filter({ hasText: "Loading recorded text..." })).toHaveCount(2);
      await page.getByRole("button", { name: "Back to activity", exact: true }).click();
      await expect(page).toHaveURL(activity);
      await expect(link).toBeFocused();
      await expect(link).toBeInViewport();
    } finally {
      release();
    }
    await expect(text(longId).locator(".markdown")).toContainText("Original ending.");
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport();
    await expect(toggle(mediumId)).toHaveAttribute("aria-expanded", "true");
    await toggle(longId).press("Enter");
    await expect(toggle(longId)).toHaveAttribute("aria-expanded", "false");
    await expect(text(longId)).not.toContainText("Original ending.");
    await expect(toggle(mediumId)).toHaveAttribute("aria-expanded", "true");
  } finally {
    await close();
  }
});

test("Activity opens original ticket, Task and comment text independently and handles older records", async ({ page }) => {
  const { app, baseUrl, dbFile, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Review"] });
    const initialBody = "**Context**\n\n<img src=x>\nOriginal ticket ending.";
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Review the release", bodyMarkdown: initialBody, updater: "Codex",
    });
    const blankTicket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Blank ticket", bodyMarkdown: " \n ", updater: "Codex",
    });
    const oldTicket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Older ticket", bodyMarkdown: "Current text on an older ticket.", updater: "Codex",
    });
    const api = `/api/tickets/${ticket.id}`;
    const taskBody = "Read the notes\n\n<img src=x>\nCheck the links.";
    const commentBody = "Review comments\n\n" + "Do this before release. ".repeat(9) + "\nComment ending.";
    const legacyBody = "Earlier Task text. ".repeat(12).trim();
    async function addTask(bodyMarkdown: string) {
      const response = await app.inject({
        method: "POST", url: api + "/tasks", payload: { bodyMarkdown, updater: "Codex" },
      });
      expect(response.statusCode).toBe(201);
      return response.json().number;
    }
    const legacy = await addTask(legacyBody);
    const task = await addTask(taskBody);
    const short = await addTask("Reviewed.");
    const comment = await app.inject({
      method: "POST", url: api + "/comments", payload: { bodyMarkdown: commentBody, updater: "Codex" },
    });
    expect(comment.statusCode).toBe(201);
    for (const number of [legacy, task]) {
      expect((await app.inject({
        method: "PATCH", url: api + "/tasks/" + number,
        payload: { bodyMarkdown: "Edited later.", expectedRevision: 1, updater: "Reviewer" },
      })).statusCode).toBe(200);
    }
    expect((await app.inject({
      method: "DELETE", url: api + "/tasks/" + task, payload: { expectedRevision: 2, updater: "Reviewer" },
    })).statusCode).toBe(204);
    expect((await app.inject({
      method: "PATCH", url: api, payload: { bodyMarkdown: "Revised ticket body.", updater: "Reviewer" },
    })).statusCode).toBe(200);

    const sqlite = new Database(dbFile);
    try {
      const result = sqlite.prepare(`
        UPDATE activity_logs SET details_json = json_remove(details_json, '$.bodyMarkdown', '$.bodyExcerptShortened')
        WHERE subject_ticket_id = ? AND action = 'task_created' AND json_extract(details_json, '$.taskNumber') = ?
      `).run(ticket.id, legacy);
      expect(result.changes).toBe(1);
      expect(sqlite.prepare(`
        UPDATE activity_logs SET details_json = json_remove(details_json, '$.bodyMarkdown', '$.bodyExcerpt', '$.bodyExcerptShortened')
        WHERE subject_ticket_id = ? AND action = 'ticket_created'
      `).run(oldTicket.id).changes).toBe(1);
    } finally {
      sqlite.close();
    }

    const detailRequests: string[] = [];
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith(api + "/activity/")) detailRequests.push(path);
    });
    await page.goto(`${baseUrl}/activity?updater=Codex`);
    const feed = page.getByRole("region", { name: "Activity" });
    const taskPreview = (number: number) => feed.locator("[data-activity-task]").filter({
      has: page.getByText(`Added Task #${number}`, { exact: true }),
    });
    const legacyPreview = taskPreview(legacy);
    const added = taskPreview(task);
    const commentPreview = feed.locator("[data-activity-comment]");
    const creationPreview = feed.locator("[data-activity-creation]");
    const text = (preview: ReturnType<typeof taskPreview>) => preview.locator("[data-activity-text-body]");
    const toggle = (preview: ReturnType<typeof taskPreview>) => preview.locator("[data-activity-text-toggle]");
    const row = (ticketId: number) => feed.locator(`[data-activity-entry]:has([data-activity-ticket="${ticketId}"])`);
    await expect(feed.locator("[data-activity-entry]")).toHaveCount(3);
    await expect(row(ticket.id).locator("[data-activity-text-preview]")).toHaveCount(5);
    for (const id of [blankTicket.id, oldTicket.id]) {
      await expect(row(id)).toContainText("Ticket created");
      await expect(row(id).locator("[data-activity-text-preview]")).toHaveCount(0);
    }
    await expect(text(creationPreview).locator("strong")).toHaveText("Context");
    await expect(text(creationPreview)).toHaveText("Context <img src=x> Original ticket ending.");
    await expect(text(taskPreview(short))).toHaveText("Reviewed.");
    await expect(toggle(taskPreview(short))).toBeHidden();
    await expect(toggle(legacyPreview)).toHaveText("Show excerpt");
    await toggle(legacyPreview).click();
    await expect(text(legacyPreview)).toHaveText([...legacyBody].slice(0, 159).join("") + "…");
    expect(detailRequests).toEqual([]);

    await expect(toggle(added)).toHaveText("Full text");
    await toggle(added).press("Enter");
    await expect(text(added).locator(".markdown")).toContainText("Check the links.");
    await expect(text(added).locator("img")).toHaveCount(0);
    await text(commentPreview).click();
    await expect(text(commentPreview).locator(".markdown")).toContainText("Comment ending.");
    await toggle(creationPreview).press("Enter");
    await expect(text(creationPreview).locator("strong")).toHaveText("Context");
    await expect(text(creationPreview).locator(".markdown")).toContainText("Original ticket ending.");
    await expect(text(creationPreview).locator("img")).toHaveCount(0);
    expect(detailRequests).toHaveLength(3);
    await expect(toggle(added)).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(legacyPreview)).toHaveAttribute("aria-expanded", "true");

    const link = feed.locator(`[data-activity-ticket="${ticket.id}"]`);
    await link.click();
    await showCurrentTicket(page);
    await page.getByRole("tab", { name: "All history" }).click();
    const item = page.locator("#ticket-activity .activity-item").filter({
      has: page.getByText(`Added Task #${task}`, { exact: true }),
    });
    await item.getByText("Show recorded task text", { exact: true }).click();
    await expect.poll(() => item.locator("pre").textContent()).toBe(taskBody);
    const created = page.locator("#ticket-activity .activity-item").filter({
      has: page.getByText("Ticket created", { exact: true }),
    });
    await created.getByText("Show recorded ticket body", { exact: true }).click();
    await expect.poll(() => created.locator("pre").textContent()).toBe(initialBody);
    await page.getByRole("button", { name: "Back to activity", exact: true }).click();
    await expect(link).toBeFocused();
    await expect(toggle(commentPreview)).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(added)).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(creationPreview)).toHaveAttribute("aria-expanded", "true");
  } finally {
    await close();
  }
});

test("Activity loads retained text for deleted tickets and discards preview responses after a filter change", async ({ page }) => {
  const { app, baseUrl, close } = await startTestApp(page);
  let releaseResponse!: () => void;
  const released = new Promise<void>(resolve => { releaseResponse = resolve; });
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delivery", laneNames: ["Review"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Removed ticket", updater: "Codex",
    });
    const original = "Past review notes. ".repeat(15) + "\nRetained ending.";
    expect((await app.inject({
      method: "POST", url: `/api/tickets/${ticket.id}/comments`, payload: { bodyMarkdown: original, updater: "Codex" },
    })).statusCode).toBe(201);
    expect((await app.inject({
      method: "DELETE", url: `/api/tickets/${ticket.id}`, payload: { updater: "Codex" },
    })).statusCode).toBe(204);
    let startResponse!: () => void;
    const started = new Promise<void>(resolve => { startResponse = resolve; });
    const detailRequest = (url: URL) => new RegExp(`^/api/tickets/${ticket.id}/activity/\\d+$`).test(url.pathname);
    await page.route(detailRequest, async route => {
      const response = await route.fetch();
      startResponse();
      await released;
      await route.fulfill({ response });
    }, { times: 1 });

    await page.goto(`${baseUrl}/activity?boardId=${board.id}`);
    const feed = page.getByRole("region", { name: "Activity" });
    const toggle = feed.locator("[data-activity-comment-toggle]");
    const text = feed.locator("[data-activity-comment-text]");
    await expect(feed.getByRole("link")).toHaveCount(0);
    await expect(feed.getByText("Removed ticket", { exact: true })).toBeVisible();
    await toggle.click();
    await started;
    await expect(text).toHaveText("Loading recorded text...");
    await feed.getByLabel("Board").selectOption("");
    await expect(page).toHaveURL(`${baseUrl}/activity`);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    releaseResponse();
    await expect(text).not.toContainText("Retained ending.");

    await page.route(detailRequest, route => route.fulfill({ status: 503 }), { times: 1 });
    await toggle.click();
    await expect(text).toHaveText("Could not load recorded text. Close and reopen to retry.");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(text.locator(".markdown")).toContainText("Retained ending.");
  } finally {
    releaseResponse();
    await close();
  }
});
