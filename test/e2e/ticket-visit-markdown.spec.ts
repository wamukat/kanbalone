import { expect, test, type Page } from '@playwright/test';
import { buildApp, closeTestApp, createDbFile, getFreePort, createBoard, createTicket, path } from './helpers.js';

const changes = (page: Page) => page.locator('#ticket-visit-changes');
const before = '### 確認手順\n1. 検証環境を開く\n2. **チケット本文**を確認する\n\n| 対象 | 状態 |\n| --- | --- |\n| 本文 | 確認中 |';
const after = before.replace('**チケット本文**', '**本文・コメント・Task**').replace('| 本文 | 確認中 |', '| 本文 | 完了 |\n| コメント・Task | 確認中 |');
const comment = '**確認できたこと**\n- 見出しと箇条書きが読める\n- 表の列が揃っている\n\n次はコードの表示を確認します。\n```sh\npnpm test\n```';
async function fixture(page: Page, bodyMarkdown = before) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() => localStorage.setItem('kanbalone:language', 'ja'));
  const app = buildApp({ dbFile: createDbFile(), staticDir: process.env.VISIT_BASELINE || path.join(process.cwd(), 'public') });
  await app.listen({ host: '127.0.0.1', port: await getFreePort() });
  const base = `http://127.0.0.1:${(app.server.address() as {port:number}).port}`;
  const { board, lanes } = await createBoard(page.request, base, { name: 'Release work', laneNames: ['Work'] });
  const ticket = await createTicket(page.request, base, board.id, { laneId: lanes[0].id, title: '変更内容の読みやすさを確認する', bodyMarkdown });
  const api = `${base}/api/tickets/${ticket.id}`;
  await page.goto(`${base}/tickets/${ticket.id}`);
  await expect(page.locator('#ticket-view-body')).toBeVisible();
  await expect.poll(() => savedBody(page, ticket.id)).toBe(bodyMarkdown);
  return { app, base, api, ticket, board, lanes };
}
async function savedBody(page: Page, id: number) {
  return page.evaluate(ticketId => new Promise<string | undefined>(resolve => {
    const request = indexedDB.open('kanbalone-previous-visit');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('tickets');
      const read = tx.objectStore('tickets').get(ticketId);
      read.onsuccess = () => resolve(read.result?.state.bodyMarkdown);
      tx.oncomplete = () => db.close();
    };
    request.onerror = () => resolve(undefined);
  }), id);
}

test('rendered before/after, comment and Task retain Markdown and the saved comparison', async ({ page }) => {
  const f = await fixture(page);
  try {
    expect((await page.request.patch(f.api, { data: { bodyMarkdown: after } })).ok()).toBe(true);
    expect((await page.request.post(f.api + '/comments', { data: { bodyMarkdown: comment, updater: 'Reviewer' } })).ok()).toBe(true);
    expect((await page.request.post(f.api + '/tasks', { data: { bodyMarkdown: '**表示確認**\n- [x] 見出し・表・コード\n- [ ] 比較基準を確認' } })).ok()).toBe(true);
    await page.reload();
    if (!process.env.VISIT_BASELINE) await page.locator('#ticket-visit-toggle').click();
    await expect(changes(page)).toBeVisible();
    await expect.poll(() => savedBody(page, f.ticket.id)).toBe(after);
    if (!process.env.VISIT_BASELINE) {
      await expect(changes(page).locator('.ticket-visit-pair .markdown table')).toHaveCount(2);
      await expect(changes(page).locator('.ticket-visit-pair .markdown strong').last()).toHaveText('本文・コメント・Task');
      await expect(changes(page).getByText('差分の詳細', { exact: true }).first()).toBeVisible();
      expect(await changes(page).locator('.ticket-visit-expand').first().evaluate(el => (el as HTMLDetailsElement).open)).toBe(false);
    }
    if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/body.png` });
    const comments = changes(page).locator('.ticket-visit-section').filter({ has: page.getByRole('heading', { name: 'コメント', exact: true }) });
    await comments.scrollIntoViewIfNeeded();
    if (!process.env.VISIT_BASELINE) {
      await expect(comments.locator('.markdown ul li')).toHaveCount(2);
      await expect(comments.locator('.markdown pre code')).toHaveText('pnpm test');
      const tasks = changes(page).locator('.ticket-visit-section').filter({ has: page.getByRole('heading', { name: 'タスク', exact: true }) });
      await expect(tasks.locator('.markdown .task-checkbox')).toHaveCount(2);
      await expect(tasks.locator('[data-task-offset],input')).toHaveCount(0);
    }
    await changes(page).getByRole('heading', { name: process.env.VISIT_BASELINE ? 'Task' : 'タスク', exact: true }).scrollIntoViewIfNeeded();
    if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/comments-tasks.png` });
    if (!process.env.VISIT_BASELINE) {
      const detail = changes(page).getByText('差分の詳細', { exact: true }).first();
      await detail.click(); await expect(changes(page).locator('.ticket-visit-diff')).toBeVisible();
      await expect(changes(page).locator('.ticket-visit-diff')).toContainText('**本文・コメント・Task**');
      await page.reload(); await expect(page.locator('#ticket-view-body')).toBeVisible();
      await expect(changes(page)).toBeHidden();
      expect((await (await page.request.get(f.api)).json()).bodyMarkdown).toBe(after);
    }
  } finally { await page.close(); await closeTestApp(f.app); }
});

