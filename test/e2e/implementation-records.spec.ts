import fs from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { createBoard, createTicket, showCurrentTicket, startTestApp } from "./helpers.js";

const oid = "a".repeat(40);
const plain = "--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-before\n+<img src=x onerror=alert(1)>\n";
const mailed = [
  "From " + oid + " Mon Sep 17 00:00:00 2001", "Subject: [PATCH] Update code", "", "---", "",
  "diff --git a/example.txt b/example.txt", plain.trimEnd(), "diff --git a/binary.dat b/binary.dat",
  "Binary files a/binary.dat and b/binary.dat differ", "",
].join("\r\n");

async function fixture(page: Page, baseUrl: string, lang = "en") {
  await page.addInitScript(locale => localStorage.setItem("kanbalone:language", locale), lang);
  const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Implementation Records", laneNames: ["Todo"] });
  const target = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Target ticket", bodyMarkdown: "Original request" });
  const other = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Other ticket", bodyMarkdown: "Separate request" });
  const ticketApi = baseUrl + "/api/tickets/" + target.id;
  return { target, other, ticketApi, recordsApi: ticketApi + "/implementation-records" };
}

async function openTicket(page: Page, baseUrl: string, id: number) {
  await page.goto(baseUrl + "/tickets/" + id);
  await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
  await showCurrentTicket(page);
}

test("posts a patch file with a comment and reviews the exact saved record after reload", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const f = await fixture(page, baseUrl);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });
    await openTicket(page, baseUrl, f.target.id);
    const section = page.getByRole("region", { name: "Implementation records" });
    await expect(section.getByText("No implementation records yet.")).toBeVisible();
    await page.waitForFunction(async id => {
      const module = await import(new URL("/app-ticket-visit-store.js", location.href).href);
      return Boolean(await module.createTicketVisitStore().read(id));
    }, f.target.id);
    await page.locator("#comment-compose-toggle").click();
    await page.locator("#comment-body").fill("Verified after restart");
    await page.locator("#comment-implementation-fields > summary").click();
    await page.getByLabel("Patch file").setInputFiles({ name: "example.patch", mimeType: "text/plain", buffer: Buffer.from(mailed) });
    await expect(page.getByText("Loaded example.patch")).toBeVisible();
    await page.getByText("Git reference (optional)", { exact: true }).click();
    await page.getByLabel("Repository", { exact: true }).fill("example/app");
    await page.getByLabel("Paste patch").press("Control+Enter");
    const recordLink = page.locator("[data-comment-record]");
    await expect(recordLink).toBeVisible();
    const comment = recordLink.locator("xpath=ancestor::article");
    await expect(comment).toContainText("Verified after restart");
    await recordLink.press("Enter");
    const preview = section.getByLabel("Patch preview");
    await expect(preview).toContainText("-before");
    await expect(preview).toBeInViewport({ ratio: 0.5 });
    await expect(preview).toContainText("+<img src=x onerror=alert(1)>");
    await expect(preview.locator("img")).toHaveCount(0);
    await section.getByLabel("Changed files").selectOption({ label: "binary.dat" });
    await expect(section.getByText(/Binary file changed/)).toBeVisible();
    await section.getByRole("button", { name: "Copy commit ID" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(oid);
    await section.getByRole("button", { name: /Show comment #/ }).click();
    await expect(comment).toBeFocused();
    const downloadEvent = page.waitForEvent("download");
    await section.getByRole("link", { name: "Download patch" }).click();
    expect(await fs.readFile((await (await downloadEvent).path())!, "utf8")).toBe(mailed);
    const newer = await page.request.post(f.recordsApi, {
      data: { patch: plain, summary: "Newer snapshot" }, headers: { "Idempotency-Key": "newer-record-fixture" },
    });
    expect(newer.status()).toBe(201);
    await page.reload();
    await expect(page.locator("#ticket-visit-changes-tab")).toHaveAttribute("aria-selected", "true");
    await showCurrentTicket(page);
    await expect(page.locator("[data-implementation-record]")).toHaveCount(2);
    const newToggle = section.getByRole("button", { name: "Newer snapshot" });
    await newToggle.press("Enter");
    await expect(newToggle).toHaveAttribute("aria-expanded", "true");
    await newToggle.press("Enter");
    await expect(newToggle).toHaveAttribute("aria-expanded", "false");
    await page.locator("[data-comment-record]").click();
    await expect(section.getByLabel("Patch preview")).toContainText("-before");
    const { records } = await (await page.request.get(f.recordsApi)).json();
    const original = records.find((record: { commitOid: string | null }) => record.commitOid === oid);
    expect(original.repository).toBe("example/app");
    expect((await (await page.request.get(f.ticketApi + "/comments")).json()).comments[0].id).toBe(original.commentId);
    await section.getByRole("button", { name: "Delete implementation record", exact: true }).click();
    await expect(page.locator("#ux-dialog")).toHaveJSProperty("open", true);
    await page.locator("#ux-submit-button").click();
    await expect(page.locator("[data-implementation-record]")).toHaveCount(1);
    await expect(page.locator("#ticket-comments")).toContainText("Verified after restart");
    expect((await (await page.request.get(f.recordsApi)).json()).records.map((record: { id: number }) => record.id))
      .toEqual([(await newer.json()).record.id]);
  } finally { await close(); }
});

test("preserves the draft and retry key after a committed response is lost", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const f = await fixture(page, baseUrl, "ja");
    const keys: string[] = [];
    await page.route(f.recordsApi, async route => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"]);
      const response = await route.fetch();
      if (keys.length === 1) {
        expect(response.status()).toBe(201);
        return route.abort();
      }
      expect(response.status()).toBe(200);
      await route.fulfill({ response });
    });
    await openTicket(page, baseUrl, f.target.id);
    await page.getByRole("button", { name: "実装記録を追加" }).click();
    await page.getByLabel("パッチを貼り付け").fill(plain);
    await page.locator("#comment-body").fill("再起動後も確認");
    const post = page.getByRole("button", { name: "実装記録を投稿" });
    await post.click();
    await expect(page.locator("#comment-save-state")).toContainText("投稿結果を確認できませんでした");
    await expect(page.getByLabel("パッチを貼り付け")).toHaveValue(plain);
    await expect(page.locator("#comment-body")).toHaveValue("再起動後も確認");
    await page.getByLabel("パッチを貼り付け").press("Escape");
    await expect(page.locator("#ux-dialog")).toHaveJSProperty("open", true);
    await page.getByRole("button", { name: "編集を続ける" }).click();
    await expect(page.getByLabel("パッチを貼り付け")).toHaveValue(plain);
    await page.evaluate(() => localStorage.setItem("kanbalone:operation-updater", "Updated browser name"));
    await post.click();
    await expect(page.locator("[data-comment-record]")).toHaveCount(1);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect((await (await page.request.get(f.recordsApi)).json()).records).toHaveLength(1);
    const { comments } = await (await page.request.get(f.ticketApi + "/comments")).json();
    expect(comments).toHaveLength(1);
    expect(comments[0].updater).toBe("画面");
  } finally { await close(); }
});

