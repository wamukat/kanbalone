import { expect, test, type Locator } from "@playwright/test";
import { createBoard, startTestApp } from "./helpers.js";

test.use({ locale: "en-US" });

async function openNameEdit(lane: Locator) {
  await lane.locator("[data-action='toggle-lane-actions']").click();
  await lane.locator("[data-action='rename-lane']").click();
  const input = lane.locator("[data-lane-rename-input]");
  await expect(input).toBeFocused();
  return input;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test("lane name cancels on outside or keyboard navigation and saves only after confirmation", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Original board", laneNames: ["Original lane"] });
    const boardUrl = `${baseUrl}/api/boards/${board.id}`;
    const laneUrl = `${baseUrl}/api/lanes/${lanes[0].id}`;
    const writes: string[] = [];
    page.on("request", request => {
      if (request.url() === laneUrl && request.method() === "PATCH") writes.push(request.postDataJSON().name);
    });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    const lane = page.locator(`.lane[data-lane-id="${lanes[0].id}"]`);
    const trigger = lane.locator("[data-action='toggle-lane-actions']");
    const title = lane.locator(".lane-title");
    const search = page.locator("#search-input");
    for (const value of ["Not saved", "", "   "]) {
      const input = await openNameEdit(lane);
      await input.fill(value);
      await search.click();
      await expect(input).toHaveCount(0);
      await expect(title).toHaveText("Original lane");
      await expect(search).toBeFocused();
    }

    const input = await openNameEdit(lane);
    await input.fill("変換中の名前");
    await input.dispatchEvent("compositionstart");
    await input.dispatchEvent("keydown", { key: "Escape", isComposing: true });
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await input.dispatchEvent("compositionend");
    await lane.locator(".lane-title-edit-form").dispatchEvent("submit");
    await expect(input).toHaveValue("変換中の名前");
    await input.press("Escape");
    await expect(trigger).toBeFocused();

    await openNameEdit(lane);
    await input.fill("Discard when tabbing");
    await input.press("Tab");
    await expect(input).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await openNameEdit(lane);
    await input.fill("Discard when changing views");
    await page.locator('[data-view-mode="list"]').click();
    await page.locator('[data-view-mode="kanban"]').click();
    await expect(input).toHaveCount(0);
    await expect(title).toHaveText("Original lane");
    expect(writes).toEqual([]);
    expect((await (await page.request.get(boardUrl)).json()).lanes[0].name).toBe("Original lane");

    await openNameEdit(lane);
    await input.fill("Saved lane");
    await input.press("Enter");
    await expect(title).toHaveText("Saved lane");
    await expect(input).toHaveCount(0);
    await page.reload();
    await expect(title).toHaveText("Saved lane");
    expect(writes).toEqual(["Saved lane"]);
    expect((await (await page.request.get(boardUrl)).json()).lanes[0].name).toBe("Saved lane");
  } finally {
    await close();
  }
});

test("lane name keeps the same draft through refresh and retries only its initiating lane", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const writeStarted = deferred();
  const releaseFailure = deferred();
  try {
    const first = await createBoard(page.request, baseUrl, { name: "First board", laneNames: ["First lane"] });
    const second = await createBoard(page.request, baseUrl, { name: "Second board", laneNames: ["Second lane"] });
    const firstBoardUrl = `${baseUrl}/api/boards/${first.board.id}`;
    const secondBoardUrl = `${baseUrl}/api/boards/${second.board.id}`;
    const laneUrl = `${baseUrl}/api/lanes/${first.lanes[0].id}`;
    const writes: { url: string; name: string }[] = [];
    page.on("request", request => {
      if (request.url().startsWith(`${baseUrl}/api/lanes/`) && request.method() === "PATCH") {
        writes.push({ url: request.url(), name: request.postDataJSON().name });
      }
    });
    let failReads = false;
    await page.route(firstBoardUrl, route => failReads ? route.abort() : route.continue());
    let failSave = true;
    await page.route(laneUrl, async route => {
      if (route.request().method() === "PATCH" && failSave) {
        failSave = false;
        writeStarted.resolve();
        await releaseFailure.promise;
        return route.fulfill({ status: 503, json: { error: "Rename temporarily unavailable" } });
      }
      return route.continue();
    });

    await page.goto(`${baseUrl}/boards/${first.board.id}`);
    const firstLane = page.locator(`.lane[data-lane-id="${first.lanes[0].id}"]`);
    const secondLane = page.locator(`.lane[data-lane-id="${second.lanes[0].id}"]`);
    const firstName = firstLane.locator(".lane-title");
    const input = await openNameEdit(firstLane);
    const originalInput = await input.elementHandle();
    await input.fill("Draft lane name");
    await input.evaluate((field: HTMLInputElement) => field.setSelectionRange(1, 6, "backward"));
    expect((await page.request.patch(laneUrl, { data: { name: "API changed lane" } })).status()).toBe(200);
    await expect(firstName).toHaveText("API changed lane");
    expect(await originalInput!.evaluate((field: HTMLInputElement) => [
      field === document.activeElement, field.value, field.selectionStart, field.selectionEnd, field.selectionDirection,
    ])).toEqual([true, "Draft lane name", 1, 6, "backward"]);

    await input.press("Enter");
    await writeStarted.promise;
    expect((await page.request.patch(laneUrl, { data: { name: "API changed during save" } })).status()).toBe(200);
    await expect(firstName).toHaveText("API changed during save");
    await expect(input).toHaveValue("Draft lane name");
    await expect(input).toHaveJSProperty("readOnly", true);
    await input.press("Enter");
    await input.press("Escape");
    await page.locator("#search-input").click();
    await expect(input).toHaveValue("Draft lane name");

    await page.locator(`[data-board-id="${second.board.id}"]`).click();
    const unrelatedInput = await openNameEdit(secondLane);
    await unrelatedInput.fill("Unrelated draft");
    releaseFailure.resolve();
    await expect(unrelatedInput).toHaveValue("Unrelated draft");
    await page.locator(`[data-board-id="${first.board.id}"]`).click();
    await expect(input).toHaveValue("Draft lane name");
    await expect(firstLane.getByRole("alert")).toHaveText("Could not save the name: Rename temporarily unavailable");
    await expect(input).toHaveJSProperty("readOnly", false);
    expect((await (await page.request.get(firstBoardUrl)).json()).lanes[0].name).toBe("API changed during save");

    failReads = true;
    await input.press("Enter");
    await expect(input).toHaveCount(0);
    await expect(page.getByText(/^The name was saved, but the display could not be refreshed:/)).toBeVisible();
    failReads = false;
    await page.reload();
    await expect(firstName).toHaveText("Draft lane name");
    expect(writes).toEqual([
      { url: laneUrl, name: "Draft lane name" },
      { url: laneUrl, name: "Draft lane name" },
    ]);
    expect((await (await page.request.get(firstBoardUrl)).json()).lanes[0].name).toBe("Draft lane name");
    expect((await (await page.request.get(secondBoardUrl)).json()).lanes[0].name).toBe("Second lane");
  } finally {
    releaseFailure.resolve();
    await close();
  }
});