test('long complete Markdown expands, failures retry safely, and oversized text remains readable', async ({ page }) => {
  const f = await fixture(page, 'Original');
  try {
    const body = '```text\n' + 'line in a complete code fence\n'.repeat(500) + 'END\n```\n\n<script>window.visitXss=1</script><img src=x onerror="window.visitXss=2">\n[unsafe](javascript:alert(1))';
    expect((await page.request.patch(f.api, { data: { bodyMarkdown: body } })).ok()).toBe(true);
    let fail = true;
    await page.route('**/api/markdown/preview', route => fail ? route.fulfill({ status: 503, json: { error: 'test failure' } }) : route.continue());
    await page.reload();
    if (!process.env.VISIT_BASELINE) await page.locator('#ticket-visit-toggle').click();
    const pair = changes(page).locator('.ticket-visit-pair > div').nth(1);
    await expect(pair).toContainText('書式を表示できない');
    await expect.poll(() => savedBody(page, f.ticket.id)).toBe(body);
    const fallbackExpand = pair.locator('[data-visit-expand-markdown]');
    await fallbackExpand.click();
    await expect(pair.locator('.ticket-visit-plain')).toHaveText(body);
    const retryFailure = page.waitForResponse(response => response.url().endsWith('/api/markdown/preview') && response.status() === 503);
    await pair.getByRole('button', { name: '再試行' }).click();
    await retryFailure;
    await expect(pair.getByRole('button', { name: '再試行' })).toBeEnabled();
    await expect(fallbackExpand).toHaveAttribute('aria-expanded', 'true');
    await expect(pair.locator('.ticket-visit-plain')).toHaveText(body);
    await expect(pair.locator('.ticket-visit-clipped')).toHaveCount(0);
    await fallbackExpand.click();
    fail = false;
    await pair.getByRole('button', { name: '再試行' }).click();
    await expect(pair.locator('.markdown pre code')).toContainText('END');
    await expect(pair.locator('script,[onerror],a[href^="javascript:"]')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { visitXss?:number }).visitXss)).toBeUndefined();
    const expand = pair.locator('[data-visit-expand-markdown]');
    await expand.click(); await expect(expand).toHaveAttribute('aria-expanded', 'true');
    await expect(pair.locator('.ticket-visit-clipped')).toHaveCount(0);
    await expand.click(); await expect(pair.locator('.ticket-visit-clipped')).toHaveCount(1);
    const large = '# Large\n' + 'plain line\n'.repeat(10000) + 'COMPLETE END';
    expect((await page.request.patch(f.api, { data: { bodyMarkdown: large } })).ok()).toBe(true);
    await page.reload();
    if (!process.env.VISIT_BASELINE) await page.locator('#ticket-visit-toggle').click();
    const oversized = changes(page).locator('.ticket-visit-pair > div').nth(1);
    await oversized.scrollIntoViewIfNeeded();
    await expect(oversized).toContainText('長文のため');
    await expect(oversized.getByRole('button', { name: '再試行' })).toHaveCount(0);
    await oversized.getByRole('button', { name: '全文を表示' }).click();
    await expect(oversized.locator('.ticket-visit-plain')).toContainText('COMPLETE END');
  } finally { await page.close(); await closeTestApp(f.app); }
});

test('a delayed preview never replaces the next ticket', async ({ page }) => {
  const f = await fixture(page, 'Old A');
  let release = () => {};
  try {
    const b = await createTicket(page.request, f.base, f.board.id, { laneId: f.lanes[0].id, title: 'Ticket B', bodyMarkdown: 'Keep B' });
    expect((await page.request.patch(f.api, { data: { bodyMarkdown: '**Late A**' } })).ok()).toBe(true);
    const pending = new Promise<void>(resolve => { release = resolve; });
    let arrived = () => {};
    const requested = new Promise<void>(resolve => { arrived = resolve; });
    let completed = 0;
    await page.route('**/api/markdown/preview', async route => { const response = await route.fetch(); arrived(); await pending; await route.fulfill({ response }); completed++; });
    await page.reload();
    if (!process.env.VISIT_BASELINE) await page.locator('#ticket-visit-toggle').click();
    await requested;
    await page.keyboard.press('Escape');
    await page.locator(`.ticket-card[data-ticket-id="${b.id}"] .ticket-link`).click();
    await expect(page.locator('#ticket-view-body')).toContainText('Keep B');
    release();
    await expect.poll(() => completed).toBeGreaterThan(0);
    await expect(changes(page)).not.toContainText('Late A');
    await expect(page.locator('#editor-header-title')).toHaveText('Ticket B');
    await expect(page.locator('#ticket-view-body')).not.toContainText('Late A');
    await expect.poll(() => savedBody(page, b.id)).toBe('Keep B');
  } finally { release(); await page.close(); await closeTestApp(f.app); }
});

