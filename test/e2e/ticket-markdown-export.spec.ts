import { readFile } from "node:fs/promises";
import { crc32 } from "node:zlib";
import { marked } from "marked";
import { expect, test, type Page } from "@playwright/test";
import { createBoard, createTag, createTicket, startTestApp } from "./helpers.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUa8AAAAASUVORK5CYII=", "base64");
const saveItem = (page: Page) => page.getByRole("menuitem", { name: "Save as Markdown", exact: true });

async function uploadImage(page: Page, baseUrl: string, data = PNG) {
  const response = await page.request.post(baseUrl + "/api/attachments", {
    headers: { "Content-Type": "image/png" }, data,
  });
  expect(response.status()).toBe(201);
  return response.json();
}

function storedZipContents(zip: Buffer) {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  const directory = zip.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  let cursor = directory;
  for (let index = 0; index < count; index++) {
    expect(zip.readUInt32LE(cursor)).toBe(0x02014b50);
    expect(zip.readUInt16LE(cursor + 10)).toBe(0);
    expect(zip.readUInt16LE(cursor + 8) & 0x0800).toBeTruthy();
    const crc = zip.readUInt32LE(cursor + 16);
    const length = zip.readUInt32LE(cursor + 24);
    const nameLength = zip.readUInt16LE(cursor + 28);
    const name = zip.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    const local = zip.readUInt32LE(cursor + 42);
    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    expect(zip.readUInt32LE(local + 14)).toBe(crc);
    expect(zip.toString("utf8", local + 30, local + 30 + nameLength)).toBe(name);
    const start = local + 30 + nameLength + zip.readUInt16LE(local + 28);
    const bytes = zip.subarray(start, start + length);
    expect(crc32(bytes)).toBe(crc);
    files.set(name, bytes);
    cursor += 46 + nameLength + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32);
  }
  expect(cursor).toBe(end);
  expect(files.size).toBe(count);
  return files;
}

test("List downloads the current single ticket as UTF-8 Markdown for handoff", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "引き継ぎ: 開発", laneNames: ["Ready"] });
    const groupResponse = await page.request.post(baseUrl + "/api/boards/" + board.id + "/groups", { data: { name: "検索機能" } });
    expect(groupResponse.status()).toBe(201);
    const group = await groupResponse.json();
    const tag = await createTag(page.request, baseUrl, board.id, { name: "確認" });
    const parent = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, groupId: group.id, title: "Parent ticket" });
    const blocker = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Blocker ticket" });
    const title = "検索 / UI? 改善";
    const description = "Compose **with Markdown**.\n\n![external](https://example.invalid/icon.png)";
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, groupId: group.id, tagIds: [tag.id], parentTicketId: parent.id, blockerIds: [blocker.id],
      title, bodyMarkdown: description, priority: 3,
    });
    const ticketApi = baseUrl + "/api/tickets/" + ticket.id;
    const task = await page.request.post(ticketApi + "/tasks", { data: { done: true, bodyMarkdown: "**実装**\n\n- nested" } });
    expect(task.status()).toBe(201);
    const comment = await page.request.post(ticketApi + "/comments", { data: { updater: "担当者", bodyMarkdown: "Confirm \x60version\x60." } });
    expect(comment.status()).toBe(201);
    await page.goto(baseUrl + "/boards/" + board.id + "/list");
    const row = (id: number) => page.locator('[data-list-row-ticket-id="' + id + '"]');
    await row(ticket.id).getByRole("checkbox").check();
    await row(parent.id).getByRole("checkbox").check();
    await row(ticket.id).locator(".list-ticket-link").click({ button: "right" });
    await expect(saveItem(page)).toHaveCount(0);
    const multiple = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Save 2 tickets as ZIP" }).click();
    const archive = await multiple;
    expect(archive.suggestedFilename()).toMatch(/\.zip$/);
    const files = storedZipContents(await readFile(await archive.path()));
    expect([...files.keys()].sort()).toEqual([
      "ticket-" + parent.id + "-Parent-ticket.md", "ticket-" + ticket.id + "-検索-UI-改善.md",
    ]);
    await row(parent.id).getByRole("checkbox").uncheck();
    await row(ticket.id).locator(".list-ticket-link").press("Shift+F10");
    const downloadEvent = page.waitForEvent("download");
    await saveItem(page).click();
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toBe("ticket-" + ticket.id + "-検索-UI-改善.md");
    const output = await readFile(await download.path(), "utf8");
    for (const snippet of [
      "source: \"kanbalone\"", 'title: "' + title + '"', "ticket_id: " + ticket.id, 'board: "引き継ぎ: 開発"',
      'group: "検索機能"', 'priority: "high"', 'lane: "Ready"', 'tags: ["確認"]', description,
      "- [x] Task 1\n\n  **実装**\n\n  - nested", "### 担当者", "Confirm \x60version\x60.",
      "- Parent " + parent.shortRef + " · Parent ticket", "- Depends on " + blocker.shortRef + " · Blocker ticket",
    ]) expect(output).toContain(snippet);
    await expect(page.locator("#toast")).toContainText("Download started");
    await expect(page.locator("#editor-dialog")).toBeHidden();
    await expect(row(ticket.id).getByRole("checkbox")).toBeChecked();
  } finally {
    await close();
  }
});

