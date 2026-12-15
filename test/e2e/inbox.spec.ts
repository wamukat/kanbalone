import { expect, test, type Page } from "@playwright/test";
import { createBoard, createTag, createTicket, startTestApp } from "./helpers.js";

const row = (id: number) => `[data-inbox-select="${id}"]`;
const task = (name: string) => `[data-inbox-task="${name}"]`;
const preset = "[data-inbox-preset]";
const mode = (name: string) => `[data-inbox-mode="${name}"]`;
const field = (name: string) => `[data-inbox-field="${name}"]`;

async function seed(page: Page, base: string, developmentQuestion?: string) {
  const r = page.request;
  const rules = [];
  const items = [];
  for (const name of ["Development", "Operations", "Docs"]) {
    const { board, lanes } = await createBoard(r, base, { name, laneNames: ["Review", "Doing"] });
    const boardId = board.id;
    const tag = await createTag(r, base, boardId, { name: "Decision" });
    const tagIds = name === "Development" ? [] : [tag.id];
    const laneId = name === "Operations" ? lanes[1].id : lanes[0].id;
    const ticket = await createTicket(r, base, boardId, { laneId, title: name + " request", tagIds });
    const url = `${base}/api/tickets/${ticket.id}`;
    const settings = `${base}/api/boards/${boardId}/inbox-actions`;
    const question = (name === "Development" && developmentQuestion) || `Ready for review.\nProceed with ${name}?`;
    expect((await r.post(url + "/comments", { data: { bodyMarkdown: question } })).ok()).toBeTruthy();
    const byLane = name !== "Docs";
    rules.push({
      boardId, mode: tagIds.length ? "tags" : "all", tagIds,
      laneMode: byLane ? "selected" : "all", laneIds: byLane ? [laneId] : [],
    });
    if (name !== "Development") {
      const action = {
        id: "respond", name: "Reply to " + name, commentMarkdown: "Reviewed",
        requiresSupplement: name === "Operations", removeTagIds: tagIds, laneId: name === "Docs" ? lanes[1].id : null,
      };
      const saved = await r.put(settings, { data: { expectedVersion: 0, actions: [action] } });
      expect(saved.ok(), await saved.text()).toBeTruthy();
    }
    items.push({
      id: ticket.id, boardId, lanes, tag, question, url,
      read: async () => (await r.get(url)).json(),
      comments: async () => (await (await r.get(url + "/comments")).json()).comments.map(
        (c: { bodyMarkdown: string }) => c.bodyMarkdown,
      ),
      settings: async () => (await r.get(settings)).json(),
    });
  }
  const view = await r.post(base + "/api/custom-views", { data: {
    name: "Decisions", scope: "all", boardIds: [], rules, completion: "open",
    presentation: "inbox", sort: "latest_comment_asc", showBody: false, showLatestComment: false,
  } });
  expect(view.status(), await view.text()).toBe(201);
  await page.goto(base + "/inbox/" + (await view.json()).id);
  await expect(page.locator("[data-inbox-select]")).toHaveCount(3);
  return items;
}