test('edited collection text has rendered pairs and deleted text stays folded', async ({ page }) => {
  const f = await fixture(page, 'Unchanged body');
  try {
    const createComment = async (bodyMarkdown: string) => (await page.request.post(f.api + '/comments', { data: { bodyMarkdown } })).json();
    const edited = await createComment('**Original comment**');
    const removed = await createComment('**Removed comment**');
    const task = await (await page.request.post(f.api + '/tasks', { data: { bodyMarkdown: '**Original task**' } })).json();
    await page.reload();
    if (!process.env.VISIT_BASELINE) await page.locator('#ticket-visit-toggle').click();
    await expect(changes(page)).toContainText('Original task');
    // Reading the whole snapshot persists collection state with the same endpoint.
    await expect.poll(() => page.evaluate(id => new Promise<number>(resolve => {
      const req = indexedDB.open('kanbalone-previous-visit');
      req.onsuccess = () => { const db = req.result; const tx = db.transaction('tickets'); const read = tx.objectStore('tickets').get(id); read.onsuccess = () => resolve(read.result.state.comments.length); tx.oncomplete = () => db.close(); };
    }), f.ticket.id)).toBe(2);
    expect((await page.request.patch(`${f.base}/api/comments/${edited.id}`, { data: { bodyMarkdown: '**Edited comment**' } })).ok()).toBe(true);
    expect((await page.request.delete(`${f.base}/api/comments/${removed.id}`)).ok()).toBe(true);
    expect((await page.request.patch(`${f.api}/tasks/${task.number}`, { data: { bodyMarkdown: '**Edited task**', done: true, expectedRevision: task.revision } })).ok()).toBe(true);
    await page.reload();
    if (!process.env.VISIT_BASELINE) await page.locator('#ticket-visit-toggle').click();
    const comments = changes(page).locator('.ticket-visit-section').filter({ has: page.getByRole('heading', { name: 'コメント', exact: true }) });
    await expect(comments.locator('.ticket-visit-pair .markdown strong')).toHaveText(['Original comment', 'Edited comment']);
    const deleted = comments.locator('li').filter({ hasText: 'Removed comment' });
    await expect(deleted.locator('.markdown')).toHaveCount(0);
    await deleted.locator('summary').click();
    await expect(deleted.locator('.markdown strong')).toHaveText('Removed comment');
    const tasks = changes(page).locator('.ticket-visit-section').filter({ has: page.getByRole('heading', { name: 'タスク', exact: true }) });
    await tasks.scrollIntoViewIfNeeded();
    await expect(tasks.locator('.ticket-visit-pair .markdown strong')).toHaveText(['Original task', 'Edited task']);
    await expect(tasks).toContainText('完了');
  } finally { await page.close(); await closeTestApp(f.app); }
});

