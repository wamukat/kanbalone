import { expect, test, type Page } from "@playwright/test";
import { createBoard, createTicket, startTestApp, showCurrentTicket } from "./helpers.js";

const updaterKey = "kanbalone:operation-updater";
const editUpdater = (page: Page) => page.locator("#edit-operation-updater");
const shownUpdater = (page: Page) => page.locator("#operation-updater-value");

async function postComment(page: Page, text: string) {
  await showCurrentTicket(page);
  const toggle = page.locator("#comment-compose-toggle");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await page.locator("#comment-body").fill(text);
  await page.locator("#save-comment-button").click();
  return page.locator(".comment-item", { hasText: text });
}

test("the browser records the configured updater without overwriting existing attribution or preferences", async ({ browser }) => {
  const context = await browser.newContext({ locale: "en-US" });
  const settings = await context.newPage();
  const { baseUrl, close } = await startTestApp(settings);
  try {
    const { board, lanes } = await createBoard(settings.request, baseUrl, { name: "Review board", laneNames: ["Todo"] });
    const ticket = await createTicket(settings.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Review the checklist" });
    const boardUrl = `${baseUrl}/boards/${board.id}`;
    const legacyPreferences = JSON.stringify({ activeBoardId: board.id, filtersByBoardId: { [board.id]: { q: "checklist", status: ["archived"] } } });
    await context.addInitScript(({ origin, value }) => {
      if (location.origin === origin && !localStorage.getItem("kanbalone:ui-preferences")) {
        localStorage.setItem("kanbalone:ui-preferences", value);
      }
    }, { origin: baseUrl, value: legacyPreferences });
    await settings.goto(boardUrl);
    await expect(settings.locator(".ticket-card")).toContainText(ticket.title);
    await settings.locator("#board-settings-toggle-button").click();
    await expect(shownUpdater(settings)).toBeVisible();
    await expect(shownUpdater(settings)).toHaveText("画面");
    await expect(editUpdater(settings)).toHaveAccessibleName("Edit updater");
    const updater = settings.getByRole("textbox", { name: "Updater", exact: true });
    await expect(updater).toHaveCount(0);
    const updaterHelp = settings.getByRole("button", { name: "Updater help" });
    const updaterGuidance = settings.locator("#operation-updater-help");
    await expect(updaterGuidance).toBeHidden();
    await updaterHelp.click();
    await expect(updaterGuidance).toBeVisible();
    await updaterHelp.press("Escape");
    await expect(updaterGuidance).toBeHidden();

    const reader = await context.newPage();
    const ticketUrl = `${baseUrl}/tickets/${ticket.id}`;
    await reader.goto(ticketUrl);
    const first = await postComment(reader, "Default updater comment");
    await expect(first.locator(".record-updater")).toHaveText("画面");
    const preferencesBefore = await settings.evaluate(() => localStorage.getItem("kanbalone:ui-preferences"));
    expect(JSON.parse(preferencesBefore!).boards[board.id].filters).toMatchObject({ q: "checklist", includeArchived: true });

    await editUpdater(settings).press("Enter");
    await expect(updater).toBeFocused();
    await expect(updater).toHaveValue("画面");
    await updater.fill("Unsubmitted updater");
    await updaterHelp.click();
    await expect(updaterGuidance).toBeVisible();
    await expect(updater).toHaveValue("Unsubmitted updater");
    await updater.press("Escape");
    await expect(updaterHelp).toBeFocused();
    await expect(updaterGuidance).toBeHidden();
    await expect(updater).toHaveValue("Unsubmitted updater");
    await updater.press("Escape");
    await expect(editUpdater(settings)).toBeFocused();
    await expect(updater).toHaveCount(0);
    await editUpdater(settings).press("Enter");
    await updater.fill("Cancelled by outside click");
    await settings.getByRole("heading", { name: "Board name", exact: true }).click();
    await expect(updater).toHaveCount(0);
    await editUpdater(settings).press("Enter");
    await updater.fill("変換中");
    await updater.dispatchEvent("compositionstart");
    await updater.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await updater.dispatchEvent("compositionend");
    await settings.locator("#operation-updater-form").dispatchEvent("submit");
    await updater.dispatchEvent("keyup", { key: "Enter" });
    await expect(updater).toHaveValue("変換中");
    expect(await settings.evaluate(key => localStorage.getItem(key), updaterKey)).toBeNull();

    for (const invalid of ["  ", "😀".repeat(81), "Name\u001f"]) {
      await updater.fill(invalid);
      await updater.press("Enter");
      await expect(updater).toHaveAttribute("aria-invalid", "true");
      await expect(settings.locator("#operation-updater-error")).toBeVisible();
      expect(await settings.evaluate(key => localStorage.getItem(key), updaterKey)).toBeNull();
    }
    const name = "  Reviewer e\u0301 🧩 <b>&  ";
    await updater.fill(name);
    await updater.press("Enter");
    await expect(editUpdater(settings)).toBeFocused();
    await expect(shownUpdater(settings)).toBeVisible();
    expect(await shownUpdater(settings).textContent()).toBe(name);
    expect(await settings.evaluate(() => localStorage.getItem("kanbalone:ui-preferences"))).toBe(preferencesBefore);

    const second = await postComment(reader, "Named updater comment");
    await expect(second.locator(".record-updater")).toBeVisible();
    expect(await second.locator(".record-updater").textContent()).toBe(name);
    await expect(second.locator(".record-updater b")).toHaveCount(0);
    await expect(first.locator(".record-updater")).toHaveText("画面");
    const { comments } = await (await settings.request.get(`${baseUrl}/api/tickets/${ticket.id}/comments`)).json();
    expect(comments.map((comment: { updater: string }) => comment.updater)).toEqual([name, "画面"]);

    await reader.reload();
    await showCurrentTicket(reader);
    await expect(second.locator(".record-updater")).toBeVisible();
    expect(await second.locator(".record-updater").textContent()).toBe(name);
    await reader.locator("#activity-tab-button").click();
    await expect(reader.locator("#ticket-activity .record-updater")).toHaveText([name, "画面", "API"]);
    await reader.locator("#comments-tab-button").click();
    await settings.reload();
    await settings.locator("#board-settings-toggle-button").click();
    await editUpdater(settings).click();
    await expect(updater).toHaveValue(name);
    await updater.fill("Discard this");
    await updater.press("Escape");
    await expect(editUpdater(settings)).toBeFocused();
    expect(await shownUpdater(settings).textContent()).toBe(name);
    const cancelled = await postComment(reader, "Cancelled preference was not sent");
    await expect(cancelled.locator(".record-updater")).toBeVisible();
    expect(await cancelled.locator(".record-updater").textContent()).toBe(name);
    await settings.evaluate(key => localStorage.removeItem(key), updaterKey);
    await settings.reload();
    await settings.locator("#board-settings-toggle-button").click();
    await expect(shownUpdater(settings)).toHaveText("画面");
  } finally { await context.close(); await close(); }
});

test("a clean updater reflects another tab while a dirty draft survives storage updates and language cancellation", async ({ browser }) => {
  const context = await browser.newContext({ locale: "en-US" });
  const first = await context.newPage();
  const { baseUrl, close } = await startTestApp(first);
  try {
    const { board } = await createBoard(first.request, baseUrl, { name: "Shared settings", laneNames: ["Todo"] });
    const second = await context.newPage();
    for (const page of [first, second]) {
      await page.goto(`${baseUrl}/boards/${board.id}`);
      await page.locator("#board-settings-toggle-button").click();
    }
    await first.evaluate(key => {
      window.addEventListener("storage", event => {
        if (event.key === key) document.documentElement.dataset.observedUpdater = event.newValue ?? "";
      });
    }, updaterKey);
    await editUpdater(first).click();
    const firstInput = first.getByRole("textbox", { name: "Updater", exact: true });
    const secondInput = second.getByRole("textbox", { name: "Updater", exact: true });
    const saveOnSecond = async (value: string) => {
      await editUpdater(second).click();
      await secondInput.fill(value);
      await secondInput.press("Enter");
      await expect(shownUpdater(second)).toHaveText(value);
    };
    await saveOnSecond("First shared value");
    await expect(firstInput).toHaveValue("First shared value");
    await firstInput.fill("Unsaved draft");
    await saveOnSecond("Second shared value");
    await expect(first.locator("html")).toHaveAttribute("data-observed-updater", "Second shared value");
    await expect(firstInput).toHaveValue("Unsaved draft");

    const language = first.locator("#language-select");
    await language.focus();
    await language.selectOption("ja");
    await expect(first.locator("#ux-title")).toHaveText("Change language?");
    await first.locator("#ux-dismiss-button").click();
    await expect(language).toHaveValue("en");
    await expect(firstInput).toHaveValue("Unsaved draft");
    await first.locator("#browser-settings-heading").click();
    await expect(firstInput).toHaveCount(0);
    await expect(shownUpdater(first)).toHaveText("Second shared value");
  } finally { await context.close(); await close(); }
});

for (const failure of ["write", "readback"] as const) test(`a failed updater ${failure} keeps the draft and previously saved attribution`, async ({ browser }) => {
  const context = await browser.newContext({ locale: "ja-JP" });
  const previous = "検証済みの更新者";
  const next = "新しい更新者";
  await context.addInitScript(({ failure, key, previous, next }) => {
    const getItem = Storage.prototype.getItem;
    const setItem = Storage.prototype.setItem;
    if (location.origin !== "null" && getItem.call(localStorage, key) === null) setItem.call(localStorage, key, previous);
    let failReadback = false;
    let triedReadback = false;
    Storage.prototype.getItem = function (readKey) {
      if (readKey === key && failReadback) {
        failReadback = false;
        throw new DOMException("Readback blocked", "SecurityError");
      }
      return getItem.call(this, readKey);
    };
    Storage.prototype.setItem = function (writeKey, value) {
      if (writeKey === key && value === next) {
        if (failure === "write") throw new DOMException("Storage blocked", "SecurityError");
        if (!triedReadback) {
          triedReadback = true;
          failReadback = true;
        }
      }
      return setItem.call(this, writeKey, value);
    };
  }, { failure, key: updaterKey, previous, next });
  const page = await context.newPage();
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Storage test", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Verify storage" });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.locator("#board-settings-toggle-button").click();
    await editUpdater(page).click();
    const updater = page.getByRole("textbox", { name: "更新者", exact: true });
    await expect(updater).toHaveValue(previous);
    await updater.fill(next);
    await updater.press("Enter");
    await expect(page.locator("#operation-updater-error")).toHaveText("更新者を保存できませんでした。ブラウザの保存設定を確認してください。");
    await expect(updater).toHaveValue(next);
    expect(await page.evaluate(key => localStorage.getItem(key), updaterKey)).toBe(previous);
    const reader = await context.newPage();
    await reader.goto(`${baseUrl}/tickets/${ticket.id}`);
    const comment = await postComment(reader, "保存できない場合も投稿できます。");
    await expect(comment.locator(".record-updater")).toHaveText(previous);
    if (failure === "readback") {
      await updater.press("Enter");
      await expect(shownUpdater(page)).toHaveText(next);
      const retry = await postComment(reader, "再試行後に投稿");
      await expect(retry.locator(".record-updater")).toHaveText(next);
    }
  } finally { await context.close(); await close(); }
});