test("board presets persist separately, hold retains drafts and history corrects just one answer", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const [dev, ops, docs] = await seed(page, baseUrl);
    await expect(page.locator(".inbox-reading")).toContainText("Proceed with Development?");
    await page.locator(task("actions")).last().click();
    const editor = (name: string) => page.locator(`[data-inbox-editor="${name}"]`);
    await editor("add").click();
    await page.locator(field("name")).fill("Approve");
    await page.locator(field("commentMarkdown")).fill("OK");
    await page.locator(field("laneId")).selectOption(String(dev.lanes[1].id));
    const board = page.locator("#inbox-action-board");
    await board.selectOption(String(ops.boardId));
    await expect(page.locator(field("name")).first()).toHaveValue("Reply to Operations");
    await board.selectOption(String(dev.boardId));
    await expect(page.locator(field("name"))).toHaveValue("Approve");
    await editor("save").click();
    await expect.poll(dev.settings).toMatchObject({ actions: [{ name: "Approve" }] });
    expect(await dev.comments()).toEqual([dev.question]);
    await page.reload();
    await expect(page.locator(preset)).toContainText("OK");
    await expect(page.locator(preset)).toContainText("Reply now");
    await page.locator(preset).click();
    await expect(page.locator(row(dev.id))).toHaveCount(0);
    expect((await dev.read()).laneId).toBe(dev.lanes[1].id);
    expect(await dev.comments()).toContain("OK");

    await expect(page.locator(preset)).toContainText("Reply to Operations");
    await expect(page.locator(preset)).toContainText("Add supplement…");
    await page.locator(preset).click();
    await expect(page.locator(task("submit-supplement"))).toBeDisabled();
    await page.locator("#inbox-supplement").fill("Keep 30 days");
    await page.locator(task("close-supplement")).click();
    await page.locator(task("hold")).click();
    await expect(page.locator(row(ops.id))).toHaveCount(0);
    expect(await ops.comments()).toEqual([ops.question]);
    await page.reload();
    await expect(page.locator(preset)).toContainText("Reply to Docs");
    await page.locator(preset).click();
    await expect(page.locator("[data-inbox-count=target]")).toHaveText("0");
    await expect(page.locator("[data-inbox-count=held]")).toHaveText("1");
    expect(await docs.read()).toMatchObject({ laneId: docs.lanes[1].id, tags: [] });
    expect(await docs.comments()).toContain("Reviewed");
    await page.locator(mode("held")).click();
    await page.locator(task("restore")).click();
    await page.locator(mode("target")).click();
    await page.locator(row(ops.id)).click();
    await page.locator(preset).click();
    await expect(page.locator("#inbox-supplement")).toHaveValue("Keep 30 days");
    await page.locator(task("submit-supplement")).click();
    await expect(page.locator("[data-inbox-count=target]")).toHaveText("0");
    expect((await ops.read()).tags).toEqual([]);
    expect(await ops.comments()).toContainEqual(expect.stringMatching(/Reviewed\s+Keep 30 days/));

    await page.locator(mode("history")).click();
    await page.locator(row(docs.id)).click();
    await expect(page.locator(task("undo"))).toContainText("#" + docs.id);
    await page.locator(task("undo")).click();
    await expect.poll(docs.comments).toEqual([docs.question]);
    const returnToDocs = page.locator(task("return-undone"));
    await expect(returnToDocs).toHaveText(`Return to #${docs.id}`);
    await expect(returnToDocs).toBeFocused();
    const nextUndo = page.locator(task("undo"));
    await page.route("**/undo", route => route.fulfill({ status: 409, json: { message: "Changed" } }), { times: 1 });
    await nextUndo.click();
    await expect(page.locator(".inbox-error")).toContainText("cannot be undone");
    await expect(nextUndo).toBeFocused();
    await returnToDocs.click();
    await expect(page.locator(mode("target"))).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(row(docs.id))).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(row(docs.id))).toBeFocused();
    await page.reload();
    await page.locator(mode("target")).click();
    await expect(page.locator(row(docs.id))).toBeVisible();
    expect(await docs.read()).toMatchObject({ laneId: docs.lanes[0].id, tags: [{ id: docs.tag.id }] });
    expect(await dev.comments()).toHaveLength(2);
    expect(await ops.comments()).toHaveLength(2);
  } finally {
    await close();
  }
});

test("the undo follow-up rechecks updated inbox filters and keeps the correct detail link", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.route(baseUrl + "/api/custom-views/events", route => route.abort());
    const [, , docs] = await seed(page, baseUrl);
    await page.locator(mode("history")).click();
    await expect(page.locator(".inbox-finished")).toContainText("Answers sent from this inbox appear here.");
    await page.locator(mode("target")).click();
    await page.locator(row(docs.id)).click();
    await page.locator(preset).click();
    await expect(page.locator(row(docs.id))).toHaveCount(0);
    await page.locator(mode("history")).click();
    await page.locator(task("undo")).click();
    const returnToDocs = page.locator(task("return-undone"));
    await expect(returnToDocs).toBeEnabled();
    const viewId = page.url().split("/").at(-1);
    const viewApi = `${baseUrl}/api/custom-views/${viewId}`;
    const { id, version, ...definition } = await (await page.request.get(viewApi)).json();
    const saved = await page.request.put(viewApi, { data: {
      ...definition, expectedVersion: version,
      rules: definition.rules.filter((rule: { boardId: number }) => rule.boardId !== docs.boardId),
    } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    await returnToDocs.click();
    await expect(page.locator(".inbox-notice")).toContainText("This ticket is outside the inbox results.");
    await expect(page.locator(mode("history"))).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".inbox-finished")).toContainText("Answers sent from this inbox appear here.");
    await expect(page.locator(".inbox-notice a")).toHaveAttribute("href", `/tickets/${docs.id}`);
    expect(await docs.comments()).toEqual([docs.question]);
    await page.locator(".inbox-notice a").click();
    await expect(page).toHaveURL(`${baseUrl}/tickets/${docs.id}`);
  } finally {
    await close();
  }
});

