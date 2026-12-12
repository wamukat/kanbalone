import { expect, test } from "@playwright/test";
import { createBoard, createTicket, startTestApp, updateTicket, showCurrentTicket } from "./helpers.js";
import type { Page } from "@playwright/test";

async function fixture(page: Page, many = false) {
  const server = await startTestApp(page);
  const { baseUrl } = server;
  const board = await createBoard(page.request, baseUrl, { name: "Candidate loading", laneNames: many ? ["Doing", "Later"] : ["Doing"] });
  const laneId = board.lanes[0].id;
  const make = (title: string, extra = {}) => createTicket(page.request, baseUrl, board.board.id, { title, laneId, ...extra });
  const archived = await make("Archived selected note");
  const blocker = await make("Required review");
  const subject = await make("Delivery review", { relatedIds: [archived.id], blockerIds: [blocker.id] });
  await updateTicket(page.request, baseUrl, archived.id, { isArchived: true });
  const child = await make("Existing child", { parentTicketId: subject.id });
  const blocked = await make("Waiting for delivery", { blockerIds: [subject.id] });
  const other = await make("Other ticket");
  if (many) for (let i = 0; i < 201; i++) await make(`Candidate filler ${i}`, { laneId: board.lanes[1].id });
  const candidate = await make("Late active candidate");
  await page.goto(`${baseUrl}/boards/${board.board.id}`);
  await expect(page.locator(`.ticket-card[data-ticket-id="${subject.id}"]`)).toBeVisible();
  await page.waitForLoadState("networkidle");
  return { ...server, board, subject, child, archived, blocker, blocked, other, candidate };
}
const candidateRequest = (url: string | URL) => /^\/api\/boards\/\d+\/relation-candidates$/.test(new URL(url).pathname);
async function openDetail(page: Page, id: number) {
  await page.locator(`.ticket-card[data-ticket-id="${id}"] .ticket-link`).click();
  await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
  await expect(page.locator("#header-edit-button")).toBeVisible();
}
async function newEditor(page: Page) {
  await page.locator(".ticket-card .ticket-link").first().focus();
  await page.keyboard.press("n");
  await expect(page.locator("#ticket-title")).toBeFocused();
}
async function showRelated(page: Page) {
  await page.locator("#ticket-relation-add-button").click();
  await page.locator('[data-relation-add-type="related"]').click();
}

test("new and detail open without collecting candidates; selected relations survive an unrelated edit", async ({ page }) => {
  const f = await fixture(page);
  try {
    const requests: string[] = [];
    page.on("request", r => {
      const url = new URL(r.url());
      if (candidateRequest(url) || (url.pathname === `/api/boards/${f.board.board.id}/tickets` && url.searchParams.get("archived") === "all")) requests.push(r.url());
    });
    await newEditor(page);
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", false);
    await openDetail(page, f.subject.id);
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view")).toContainText(f.blocked.title);
    await expect(page.locator("#ticket-view")).toContainText(f.archived.title);
    await page.locator("#header-edit-button").click();
    await expect(page.locator("#ticket-related-summary")).toContainText(f.archived.title);
    await expect(page.locator("#ticket-child-summary")).toContainText(f.child.title);
    expect(requests).toEqual([]);
    await page.locator("#ticket-title").fill("Changed title only");
    await page.locator('#editor-form button[type="submit"]').click();
    await expect(page.locator("#ticket-view")).toBeVisible();
    const saved = await (await page.request.get(`${f.baseUrl}/api/tickets/${f.subject.id}`)).json();
    expect(saved.relatedIds).toEqual([f.archived.id]);
    expect(saved.blockerIds).toEqual([f.blocker.id]);
    expect(saved.children.map((x: any) => x.id)).toEqual([f.child.id]);
    expect(saved.title).toBe("Changed title only");
  } finally { await f.close(); }
});

