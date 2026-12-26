import { expect, test } from "@playwright/test";

import { closeTestApp, buildApp, createDbFile, getFreePort, path, startTestApp, createBoard, createTicket, updateTicket, showCurrentTicket } from "./helpers.js";

test("empty detail presents direct add actions and persists the added content", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Empty details", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Empty ticket" });
    const url = `${baseUrl}/tickets/${ticket.id}`;
    const api = `${baseUrl}/api/tickets/${ticket.id}`;
    await page.goto(url);
    await showCurrentTicket(page);
    const addBody = page.getByRole("button", { name: "Add description", exact: true });
    const addTask = page.getByRole("button", { name: "Add Task", exact: true });
    const addComment = page.getByRole("button", { name: "Add Comment", exact: true });
    await expect(addTask).toBeEnabled();
    await expect(page.locator("#ticket-tasks-heading")).toBeHidden();
    await expect(page.locator("#ticket-comments")).toBeHidden();
    await expect(page.locator(".ticket-section-nav")).toBeHidden();
    await expect(page.getByRole("button", { name: "Edit ticket", exact: true })).toBeVisible();

    await addBody.press("Enter");
    const description = page.locator("[data-detail-body-input]");
    await expect(description).toBeFocused();
    await description.press("Escape");
    await expect(addBody).toBeFocused();
    await addBody.press("Enter");
    await description.fill("Saved description");
    await description.press("Control+Enter");
    await expect(page.getByRole("button", { name: "Edit body only", exact: true })).toBeVisible();
    await expect(page.locator(".ticket-section-nav")).toBeVisible();

    await addTask.click();
    await page.locator("#ticket-task-body").fill("Saved Task");
    await page.locator("#ticket-task-save").click();
    await expect(page.locator("#ticket-task-list")).toContainText("Saved Task");
    await addComment.click();
    await page.locator("#comment-body").fill("Saved comment");
    await page.locator("#save-comment-button").click();
    await expect(page.locator("#ticket-comments")).toContainText("Saved comment");
    expect(await (await page.request.get(api)).json()).toMatchObject({
      bodyMarkdown: "Saved description",
      comments: [{ bodyMarkdown: "Saved comment" }],
    });
    expect(await (await page.request.get(api + "/tasks")).json()).toMatchObject({ tasks: [{ bodyMarkdown: "Saved Task" }] });

    await page.reload();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view-body")).toContainText("Saved description");
    await expect(page.locator("#ticket-task-list")).toContainText("Saved Task");
    await expect(page.locator("#ticket-comments")).toContainText("Saved comment");
  } finally {
    await close();
  }
});