test("opening the ordinary ticket preserves the selected request and its unsent note", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const [, ops] = await seed(page, baseUrl);
    const inboxUrl = page.url();
    await page.locator(row(ops.id)).click();
    await page.locator(preset).click();
    await page.locator("#inbox-supplement").fill("Confirm the retention period");
    await page.locator(".inbox-reading [data-view-ticket]").click();
    await expect(page).toHaveURL(baseUrl + "/tickets/" + ops.id);
    await expect(page.locator("#editor-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(inboxUrl);
    await expect(page.locator(row(ops.id))).toBeFocused();
    await expect(page.locator("#inbox-supplement")).toHaveValue("Confirm the retention period");
    expect(await ops.comments()).toEqual([ops.question]);
  } finally {
    await close();
  }
});

test("manual reply survives a failed submission and stays marked while matching", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const [dev] = await seed(page, baseUrl);
    await page.locator('[data-view-action="edit"]').click();
    await page.locator('#custom-view-form select[name="sort"]').selectOption("priority_desc");
    await page.locator('#custom-view-form button[type="submit"]').click();
    await expect(page.locator(".inbox-queue-header")).toContainText("Highest priority first");
    await page.locator(row(dev.id)).click();
    const comment = page.locator("#inbox-manual-comment");
    await comment.fill("One more test please");
    await page.route(dev.url + "/inbox-actions", route => route.fulfill({
      status: 400, json: { error: "Invalid action" },
    }), { times: 1 });
    await page.locator(task("manual-submit")).click();
    await expect(page.locator(".inbox-error").first()).toBeVisible();
    await expect(comment).toHaveValue("One more test please");
    expect(await dev.comments()).toEqual([dev.question]);
    await page.locator(task("manual-submit")).click();
    await expect(page.locator(row(dev.id))).toContainText("Answered");
    await page.reload();
    await expect(page.locator(row(dev.id))).toContainText("Answered");
    expect(await dev.comments()).toHaveLength(2);
    expect((await dev.read()).laneId).toBe(dev.lanes[0].id);
  } finally {
    await close();
  }
});

test("reply and hold stay visible while reading and use the selected ticket", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const question = "A long decision request.\n".repeat(100) + "End of request.";
    const [dev, ops] = await seed(page, baseUrl, question);
    const reading = page.locator(".inbox-reading-scroll");
    const reply = page.locator(task("jump-to-reply"));
    const hold = page.locator(task("hold"));
    const comment = page.locator("#inbox-manual-comment");
    await expect(reading).toContainText("End of request.");
    await expect(comment).toBeVisible();
    await expect(comment).not.toBeInViewport();
    await reading.evaluate(element => { element.scrollTop = 320; });
    await expect(reply).toBeInViewport({ ratio: 1 });
    await expect(hold).toBeInViewport({ ratio: 1 });
    await reply.click();
    await expect(comment).toBeFocused();
    await expect(comment).toBeInViewport({ ratio: 1 });
    await comment.fill("Keep this draft");
    await hold.click();
    await expect(page.locator(row(ops.id))).toBeFocused();
    await expect.poll(dev.comments).toEqual([question]);
    await reply.click();
    await expect(page.locator("#inbox-actions-heading")).toBeFocused();
    await expect(page.locator(preset)).toContainText("Reviewed");
    await page.locator(mode("held")).click();
    await reply.click();
    await expect(comment).toHaveValue("Keep this draft");
    await page.locator(task("manual-submit")).click();
    await expect.poll(dev.comments).toEqual(["Keep this draft", question]);
    await page.reload();
    await expect.poll(dev.comments).toEqual(["Keep this draft", question]);
    expect(await ops.comments()).toEqual([ops.question]);
  } finally {
    await close();
  }
});