test("candidate search continues across edits, omits archived tickets, and reuses the collected rows", async ({ page }) => {
  const f = await fixture(page, true);
  try {
    const requests: URL[] = [];
    const statuses: number[] = [];
    const updatedTitle = "Required review updated during pagination";
    let changed = false;
    page.on("request", r => { if (candidateRequest(r.url())) requests.push(new URL(r.url())); });
    page.on("response", r => { if (candidateRequest(r.url())) statuses.push(r.status()); });
    await page.route(candidateRequest, async route => {
      if (!changed && new URL(route.request().url()).searchParams.has("cursor")) {
        changed = true;
        await updateTicket(page.request, f.baseUrl, f.candidate.id, { title: `Late active candidate · ${updatedTitle}` });
      }
      await route.continue();
    });
    await newEditor(page); await showRelated(page);
    await page.locator("#ticket-related-search").fill("Late active");
    await expect(page.locator(`[data-related-id="${f.candidate.id}"]`)).toBeVisible();
    await expect(page.locator(`[data-related-id="${f.candidate.id}"]`)).toContainText(updatedTitle);
    expect(requests.map(url => url.searchParams.has("cursor"))).toEqual([false, true]);
    expect(statuses).toEqual([200, 200]);
    await page.locator(`[data-related-id="${f.candidate.id}"]`).click();
    await page.locator("#ticket-related-search").fill(f.archived.title);
    await expect(page.locator("#ticket-related-options")).toContainText("No matching tickets");
    await page.locator("#ticket-related-search").fill("Required");
    const updatedOption = page.locator(`[data-related-id="${f.blocker.id}"]`);
    await expect(updatedOption).toHaveCount(1);
    await expect(updatedOption).toContainText(f.blocker.title);
    expect(requests).toHaveLength(2);
    await page.locator("#ticket-title").fill("Saved with collected relation");
    await page.locator('#editor-form button[type="submit"]').click();
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", false);
    const tickets = (await (await page.request.get(`${f.baseUrl}/api/boards/${f.board.board.id}/tickets?q=Saved%20with%20collected`)).json()).tickets;
    const saved = await (await page.request.get(`${f.baseUrl}/api/tickets/${tickets[0].id}`)).json();
    expect(saved.relatedIds).toEqual([f.candidate.id]);
  } finally { await f.close(); }
});

test("pending candidate request preserves current text and focus and does not block ordinary creation", async ({ page }) => {
  const f = await fixture(page);
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  try {
    await page.route(candidateRequest, async route => {
      await gate; await route.continue();
    });
    await newEditor(page); await showRelated(page);
    await page.locator("#ticket-title").fill("Do not wait for relations");
    await page.locator("#ticket-related-search").fill("Late");
    await expect(page.locator("#ticket-related-options")).toContainText(/Loading|読み込み/);
    await page.locator("#ticket-related-search").fill("Required");
    await page.locator('#editor-form button[type="submit"]').click();
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", false);
    release();
    await expect(page.locator(".ticket-card").filter({ hasText: "Do not wait for relations" })).toBeVisible();
  } finally { release(); await f.close(); }
});

test("candidate completion keeps unsaved text, current query and focus", async ({ page }) => {
  const f = await fixture(page);
  let release!: () => void; const gate = new Promise<void>(r => { release = r; });
  try {
    await page.route(candidateRequest, async route => {
      await gate; await route.continue();
    });
    await openDetail(page, f.subject.id); await page.locator("#header-edit-button").click();
    await page.locator("#ticket-title").fill("Unsaved title");
    await page.locator("#ticket-related-search").fill("Late");
    await expect(page.locator("#ticket-related-options")).toContainText(/Loading|読み込み/);
    await page.locator("#ticket-related-search").fill("Required");
    release();
    await expect(page.locator(`[data-related-id="${f.blocker.id}"]`)).toBeVisible();
    await expect(page.locator("#ticket-related-search")).toHaveValue("Required");
    await expect(page.locator("#ticket-related-search")).toBeFocused();
    await expect(page.locator("#ticket-title")).toHaveValue("Unsaved title");
    await expect(page.locator("#ticket-related-summary")).toContainText(f.archived.title);
  } finally { release(); await f.close(); }
});