test("ticket detail dialog closes with Escape and backdrop click", async ({ page }) => {
  const app = buildApp({
    dbFile: createDbFile(),
    staticDir: path.join(process.cwd(), "public"),
  });
  const port = await getFreePort();
  await app.listen({ host: "127.0.0.1", port });

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    const boardResponse = await page.request.post(`${baseUrl}/api/boards`, {
      data: { name: "Ticket Dialog Board", laneNames: ["todo"] },
    });
    expect(boardResponse.status()).toBe(201);
    const boardPayload = await boardResponse.json();
    const lane = boardPayload.lanes[0];
    const ticketResponse = await page.request.post(`${baseUrl}/api/boards/${boardPayload.board.id}/tickets`, {
      data: {
        laneId: lane.id,
        title: "Dialog close ticket",
        bodyMarkdown: "Dialog body",
      },
    });
    expect(ticketResponse.status()).toBe(201);
    const ticket = await ticketResponse.json();

    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await expect(page.locator("#editor-header-title")).toHaveText("Dialog close ticket");
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).not.toHaveJSProperty("open", true);

    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}`);
    const origin = page.getByRole("button", { name: "Dialog close ticket" });
    await origin.click();
    const dialog = page.locator("#editor-dialog:modal");
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    const inside = { x: box.x + 16, y: box.y + 140 };
    await page.mouse.click(inside.x, inside.y);
    await page.mouse.move(inside.x, inside.y);
    await page.mouse.down();
    await page.mouse.move(8, 8);
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    await page.mouse.move(8, 8);
    await page.mouse.down();
    await page.mouse.move(inside.x, inside.y);
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    await page.mouse.click(8, 8);
    await expect(dialog).toHaveCount(0);
    await expect(origin).toBeFocused();
  } finally {
    await page.close();
    await closeTestApp(app);
  }
});

test("detail labels distinguish edit targets and the close button guards a body draft", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Detail controls", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Origin ticket", bodyMarkdown: "Saved body" });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    const origin = page.locator(`.list-ticket-link[data-open-ticket-id="${ticket.id}"]`);
    await origin.press("Enter");
    const edit = page.getByRole("button", { name: "Edit ticket", exact: true });
    const editBody = page.getByRole("button", { name: "Edit body only", exact: true });
    const dismiss = page.getByRole("button", { name: "Close ticket", exact: true });
    await expect(edit.locator("span")).toBeVisible();
    await expect(page.locator("#ticket-task-add")).toHaveText("Add Task");
    await expect(page.locator("#comment-compose-toggle")).toHaveText("Add Comment");
    await edit.press("Enter");
    await expect(page.locator("#ticket-title")).toBeFocused();
    await expect(dismiss).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(edit).toBeFocused();
    await showCurrentTicket(page);
    await expect(editBody.locator("span")).toBeVisible();
    await editBody.press("Enter");
    const draft = page.locator("[data-detail-body-input]");
    await expect(draft).toBeFocused();
    await expect(page.locator("#editor-form")).toBeHidden();
    await draft.fill("Keep this draft in place.");
    await draft.evaluate(element => (element as HTMLTextAreaElement).setSelectionRange(5, 15));
    await dismiss.click();
    const resume = page.getByRole("button", { name: "Continue editing" });
    await expect(resume).toBeFocused();
    await resume.press("Enter");
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("Keep this draft in place.");
    await expect(draft).toHaveJSProperty("selectionStart", 5);
    await expect(draft).toHaveJSProperty("selectionEnd", 15);
    await dismiss.click();
    await page.getByRole("button", { name: "Discard changes", exact: true }).click();
    await expect(page.locator("#editor-dialog")).toBeHidden();
    await expect(origin).toBeFocused();
    expect((await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).bodyMarkdown).toBe("Saved body");
  } finally {
    await close();
  }
});

test("long ticket details scroll below the title while the list stays in place", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const { baseUrl, close } = await startTestApp(page);

  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Long Details", laneNames: ["Todo"] });
    const title = "Keep the long ticket title and its editing controls available while reading the entire description";
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id,
      title,
      bodyMarkdown: "# Purpose\n\n## Scope\n\n" + Array.from({ length: 80 }, (_, i) => `Paragraph ${i + 1}`).join("\n\n"),
    });
    const taskResponse = await page.request.post(`${baseUrl}/api/tickets/${ticket.id}/tasks`, {
      data: { bodyMarkdown: "Verify the release" },
    });
    expect(taskResponse.status()).toBe(201);
    for (let i = 0; i < 22; i++) {
      await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: `List context ${i + 1}` });
    }
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    const origin = page.getByRole("button", { name: title });
    await origin.scrollIntoViewIfNeeded();
    await origin.focus();
    const listScroll = await page.evaluate(() => window.scrollY);
    await origin.press("Enter");

    const dialog = page.locator("#editor-dialog:modal");
    const scroll = dialog.locator(".editor-scroll");
    const headerTitle = dialog.locator("#editor-header-title");
    const edit = dialog.getByRole("button", { name: "Edit ticket", exact: true });
    await expect(headerTitle).toHaveText(title);
    await expect(dialog.locator("#editor-header-id")).toHaveText(`#${ticket.id}`);
    await showCurrentTicket(page);
    await expect(dialog.getByRole("heading", { name: "Purpose" })).toBeVisible();
    const top = (await headerTitle.boundingBox())!.y;
    const editBox = (await edit.boundingBox())!;
    await scroll.hover();
    await page.mouse.wheel(0, 550);
    await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await dialog.locator("[data-task-done]").focus();
    for (const selector of ["[data-task-edit]", "[data-task-delete]", "#comments-tab-button", "#implementation-records-tab-button", "#activity-tab-button", "#comment-compose-toggle"]) {
      await page.keyboard.press("Tab");
      await expect(dialog.locator(selector)).toBeFocused();
      expect((await headerTitle.boundingBox())!.y).toBe(top);
    }
    await dialog.getByText("Paragraph 80", { exact: true }).evaluate((element) => {
      element.scrollIntoView({ block: "center" });
    });
    expect((await headerTitle.boundingBox())!.y).toBe(top);
    await scroll.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await page.mouse.wheel(0, 1200);
    expect((await headerTitle.boundingBox())!.y).toBe(top);
    expect(await edit.boundingBox()).toEqual(editBox);
    expect(await page.evaluate(() => window.scrollY)).toBe(listScroll);
    await edit.click();
    const titleField = dialog.locator("#ticket-title");
    await expect(titleField).toHaveValue(title);
    await expect(titleField).toBeInViewport();
    await expect(titleField).toBeFocused();
    await titleField.dispatchEvent("compositionstart");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await titleField.dispatchEvent("compositionend");
    await page.keyboard.press("Escape");
    await expect(edit).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(origin).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(listScroll);
  } finally {
    await close();
  }
});