test("inline Japanese comparisons keep the live DOM and narrow the rendered pair", async ({ page }) => {
  const body = (day: string) => "## 公開準備\n\n準備中です。公開日は **" + day + "** です。広報チームに共有してください。\n\n- [ ] [手順](https://example.org)を確認";
  const f = await fixture(page, body("木曜日"));
  try {
    const patch = async (bodyMarkdown: string) => {
      await page.goto("about:blank");
      expect((await page.request.patch(f.api, { data: { bodyMarkdown } })).ok()).toBe(true);
      await page.goto(f.base + "/tickets/" + f.ticket.id);
      await expect.poll(() => savedBody(page, f.ticket.id)).toBe(bodyMarkdown);
    };
    const marker = page.locator(".visit-rail .visit-marker").first();
    const preview = page.locator("#visit-preview");
    const live = page.locator(".ticket-detail-body-content");
    const highlighted = () => page.evaluate(() => {
      const css = CSS as unknown as { highlights: Map<string, Set<Range>> };
      return Array.from(css.highlights.get("visit-edit") ?? [], range => range.toString());
    });
    await patch(body("金曜日"));
    await expect.poll(highlighted).toEqual(["金曜日"]);
    await expect(live.getByRole("checkbox")).toBeEnabled();
    const initial = await live.innerHTML();
    await marker.click();
    await expect(preview.locator("mark")).toHaveText(["木曜日", "金曜日"]);
    await expect(preview.locator(".visit-inline .markdown")).toHaveText(["公開日は 木曜日 です。", "公開日は 金曜日 です。"]);
    await expect(preview.locator("h2, ul")).toHaveCount(0);
    await expect(live.locator("h2, ul")).toHaveCount(2);
    await page.keyboard.press("Escape");
    expect(await live.innerHTML()).toBe(initial);
    await page.locator("#ticket-visit-toggle").click();
    await expect(changes(page).locator(".markdown h2")).toHaveCount(2);
    await patch(body("金曜日").replace("example.org", "example.com"));
    await marker.click();
    await expect(preview.locator("code")).toHaveText(["https://example.org", "https://example.com"]);
    await expect(preview.locator("a")).toHaveCount(2);
    expect(await highlighted()).toEqual([]);
    await patch("今年度の新しい方針をメールでご連絡します。");
    await patch("今年度の新しい方針を文書でご連絡します。");
    await marker.click();
    await expect(preview.locator(".visit-inline")).toBeVisible();
    await page.setViewportSize({ width: 550, height: 900 });
    await expect(preview.locator(".visit-inline")).toHaveCount(0);
    expect(await preview.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(preview.locator(".visit-inline")).toBeVisible();
    await patch("- 最初\n- 最後");
    await patch("- 最後\n- 最初");
    await marker.click();
    await expect(preview.locator(".markdown li")).toHaveText(["最初", "最後", "最後", "最初"]);
    await expect(preview.locator("mark")).toHaveCount(0);
  } finally { await page.close(); await closeTestApp(f.app); }
});

test("edited comment comparisons retain lists, table cells, emoji, negation and code", async ({ page }) => {
  const f = await fixture(page, "Notes");
  try {
    const text = (changed: boolean) => [
      "- " + (changed ? "公開しない" : "公開する"),
      "  - " + (changed ? "👩🏽‍💻" : "👨‍💻"),
      "", "| 項目 | 値 |", "| --- | --- |", "| 数 | " + (changed ? "12" : "10") + " |",
      "", "```js", "const ready = " + (changed ? "false" : "true") + ";", "```",
    ].join("\n");
    const comment = await (await page.request.post(f.api + "/comments", { data: { bodyMarkdown: text(false) } })).json();
    await page.reload();
    await expect.poll(() => page.evaluate(id => new Promise<number>(resolve => {
      const r = indexedDB.open("kanbalone-previous-visit");
      r.onsuccess = () => {
        const db = r.result;
        const get = db.transaction("tickets").objectStore("tickets").get(id);
        get.onsuccess = () => resolve(get.result.state.comments.length);
        db.close();
      };
    }), f.ticket.id)).toBe(1);
    expect((await page.request.patch(f.base + "/api/comments/" + comment.id, { data: { bodyMarkdown: text(true) } })).ok()).toBe(true);
    await page.reload();
    await page.locator(".visit-rail .visit-marker").click();
    const preview = page.locator("#visit-preview");
    await expect(preview.locator(".markdown li li mark")).toHaveText(["👨‍💻", "👩🏽‍💻"]);
    await expect(preview.locator("td mark")).toHaveText(["10", "12"]);
    await expect(preview.locator("pre code mark")).toHaveText(["true", "false"]);
    await expect(preview.locator(".markdown").last()).toContainText("公開しない");
    await expect(preview.locator(".markdown").last().locator("li mark").first()).toContainText("ない");
  } finally { await page.close(); await closeTestApp(f.app); }
});

test("a delayed second side preserves focus on an unchanged link", async ({ page }) => {
  const link = "[手順書](https://example.org)";
  const f = await fixture(page, link + "\n\n木曜日");
  let release = () => {};
  const pending = new Promise<void>(resolve => { release = resolve; });
  try {
    const bodyMarkdown = link + "\n\n金曜日";
    expect((await page.request.patch(f.api, { data: { bodyMarkdown } })).ok()).toBe(true);
    await page.route("**/api/markdown/preview", async route => {
      if (route.request().postDataJSON().bodyMarkdown === bodyMarkdown) await pending;
      await route.continue();
    });
    await page.reload();
    await page.locator(".visit-rail .visit-marker").click();
    const preview = page.locator("#visit-preview");
    const previous = preview.locator("a").first();
    await previous.focus();
    await expect(previous).toBeFocused();
    release();
    await expect(preview.locator(".markdown")).toHaveCount(2);
    await expect(previous).toBeFocused();
    await expect(preview.locator("a")).toHaveCount(2);
  } finally { release(); await page.close(); await closeTestApp(f.app); }
});
