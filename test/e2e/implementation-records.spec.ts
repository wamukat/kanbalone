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
  let finishRead!: () => void;
  const readGate = new Promise<void>(resolve => { finishRead = resolve; });
  try {
    const f = await fixture(page, baseUrl);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });
    await openTicket(page, baseUrl, f.target.id);
    const section = page.locator("#ticket-implementation-records");
    const recordsTab = page.getByRole("tab", { name: "Implementation records" });
    const commentsTab = page.getByRole("tab", { name: "Comments" });
    await expect(section).toBeHidden();
    await recordsTab.click();
    await expect(section.getByText("No implementation records yet.")).toBeVisible();
    await page.waitForFunction(async id => {
      const module = await import(new URL("/app-ticket-visit-store.js", location.href).href);
      return Boolean(await module.createTicketVisitStore().read(id));
    }, f.target.id);
    await section.getByRole("button", { name: "Add implementation record" }).click();
    await expect(commentsTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByLabel("Paste patch")).toBeFocused();
    await page.locator("#comment-body").fill("Verified after restart");
    await recordsTab.click();
    await commentsTab.click();
    await expect(page.locator("#comment-body")).toHaveValue("Verified after restart");
    await page.exposeFunction("waitForExamplePatch", () => readGate);
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        if (this.name === "example.patch") await Reflect.get(window, "waitForExamplePatch")();
        return read.call(this);
      };
    });
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Choose patch file" }).press("Enter");
    await (await chooser).setFiles({ name: "example.patch", mimeType: "text/plain", buffer: Buffer.from(mailed) });
    const post = page.getByRole("button", { name: "Post implementation record" });
    await expect(post).toHaveText("");
    const closePatch = page.getByRole("button", { name: "Close patch input", exact: true });
    const paperclip = page.locator(".implementation-attach-toggle");
    await closePatch.press("Enter");
    await expect(paperclip).toBeFocused();
    await expect(paperclip).toHaveAccessibleName("Show attached patch");
    await post.click();
    await expect(page.locator("#comment-save-state")).toHaveText("Wait for the patch file to finish loading.");
    expect((await (await page.request.get(f.recordsApi)).json()).records).toEqual([]);
    finishRead();
    await paperclip.press("Space");
    await expect(page.getByText("Loaded example.patch")).toBeVisible();
    await page.getByText("Git reference (optional)", { exact: true }).click();
    await page.getByLabel("Repository", { exact: true }).fill("example/app");
    await closePatch.click();
    await expect(page.getByLabel("Paste patch")).toBeHidden();
    await page.getByRole("button", { name: "Hide Comment Form" }).click();
    await page.getByRole("button", { name: "Add Comment" }).click();
    await expect(page.getByLabel("Paste patch")).toBeHidden();
    await expect(page.locator("#comment-body")).toHaveValue("Verified after restart");
    await page.locator("#comment-body").press("Control+Enter");
    const recordLink = page.locator("[data-comment-record]");
    await expect(recordLink).toBeVisible();
    await expect(recordLink).toHaveText("");
    await expect(recordLink.locator("svg use")).toHaveAttribute("href", "/icons.svg#file-diff");
    await expect(recordLink).toHaveAccessibleName(/Diff for implementation record #/);
    await expect(recordLink).toHaveAttribute("aria-pressed", "false");
    await expect(recordLink).toHaveAttribute("title", /Show diff for implementation record #/);
    const comment = recordLink.locator("xpath=ancestor::article[@data-comment-id]");
    await expect(comment).toContainText("Verified after restart");
    const copy = comment.getByRole("button", { name: "Copy commit ID" });
    await expect(copy).toHaveText("");
    await expect(copy.locator("..").locator("code")).toHaveText(oid.slice(0, 12));
    await copy.press("Enter");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(oid);
    await expect(comment).toContainText("Update code");
    await expect(comment).toContainText(oid.slice(0, 12));
    await recordLink.press("Enter");
    const preview = comment.getByLabel("Patch preview");
    await expect(preview).toContainText("-before");
    await expect(commentsTab).toHaveAttribute("aria-selected", "true");
    await expect(section).toBeHidden();
    await expect(recordLink).toHaveAttribute("aria-expanded", "true");
    await expect(recordLink).toHaveAttribute("aria-pressed", "true");
    await expect(recordLink).toHaveAccessibleName(/Diff for implementation record #/);
    await expect(recordLink).toHaveAttribute("title", /Hide diff for implementation record #/);
    await expect(preview).toContainText("+<img src=x onerror=alert(1)>");
    await expect(comment).not.toContainText(oid);
    await expect(comment.getByRole("link", { name: "Download patch" })).toHaveText("");
    await expect(preview.locator("img")).toHaveCount(0);
    await comment.getByLabel("Changed files").selectOption({ label: "binary.dat" });
    await expect(comment.getByText(/Binary file changed/)).toBeVisible();
    await comment.getByRole("button", { name: "Copy commit ID" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(oid);
    await page.getByRole("tab", { name: "All history" }).click();
    await expect(section).toBeHidden();
    await expect(comment).toBeHidden();
    await recordsTab.click();
    const listToggle = section.locator("[data-open-record]");
    await expect(listToggle).toHaveAttribute("aria-expanded", "false");
    await expect(listToggle).toHaveAttribute("aria-pressed", "false");
    await expect(listToggle).toHaveText("");
    await expect(listToggle.locator("svg use")).toHaveAttribute("href", "/icons.svg#file-diff");
    await listToggle.click();
    await expect(listToggle).toHaveAttribute("aria-pressed", "true");
    await expect(section.getByLabel("Patch preview")).toContainText("-before");
    const panelIds = await Promise.all([recordLink.getAttribute("aria-controls"), listToggle.getAttribute("aria-controls")]);
    expect(new Set(panelIds).size).toBe(2);
    await section.getByRole("button", { name: /Show comment #/ }).click();
    await expect(commentsTab).toHaveAttribute("aria-selected", "true");
    await expect(comment).toBeFocused();
    await expect(comment.getByText(/Binary file changed/)).toBeVisible();
    const downloadEvent = page.waitForEvent("download");
    await comment.getByRole("link", { name: "Download patch" }).click();
    expect(await fs.readFile((await (await downloadEvent).path())!, "utf8")).toBe(mailed);
    await recordLink.press("Space");
    await expect(preview).toBeHidden();
    await expect(recordLink).toHaveAttribute("aria-pressed", "false");
    await expect(recordLink).toBeFocused();
    const newer = await page.request.post(f.recordsApi, {
      data: { patch: plain, summary: "Newer snapshot", commitOid: "b".repeat(40) }, headers: { "Idempotency-Key": "newer-record-fixture" },
    });
    expect(newer.status()).toBe(201);
    await page.reload();
    await expect(page.locator("#ticket-visit-toggle.has-changes")).toHaveAttribute("aria-expanded", "false");
    await showCurrentTicket(page);
    await expect(section).toBeHidden();
    await recordsTab.click();
    await expect(page.locator("[data-implementation-record]")).toHaveCount(2);
    const newToggle = section.locator("[data-implementation-record]").filter({ hasText: "Newer snapshot" }).locator("[data-open-record]");
    await newToggle.press("Enter");
    await expect(newToggle).toHaveAttribute("aria-expanded", "true");
    await expect(section.locator(".implementation-file-name")).toHaveText("example.txt");
    await expect(section.getByRole("combobox")).toHaveCount(0);
    const originalEntry = section.locator("[data-implementation-record]").filter({ has: page.locator("code", { hasText: oid.slice(0, 12) }) });
    await originalEntry.getByRole("button", { name: "Copy commit ID" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(oid);
    await section.locator("[data-implementation-record]").filter({ hasText: "Newer snapshot" }).getByRole("button", { name: "Copy commit ID" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("b".repeat(40));
    await newToggle.press("Enter");
    await expect(newToggle).toHaveAttribute("aria-expanded", "false");
    await commentsTab.click();
    await page.locator("[data-comment-record]").click();
    await expect(preview).toContainText("-before");
    const { records } = await (await page.request.get(f.recordsApi)).json();
    const original = records.find((record: { commitOid: string | null }) => record.commitOid === oid);
    expect(original.repository).toBe("example/app");
    expect((await (await page.request.get(f.ticketApi + "/comments")).json()).comments[0].id).toBe(original.commentId);
    await comment.getByRole("button", { name: "Delete implementation record", exact: true }).click();
    await expect(page.locator("#ux-dialog")).toHaveJSProperty("open", true);
    await page.locator("#ux-submit-button").click();
    await expect(page.locator("[data-implementation-record]")).toHaveCount(1);
    await expect(recordLink).toHaveCount(0);
    await expect(section).toBeHidden();
    await expect(page.locator("#ticket-comments")).toContainText("Verified after restart");
    expect((await (await page.request.get(f.recordsApi)).json()).records.map((record: { id: number }) => record.id))
      .toEqual([(await newer.json()).record.id]);
  } finally { finishRead(); await close(); }
});

for (const clipboardState of ["unavailable", "rejected"]) {
  test(`offers a selected full commit ID when clipboard is ${clipboardState}`, async ({ page }) => {
    const { baseUrl, close } = await startTestApp(page);
    try {
      const f = await fixture(page, baseUrl);
      const posted = await page.request.post(f.recordsApi, { data: { patch: plain, commitOid: oid, commentMarkdown: "Completed" }, headers: { "Idempotency-Key": "clipboard-fallback" } });
      expect(posted.status()).toBe(201);
      await openTicket(page, baseUrl, f.target.id);
      await page.evaluate(mode => {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: mode === "unavailable" ? undefined : {
          writeText: async () => { throw new DOMException("Denied", "NotAllowedError"); },
        } });
      }, clipboardState);
      const copy = page.locator("#ticket-comments").getByRole("button", { name: "Copy commit ID" });
      await copy.press("Enter");
      const manual = page.locator("#ux-dialog").getByLabel("Commit ID", { exact: true });
      await expect(manual).toHaveValue(oid);
      await expect(manual).toBeFocused();
      await expect(manual).toHaveJSProperty("readOnly", true);
      await expect(manual).toHaveJSProperty("selectionStart", 0);
      await expect(manual).toHaveJSProperty("selectionEnd", oid.length);
      await page.keyboard.press("Escape");
      await expect(page.locator("#ux-dialog")).not.toBeVisible();
      await expect(copy).toBeFocused();
      await expect(page.locator("#ticket-comments")).not.toContainText(oid);
    } finally { await close(); }
  });
}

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
    await page.getByRole("tab", { name: "実装記録" }).click();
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
    await page.getByRole("button", { name: "パッチ入力を閉じる", exact: true }).press("Enter");
    await expect(page.locator(".implementation-attach-toggle")).toHaveAccessibleName("添付したパッチを表示");
    await expect(page.getByLabel("パッチを貼り付け")).toBeHidden();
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
    await page.getByRole("tab", { name: "Implementation records" }).click();
    await page.getByRole("button", { name: "Add implementation record" }).click();
    await page.locator("#comment-body").fill("Keep this report");
    const file = page.getByLabel("Patch file", { exact: true });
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
      await expect(page.locator("#comment-save-state")).toHaveText(expected);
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
    await expect(remove.locator("use")).toHaveAttribute("href", "/icons.svg#trash-2");
    await remove.click();
    await expect(page.getByLabel("Paste patch")).toBeHidden();
    await expect(page.locator("#comment-body")).toHaveValue("Keep this report");
    await expect(page.getByRole("button", { name: "Post comment" })).toBeVisible();
  } finally { await close(); }
});

test("a collapsed failed file read stays visible and cannot silently post a plain comment", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let finishRead!: () => void;
  const readGate = new Promise<void>(resolve => { finishRead = resolve; });
  try {
    const f = await fixture(page, baseUrl);
    await openTicket(page, baseUrl, f.target.id);
    await page.getByRole("button", { name: "Add Comment", exact: true }).click();
    await page.locator("#comment-body").fill("Keep this intended patch report");
    const clip = page.locator(".implementation-attach-toggle");
    await clip.click();
    await page.exposeFunction("waitForFailedPatch", () => readGate);
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        if (this.name === "failed.patch") await Reflect.get(window, "waitForFailedPatch")();
        return read.call(this);
      };
    });
    let posts = 0;
    page.on("request", request => {
      if (request.method() === "POST" && [f.recordsApi, f.ticketApi + "/comments"].includes(request.url())) posts++;
    });
    await page.getByLabel("Patch file", { exact: true }).setInputFiles({ name: "failed.patch", mimeType: "text/plain", buffer: Buffer.from([0xff]) });
    await page.getByRole("button", { name: "Close patch input", exact: true }).click();
    finishRead();
    const fileStatus = page.locator("[data-implementation-file-status]");
    await expect(fileStatus).toHaveText("Choose a UTF-8 patch file.");
    await expect(fileStatus).toBeVisible();
    await expect(page.getByLabel("Paste patch")).toBeHidden();
    await expect(clip).toHaveAccessibleName("Review patch input");
    await page.getByRole("button", { name: "Post implementation record", exact: true }).click();
    await expect(page.locator("#comment-save-state")).toHaveText("Choose a UTF-8 patch file.");
    expect(posts).toBe(0);
    expect((await (await page.request.get(f.ticketApi + "/comments")).json()).comments).toEqual([]);
    expect((await (await page.request.get(f.recordsApi)).json()).records).toEqual([]);
    await clip.click();
    await page.getByRole("button", { name: "Remove patch", exact: true }).click();
    await expect(fileStatus).toBeHidden();
    await expect(page.locator("#comment-save-state")).toBeHidden();
    await expect(page.locator("#comment-body")).toHaveValue("Keep this intended patch report");
    await page.getByRole("button", { name: "Post comment", exact: true }).click();
    await expect(page.locator(".comment-display")).toContainText("Keep this intended patch report");
    expect(posts).toBe(1);
    expect((await (await page.request.get(f.recordsApi)).json()).records).toEqual([]);
  } finally { finishRead(); await close(); }
});