test("failed candidate fetch offers retry without dropping inputs", async ({ page }) => {
  const f = await fixture(page);
  let calls = 0;
  try {
    await page.route(candidateRequest, async route => {
      calls++;
      if (calls === 1) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Injected unavailable" }) });
      return route.continue();
    });
    await newEditor(page); await showRelated(page);
    await page.locator("#ticket-title").fill("Keep draft");
    await page.locator("#ticket-related-search").fill("Late");
    await expect(page.locator("#ticket-related-options").getByRole("button", { name: /Try again|再試行/ })).toBeVisible();
    await page.locator("#ticket-related-options").getByRole("button", { name: /Try again|再試行/ }).click();
    await expect(page.locator(`[data-related-id="${f.candidate.id}"]`)).toBeVisible();
    await expect(page.locator("#ticket-title")).toHaveValue("Keep draft");
    await expect(page.locator("#ticket-related-search")).toHaveValue("Late");
    expect(calls).toBe(2);
  } finally { await f.close(); }
});

test("late candidates cannot replace another ticket's selected relation state", async ({ page }) => {
  const f = await fixture(page);
  let release!: () => void; const gate = new Promise<void>(r => { release = r; });
  try {
    await page.route(candidateRequest, async route => {
      await gate; await route.continue();
    });
    await openDetail(page, f.subject.id); await page.locator("#header-edit-button").click();
    await page.locator("#ticket-related-search").fill("Late");
    await expect(page.locator("#ticket-related-options")).toContainText(/Loading|読み込み/);
    await page.keyboard.press("Escape"); // closes the candidate list
    await page.keyboard.press("Escape"); // closes the editor
    await expect(page.locator("#header-edit-button")).toBeFocused();
    await page.keyboard.press("Escape"); // closes the detail
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", false);
    await openDetail(page, f.other.id); await page.locator("#header-edit-button").click();
    release();
    await page.waitForLoadState("networkidle");
    await expect(page.locator("#ticket-title")).toHaveValue(f.other.title);
    await expect(page.locator("#ticket-related-summary")).toBeEmpty();
    await expect(page.locator("#ticket-related-search")).toHaveValue("");
  } finally { release(); await f.close(); }
});

test("removing a selected archived relation before fetching candidates persists", async ({ page }) => {
  const f = await fixture(page);
  try {
    const requests: string[] = [];
    page.on("request", r => { if (candidateRequest(r.url())) requests.push(r.url()); });
    await openDetail(page, f.subject.id); await page.locator("#header-edit-button").click();
    await page.locator(`[data-remove-related-id="${f.archived.id}"]`).click();
    expect(requests).toEqual([]);
    await page.locator('#editor-form button[type="submit"]').click();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view")).toBeVisible();
    const saved = await (await page.request.get(`${f.baseUrl}/api/tickets/${f.subject.id}`)).json();
    expect(saved.relatedIds).toEqual([]);
    expect(saved.children.map((x: any) => x.id)).toEqual([f.child.id]);
    expect(saved.blockerIds).toEqual([f.blocker.id]);
  } finally { await f.close(); }
});

test("save and re-edit invalidates candidates and keeps selected relations", async ({ page }) => {
  const f = await fixture(page);
  try {
    await openDetail(page, f.subject.id); await page.locator("#header-edit-button").click();
    await page.locator("#ticket-related-search").fill("Late");
    await expect(page.locator(`[data-related-id="${f.candidate.id}"]`)).toBeVisible();
    await page.locator(`[data-related-id="${f.candidate.id}"]`).click();
    await page.locator('#editor-form button[type="submit"]').click();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view")).toBeVisible();
    await expect(page.locator("#editor-form")).toHaveJSProperty("inert", false);
    await page.waitForLoadState("networkidle");
    const added = await createTicket(page.request, f.baseUrl, f.board.board.id, { laneId: f.board.lanes[0].id, title: "Newly available candidate" });
    await page.locator("#header-edit-button").click();
    await expect(page.locator("#ticket-related-summary")).toContainText(f.candidate.title);
    await expect(page.locator("#ticket-related-summary")).toContainText(f.archived.title);
    await page.locator("#ticket-related-search").fill("Newly available");
    await expect(page.locator(`[data-related-id="${added.id}"]`)).toBeVisible();
    // This ticket did not exist in the previous collection. Its presence
    // proves re-editing fetched fresh candidates.
  } finally { await f.close(); }
});

