import { expect, test, type Page } from "@playwright/test";

import { createBoard, createTicket, startTestApp, updateTicket } from "./helpers.js";

const changes = (page: Page) => page.locator("#ticket-visit-changes");
const snapshotPath = "**/api/tickets/*/change-snapshot";
const newerContent = "Newer ticket content is available. Reopen the ticket to see it.";
const comparisonCutoff = "This comparison ends at the time you opened the ticket. Reopen to include newer changes.";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function savedBody(page: Page, id: number) {
  return page.evaluate(ticketId => new Promise<string | undefined>((resolve, reject) => {
    const open = indexedDB.open("kanbalone-previous-visit");
    open.onerror = () => reject(open.error);
    open.onupgradeneeded = () => { open.transaction?.abort(); };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("tickets", "readonly");
      const get = tx.objectStore("tickets").get(ticketId);
      get.onsuccess = () => resolve(get.result?.state.bodyMarkdown);
      get.onerror = () => reject(get.error);
      tx.oncomplete = () => db.close();
    };
  }), id).catch(() => undefined);
}

test("the displayed comparison stays fixed while the current ticket updates", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const releaseRefresh = deferred();
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Visits", laneNames: ["Work", "Review"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Restore notes", bodyMarkdown: "Revision A" });
    const other = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Another ticket" });
    const api = (id = ticket.id) => baseUrl + "/api/tickets/" + id;
    const patch = async (bodyMarkdown: string, id = ticket.id) =>
      expect((await page.request.patch(api(id), { data: { bodyMarkdown, updater: "API" } })).status()).toBe(200);
    const task = await page.request.post(api() + "/tasks", { data: { bodyMarkdown: "Check counts" } });
    expect(task.status()).toBe(201);

    await page.goto(baseUrl + "/tickets/" + ticket.id);
    await expect(page.locator("#ticket-visit-toggle")).toBeHidden();
    await expect(page.locator("#ticket-view-body")).toContainText("Revision A");
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Revision A");
    await expect(page.locator("#ticket-view")).toBeVisible();
    await page.locator("#ticket-view-body .ticket-detail-body-content p").evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selected = document.getSelection()!;
      selected.removeAllRanges();
      selected.addRange(range);
    });
    await patch("Revision B");
    await expect(page.locator("#ticket-visit-update")).toHaveJSProperty("hidden", false);
    await expect(page.locator("#ticket-view-body")).toContainText("Revision A");
    expect(await page.evaluate(() => document.getSelection()?.toString())).toBe("Revision A");
    await expect(page.locator("#ticket-visit-update")).toHaveText(newerContent, { useInnerText: true });
    await expect(page.locator("#ticket-visit-update")).toBeInViewport();
    await page.reload();
    await expect(changes(page)).toContainText("Revision A");
    await expect(changes(page)).toContainText("Revision B");
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Revision B");

    await page.locator("#ticket-visit-toggle").click();
    const comparisonHelp = page.getByRole("button", { name: "Comparison help" });
    const guidance = page.locator("#ticket-visit-guidance");
    await expect(guidance).toBeHidden();
    await comparisonHelp.press("Space");
    await expect(guidance).toBeVisible();
    await page.getByRole("button", { name: "Open activity" }).press("Escape");
    await expect(comparisonHelp).toBeFocused();
    await expect(guidance).toBeHidden();
    await expect(changes(page).locator("time")).toHaveCount(2);

    const checkedOther = page.waitForResponse(response => response.url().endsWith("change-snapshot?metadataOnly=true"));
    await patch("Unrelated update", other.id);
    await checkedOther;
    await expect(page.locator("#ticket-visit-update")).toBeHidden();
    await patch("Revision C");
    const comment = await page.request.post(api() + "/comments", { data: { bodyMarkdown: "The attachment checks out", updater: "Ops" } });
    expect(comment.status()).toBe(201);
    await expect(changes(page).locator("#ticket-visit-update")).toBeVisible();
    await expect(changes(page).locator("#ticket-visit-update")).toHaveText(comparisonCutoff, { useInnerText: true });
    await expect(changes(page)).not.toContainText("Revision C");

    let refreshStarted = false;
    await page.route(api(), async route => {
      const response = await route.fetch();
      refreshStarted = true;
      await releaseRefresh.promise;
      await route.fulfill({ response });
    }, { times: 1 });
    await page.locator('.ticket-section-nav [data-ticket-jump="body"]').press("Enter");
    const body = page.locator("#ticket-view-body");
    await expect(body).toBeFocused();
    await expect(body).toContainText("Revision B");
    await expect.poll(() => refreshStarted).toBe(true);
    const refreshed = page.waitForResponse(response => response.url() === api());
    releaseRefresh.resolve();
    await (await refreshed).finished();
    await page.evaluate(() => new Promise<void>(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    await expect(body).toBeFocused();
    await expect(body).toContainText("Revision B");
    await page.locator("#ticket-visit-toggle").click();
    await expect(changes(page)).toContainText("Revision A");
    await expect(changes(page)).not.toContainText("Revision C");

    await page.locator("#ticket-visit-toggle").click();
    await expect(page.locator("#ticket-view-body")).toContainText("Revision C");
    await page.locator("#ticket-visit-toggle").press("Enter");
    await expect(changes(page)).toContainText("Revision A");
    await expect(changes(page)).not.toContainText("Revision C");
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Revision B");

    await page.getByRole("button", { name: "Open activity" }).press("Enter");
    await expect(page.getByRole("tab", { name: "All history" })).toBeFocused();
    await expect(page.locator("#ticket-activity")).toContainText("Activity between these views");
    await expect(page.locator("#ticket-activity")).not.toContainText("The attachment checks out");
    await page.getByRole("button", { name: "Show all activity" }).click();
    await expect(page.locator("#ticket-activity")).toContainText("Comment added");
    await page.locator("#ticket-visit-toggle").click();
    await page.getByRole("button", { name: "Open activity" }).click();
    await expect(page.locator("#ticket-activity")).toContainText("Activity between these views");
    await page.getByRole("tab", { name: "Comments", exact: true }).click();
    await page.getByRole("tab", { name: "All history" }).click();
    await expect(page.locator("#ticket-activity")).not.toContainText("Activity between these views");
    await expect(page.locator("#ticket-activity")).toContainText("Comment added");

    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).toBeHidden();
    await page.goto(baseUrl + "/tickets/" + ticket.id);
    await expect(changes(page)).toContainText("Revision B");
    await expect(changes(page)).toContainText("Revision C");
    await expect(changes(page)).toContainText("The attachment checks out");
    await expect(changes(page)).toContainText("Ops");
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Revision C");
    await page.reload();
    await expect(changes(page)).toContainText("No changes since last view");
  } finally {
    releaseRefresh.resolve();
    await close();
  }
});