test("Inbox renders the full latest Markdown safely, with a readable original and fallback", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const response = await page.request.post(baseUrl + "/api/attachments", {
      headers: { "Content-Type": "image/png" },
      data: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUa8AAAAASUVORK5CYII=", "base64"),
    });
    expect(response.status()).toBe(201);
    const attachment = (await response.json()).url;
    const remoteImage = "https://images.example.invalid/review.png";
    const imageRequests: string[] = [];
    await page.route(remoteImage, route => {
      imageRequests.push(route.request().url());
      return route.abort();
    });
    const source = "## Decision needed\n\n- Review **scope**\n- [Read the notes](https://example.com/notes)\n- `pnpm test`\n"
      + `\n[Unsafe link](javascript:alert%281%29)\n\n![Remote sample](${remoteImage})\n\n![Local attachment](${attachment})\n\n`
      + "More details.\n".repeat(90) + "\nEnd of request.";
    const request = page.locator(".inbox-request");
    const draft = page.locator("#inbox-manual-comment");
    let releaseFirst!: () => void;
    const firstPending = new Promise<void>(resolve => { releaseFirst = resolve; });
    await page.route(baseUrl + "/api/markdown/preview", async route => {
      await firstPending;
      await route.fulfill({ status: 503, json: { error: "Preview unavailable" } });
    }, { times: 1 });
    const firstPreview = page.waitForRequest(baseUrl + "/api/markdown/preview");
    const [dev, ops] = await seed(page, baseUrl, source);
    try {
      await firstPreview;
      await expect(request).toContainText("End of request.");
      await page.locator(task("jump-to-reply")).click();
      await draft.fill("Draft while the comment loads");
      await expect(draft).toBeInViewport({ ratio: 1 });
    } finally {
      releaseFirst();
    }
    await expect(request.getByRole("status")).toHaveText("Markdown unavailable; showing plain text.");
    await expect(request).toContainText("End of request.");
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route(baseUrl + "/api/markdown/preview", async route => {
      await pending;
      await route.continue();
    }, { times: 1 });
    await request.getByRole("button", { name: "Retry" }).click();
    try {
      await page.locator(task("jump-to-reply")).click();
      await expect(draft).toHaveValue("Draft while the comment loads");
      await draft.evaluate(element => (element as HTMLTextAreaElement).setSelectionRange(4, 10));
      await expect(draft).toBeInViewport({ ratio: 1 });
    } finally {
      release();
    }
    const markdown = request.locator(".inbox-comment-markdown");
    await expect(markdown.getByRole("heading")).toHaveText("Decision needed");
    await expect(markdown.getByRole("listitem")).toHaveCount(3);
    await expect(markdown.getByRole("link", { name: "Read the notes" })).toHaveAttribute("href", "https://example.com/notes");
    await expect(markdown.locator("code")).toHaveText("pnpm test");
    await expect(markdown.getByRole("link", { name: "Unsafe link" })).toHaveCount(0);
    await expect(markdown).toContainText("End of request.");
    await expect(markdown).toContainText("Remote sample");
    await expect(markdown.getByRole("img")).toHaveCount(1);
    await expect.poll(() => markdown.getByRole("img", { name: "Local attachment" }).evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(1);
    expect(imageRequests).toEqual([]);
    await expect(draft).toBeFocused();
    await expect(draft).toBeInViewport({ ratio: 1 });
    await expect(draft).toHaveValue("Draft while the comment loads");
    await expect(draft).toHaveJSProperty("selectionStart", 4);
    await expect(draft).toHaveJSProperty("selectionEnd", 10);
    const original = request.locator("#inbox-original-comment");
    await original.press("Enter");
    await expect(request.locator("details[open] .inbox-original")).toBeVisible();
    await expect(request.locator("details[open] .inbox-original")).toContainText("## Decision needed");
    await page.locator(row(ops.id)).click();
    await expect(markdown).toContainText("Proceed with Operations?");
    expect(await dev.comments()).toEqual([source]);
  } finally {
    await close();
  }
});