test("ticket detail dialog can be resized and keeps markdown tables and code readable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Resizable Detail Board",
      laneNames: ["Todo"],
    });
    const ticket = await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: boardPayload.lanes[0].id,
      title: "Resizable detail ticket",
      bodyMarkdown: [
        "| Name | Value |",
        "| --- | --- |",
        "| Mode | Detail |",
        "",
        "```js",
        "const mode = \"detail\";",
        "```",
      ].join("\n"),
    });

    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    const dialog = page.locator("#editor-dialog:modal");
    await expect(dialog).toBeVisible();
    expect((await dialog.boundingBox())!.width).toBeLessThan(390);
    await page.setViewportSize({ width: 1280, height: 1100 });
    await expect.poll(async () => (await dialog.boundingBox())!.width).toBe(720);
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view-body table")).toBeVisible();
    await expect(page.locator("#ticket-view-body code.hljs.language-js")).toBeVisible();

    const before = await page.locator("#editor-dialog").boundingBox();
    expect(before).not.toBeNull();
    const handle = page.locator("#editor-dialog-resize-handle");
    const handleBox = await handle.boundingBox();
    expect(handleBox).not.toBeNull();
    await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox!.x + handleBox!.width / 2 + 120, handleBox!.y + handleBox!.height / 2 + 80);
    await page.mouse.up();

    const after = await page.locator("#editor-dialog").boundingBox();
    expect(after).not.toBeNull();
    expect(after!.width).toBeGreaterThan(before!.width + 80);
    expect(after!.height).toBeGreaterThan(before!.height + 50);

    await page.reload();
    await expect(page.locator("#editor-dialog:modal")).toBeVisible();
    const restored = (await page.locator("#editor-dialog").boundingBox())!;
    expect(restored.width).toBeCloseTo(after!.width);
    expect(restored.height).toBeCloseTo(after!.height);

    const drag = (await page.locator(".editor-header").first().boundingBox())!;
    await page.mouse.move(drag.x + 2, drag.y + 2);
    await page.mouse.down();
    await page.mouse.move(drag.x + 42, drag.y - 22);
    await page.mouse.up();
    const moved = (await page.locator("#editor-dialog").boundingBox())!;
    expect(moved.x).toBeCloseTo(restored.x + 40);
    expect(moved.y).toBeCloseTo(restored.y - 24);
  } finally {
    await close();
  }
});

