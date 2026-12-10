import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createBoard, startTestApp } from "./helpers.js";

test.use({ locale: "en-US" });

async function createGroup(request: APIRequestContext, base: string, boardId: number, name: string) {
  const response = await request.post(`${base}/api/boards/${boardId}/groups`, { data: { name } });
  expect(response.status()).toBe(201);
  return response.json();
}

async function openName(page: Page) {
  await page.locator('[data-group-action="rename-title"]').click();
  const input = page.locator("#group-rename-input");
  await expect(input).toBeFocused();
  return input;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test("a superseded post-save read does not report a failed refresh", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const sampled = deferred();
  const release = deferred();
  const delivered = deferred();
  try {
    // Isolate the post-save read from an independently scheduled SSE refresh.
    await page.addInitScript(() => Object.defineProperty(window, "EventSource", {
      value: class { static CLOSED = 2; readyState = 1; addEventListener() {} close() {} },
    }));
    const { board } = await createBoard(page.request, baseUrl, { name: "Read handoff", laneNames: ["Todo"] });
    const first = await createGroup(page.request, baseUrl, board.id, "First");
    const second = await createGroup(page.request, baseUrl, board.id, "Second");
    const firstUrl = `${baseUrl}/api/groups/${first.id}`;
    let hold = false;
    await page.route(url => url.pathname === `/api/boards/${board.id}/group-tickets`
      && url.searchParams.get("groupId") === String(first.id), async route => {
      if (!hold) return route.continue();
      hold = false;
      const response = await route.fetch();
      sampled.resolve();
      await release.promise;
      await route.fulfill({ response });
      delivered.resolve();
    });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const input = await openName(page);
    await input.fill("Saved first");
    hold = true;
    await input.press("Enter");
    await sampled.promise;
    expect((await (await page.request.get(firstUrl)).json()).name).toBe("Saved first");
    await page.locator(`[data-select-group="${second.id}"]`).click();
    await expect(page.locator(".group-name")).toHaveText("Second");
    release.resolve();
    // The superseded fetch may be aborted, so the browser need not receive a response.
    await delivered.promise;
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(/^The name was saved, but the display could not be refreshed:/)).toHaveCount(0);
    await expect(page.locator(".group-name")).toHaveText("Second");
    expect((await (await page.request.get(firstUrl)).json()).name).toBe("Saved first");
  } finally { release.resolve(); await close(); }
});

test("the Group heading opens name editing directly and receives focus back", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Direct Group rename", laneNames: ["Todo"] });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await page.getByRole("button", { name: "Add Group", exact: true }).click();
    const createInput = page.getByLabel("Group name", { exact: true });
    await createInput.fill("Original Group");
    await createInput.press("Enter");
    await expect(page.locator('[data-group-action="rename-title"]')).toBeFocused();
    const { groups } = await (await page.request.get(`${baseUrl}/api/boards/${board.id}/groups`)).json();
    const group = groups[0];
    const groupUrl = `${baseUrl}/api/groups/${group.id}`;
    const writes: unknown[] = [];
    page.on("request", request => {
      if (request.url() === groupUrl && request.method() === "PATCH") writes.push(request.postDataJSON());
    });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const heading = page.locator(".group-name");
    const originalName = heading.getByRole("button", { name: "Original Group", exact: true });
    const input = page.getByRole("textbox", { name: "Group name", exact: true });
    await originalName.click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("Original Group");
    await input.fill("Discarded name");
    await input.press("Escape");
    await expect(input).toHaveCount(0);
    await expect(originalName).toBeFocused();
    expect(writes).toHaveLength(0);

    await page.keyboard.press("Enter");
    await expect(input).toBeFocused();
    await input.fill("Renamed Group");
    await input.press("Enter");
    const savedName = heading.getByRole("button", { name: "Renamed Group", exact: true });
    await expect(savedName).toBeFocused();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ name: "Renamed Group", expectedRevision: group.revision });
    expect((await (await page.request.get(groupUrl)).json()).name).toBe("Renamed Group");
    await page.reload();
    await expect(savedName).toBeVisible();
  } finally {
    await close();
  }
});