test("the comparison cutoff survives failed freshness reads and the normal view can recover", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Changes", laneNames: ["Work"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Plan", bodyMarkdown: "First" });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("First");
    await page.reload();
    const toggle = page.locator("#ticket-visit-toggle");
    await toggle.click();
    const notice = page.locator("#ticket-visit-update");
    let failures = 0;
    await page.route(snapshotPath, route => {
      failures++;
      return route.fulfill({ status: 503, json: { error: "Temporary failure" } });
    });
    await updateTicket(page.request, baseUrl, ticket.id, { bodyMarkdown: "Second" });
    await expect(notice).toHaveText(comparisonCutoff, { useInnerText: true });
    await expect.poll(() => failures).toBeGreaterThanOrEqual(2);
    await toggle.click();
    await expect(notice).toHaveText("Could not check the latest changes. Reopen the ticket to retry.", { useInnerText: true });
    await page.unroute(snapshotPath);
    await page.reload();
    await expect(page.locator("#ticket-view-body")).toContainText("Second");
    await expect(notice).toBeHidden();
  } finally { await close(); }
});

for (const delayed of [false, true]) {
  test(`a failed Task refresh reports stale rows after a ${delayed ? "delayed" : "completed"} opening read`, async ({ page }) => {
    const { baseUrl, close } = await startTestApp(page);
    const release = deferred();
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Tasks", laneNames: ["Work"] });
      const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Plan", bodyMarkdown: "Schedule" });
      const url = `${baseUrl}/api/tickets/${ticket.id}/tasks`;
      const task = await (await page.request.post(url, { data: { bodyMarkdown: "Check at 2pm" } })).json();
      await page.goto(`${baseUrl}/tickets/${ticket.id}`);
      const rows = page.locator("#ticket-tasks");
      await expect(rows).toContainText("Check at 2pm");
      await expect.poll(() => savedBody(page, ticket.id)).toBe("Schedule");
      const toggle = page.locator("#ticket-visit-toggle");
      if (delayed) {
        const captured = deferred();
        await page.route(url, async route => {
          const response = await route.fetch();
          captured.resolve();
          await release.promise;
          await route.fulfill({ response });
        }, { times: 1 });
        await page.reload();
        await captured.promise;
        await toggle.click();
      }
      await page.route(url, route => route.fulfill({ status: 503, json: { message: "Busy" } }));
      const failed = page.waitForResponse(response => response.url() === url && response.status() === 503);
      const latest = page.waitForResponse(response => response.url().endsWith("/change-snapshot"));
      expect((await page.request.patch(url + "/" + task.number, {
        data: { bodyMarkdown: "Check at 3pm", expectedRevision: task.revision },
      })).ok()).toBe(true);
      await (await latest).finished();
      release.resolve();
      await failed;
      if (delayed) await toggle.click();
      await expect(page.locator("#ticket-visit-update")).toHaveText(newerContent, { useInnerText: true });
      await expect(rows).toContainText("Check at 2pm");
      await page.unroute(url);
      await page.reload();
      await expect(rows).toContainText("Check at 3pm");
      await expect(page.locator("#ticket-visit-update")).toBeHidden();
    } finally { release.resolve(); await close(); }
  });
}