test("ticket writing fits the form until it is resized independently of the detail dialog", async ({ page }) => {
  const viewport = { width: 1440, height: 1000 };
  await page.setViewportSize(viewport);
  await page.addInitScript(() => {
    // The old size preference was shared across create, edit, and detail.
    const key = "kanbalone:editor-dialog-size";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ width: 1000, height: 860 }));
  });
  const { baseUrl, close } = await startTestApp(page);
  const other = await page.context().newPage();

  try {
    await other.setViewportSize(viewport);
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Writing Space", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id,
      title: "Write the next step",
      bodyMarkdown: "Before editing",
    });
    const downstream = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id,
      title: "Review the next step",
      blockerIds: [ticket.id],
    });
    const dialog = page.locator("#editor-dialog:modal");
    const body = page.locator("#ticket-body");
    const edit = page.locator("#header-edit-button");
    const saveGap = () => dialog.evaluate(element => {
      const save = element.querySelector("#save-ticket-button")!;
      return element.getBoundingClientRect().bottom - save.getBoundingClientRect().bottom;
    });
    const size = async () => {
      const { width, height } = (await dialog.boundingBox())!;
      return { width, height };
    };
    const resizeHeight = async (by: number, tab = page) => {
      const handle = (await tab.locator("#editor-dialog-resize-handle").boundingBox())!;
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await tab.mouse.move(x, y);
      await tab.mouse.down();
      await tab.mouse.move(x, y + by);
      await tab.mouse.up();
    };

    const url = `${baseUrl}/tickets/${ticket.id}`;
    await page.goto(url);
    await expect(edit).toBeFocused();
    expect(await size()).toEqual({ width: 1000, height: 860 });
    await other.goto(url);
    await expect(other.locator("#header-edit-button")).toBeFocused();
    expect((await other.locator("#editor-dialog:modal").boundingBox())!.height).toBe(860);
    await edit.click();
    await expect(page.locator("#ticket-title")).toBeFocused();
    await expect(body).toHaveValue("Before editing");
    await expect(page.locator("#editor-downstream a")).toHaveAttribute("href", `/tickets/${downstream.id}`);
    const initial = await size();
    const bodyHeight = (await body.boundingBox())!.height;
    expect(initial.width).toBe(1000);
    expect(initial.height).toBeLessThan(780);
    expect(await saveGap()).toBeLessThan(20);
    await page.locator("#editor-dialog-resize-handle").click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("kanbalone:editor-dialog-size")!)))
      .toEqual({ width: 1000, height: 860 });
    expect(await size()).toEqual(initial);

    await resizeHeight(100);
    const resized = await size();
    expect(resized.height).toBeGreaterThan(initial.height + 90);
    expect((await body.boundingBox())!.height).toBeGreaterThan(bodyHeight + 90);
    expect(await saveGap()).toBeLessThan(20);
    await page.locator("#cancel-edit-button").click();
    await expect(edit).toBeVisible();
    expect((await size()).height).toBe(860);

    // The detail tab still has the old preferences in memory.
    await resizeHeight(-80, other);
    await page.reload();
    await expect(edit).toBeVisible();
    expect((await size()).height).toBe(780);
    await edit.click();
    await expect(body).toBeVisible();
    expect((await size()).height).toBeCloseTo(resized.height, 0);

    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.getByRole("button", { name: "Create ticket" }).click();
    await expect(page.locator("#ticket-title")).toBeFocused();
    await expect(page.locator("#editor-downstream")).toBeHidden();
    expect((await size()).height).toBeCloseTo(resized.height, 0);
    expect(await saveGap()).toBeLessThan(20);
  } finally {
    await other.close();
    await close();
  }
});

test("editing on a taller desktop gives the body more room and keeps the draft selection", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Long-form writing", laneNames: ["Todo"] });
    const original = Array.from({ length: 38 }, (_, index) => `Line ${index + 1} of the ticket.`).join("\n");
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Long body", bodyMarkdown: original });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await page.locator("#header-edit-button").click();
    const body = page.locator("#ticket-body");
    const cancel = page.locator("#cancel-edit-button");
    const save = page.locator("#save-ticket-button");
    await expect(body).toHaveValue(original);
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await expect(save).toBeInViewport({ ratio: 1 });
    const initial = (await body.boundingBox())!.height;
    const revised = original + "\nLast line saved.";
    await body.fill(revised);
    await body.evaluate(element => (element as HTMLTextAreaElement).setSelectionRange(12, 21));
    await page.setViewportSize({ width: 1440, height: 940 });
    expect((await body.boundingBox())!.height).toBeGreaterThan(initial + 80);
    await expect(body).toBeFocused();
    await expect(body).toHaveValue(revised);
    await expect(body).toHaveJSProperty("selectionStart", 12);
    await expect(body).toHaveJSProperty("selectionEnd", 21);
    await save.click();
    await expect(page.locator("#ticket-view")).toBeVisible();
    await page.reload();
    await page.locator("#header-edit-button").click();
    await expect(body).toHaveValue(revised);
  } finally {
    await close();
  }
});