test("a failed replacement attachment cannot post the previous file", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const f = await fixture(page, baseUrl);
    await openTicket(page, baseUrl, f.target.id);
    await page.getByRole("button", { name: "Add implementation record" }).click();
    await page.locator("#comment-body").fill("Keep this report");
    const file = page.getByLabel("Patch file");
    const previous = { name: "previous.patch", mimeType: "text/plain", buffer: Buffer.from(plain) };
    const files = [
      { name: "too-large.patch", buffer: Buffer.alloc(1024 * 1024 + 1), expected: /up to 1 MiB/ },
      { name: "invalid-encoding.patch", buffer: Buffer.from([0xff]), expected: /UTF-8 patch file/ },
    ];
    for (const { name, buffer, expected } of files) {
      await file.setInputFiles(previous);
      await expect(page.getByText("Loaded previous.patch")).toBeVisible();
      await file.setInputFiles({ name, mimeType: "text/plain", buffer });
      await expect(page.locator("[data-implementation-file-status]")).toHaveText(expected);
      await expect(page.getByLabel("Paste patch")).toHaveValue("");
      await page.getByRole("button", { name: "Post implementation record" }).click();
      await expect(page.locator("#comment-save-state")).toHaveText("Attach a patch file or paste a diff.");
      await expect(page.locator("#comment-body")).toHaveValue("Keep this report");
      expect((await (await page.request.get(f.recordsApi)).json()).records).toEqual([]);
    }
    await file.setInputFiles(previous);
    await expect(page.getByText("Loaded previous.patch")).toBeVisible();
    let finish!: () => void;
    const responseGate = new Promise<void>(resolve => { finish = resolve; });
    await page.route(f.recordsApi, async route => {
      if (route.request().method() !== "POST") return route.continue();
      await responseGate;
      await route.fulfill({ status: 400, json: { error: "Synthetic save failure" } });
    });
    await page.getByRole("button", { name: "Post implementation record" }).click();
    const remove = page.getByRole("button", { name: "Remove patch" });
    await expect(remove).toBeDisabled();
    finish();
    await expect(page.locator("#comment-save-state")).toHaveText("Synthetic save failure");
    await expect(remove).toBeEnabled();
    await expect(page.getByLabel("Paste patch")).toHaveValue(plain);
    await expect(page.locator("#comment-body")).toHaveValue("Keep this report");
  } finally { await close(); }
});

test("late patch reads cannot render into a different ticket", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const f = await fixture(page, baseUrl);
    const seeded = await page.request.post(f.recordsApi, {
      data: { patch: plain, summary: "Delayed record" }, headers: { "Idempotency-Key": "slow-read-fixture" },
    });
    const { record } = await seeded.json();
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    let seen!: () => void;
    const requestStarted = new Promise<void>(resolve => { seen = resolve; });
    await page.route(baseUrl + "/api/implementation-records/" + record.id + "/patch", async route => {
      const response = await route.fetch();
      seen();
      await wait;
      await route.fulfill({ response });
    });
    await openTicket(page, baseUrl, f.target.id);
    await page.getByRole("button", { name: "Delayed record" }).click();
    await requestStarted;
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).not.toBeVisible();
    await page.locator('.ticket-card[data-ticket-id="' + f.other.id + '"] .ticket-link').click();
    await expect(page.locator("#editor-header-title")).toHaveText("Other ticket");
    release();
    await expect(page.getByRole("region", { name: "Implementation records" })).toContainText("No implementation records yet.");
    await expect(page.getByLabel("Patch preview")).toHaveCount(0);
    await expect(page.getByText("Delayed record", { exact: true })).toHaveCount(0);
  } finally { await close(); }
});