test("Group name edits in place and confirms only on Enter", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { board } = await createBoard(page.request, baseUrl, { name: "Group board", laneNames: ["Todo"] });
    const group = await createGroup(page.request, baseUrl, board.id, "Original Group");
    const api = `${baseUrl}/api/groups/${group.id}`;
    const writes: unknown[] = [];
    page.on("request", request => {
      if (request.url() === api && request.method() === "PATCH") writes.push(request.postDataJSON());
    });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const title = page.locator(".group-name");
    await expect(title).toHaveText("Original Group");
    const positions = () => page.evaluate(() => ["[data-group-action=edit-description]", ".group-ticket-table"].map(
      selector => document.querySelector(selector)?.getBoundingClientRect().top,
    ));
    const before = await positions();
    const trigger = page.locator('[data-group-action="rename-title"]');
    await trigger.press("Enter");
    const input = page.locator("#group-rename-input");
    await expect(input).toBeFocused();
    expect(await positions()).toEqual(before);

    await input.fill("変換中");
    await input.dispatchEvent("compositionstart");
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await input.dispatchEvent("keydown", { key: "Escape", isComposing: true });
    await input.dispatchEvent("compositionend");
    await page.locator('[data-group-form="rename"]').dispatchEvent("submit");
    await expect(input).toHaveValue("変換中");
    await input.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(input).toHaveCount(0);

    await openName(page);
    await input.fill("Outside draft");
    const all = page.locator('[data-group-action="all"]');
    await all.click();
    await expect(input).toHaveCount(0);
    await expect(all).toBeFocused();

    await openName(page);
    await input.fill("Tab draft");
    await input.press("Tab");
    await expect(input).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Group progress breakdown", exact: true })).toBeFocused();
    expect(writes).toEqual([]);

    await openName(page);
    await input.fill("   ");
    await input.press("Enter");
    await expect(input).toHaveJSProperty("validationMessage", "Enter a name.");
    const longName = "Long Group name ".repeat(7).slice(0, 100).trimEnd();
    const name = longName.padEnd(100, "x");
    await input.fill(name);
    await input.press("End");
    await input.press("x");
    await expect(input).toHaveValue(name);
    await input.press("Enter");
    await expect(title).toHaveText(name);
    await expect(page.locator(`[data-select-group="${group.id}"] .group-choice-name`)).toHaveText(name);
    await page.reload();
    await expect(title).toHaveText(name);
    expect(writes).toEqual([expect.objectContaining({ name, expectedRevision: group.revision })]);
  } finally { await close(); }
});

test("Group name keeps its input and original revision when changed by another client", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Group conflict", laneNames: ["Todo"] });
    const group = await createGroup(page.request, baseUrl, board.id, "Original Group");
    const api = `${baseUrl}/api/groups/${group.id}`;
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const input = await openName(page);
    const original = await input.elementHandle();
    await input.fill("Local Group draft");
    await input.evaluate((field: HTMLInputElement) => field.setSelectionRange(1, 6, "backward"));
    expect((await page.request.patch(api, { data: { name: "Remote Group", expectedRevision: group.revision } })).status()).toBe(200);
    await expect(page.locator(".group-name")).toHaveText("Remote Group");
    expect(await original!.evaluate((field: HTMLInputElement) => [
      field === document.activeElement, field.value, field.selectionStart, field.selectionEnd, field.selectionDirection,
    ])).toEqual([true, "Local Group draft", 1, 6, "backward"]);
    const response = page.waitForResponse(r => r.url() === api && r.request().method() === "PATCH");
    await input.press("Enter");
    const rejected = await response;
    expect(rejected.status()).toBe(409);
    expect(rejected.request().postDataJSON()).toMatchObject({ name: "Local Group draft", expectedRevision: group.revision });
    await expect(page.locator('[data-group-form="rename"]').getByRole("alert")).toContainText("Could not save the name:");
    await expect(input).toHaveValue("Local Group draft");
    await input.press("Escape");
    await expect(page.locator(".group-name")).toBeVisible();
    expect((await (await page.request.get(api)).json()).name).toBe("Remote Group");
  } finally { await close(); }
});

test("a Group rename failure stays with its original Group across selection", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const started = deferred();
  const release = deferred();
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Group failure", laneNames: ["Todo"] });
    const first = await createGroup(page.request, baseUrl, board.id, "First");
    const second = await createGroup(page.request, baseUrl, board.id, "Second");
    const firstUrl = `${baseUrl}/api/groups/${first.id}`;
    const secondUrl = `${baseUrl}/api/groups/${second.id}`;
    const writes: unknown[] = [];
    page.on("request", request => {
      if ([firstUrl, secondUrl].includes(request.url()) && request.method() === "PATCH") {
        writes.push({ url: request.url(), data: request.postDataJSON() });
      }
    });
    let failWrite = true;
    await page.route(firstUrl, async route => {
      if (route.request().method() !== "PATCH" || !failWrite) return route.continue();
      failWrite = false;
      started.resolve();
      await release.promise;
      return route.fulfill({ status: 503, json: { error: "Temporary rename error" } });
    });
    let failRead = false;
    await page.route(url => url.pathname === `/api/boards/${board.id}/groups`, route => failRead ? route.abort() : route.continue());
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const input = await openName(page);
    await input.fill("First draft");
    await input.press("Enter");
    await started.promise;
    await input.press("Enter");
    await expect(input).toHaveJSProperty("readOnly", true);
    await page.locator(`[data-select-group="${second.id}"]`).click();
    await expect(page.locator(".group-name")).toHaveText("Second");
    await openName(page);
    await input.fill("Unrelated draft");
    const failed = page.waitForResponse(r => r.url() === firstUrl && r.request().method() === "PATCH");
    release.resolve();
    expect((await failed).status()).toBe(503);
    await expect(input).toHaveValue("Unrelated draft");
    await expect(input).toBeFocused();
    await expect(page.locator('[data-group-form="rename"] [role="alert"]')).toBeHidden();

    await page.locator(`[data-select-group="${first.id}"]`).click();
    await expect(input).toHaveValue("First draft");
    await expect(page.locator('[data-group-form="rename"]').getByRole("alert")).toContainText("Temporary rename error");
    failRead = true;
    await input.press("Enter");
    await expect(input).toHaveCount(0);
    await expect(page.getByText(/^The name was saved, but the display could not be refreshed:/)).toBeVisible();
    failRead = false;
    await page.reload();
    await expect(page.locator(".group-name")).toHaveText("First draft");
    const expected = { url: firstUrl, data: expect.objectContaining({ name: "First draft", expectedRevision: first.revision }) };
    expect(writes).toEqual([expected, expected]);
    expect((await (await page.request.get(secondUrl)).json()).name).toBe("Second");
  } finally { release.resolve(); await close(); }
});