test("reports a failed metadata read in Comments and restores the attachment on retry", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const f = await fixture(page, baseUrl);
    const seeded = await page.request.post(f.recordsApi, {
      data: { patch: plain, summary: "Saved changes", commentMarkdown: "Verified locally" },
      headers: { "Idempotency-Key": "list-retry-fixture" },
    });
    expect(seeded.status()).toBe(201);
    let failRead = true;
    await page.route(f.recordsApi, route => failRead
      ? route.fulfill({ status: 503, json: { error: "Synthetic unavailable response" } })
      : route.continue());
    await openTicket(page, baseUrl, f.target.id);
    const commentsTab = page.getByRole("tab", { name: "Comments" });
    const comments = page.getByRole("tabpanel", { name: "Comments" });
    const notice = comments.getByRole("status").filter({ hasText: "Could not load implementation records." });
    const toggle = comments.locator("[data-comment-record]");
    await expect(notice).toBeVisible();
    await expect(comments.locator(".comment-display").getByText("Verified locally")).toBeVisible();
    await expect(toggle).toHaveCount(0);
    failRead = false;
    await notice.getByRole("button", { name: "Retry" }).click();
    await expect(toggle).toBeVisible();
    await expect(notice).toBeHidden();
    await expect(commentsTab).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#ticket-implementation-records")).toBeHidden();
    await toggle.click();
    await expect(comments.getByLabel("Patch preview")).toContainText("-before");
    await expect(comments.locator(".implementation-file-name")).toHaveText("example.txt");
    await expect(comments.getByRole("combobox")).toHaveCount(0);
    await page.getByRole("tab", { name: "Implementation records" }).click();
    await expect(page.getByRole("tabpanel", { name: "Implementation records" }).getByText("Saved changes")).toBeVisible();
  } finally { await close(); }
});

test("late patch reads cannot render into a different ticket", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const f = await fixture(page, baseUrl);
    const seeded = await page.request.post(f.recordsApi, {
      data: { patch: plain, summary: "Delayed record", commentMarkdown: "Delayed report" }, headers: { "Idempotency-Key": "slow-read-fixture" },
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
    await page.locator("[data-comment-record]").click();
    await requestStarted;
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).not.toBeVisible();
    await page.locator('.ticket-card[data-ticket-id="' + f.other.id + '"] .ticket-link').click();
    await expect(page.locator("#editor-header-title")).toHaveText("Other ticket");
    release();
    await expect(page.locator("#ticket-implementation-records")).toBeHidden();
    await page.getByRole("tab", { name: "Implementation records" }).click();
    await expect(page.getByRole("tabpanel", { name: "Implementation records" })).toContainText("No implementation records yet.");
    await expect(page.getByLabel("Patch preview")).toHaveCount(0);
    await expect(page.getByText("Delayed record", { exact: true })).toHaveCount(0);
  } finally { await close(); }
});