test("Kanban downloads a ZIP with one copy of a ticket image and relative references", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Handoff", laneNames: ["Ready"] });
    const attachment = await uploadImage(page, baseUrl);
    const sample = "![example](" + attachment.url + ")";
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "画像の確認",
      bodyMarkdown: [
        "![body](" + attachment.url.replace(/^\//, "&#47;") + ")",
        "[download][photo]\n\n[photo]: " + baseUrl + attachment.url,
        "\x60" + sample + "\x60",
        "\x60\x60\x60md\n" + sample + "\n\x60\x60\x60",
      ].join("\n\n"),
    });
    const ticketApi = baseUrl + "/api/tickets/" + ticket.id;
    expect((await page.request.post(ticketApi + "/tasks", {
      data: { bodyMarkdown: "![task](" + attachment.url + ")" },
    })).status()).toBe(201);
    expect((await page.request.post(ticketApi + "/comments", {
      data: { bodyMarkdown: '<img src="' + attachment.url + '" alt="comment">' },
    })).status()).toBe(201);
    await page.goto(baseUrl + "/boards/" + board.id);
    const title = page.locator('.ticket-card[data-ticket-id="' + ticket.id + '"] .ticket-link');
    let attachmentReads = 0;
    await page.route("**/api/attachments/" + attachment.id, route => {
      attachmentReads++;
      return route.continue();
    });
    await title.click({ button: "right" });
    const downloadEvent = page.waitForEvent("download");
    await saveItem(page).click();
    const download = await downloadEvent;
    const basename = "ticket-" + ticket.id + "-画像の確認";
    expect(download.suggestedFilename()).toBe(basename + ".zip");
    const files = storedZipContents(await readFile(await download.path()));
    const relative = "images/" + attachment.id + ".png";
    expect([...files.keys()]).toEqual([basename + ".md", relative]);
    expect(files.get(relative)).toEqual(PNG);
    expect(attachmentReads).toBe(1);
    const output = files.get(basename + ".md")!.toString("utf8");
    for (const snippet of [
      "![body](" + relative + ")", "![task](" + relative + ")", "]: " + relative,
      '<img src="' + relative + '" alt="comment">', "\x60" + sample + "\x60", "\x60\x60\x60md\n" + sample + "\n\x60\x60\x60",
    ]) expect(output).toContain(snippet);
    expect(await marked.parse(output)).toContain('<a href="' + relative + '">download</a>');
  } finally {
    await close();
  }
});

test("Exported Markdown keeps reference labels and fences local to their original section", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Handoff", laneNames: ["Ready"] });
    const first = await uploadImage(page, baseUrl);
    const second = await uploadImage(page, baseUrl, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACAQMAAABIeJ9nAAAAA1BMVEUA//8ZXC8lAAAADElEQVQI12NgYGAAAAAEAAEnNCcKAAAAAElFTkSuQmCC", "base64"));
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "References",
      bodyMarkdown: "![before][photo]\n\n[photo]: " + first.url +
        "\n\nSee [run `pnpm test`][docs], [`build`][] or [`build`].\n\n[docs]: https://example.test/commands" +
        "\n[`build`]: https://example.test/build\n\n~~~\nsample",
    });
    const api = baseUrl + "/api/tickets/" + ticket.id;
    expect((await page.request.post(api + "/tasks", { data: { bodyMarkdown: "Check rendering" } })).ok()).toBe(true);
    expect((await page.request.post(api + "/comments", {
      data: { bodyMarkdown: "![after][Photo]\n\n[photo]: " + second.url + "\n\n<" + baseUrl + second.url + ">" },
    })).ok()).toBe(true);
    await page.goto(baseUrl + "/boards/" + board.id + "/list");
    await page.locator(".list-ticket-link").click({ button: "right" });
    const download = page.waitForEvent("download");
    await saveItem(page).click();
    const files = storedZipContents(await readFile(await (await download).path()));
    const html = await marked.parse([...files.values()][0].toString("utf8"));
    expect(html).toContain('<img src="images/' + first.id + '.png" alt="before"');
    expect(html).toContain('<img src="images/' + second.id + '.png" alt="after"');
    expect(html).toContain('<a href="images/' + second.id + '.png">');
    expect(html).toContain("<h2>Tasks</h2>");
    expect(html).toContain('<a href="https://example.test/commands">run <code>pnpm test</code></a>');
    expect(html.split('<a href="https://example.test/build"><code>build</code></a>')).toHaveLength(3);
  } finally {
    await close();
  }
});