test("narrow retry status fits the picker and retains a reachable retry action", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await fixture(page);
  try {
    let calls = 0;
    await page.route(candidateRequest, async route => {
      if (++calls === 1) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Injected unavailable" }) });
      return route.continue();
    });
    await openDetail(page, f.subject.id); await page.locator("#header-edit-button").click();
    await page.locator("#ticket-related-search").fill("Late");
    const retry = page.locator("#ticket-related-options [data-retry-relation-candidates]");
    await expect(retry).toBeVisible();
    const geometry = await retry.evaluate(button => {
      const status = button.parentElement!;
      const outer = status.parentElement!.getBoundingClientRect();
      const action = button.getBoundingClientRect();
      return { scrollWidth: status.scrollWidth, clientWidth: status.clientWidth, actionRight: action.right, outerRight: outer.right, actionWidth: action.width };
    });
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
    expect(geometry.actionRight).toBeLessThanOrEqual(geometry.outerRight);
    expect(geometry.actionWidth).toBeGreaterThan(20);
    await retry.click();
    await expect(page.locator(`[data-related-id="${f.candidate.id}"]`)).toBeVisible();
    await expect(page.locator("#ticket-related-search")).toHaveValue("Late");
  } finally { await f.close(); }
});

test("child candidates pause archived edges, preserve active hierarchy exclusions and save membership", async ({ page }) => {
  const f = await fixture(page);
  try {
    const make = (title: string, extra = {}) => createTicket(page.request, f.baseUrl, f.board.board.id, { laneId: f.board.lanes[0].id, title, ...extra });
    const parent = await make("Parent of an archived child");
    const archivedChild = await make("Archived descendant", { parentTicketId: parent.id, isArchived: true });
    const archived = await make("Candidate archived", { priority: 4, isArchived: true });
    const low = await make("Candidate standalone low", { priority: 1 });
    const high = await make("Candidate standalone high", { priority: 4 });
    const same = await make("Candidate standalone equal", { priority: 4 });
    const otherParent = await make("Other parent");
    await make("Candidate already parented", { parentTicketId: otherParent.id });
    await openDetail(page, f.subject.id); await page.locator("#header-edit-button").click();
    const search = page.locator("#ticket-child-search");
    await search.fill("Candidate");
    const ids = () => page.locator("#ticket-child-options [data-child-id]").evaluateAll(es => es.map(e => Number(e.getAttribute("data-child-id"))));
    await expect.poll(ids).toEqual([high.id, same.id, f.candidate.id, low.id]);
    await search.fill(parent.title);
    await expect.poll(ids).toEqual([parent.id]);
    await search.fill(archived.title);
    await expect(page.locator("#ticket-child-options")).toContainText("No matching tickets");
    await search.fill(f.subject.title);
    await expect(page.locator("#ticket-child-options")).toContainText("No matching tickets");
    await search.fill(`#${high.id}`);
    await expect.poll(ids).toEqual([high.id]);
    await search.press("Enter");
    await expect(page.locator("#ticket-child-summary")).toContainText(high.title);
    await expect(page.locator("#ticket-child-summary")).toContainText(f.child.title);
    await page.locator('#editor-form button[type="submit"]').click();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view")).toBeVisible();
    expect((await (await page.request.get(`${f.baseUrl}/api/tickets/${high.id}`)).json()).parentTicketId).toBe(f.subject.id);
    expect((await (await page.request.get(`${f.baseUrl}/api/tickets/${archivedChild.id}`)).json()).parentTicketId).toBe(parent.id);
    await page.reload(); await page.locator("#header-edit-button").click();
    await expect(page.locator("#ticket-child-summary")).toContainText(high.title);
    await page.locator(`[data-remove-child-id="${high.id}"]`).click();
    await search.fill(`#${high.id}`);
    // The fetched snapshot still has its persisted parent; deselection must
    // not accidentally make it an unparented candidate before saving.
    await expect(page.locator("#ticket-child-options")).toContainText("No matching tickets");
  } finally { await f.close(); }
});