test("a saved body only shows the update notice when newer content is missing from the view", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Notice after saving", laneNames: ["Work"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Notes", bodyMarkdown: "Opening body" });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Opening body");
    await page.reload();
    const toggle = page.locator("#ticket-visit-toggle");
    const notice = page.locator("#ticket-visit-update");
    await expect(toggle).toBeVisible();
    await page.locator('[data-detail-edit="body"]').click();
    const input = page.locator("[data-detail-body-input]");
    await input.fill("My saved body");
    await page.locator("[data-detail-save-body]").click();
    await expect(page.locator("#editor-save-state")).toHaveText("Saved");
    const detail = page.locator("#ticket-view-body");
    await expect(detail).toContainText("My saved body");
    await toggle.click();
    await expect(notice).toHaveText(comparisonCutoff, { useInnerText: true });
    await expect(changes(page)).not.toContainText("My saved body");
    await toggle.click();
    await expect(notice).toBeHidden();

    await page.locator('[data-detail-edit="body"]').click();
    await input.fill("Unsaved draft");
    await page.route(snapshotPath, route => route.fulfill({ status: 503, json: { error: "Temporary failure" } }), { times: 1 });
    await updateTicket(page.request, baseUrl, ticket.id, { bodyMarkdown: "External body" });
    await expect(notice).toHaveText(newerContent, { useInnerText: true });
    await expect(input).toHaveValue("Unsaved draft");
    expect(await savedBody(page, ticket.id)).toBe("Opening body");
    await page.reload();
    await expect(detail).toContainText("External body");
    await expect(notice).toBeHidden();
    await expect.poll(() => savedBody(page, ticket.id)).toBe("External body");
    expect((await page.request.delete(`${baseUrl}/api/tickets/${ticket.id}`)).ok()).toBe(true);
    await expect(notice).toHaveText("This ticket is no longer available.", { useInnerText: true });
  } finally { await close(); }
});