test("a removed Group ends its pending edit without redirecting the write", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const started = deferred();
  const release = deferred();
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Group deletion", laneNames: ["Todo"] });
    const first = await createGroup(page.request, baseUrl, board.id, "First");
    const second = await createGroup(page.request, baseUrl, board.id, "Second");
    const firstUrl = `${baseUrl}/api/groups/${first.id}`;
    const secondUrl = `${baseUrl}/api/groups/${second.id}`;
    const changed: string[] = [];
    page.on("request", request => {
      if ([firstUrl, secondUrl].includes(request.url()) && request.method() === "PATCH") changed.push(request.url());
    });
    await page.route(firstUrl, async route => {
      if (route.request().method() === "PATCH") {
        started.resolve();
        await release.promise;
      }
      return route.continue();
    });
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    const input = await openName(page);
    await input.fill("Name of removed Group");
    await input.press("Enter");
    await started.promise;
    expect((await page.request.delete(firstUrl, { headers: { "If-Match": `"${first.revision}"` } })).status()).toBe(204);
    await expect(page.locator(".group-name")).toHaveText("Second");
    await expect(input).toHaveCount(0);
    await expect(page.getByText("The Group was removed while you were editing its name.")).toBeVisible();
    const response = page.waitForResponse(r => r.url() === firstUrl && r.request().method() === "PATCH");
    release.resolve();
    expect((await response).status()).toBe(404);
    expect(changed).toEqual([firstUrl]);
    expect((await (await page.request.get(secondUrl)).json()).name).toBe("Second");
  } finally { release.resolve(); await close(); }
});

test("a confirmed Group rename leaves an edit on another board in place", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const started = deferred();
  const release = deferred();
  try {
    const firstBoard = await createBoard(page.request, baseUrl, { name: "First board", laneNames: ["Todo"] });
    const secondBoard = await createBoard(page.request, baseUrl, { name: "Other board", laneNames: ["Todo"] });
    const first = await createGroup(page.request, baseUrl, firstBoard.board.id, "First Group");
    const second = await createGroup(page.request, baseUrl, secondBoard.board.id, "Other Group");
    const firstUrl = `${baseUrl}/api/groups/${first.id}`;
    const secondUrl = `${baseUrl}/api/groups/${second.id}`;
    const changed: string[] = [];
    page.on("request", request => {
      if ([firstUrl, secondUrl].includes(request.url()) && request.method() === "PATCH") changed.push(request.url());
    });
    await page.route(firstUrl, async route => {
      if (route.request().method() === "PATCH") {
        started.resolve();
        await release.promise;
      }
      return route.continue();
    });
    await page.goto(`${baseUrl}/boards/${firstBoard.board.id}/group`);
    const input = await openName(page);
    await input.fill("Saved first Group");
    await input.press("Enter");
    await started.promise;
    await page.locator(`[data-board-id="${secondBoard.board.id}"]`).click();
    const view = page.locator('[data-view-mode="group"]');
    await expect(page.locator("#board-title")).toHaveText("Other board");
    await view.click();
    await expect(page.locator(".group-name")).toHaveText("Other Group");
    await openName(page);
    await input.fill("Unsaved other Group");
    const response = page.waitForResponse(r => r.url() === firstUrl && r.request().method() === "PATCH");
    release.resolve();
    expect((await response).status()).toBe(200);
    await expect(input).toHaveValue("Unsaved other Group");
    await expect(input).toBeFocused();
    expect((await (await page.request.get(firstUrl)).json()).name).toBe("Saved first Group");
    expect((await (await page.request.get(secondUrl)).json()).name).toBe("Other Group");
    expect(changed).toEqual([firstUrl]);
  } finally { release.resolve(); await close(); }
});