test("remote refresh button updates the open ticket detail", async ({ page }) => {
  const app = buildApp({
    dbFile: createDbFile(),
    staticDir: path.join(process.cwd(), "public"),
    remoteAdapters: {
      github: {
        provider: "github",
        async fetchIssue() {
          return {
            provider: "github",
            instanceUrl: "https://github.com",
            resourceType: "issue",
            projectKey: "acme/kanbalone",
            issueKey: "42",
            canonicalIssueId: "1042",
            displayRef: "acme/kanbalone#42",
            url: "https://github.com/acme/kanbalone/issues/42",
            title: "Initial remote title",
            bodyMarkdown: "Initial remote body",
            state: "open",
            updatedAt: "2026-04-23T09:00:00.000Z",
          };
        },
        async refreshIssue() {
          return {
            provider: "github",
            instanceUrl: "https://github.com",
            resourceType: "issue",
            projectKey: "acme/kanbalone",
            issueKey: "42",
            canonicalIssueId: "1042",
            displayRef: "acme/kanbalone#42",
            url: "https://github.com/acme/kanbalone/issues/42",
            title: "Refreshed remote title",
            bodyMarkdown: "Refreshed remote body",
            state: "open",
            updatedAt: "2026-04-23T10:00:00.000Z",
          };
        },
        async postComment() {
          return {
            remoteCommentId: "mock-comment",
            pushedAt: "2026-04-23T10:01:00.000Z",
          };
        },
      },
    },
  });
  const port = await getFreePort();
  await app.listen({ host: "127.0.0.1", port });

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    const boardResponse = await page.request.post(`${baseUrl}/api/boards`, {
      data: { name: "Remote Detail Refresh", laneNames: ["todo"] },
    });
    expect(boardResponse.status()).toBe(201);
    const boardPayload = await boardResponse.json();
    const importResponse = await page.request.post(`${baseUrl}/api/boards/${boardPayload.board.id}/remote-import`, {
      data: {
        provider: "github",
        laneId: boardPayload.lanes[0].id,
        projectKey: "acme/kanbalone",
        issueKey: "42",
      },
    });
    expect(importResponse.status()).toBe(201);
    const ticket = await importResponse.json();

    for (const issueKey of ["7", "8"]) {
      const response = await page.request.put(`${baseUrl}/api/tickets/${ticket.id}/external-references/pr-${issueKey}`, {
        data: {
          provider: "github", instanceUrl: "https://github.com", resourceType: "pull_request",
          projectKey: "acme/kanbalone", issueKey, displayRef: `acme/kanbalone#${issueKey}`,
          url: `https://github.com/acme/kanbalone/pull/${issueKey}`,
        },
      });
      expect(response.status()).toBe(200);
    }
    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}`);
    const card = page.locator(`.ticket-card[data-ticket-id="${ticket.id}"]`);
    await expect(card.locator(".ticket-remote-card-ref")).toContainText("acme/kanbalone#42");
    await expect(card.locator(".ticket-external-card-ref")).toHaveCount(2);
    for (const badge of await card.locator(".ticket-remote-card-ref, .ticket-external-card-ref").all()) {
      expect(await badge.evaluate(element => element.tagName)).toBe("SPAN");
      await expect(badge).toBeVisible();
      const box = (await badge.boundingBox())!;
      const cardBox = (await card.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(cardBox.x);
      expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    }

    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await expect(page.locator("#editor-header-title")).toHaveText("Initial remote title");

    await showCurrentTicket(page);
    const jump = (name: string) => page.locator(`.ticket-section-nav [data-ticket-jump="${name}"]`).press("Enter");
    for (const bodyMode of ["remote", "diff", "local"]) {
      const tab = page.locator(`#ticket-body-tabs [data-ticket-body-tab="${bodyMode}"]`);
      await tab.click();
      const body = page.locator("#ticket-view-body");
      const content = await body.innerText();
      await jump("tasks");
      await jump("body");
      await expect(tab).toBeFocused();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(body).toHaveText(content);
    }
    await page.locator("[data-refresh-remote-ticket]").click();
    await expect(page.locator("#editor-header-title")).toHaveText("Refreshed remote title");
    await expect(page.getByText("Remote snapshot refreshed")).toBeVisible();
  } finally {
    await page.close();
    await closeTestApp(app);
  }
});