test("a body save and a concurrent external update keep the opening comparison", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Visit after saving", laneNames: ["Work"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Notes", bodyMarkdown: "Opening body" });
    const url = `${baseUrl}/tickets/${ticket.id}`;
    const api = `${baseUrl}/api/tickets/${ticket.id}`;
    await page.goto(url);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Opening body");
    await page.reload();
    await expect(page.locator("#ticket-visit-toggle")).toBeVisible();

    await page.route(api, async route => {
      if (route.request().method() !== "PATCH") return route.continue();
      const response = await route.fetch();
      const comment = await page.request.post(`${api}/comments`, { data: { bodyMarkdown: "External note" } });
      expect(comment.ok()).toBe(true);
      await route.fulfill({ response });
    });
    await page.locator('[data-detail-edit="body"]').click();
    await page.locator("[data-detail-body-input]").fill("My saved body");
    await page.locator("[data-detail-save-body]").click();
    await expect(page.locator("#editor-save-state")).toHaveText("Saved");
    await expect(page.locator("#ticket-view-body")).toContainText("My saved body");
    await expect(page.locator("#ticket-view")).toContainText("External note");
    expect(await savedBody(page, ticket.id)).toBe("Opening body");
    const stored = await (await page.request.get(api)).json();
    expect(stored.bodyMarkdown).toBe("My saved body");
    expect(stored.comments).toContainEqual(expect.objectContaining({ bodyMarkdown: "External note" }));

    await page.locator("#ticket-visit-toggle").click();
    await expect(page.locator("#ticket-visit-update")).toHaveText(comparisonCutoff, { useInnerText: true });
    await expect(changes(page)).toContainText("No changes since last view");
    await expect(changes(page)).not.toContainText("External note");
    await page.locator("#ticket-visit-toggle").click();
    await expect(page.locator("#ticket-visit-update")).toBeHidden();
    await page.reload();
    await expect(changes(page)).toContainText("Opening body");
    await expect(changes(page)).toContainText("My saved body");
    await expect(changes(page)).toContainText("External note");
    await expect.poll(() => savedBody(page, ticket.id)).toBe("My saved body");
  } finally { await close(); }
});

