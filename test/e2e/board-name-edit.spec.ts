import { expect, test } from "@playwright/test";
import { createBoard, startTestApp } from "./helpers.js";

test.use({ locale: "en-US" });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(finish => { resolve = finish; });
  return { promise, resolve };
}

test("board name cancels without saving and preserves the intended focus", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Original board", laneNames: ["Todo"] });
    const url = `${baseUrl}/api/boards/${board.id}`;
    const writes: string[] = [];
    page.on("request", request => {
      if (request.url() === url && request.method() === "PATCH") writes.push(request.postDataJSON().name);
    });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.locator("#board-settings-toggle-button").click();
    const start = page.locator("[data-board-rename-start]");
    const input = page.locator("#board-rename-input");
    const search = page.locator("#search-input");

    await start.click();
    await input.fill("変換中の名前");
    await input.dispatchEvent("compositionstart");
    await input.dispatchEvent("keydown", { key: "Escape", isComposing: true });
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await input.dispatchEvent("compositionend");
    await page.locator("[data-board-rename-form]").dispatchEvent("submit");
    await expect(input).toHaveValue("変換中の名前");
    await input.press("Escape");
    await expect(start).toBeFocused();

    await start.click();
    await input.fill("Discard with Tab");
    await input.press("Tab");
    await expect(input).toHaveCount(0);
    await expect(page.locator("[data-completion-edit]")).toBeFocused();

    await start.click();
    await input.fill("Discard by clicking");
    await search.click();
    await expect(input).toHaveCount(0);
    await expect(search).toBeFocused();
    await expect(page.locator("#sidebar-board-actions-panel")).toBeHidden();
    await page.locator("#board-settings-toggle-button").click();

    await start.click();
    await input.fill("Old edit");
    await input.evaluate(element => {
      // Focus leaves the first edit before its deferred focusout callback runs.
      document.querySelector<HTMLInputElement>("#search-input")?.focus();
      element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      document.querySelector<HTMLButtonElement>("[data-board-rename-start]")?.click();
    });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("Original board");
    await input.press("Escape");
    await page.reload();
    await expect(page.locator("#board-title")).toHaveText("Original board");
    expect(writes).toEqual([]);
    expect((await (await page.request.get(url)).json()).board.name).toBe("Original board");
  } finally {
    await close();
  }
});

test("a pending board rename blocks duplicate submission and language reload, then permits retry", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const firstRequest = deferred();
  const releaseFailure = deferred();
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Original board", laneNames: ["Todo"] });
    const url = `${baseUrl}/api/boards/${board.id}`;
    const writes: string[] = [];
    let failReads = false;
    await page.route(url, async route => {
      if (route.request().method() === "PATCH") {
        writes.push(route.request().postDataJSON().name);
        if (writes.length === 1) {
          firstRequest.resolve();
          await releaseFailure.promise;
          return route.fulfill({ status: 503, json: { error: "Rename temporarily unavailable" } });
        }
      }
      if (failReads && route.request().method() === "GET") return route.abort();
      return route.continue();
    });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.locator("#board-settings-toggle-button").click();
    await page.locator("[data-board-rename-start]").click();
    const input = page.locator("#board-rename-input");
    const form = page.locator("[data-board-rename-form]");
    await input.fill("Renamed board");
    await input.press("Enter");
    await firstRequest.promise;
    await expect(input).toHaveJSProperty("readOnly", true);
    await input.press("Enter");
    await input.press("Escape");
    await page.locator("#search-input").click();
    await expect(page.locator("#sidebar-board-actions-panel")).toBeHidden();
    await page.locator("#board-settings-toggle-button").click();
    await page.locator("#language-select").selectOption("ja");
    await expect(page.locator("#language-select")).toHaveValue("en");
    await expect(page.getByText("Wait for the name to finish saving before changing language.")).toBeVisible();
    await expect(form).toHaveAttribute("aria-busy", "true");
    await expect(input).toHaveValue("Renamed board");
    expect(writes).toEqual(["Renamed board"]);

    releaseFailure.resolve();
    await expect(form.getByRole("alert")).toHaveText("Could not save the name: Rename temporarily unavailable");
    await expect(input).toHaveJSProperty("readOnly", false);
    await expect(input).toHaveValue("Renamed board");
    expect((await (await page.request.get(url)).json()).board.name).toBe("Original board");

    failReads = true;
    const saved = page.waitForResponse(response => response.url() === url && response.request().method() === "PATCH");
    await input.press("Enter");
    expect((await saved).status()).toBe(200);
    await expect(form).toHaveCount(0);
    await expect(page.getByText(/^The name was saved, but the display could not be refreshed:/)).toBeVisible();
    expect((await (await page.request.get(url)).json()).board.name).toBe("Renamed board");
    failReads = false;
    await page.reload();
    await expect(page.locator("#board-title")).toHaveText("Renamed board");
    expect(writes).toEqual(["Renamed board", "Renamed board"]);
    expect((await (await page.request.get(url)).json()).board.name).toBe("Renamed board");
  } finally {
    releaseFailure.resolve();
    await close();
  }
});