test("ticket detail and cards render non-tracking external references", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "External Reference Board",
      laneNames: ["Todo"],
    });
    const ticket = await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: boardPayload.lanes[0].id,
      title: "Generated implementation",
    });
    const referenceResponse = await page.request.put(`${baseUrl}/api/tickets/${ticket.id}/external-references/source`, {
      data: {
        provider: "github",
        instanceUrl: "https://github.com",
        resourceType: "issue",
        projectKey: "acme/a2o",
        issueKey: "454",
        displayRef: "acme/a2o#454",
        url: "https://github.com/acme/a2o/issues/454",
        title: "Requirement source",
      },
    });
    expect(referenceResponse.status()).toBe(200);

    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}`);
    await expect(page.locator(".ticket-external-card-ref", { hasText: "acme/a2o#454" })).toBeVisible();

    await page.getByRole("button", { name: "Generated implementation" }).click();
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await showCurrentTicket(page);
    await expect(page.locator(".ticket-external-reference-kind")).toHaveText("source");
    await expect(page.locator(".ticket-external-reference-ref", { hasText: "acme/a2o#454" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeHidden();
  } finally {
    await close();
  }
});

test("board refresh resumes after closing ticket detail dialog", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Dialog Refresh Board",
      laneNames: ["Todo"],
    });
    const ticket = await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: boardPayload.lanes[0].id,
      title: "Original title",
    });

    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}`);
    await page.getByRole("button", { name: "Original title" }).click();
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await expect(page.locator("#editor-header-title")).toHaveText("Original title");

    await updateTicket(page.request, baseUrl, ticket.id, {
      title: "Updated behind dialog",
    });

    await expect(page.locator("#editor-header-title")).toHaveText("Original title");
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).not.toHaveJSProperty("open", true);
    await expect(page.getByRole("button", { name: "Updated behind dialog" })).toBeVisible();
  } finally {
    await close();
  }
});

test("multiple background updates are reflected after closing ticket detail dialog", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Dialog Refresh Burst Board",
      laneNames: ["Todo"],
    });
    const ticket = await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: boardPayload.lanes[0].id,
      title: "Burst original title",
      bodyMarkdown: "Original body",
    });

    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}`);
    await page.getByRole("button", { name: "Burst original title" }).click();
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await expect(page.locator("#editor-header-title")).toHaveText("Burst original title");

    await updateTicket(page.request, baseUrl, ticket.id, {
      title: "Burst title 1",
    });
    await updateTicket(page.request, baseUrl, ticket.id, {
      title: "Burst title 2",
      bodyMarkdown: "Body after burst",
    });

    await expect(page.locator("#editor-header-title")).toHaveText("Burst original title");
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).not.toHaveJSProperty("open", true);
    await expect(page.getByRole("button", { name: "Burst title 2" })).toBeVisible();

    await page.getByRole("button", { name: "Burst title 2" }).click();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view")).toContainText("Body after burst");
  } finally {
    await close();
  }
});

test("direct ticket route catches up after closing dialog following background update", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Direct Ticket Route Board",
      laneNames: ["Todo"],
    });
    const ticket = await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: boardPayload.lanes[0].id,
      title: "Direct route original title",
    });

    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await expect(page.locator("#editor-header-title")).toHaveText("Direct route original title");

    await updateTicket(page.request, baseUrl, ticket.id, {
      title: "Direct route updated title",
    });

    await expect(page.locator("#editor-header-title")).toHaveText("Direct route original title");
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).not.toHaveJSProperty("open", true);
    await expect(page).toHaveURL(`${baseUrl}/boards/${boardPayload.board.id}`);
    await expect(page.getByRole("button", { name: "Direct route updated title" })).toBeVisible();
  } finally {
    await close();
  }
});