for (const labels of [{ locale: "en", settings: "Inbox settings" }, { locale: "ja", settings: "インボックス設定" }]) {
  test(`${labels.locale}: opening and cancelling Inbox settings preserves the reply draft`, async ({ page }) => {
    await page.addInitScript(locale => localStorage.setItem("kanbalone:language", locale), labels.locale);
    const { baseUrl, close } = await startTestApp(page);
    try {
      const [dev] = await seed(page, baseUrl);
      const viewUrl = page.url();
      const draft = page.locator("#inbox-manual-comment");
      await draft.fill("Keep this Inbox draft");
      const settings = page.getByRole("button", { name: labels.settings, exact: true });
      await settings.press("Enter");
      await expect(page.locator('#custom-view-form select[name="sort"]')).toBeVisible();
      await expect(page).toHaveURL(viewUrl);
      await page.locator('[data-view-action="cancel"]').press("Enter");
      await expect(settings).toBeFocused();
      await expect(page).toHaveURL(viewUrl);
      await expect(draft).toHaveValue("Keep this Inbox draft");
      expect(await dev.comments()).toEqual([dev.question]);
    } finally {
      await close();
    }
  });
}

test("editing and removing a preset leaves the ticket untouched, manual changes need no comment", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const [, ops, docs] = await seed(page, baseUrl);
    await page.locator(row(docs.id)).click();
    await page.locator(task("actions")).last().click();
    await expect(page.locator(field("name"))).toHaveValue("Reply to Docs");
    await page.locator(field("commentMarkdown")).fill("Ready to publish");
    await expect(page.locator("[data-inbox-preview]")).toContainText("Ready to publish");
    const save = page.locator("[data-inbox-editor=save]");
    await save.click();
    await expect.poll(docs.settings).toMatchObject({ actions: [{ commentMarkdown: "Ready to publish" }] });
    await page.locator("[data-inbox-editor=delete]").click();
    await save.click();
    await expect.poll(docs.settings).toMatchObject({ actions: [] });
    await page.locator("[data-inbox-editor=cancel]").click();
    expect((await ops.settings()).actions).toHaveLength(1);
    expect(await docs.read()).toMatchObject({ laneId: docs.lanes[0].id, tags: [{ id: docs.tag.id }] });
    await page.locator(row(docs.id)).click();
    await page.locator("#inbox-manual-lane").selectOption(String(docs.lanes[1].id));
    await page.locator("[data-inbox-manual-tag]").check();
    await page.locator(task("manual-submit")).click();
    await expect(page.locator(row(docs.id))).toHaveCount(0);
    expect(await docs.read()).toMatchObject({ laneId: docs.lanes[1].id, tags: [] });
    expect(await docs.comments()).toEqual([docs.question]);
  } finally {
    await close();
  }
});

test("recovering an unknown submission result after reload reuses the committed request", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const [, , docs] = await seed(page, baseUrl);
    await page.locator(row(docs.id)).click();
    const endpoint = docs.url + "/inbox-actions";
    let sent;
    await page.route(endpoint, async route => {
      sent = route.request().postDataJSON();
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    }, { times: 1 });
    await page.locator(preset).click();
    await expect(page.locator(task("retry"))).toBeVisible();
    expect(await docs.comments()).toHaveLength(2);
    await page.reload();
    const replay = page.waitForRequest(endpoint);
    await page.locator(task("retry")).click();
    expect((await replay).postDataJSON()).toEqual(sent);
    await expect(page.locator("[data-inbox-count=history]")).toHaveText("1");
    await expect(page.locator(row(docs.id))).toHaveCount(0);
    expect(await docs.comments()).toHaveLength(2);
    await page.locator(task("undo")).click();
    await expect.poll(docs.comments).toEqual([docs.question]);
    await expect(page.locator(row(docs.id))).toBeVisible();
  } finally {
    await close();
  }
});