for (const language of ["en", "ja"] as const) {
  test(`section links fit the comparison controls and remain reachable when resized (${language})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript(locale => localStorage.setItem("kanbalone:language", locale), language);
    const { baseUrl, close } = await startTestApp(page);
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Reading layout", laneNames: ["Todo"] });
      const laneId = lanes[0].id;
      const ticket = await createTicket(page.request, baseUrl, board.id, { laneId, title: "Visit layout", bodyMarkdown: "Before" });
      await createTicket(page.request, baseUrl, board.id, { laneId, title: "Child work", parentTicketId: ticket.id });
      expect((await page.request.post(`${baseUrl}/api/tickets/${ticket.id}/tasks`, { data: { bodyMarkdown: "Check layout" } })).status()).toBe(201);
      await page.goto(`${baseUrl}/tickets/${ticket.id}`);
      await expect.poll(() => savedBody(page, ticket.id)).toBe("Before");
      await updateTicket(page.request, baseUrl, ticket.id, { bodyMarkdown: "After" });
      await page.reload();
      await page.locator("#ticket-visit-toggle").click();
      await expect(changes(page)).toBeVisible();
      await expect(page.locator("#ticket-task-progress")).toHaveText("0/1");
      const dialog = page.locator("#editor-dialog");
      const bar = dialog.locator("#ticket-visit-controls");
      const links = bar.locator("nav a:not([hidden])");
      await expect(links).toHaveCount(4);
      await expect.poll(async () => (await dialog.boundingBox())!.width).toBe(720);
      const oneRow = () => bar.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const tabs = element.querySelector("#ticket-visit-toggle")!.getBoundingClientRect();
        return [...element.querySelectorAll("nav a")].every(link => {
          const rect = link.getBoundingClientRect();
          return rect.width > 0 && rect.left >= tabs.right && rect.right <= bounds.right
            && rect.top < tabs.bottom && rect.bottom > tabs.top;
        });
      });
      expect(await oneRow()).toBe(true);
      await page.addStyleTag({ content: `
        #ticket-visit-controls :is(button, nav) {
          font-family: Arial, sans-serif;
          letter-spacing: 0.04em;
        }
      ` });
      await page.locator("#ticket-visit-toggle").click();
      expect(await oneRow()).toBe(true);
      await page.locator("#ticket-visit-toggle").click();
      expect(await oneRow()).toBe(true);

      const handle = (await dialog.locator("#editor-dialog-resize-handle").boundingBox())!;
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 240, y);
      await page.mouse.up();
      await expect.poll(async () => (await dialog.boundingBox())!.width).toBeLessThan(720);
      expect(await bar.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        return [...element.querySelectorAll("nav a")].every(link => {
          const rect = link.getBoundingClientRect();
          return rect.width > 0 && rect.left >= bounds.left && rect.right <= bounds.right && rect.bottom <= bounds.bottom;
        });
      })).toBe(true);
      await bar.locator('[data-ticket-jump="tasks"]').press("Enter");
      await expect(page.locator("#ticket-tasks-heading")).toBeFocused();
      await expect(page.locator("#ticket-view")).toBeVisible();
    } finally { await close(); }
  });
}

test("bulk totals count stable items, and an external update preserves a draft and the report", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Counts", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Release", bodyMarkdown: "A" });
    const api = baseUrl + "/api/tickets/" + ticket.id;
    const url = baseUrl + "/tickets/" + ticket.id;
    const add = async (type: string, bodyMarkdown: string) => {
      const response = await page.request.post(api + "/" + type, { data: { bodyMarkdown, updater: "Ops" } });
      expect(response.status()).toBe(201);
      return response.json();
    };
    const task = await add("tasks", "One");
    const other = await add("tasks", "Two");
    const comment = await add("comments", "Original");
    await page.goto(url);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("A");
    await page.goto("about:blank");
    await updateTicket(page.request, baseUrl, ticket.id, { bodyMarkdown: "B", priority: 3 });
    for (const item of [task, other]) {
      expect((await page.request.patch(api + "/tasks/" + item.number, {
        data: { done: true, expectedRevision: item.revision, ...(item === task ? { bodyMarkdown: "Edited task" } : {}) },
      })).ok()).toBe(true);
    }
    for (let i = 0; i < 6; i++) await add("tasks", "Added " + i);
    expect((await page.request.patch(baseUrl + "/api/comments/" + comment.id, { data: { bodyMarkdown: "Edited\n\nAgain" } })).ok()).toBe(true);
    for (let i = 0; i < 20; i++) await add("comments", "Note " + i);
    await page.goto(url);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("B");
    const tasks = page.locator("#ticket-tasks .visit-summary span");
    await expect(tasks).toHaveText(["Added 6", "Edited 1", "Status only 1"]);
    await expect(page.locator(".visit-status-changed [data-task-done]")).toHaveCount(2);
    await expect(page.locator("#comments-section .visit-summary span")).toHaveText(["Added 20", "Edited 1"]);
    const compose = await page.locator("#comment-compose-toggle").boundingBox();
    const summary = await page.locator("#comments-section .visit-summary").boundingBox();
    expect(summary!.x).toBeGreaterThan(compose!.x + compose!.width);
    await page.locator("#ticket-task-open-only").click();
    await expect(page.locator(".ticket-task-item")).toHaveCount(6);
    await expect(tasks).toHaveText(["Added 6", "Edited 1", "Status only 1"]);
    await page.locator("#comment-compose-toggle").click();
    await page.locator("#comment-body").fill("Keep this draft");
    await expect(page.locator("#comments-section .visit-summary")).toBeHidden();
    await page.locator(".visit-rail .visit-marker:visible").first().click();
    await expect(page.locator("#visit-preview")).toBeVisible();
    const headerPosition = () => page.evaluate(() => [
      document.querySelector("#editor-header-priority")!.getBoundingClientRect().left,
      document.querySelector(".editor-scroll")!.getBoundingClientRect().top,
    ]);
    const beforeUpdate = await headerPosition();
    await updateTicket(page.request, baseUrl, ticket.id, { bodyMarkdown: "C" });
    await expect(page.locator("#ticket-visit-update")).toBeVisible();
    await expect(page.locator("#visit-preview")).toBeHidden();
    await expect(page.locator(".visit-summary")).toHaveCount(0);
    expect(await headerPosition()).toEqual(beforeUpdate);
    await expect(page.locator("#comment-body")).toHaveValue("Keep this draft");
    await page.locator("#ticket-visit-toggle").click();
    await expect(changes(page).locator(".ticket-visit-pair").first()).toContainText("B");
    await page.locator("#ticket-visit-toggle").click();
    await expect(page.locator("#comment-body")).toHaveValue("Keep this draft");
    expect(await savedBody(page, ticket.id)).toBe("B");
    expect((await (await page.request.get(api)).json()).comments).toHaveLength(21);
  } finally { await close(); }
});

test("removing every Task and comment keeps previous values at the section headers", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Removed", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Removed", bodyMarkdown: "First" });
    const api = baseUrl + "/api/tickets/" + ticket.id;
    const url = baseUrl + "/tickets/" + ticket.id;
    const task = await (await page.request.post(api + "/tasks", { data: { bodyMarkdown: "**Old task**" } })).json();
    const comment = await (await page.request.post(api + "/comments", { data: { bodyMarkdown: "**Old comment**", updater: "Ops" } })).json();
    await page.goto(url);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("First");
    await page.goto("about:blank");
    expect((await page.request.delete(api + "/tasks/" + task.number, { data: { expectedRevision: task.revision } })).ok()).toBe(true);
    expect((await page.request.delete(baseUrl + "/api/comments/" + comment.id)).ok()).toBe(true);
    await updateTicket(page.request, baseUrl, ticket.id, { bodyMarkdown: "Second" });
    await page.goto(url);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Second");
    const removed = page.locator('[data-visit-kind="removed"]');
    await expect(removed.locator("small")).toHaveText(["1", "1"]);
    await expect(page.locator(".ticket-task-item, .comment-item")).toHaveCount(0);
    const preview = page.locator("#visit-preview");
    await removed.first().click();
    await expect(preview.locator(".markdown strong")).toHaveText("Old task");
    await expect(preview).toContainText("Open");
    await removed.last().click();
    await expect(preview.locator(".markdown strong")).toHaveText("Old comment");
    await expect(preview).toContainText("Ops");
    await page.keyboard.press("Escape");
    await expect(removed.last()).toBeFocused();
    await page.reload();
    await expect(page.locator("#ticket-view")).toBeVisible();
    await expect(removed).toHaveCount(0);
  } finally { await close(); }
});

test("a renamed Group is visible before saving its new comparison point", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Names", laneNames: ["Todo"] });
    const group = await (await page.request.post(baseUrl + "/api/boards/" + board.id + "/groups", {
      data: { name: "Old group" },
    })).json();
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, groupId: group.id, title: "Group", bodyMarkdown: "Notes",
    });
    const url = baseUrl + "/tickets/" + ticket.id;
    await page.goto(url);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Notes");
    await page.route(snapshotPath, async route => {
      expect((await page.request.patch(baseUrl + "/api/groups/" + group.id, { data: { name: "New group", expectedRevision: group.revision } })).ok()).toBe(true);
      await route.continue();
    }, { times: 1 });
    await page.reload();
    await expect(page.locator("[data-ticket-group]")).toHaveText("New group");
    await expect(changes(page)).toContainText("Old group");
    await expect(changes(page)).toContainText("New group");
    await page.reload();
    await expect(changes(page)).toContainText("No changes since last view");
  } finally { await close(); }
});

test("failed reads and writes do not replace the browser comparison point", async ({ page, context }) => {
  const { baseUrl, close } = await startTestApp(page);
  const blocked = await context.newPage();
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Visit failures", laneNames: ["Work"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Receipt", bodyMarkdown: "Saved starting point" });
    const url = baseUrl + "/tickets/" + ticket.id;
    await page.goto(url);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Saved starting point");
    expect((await page.request.patch(baseUrl + "/api/tickets/" + ticket.id, { data: { bodyMarkdown: "Unseen endpoint" } })).status()).toBe(200);

    await page.route(snapshotPath, route => route.fulfill({ status: 503, json: { error: "Simulated failure" } }));
    await page.reload();
    await expect(changes(page)).toContainText("Could not load changes");
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Saved starting point");
    await page.unroute(snapshotPath);

    await blocked.addInitScript(() => {
      IDBObjectStore.prototype.put = function () {
        const request = this.get(1);
        this.transaction.abort();
        return request;
      };
    });
    await blocked.goto(url);
    await expect(blocked.locator("#ticket-visit-storage")).toBeVisible();
    await blocked.locator("#ticket-visit-toggle").click();
    await expect(changes(blocked)).toContainText("Unseen endpoint");
    await expect(changes(blocked)).toContainText("Could not save the comparison point");
    await expect(blocked.getByRole("button", { name: "Comparison help" })).toBeHidden();
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Saved starting point");
    await page.reload();
    await expect(changes(page)).toContainText("Unseen endpoint");
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Unseen endpoint");
  } finally {
    await blocked.close();
    await close();
  }
});

test("a late tab cannot overwrite a newer displayed endpoint", async ({ page, context }) => {
  const { baseUrl, close } = await startTestApp(page);
  const later = await context.newPage();
  const release = deferred();
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Two tabs", laneNames: ["Work"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Notes", bodyMarkdown: "First state" });
    const url = baseUrl + "/tickets/" + ticket.id;
    const patch = async (bodyMarkdown: string) => expect((await page.request.patch(baseUrl + "/api/tickets/" + ticket.id, { data: { bodyMarkdown } })).status()).toBe(200);
    await page.goto(url);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("First state");
    await patch("Older tab state");
    const captured = deferred();
    await page.route(snapshotPath, async route => {
      const response = await route.fetch();
      captured.resolve();
      await release.promise;
      await route.fulfill({ response });
    });
    await page.reload();
    await captured.promise;
    await patch("Newer tab state");
    await later.goto(url);
    await expect(changes(later)).toContainText("Newer tab state");
    await expect.poll(() => savedBody(later, ticket.id)).toBe("Newer tab state");
    release.resolve();
    await expect(changes(page)).toContainText("Older tab state");
    await expect(changes(page)).not.toContainText("Newer tab state");
    await expect.poll(() => savedBody(later, ticket.id)).toBe("Newer tab state");
    await later.reload();
    await expect(changes(later)).toContainText("No changes since last view");
  } finally {
    release.resolve();
    await later.close();
    await close();
  }
});

test("returning to the current ticket ignores a delayed history navigation to another ticket", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const release = deferred();
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Ticket routes", laneNames: ["Todo"] });
    const a = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Keep this ticket" });
    const b = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Delayed response" });
    const routeA = "/tickets/" + a.id;
    const routeB = "/tickets/" + b.id;
    await page.goto(baseUrl + routeA);
    await expect(page.locator("#ticket-visit-toggle")).toBeHidden();
    await expect(page.locator("#ticket-view")).toBeVisible();
    await page.evaluate(({ routeA, routeB }) => {
      history.replaceState(null, "", routeB);
      history.pushState(null, "", routeA);
    }, { routeA, routeB });

    const captured = deferred();
    const hrefB = baseUrl + "/api/tickets/" + b.id;
    await page.route(hrefB, async route => {
      const response = await route.fetch();
      captured.resolve();
      await release.promise;
      await route.fulfill({ response });
    });
    await page.evaluate(() => history.back());
    await captured.promise;
    await expect(page).toHaveURL(baseUrl + routeB);
    await page.evaluate(() => history.forward());
    await expect(page).toHaveURL(baseUrl + routeA);

    const unexpectedlyOpened = page.waitForRequest(hrefB + "/change-snapshot", { timeout: 1000 });
    release.resolve();
    await expect(unexpectedlyOpened).rejects.toThrow(/Timeout/);
    await expect(page).toHaveURL(baseUrl + routeA);
    await expect(page.locator("#editor-header-title")).toHaveText("Keep this ticket");
    await expect(page.locator("#ticket-view")).toBeVisible();
  } finally {
    release.resolve();
    await close();
  }
});

test("comparison readiness prevents a late mode switch after body actions start", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const release = deferred();
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Delayed comparison", laneNames: ["Work"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Read safely", bodyMarkdown: "Saved body" });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Saved body");
    const captured = deferred();
    await page.route(snapshotPath, async route => {
      const response = await route.fetch(); captured.resolve(); await release.promise; await route.fulfill({ response });
    });
    await page.reload(); await captured.promise;
    await expect(page.locator("#ticket-visit-toggle")).toBeHidden();
    await expect(page.locator("#ticket-view")).toBeHidden();
    await expect(page.locator(".ticket-visit-loading")).toBeVisible();
    release.resolve();
    await expect(page.locator("#ticket-view")).toBeVisible();
    await page.locator('[data-detail-edit="body"]').click();
    await expect(page.locator('[data-detail-body-input]')).toHaveValue("Saved body");
    expect((await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).bodyMarkdown).toBe("Saved body");
  } finally { release.resolve(); await close(); }
});

test("inline comparisons share a gutter and preserve the ticket, scroll and saved point", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Review", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Notes", bodyMarkdown: "Ship **Thursday**",
    });
    const api = baseUrl + "/api/tickets/" + ticket.id;
    const task = await (await page.request.post(api + "/tasks", { data: { bodyMarkdown: "Check links" } })).json();
    await page.goto(baseUrl + "/tickets/" + ticket.id);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Ship **Thursday**");
    await page.goto("about:blank");
    await updateTicket(page.request, baseUrl, ticket.id, { bodyMarkdown: "Ship **Friday**", priority: 3 });
    expect((await page.request.patch(api + "/tasks/" + task.number, {
      data: { done: true, expectedRevision: task.revision },
    })).ok()).toBe(true);
    expect((await page.request.post(api + "/comments", { data: { bodyMarkdown: "Reviewed" } })).ok()).toBe(true);
    await page.goto(baseUrl + "/tickets/" + ticket.id);
    const markers = page.locator(".visit-marker:visible");
    const preview = page.locator("#visit-preview");
    await expect(markers).toHaveCount(4);
    await expect(changes(page)).toBeHidden();
    const layout = () => page.evaluate(() => ({
      y: document.querySelector(".editor-scroll")!.scrollTop,
      rows: [...document.querySelectorAll("#ticket-view-body,.ticket-task-item,.comment-item")].map(node => node.getBoundingClientRect().top),
      gutter: [...document.querySelectorAll(".visit-marker")].map(node => node.getBoundingClientRect().left),
    }));
    const initial = await layout();
    expect(new Set(initial.gutter).size).toBe(1);
    await markers.first().click();
    await expect(preview).toContainText("Priority");
    expect((await preview.boundingBox())!.x).toBeGreaterThan((await markers.first().boundingBox())!.x + 28);
    expect(await page.locator("#ticket-visit-toggle").evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + 8, box.y + 8));
    })).toBe(true);
    await markers.nth(1).click();
    await expect(preview.locator(".markdown strong")).toHaveText(["Thursday", "Friday"]);
    await expect(page.locator("#ticket-view-body")).toHaveClass(/visit-selected/);
    expect(await layout()).toEqual(initial);
    await markers.nth(2).click();
    await expect(preview).toContainText("Open");
    await expect(preview).toContainText("Done");
    await page.keyboard.press("Tab");
    await expect(preview).toBeFocused();
    const refreshed = page.waitForResponse(response => response.url() === api + "/tasks");
    await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Unrelated" });
    await (await refreshed).finished();
    await expect(page.locator(".ticket-task-item.visit-selected")).toHaveCount(1);
    await expect(preview).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await expect(markers.nth(2)).toBeFocused();
    await markers.last().click();
    await expect(preview).toContainText("Added");
    await expect(preview.locator("time")).toHaveAttribute("datetime", /T/);
    expect(await page.locator("#comment-compose-toggle").evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    await markers.last().click();
    await expect(preview).toBeHidden();
    expect(await layout()).toEqual(initial);
    await page.locator("#ticket-task-open-only").click();
    await expect(markers).toHaveCount(3);
    await expect(page.locator('[data-visit-kind="removed"]')).toHaveCount(0);
    await page.locator("#ticket-task-open-only").click();
    await expect(markers).toHaveCount(4);
    await expect.poll(() => savedBody(page, ticket.id)).toBe("Ship **Friday**");
    await page.reload();
    await expect(page.locator("#ticket-view-body")).toBeVisible();
    await expect(markers).toHaveCount(0);
  } finally { await close(); }
});

for (const newer of ["detail", "snapshot"] as const) {
  test(`a newer ${newer} cannot advance the baseline beyond the displayed body`, async ({ page }) => {
    const { baseUrl, close } = await startTestApp(page);
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Race", laneNames: ["Todo"] });
      const ticket = await createTicket(page.request, baseUrl, board.id, {
        laneId: lanes[0].id, title: "Race", bodyMarkdown: "Revision A",
      });
      const url = baseUrl + "/tickets/" + ticket.id;
      await page.goto(url);
      await expect.poll(() => savedBody(page, ticket.id)).toBe("Revision A");
      await page.goto("about:blank");
      const snapshot = baseUrl + "/api/tickets/" + ticket.id + "/change-snapshot";
      const earlier = await (await page.request.get(snapshot)).json();
      const update = () => updateTicket(page.request, baseUrl, ticket.id, { bodyMarkdown: "Revision B", priority: 3 });
      if (newer === "detail") await update();
      await page.route(snapshot, async route => {
        if (newer === "detail") return route.fulfill({ json: earlier });
        await update();
        await route.continue();
      }, { times: 1 });
      await page.goto(url);
      if (newer === "detail") {
        await expect(changes(page)).toContainText("Could not load changes");
        await expect.poll(() => savedBody(page, ticket.id)).toBe("Revision A");
        await page.reload();
      }
      await expect(page.locator("#ticket-view-body")).toContainText("Revision B");
      await expect.poll(() => savedBody(page, ticket.id)).toBe("Revision B");
      await expect(changes(page)).toContainText("Revision A");
      await expect(changes(page)).toContainText("Revision B");
    } finally { await close(); }
  });
}