test("List shares images across selected files and never downloads a partial batch", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Handoff", laneNames: ["Ready"] });
    const { url, id } = await uploadImage(page, baseUrl);
    const data = { title: "Same title", laneId: lanes[0].id, bodyMarkdown: "![shared](" + url + ")" };
    const first = await createTicket(page.request, baseUrl, board.id, data);
    const last = await createTicket(page.request, baseUrl, board.id, data);
    await page.goto(baseUrl + "/boards/" + board.id + "/list");
    await page.locator("#list-select-all").check();
    const save = async () => {
      await page.locator('[data-list-row-ticket-id="' + first.id + '"] .list-ticket-link').press("Shift+F10");
      await page.getByRole("menuitem", { name: "Save 2 tickets as ZIP" }).click();
    };
    let downloads = 0;
    page.on("download", () => { downloads++; });
    const download = page.waitForEvent("download");
    await save();
    const files = storedZipContents(await readFile(await (await download).path()));
    const path = "images/" + id + ".png";
    expect(files.size).toBe(3);
    expect(files.get(path)).toEqual(PNG);
    for (const item of [first, last]) {
      expect(files.get("ticket-" + item.id + "-Same-title.md")?.toString()).toContain("![shared](" + path + ")");
    }
    await page.route("**/api/tickets/" + last.id + "/tasks", route =>
      route.fulfill({ status: 500, json: { error: "Task lookup failed" } }));
    await save();
    await expect(page.locator("#toast")).toContainText("Task lookup failed");
    await expect(page.locator("[data-list-ticket-id]:checked")).toHaveCount(2);
    expect(downloads).toBe(1);
  } finally {
    await close();
  }
});

test("Group downloads only the checked tickets in one ZIP and keeps the selection", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Handoff", laneNames: ["Ready"] });
    const response = await page.request.post(baseUrl + "/api/boards/" + board.id + "/groups", { data: { name: "Release" } });
    const group = await response.json();
    const selected = [];
    for (const title of ["First", "Second", "Other"]) {
      const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, groupId: group.id, title });
      if (title !== "Other") selected.push(ticket);
    }
    await page.goto(baseUrl + "/boards/" + board.id + "/group");
    const check = (id: number) => page.locator('[data-list-ticket-id="' + id + '"]');
    for (const ticket of selected) await check(ticket.id).check();
    await page.locator('[data-group-ticket="' + selected[0].id + '"]').click({ button: "right" });
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Save 2 tickets as ZIP" }).click();
    const files = storedZipContents(await readFile(await (await download).path()));
    expect([...files.keys()].sort()).toEqual(selected.map(ticket => `ticket-${ticket.id}-${ticket.title}.md`).sort());
    for (const ticket of selected) await expect(check(ticket.id)).toBeChecked();
  } finally { await close(); }
});

test("Group reports unavailable images without downloading an incomplete ticket", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Handoff", laneNames: ["Ready"] });
    const { url, id } = await uploadImage(page, baseUrl);
    const ticket = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Missing image", bodyMarkdown: "![image](" + url + ")",
    });
    await page.goto(baseUrl + "/boards/" + board.id + "/group");
    await page.locator('[data-select-group="ungrouped"]').click();
    const title = page.locator('[data-group-ticket="' + ticket.id + '"]');
    let downloaded = false;
    page.on("download", () => { downloaded = true; });
    await page.route("**/api/attachments/" + id, route => route.fulfill({ status: 404 }));
    await title.press("Shift+F10");
    await saveItem(page).click();
    await expect(page.locator("#toast")).toContainText("Could not save a ticket image");
    await expect(title).toBeFocused();
    expect(downloaded).toBe(false);
  } finally {
    await close();
  }
});