test("all relation pickers preserve priority order and selections across a complete multi-page collection", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Candidate collection order", laneNames: ["Todo", "Later"] });
    const make = (title: string, extra = {}) => createTicket(page.request, baseUrl, board.id, { title, laneId: lanes[0].id, ...extra });
    const subject = await make("Choice subject");
    const parent = await make("Choice parent");
    await make("Archived descendant", { parentTicketId: parent.id, isArchived: true });
    const low = await make("Choice low", { priority: 1 });
    const high = await make("Choice high", { priority: 4 });
    await make("Choice archived", { priority: 4, isArchived: true });
    const equal = await make("Choice equal", { priority: 4 });
    const otherParent = await make("Different parent");
    const otherChild = await make("Choice existing child", { parentTicketId: otherParent.id });
    for (let i = 0; i < 201; i++) await make(`Filler ${i}`, { laneId: lanes[1].id });
    const late = await make("Choice late", { laneId: lanes[1].id, priority: 3 });
    const blocked = await make("Choice waiting for subject", { blockerIds: [subject.id] });
    const requests: string[] = [];
    page.on("request", r => { if (candidateRequest(r.url())) requests.push(r.url()); });
    await page.goto(`${baseUrl}/tickets/${subject.id}`);
    await page.locator("#header-edit-button").click();
    const expected = {
      parent: [high.id, equal.id, late.id, parent.id, blocked.id, low.id],
      blocker: [high.id, equal.id, late.id, parent.id, otherChild.id, low.id],
      related: [high.id, equal.id, late.id, parent.id, otherChild.id, blocked.id, low.id],
      child: [high.id, equal.id, late.id, parent.id, blocked.id, low.id],
    };
    for (const type of ["parent", "blocker", "related", "child"] as const) {
      await page.locator("#ticket-relation-add-button").click();
      await page.locator(`[data-relation-add-type="${type}"]`).click();
      await page.locator(`#ticket-${type}-search`).fill("Choice");
      await expect.poll(() => page.locator(`#ticket-${type}-options [data-${type}-id]`).evaluateAll((es, attr) => es.map(e => Number(e.getAttribute(attr))), `data-${type}-id`)).toEqual(expected[type]);
    }
    expect(requests).toHaveLength(2);
    expect(requests.map(url => new URL(url).searchParams.get("order"))).toEqual(["id_asc", "id_asc"]);
    expect(new URL(requests[1]).searchParams.has("cursor")).toBe(true);
    for (const [type, title] of [["related", high.title], ["related", low.title], ["blocker", equal.title], ["child", late.title]] as const) {
      const search = page.locator(`#ticket-${type}-search`);
      await search.fill(title);
      await expect(page.locator(`#ticket-${type}-options [data-${type}-id]`)).toHaveCount(1);
      await search.press("Enter");
    }
    expect(await page.locator("#ticket-related-summary [data-remove-related-id]").evaluateAll(es => es.map(e => Number(e.getAttribute("data-remove-related-id"))))).toEqual([high.id, low.id]);
    expect(requests).toHaveLength(2);
    await page.locator('#editor-form button[type="submit"]').click();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view")).toBeVisible();
    const saved = await (await page.request.get(`${baseUrl}/api/tickets/${subject.id}`)).json();
    expect([...saved.relatedIds].sort((a: number, b: number) => a-b)).toEqual([low.id, high.id]);
    expect(saved.blockerIds).toEqual([equal.id]);
    expect(saved.children.map((c: any) => c.id)).toEqual([late.id]);
    expect((await (await page.request.get(`${baseUrl}/api/tickets/${late.id}`)).json()).parentTicketId).toBe(subject.id);
    await page.reload(); await page.locator("#header-edit-button").click();
    await expect(page.locator("#ticket-child-summary")).toContainText(late.title);
    await expect(page.locator("#ticket-related-summary")).toContainText(high.title);
    await expect(page.locator("#ticket-related-summary")).toContainText(low.title);
    await expect(page.locator("#ticket-blocker-summary")).toContainText(equal.title);
  } finally { await close(); }
});