test("live changes require reviewing the new request and preset before submitting existing drafts", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const [dev, ops] = await seed(page, baseUrl);
    const comment = page.locator("#inbox-manual-comment");
    await expect(comment).toBeVisible();
    await comment.focus();
    await expect(comment).toBeFocused();
    const update = await page.request.post(dev.url + "/comments", { data: { bodyMarkdown: "Scope changed" } });
    expect(update.ok()).toBeTruthy();
    await expect(page.locator(task("review-manual"))).toBeVisible();
    await expect(page.locator(task("manual-submit"))).toBeDisabled();
    await expect(comment).toBeFocused();
    await comment.fill("Proceed");
    await expect(page.locator(task("manual-submit"))).toBeDisabled();
    await page.locator(task("review-manual")).click();
    await expect(page.locator(task("manual-submit"))).toBeEnabled();
    expect(await dev.comments()).toHaveLength(2);

    await page.locator(row(ops.id)).click();
    await page.locator(preset).click();
    await page.locator("#inbox-supplement").fill("30 days");
    const { actions, version } = await ops.settings();
    const changed = await page.request.put(baseUrl + "/api/boards/" + ops.boardId + "/inbox-actions", {
      data: { expectedVersion: version, actions: [{ ...actions[0], commentMarkdown: "New policy" }] },
    });
    expect(changed.ok()).toBeTruthy();
    await expect(page.locator(task("review-supplement"))).toBeVisible();
    await expect(page.locator(task("submit-supplement"))).toBeDisabled();
    await expect(page.locator("#inbox-supplement")).toHaveValue("30 days");
    await page.locator(task("review-supplement")).click();
    await page.locator(task("submit-supplement")).click();
    await expect.poll(ops.comments).toContain("New policy\n\n30 days");
  } finally {
    await close();
  }
});

test("a disappearing request never transfers keyboard focus to another ticket's action", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const [dev, ops] = await seed(page, baseUrl);
    await page.locator("#inbox-manual-comment").fill("On this ticket only");
    await page.locator(task("hold")).focus();
    const moved = await page.request.patch(dev.url, { data: { laneId: dev.lanes[1].id } });
    expect(moved.ok()).toBeTruthy();
    await expect(page.locator(row(ops.id))).toBeFocused();
    await expect(page.locator(".inbox-notice")).toContainText("draft was kept");
    await page.request.patch(dev.url, { data: { laneId: dev.lanes[0].id } });
    await page.locator(row(dev.id)).click();
    await expect(page.locator("#inbox-manual-comment")).toHaveValue("On this ticket only");
    await expect(page.locator(task("manual-submit"))).toBeDisabled();
  } finally {
    await close();
  }
});

test("a hold and restore propagate to another tab with an empty list", async ({ page, context }) => {
  const { baseUrl, close } = await startTestApp(page);
  const other = await context.newPage();
  try {
    const [dev] = await seed(page, baseUrl);
    await other.goto(page.url());
    await other.locator(mode("held")).click();
    await expect(other.locator("[data-inbox-count=held]")).toHaveText("0");
    await page.locator(task("hold")).click();
    await expect(other.locator(row(dev.id))).toBeVisible();
    await other.locator(task("restore")).click();
    await expect(page.locator(row(dev.id))).toBeVisible();
  } finally {
    await other.close();
    await close();
  }
});

test("held items across pages and a live comment preserve the selected request", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Desk", laneNames: ["Review"] });
    const boardId = board.id;
    const tickets = [];
    for (let i = 0; i < 52; i++) {
      tickets.push(await createTicket(page.request, baseUrl, boardId, { title: "Request " + i, laneId: lanes[0].id }));
    }
    const view = await page.request.post(baseUrl + "/api/custom-views", { data: {
      name: "Decisions", scope: "all", boardIds: [], rules: [{ boardId, mode: "all", tagIds: [] }],
      completion: "open", presentation: "inbox", sort: "latest_comment_asc", showBody: false, showLatestComment: false,
    } });
    await page.goto(baseUrl + "/inbox/" + (await view.json()).id);
    await expect(page.locator("[data-inbox-select]")).toHaveCount(50);
    await page.locator(task("hold")).click();
    await expect(page.locator("[data-inbox-count=held]")).toHaveText("1");
    await page.locator("[data-view-action=next]").click();
    await expect(page.locator("[data-inbox-select]")).toHaveCount(2);
    await page.locator(row(tickets[51].id)).click();
    await page.locator(mode("held")).click();
    await expect(page.locator(row(tickets[0].id))).toBeVisible();
    await page.locator(mode("target")).click();
    await expect(page.locator(row(tickets[51].id))).toHaveAttribute("aria-pressed", "true");
    const update = await page.request.post(baseUrl + "/api/tickets/" + tickets[51].id + "/comments", {
      data: { bodyMarkdown: "Check the revision" },
    });
    expect(update.status()).toBe(201);
    await expect(page.locator(".inbox-reading")).toContainText("Check the revision");
    await expect(page.locator(row(tickets[51].id))).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-inbox-count=target]")).toHaveText("51");
  } finally {
    await close();
  }
});