test("a delayed board rename changes only the board that initiated it", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const release = deferred();
  const saving = deferred();
  try {
    const { board: first } = await createBoard(page.request, baseUrl, { name: "First board", laneNames: ["Todo"] });
    const { board: second } = await createBoard(page.request, baseUrl, { name: "Second board", laneNames: ["Todo"] });
    const firstUrl = `${baseUrl}/api/boards/${first.id}`;
    const secondUrl = `${baseUrl}/api/boards/${second.id}`;
    const writes: string[] = [];
    page.on("request", request => {
      if (request.method() === "PATCH" && [firstUrl, secondUrl].includes(request.url())) writes.push(request.url());
    });
    await page.route(firstUrl, async route => {
      if (route.request().method() === "PATCH") {
        saving.resolve();
        await release.promise;
      }
      await route.continue();
    });
    await page.goto(`${baseUrl}/boards/${first.id}`);
    await page.locator("#board-settings-toggle-button").click();
    const start = page.locator("[data-board-rename-start]");
    const input = page.locator("#board-rename-input");
    await start.click();
    await input.fill("Saved first board");
    await input.press("Enter");
    await saving.promise;

    await page.locator(`[data-board-id="${second.id}"]`).click();
    await expect(page.locator("#board-title")).toHaveText("Second board");
    await expect(page.locator("#sidebar-board-actions-panel")).toBeHidden();
    await page.locator("#board-settings-toggle-button").click();
    await start.click();
    await input.fill("Unsaved second board");
    release.resolve();
    await expect(page.locator(`[data-board-id="${first.id}"]`)).toHaveText("Saved first board");
    await expect(input).toHaveValue("Unsaved second board");
    await expect(input).toBeFocused();
    await expect(page.locator("#board-title")).toHaveText("Second board");
    await input.press("Escape");
    await page.reload();
    await expect(page.locator("#board-title")).toHaveText("Second board");
    expect(writes).toEqual([firstUrl]);
    expect((await (await page.request.get(firstUrl)).json()).board.name).toBe("Saved first board");
    expect((await (await page.request.get(secondUrl)).json()).board.name).toBe("Second board");
  } finally {
    release.resolve();
    await close();
  }
});

test("older rename and read responses do not replace a name already observed from another client", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  const writeAccepted = deferred();
  const releaseWrite = deferred();
  const readRequested = deferred();
  const sampleRead = deferred();
  const readSampled = deferred();
  const releaseRead = deferred();
  try {
    const { board } = await createBoard(page.request, baseUrl, { name: "Original", laneNames: ["Todo"] });
    const url = `${baseUrl}/api/boards/${board.id}`;
    let holdNextRead = false;
    await page.route(url, async route => {
      if (route.request().method() === "PATCH") {
        const response = await route.fetch();
        writeAccepted.resolve();
        await releaseWrite.promise;
        return route.fulfill({ response });
      }
      if (route.request().method() !== "GET") return route.continue();
      const hold = holdNextRead;
      holdNextRead = false;
      if (hold) {
        readRequested.resolve();
        await sampleRead.promise;
      }
      const response = await route.fetch();
      const detail = await response.json();
      // The observed names deliberately share a timestamp.
      detail.board.updatedAt = board.updatedAt;
      if (hold) {
        readSampled.resolve();
        await releaseRead.promise;
      }
      return route.fulfill({ response, json: detail });
    });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.locator("#board-settings-toggle-button").click();
    await page.locator("[data-board-rename-start]").click();
    const input = page.locator("#board-rename-input");
    const title = page.locator("#board-title");
    const sidebar = page.locator(`[data-board-id="${board.id}"]`);
    await input.fill("First rename");
    await input.press("Enter");
    await writeAccepted.promise;
    await expect(title).toHaveText("First rename");

    expect((await page.request.patch(url, { data: { name: "Later rename" } })).status()).toBe(200);
    await expect(title).toHaveText("Later rename");
    holdNextRead = true;
    releaseWrite.resolve();
    await expect(input).toHaveCount(0);
    await expect(title).toHaveText("Later rename");
    await readRequested.promise;
    expect((await page.request.patch(url, { data: { name: "Intermediate rename" } })).status()).toBe(200);
    await expect(title).toHaveText("Intermediate rename");
    sampleRead.resolve();
    await readSampled.promise;

    // Return to the exact name and timestamp seen at the start of the read.
    // This is a fresh observation even though its values are unchanged.
    expect((await page.request.patch(url, { data: { name: "Later rename" } })).status()).toBe(200);
    await expect(title).toHaveText("Later rename");
    releaseRead.resolve();
    await expect(sidebar).toHaveText("Later rename");
    await expect(page.locator("#board-rename-inline-host")).toHaveText("Later rename");
    await expect(title).toHaveText("Later rename");
    expect((await (await page.request.get(url)).json()).board.name).toBe("Later rename");
  } finally {
    releaseWrite.resolve();
    sampleRead.resolve();
    releaseRead.resolve();
    await close();
  }
});
