import { test, expect, type Page } from '@playwright/test';
import { buildApp, closeTestApp, createDbFile, getFreePort, createBoard, createTicket, path } from './helpers.js';

async function fixture(page: Page, locale = 'ja') {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(lang => localStorage.setItem('kanbalone:language', lang), locale);
  const app = buildApp({ dbFile: createDbFile(), staticDir: process.env.SHORTCUT_BASELINE || path.join(process.cwd(), 'public') });
  await app.listen({ host: '127.0.0.1', port: await getFreePort() });
  const base = `http://127.0.0.1:${(app.server.address() as {port: number}).port}`;
  const { board, lanes } = await createBoard(page.request, base, { name: 'Release work', laneNames: ['Todo', 'Work'] });
  const item = await createTicket(page.request, base, board.id, { laneId: lanes[1].id, title: 'Review the release notes' });
  const events = page.waitForResponse(r => new URL(r.url()).pathname.endsWith(`/api/boards/${board.id}/events`));
  await page.goto(`${base}/boards/${board.id}`); await events;
  await expect(page.locator('.ticket-card')).toHaveCount(1);
  return { app, base, board, lanes, item };
}
const editor = (page: Page) => page.locator('#editor-dialog');
const help = (page: Page) => page.locator('#shortcut-help-dialog');
async function blur(page: Page) { await page.evaluate(() => (document.activeElement as HTMLElement)?.blur()); }

for (const locale of ['ja', 'en']) test(`evidence: unfocused creation and discoverable help (${locale})`, async ({ page }) => {
  const f = await fixture(page, locale);
  try {
    const capture = async (name: string) => { if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/${locale}-${name}.png` }); };
    await blur(page); await capture('board');
    await page.keyboard.press('n');
    if (process.env.SHORTCUT_BASELINE) { await expect(editor(page)).not.toBeVisible(); await capture('new'); return; }
    await expect(page.locator('#ticket-title')).toBeFocused();
    await expect(page.locator('#ticket-lane')).toHaveValue(String(f.lanes[0].id));
    await capture('new');
    await page.locator('#ticket-title').fill('Created without focusing a ticket'); await page.keyboard.press('Control+Enter');
    await expect(editor(page)).not.toBeVisible();
    const saved = (await (await page.request.get(`${f.base}/api/boards/${f.board.id}/tickets`)).json()).tickets;
    expect(saved.find((t: {title:string}) => t.title === 'Created without focusing a ticket').laneId).toBe(f.lanes[0].id);
    await page.keyboard.press('n'); await expect(editor(page)).toBeVisible(); await page.keyboard.press('Escape');
    await page.reload(); await blur(page); await page.keyboard.press('?');
    await expect(help(page)).toBeVisible(); await capture('help');
    await page.keyboard.press('Escape'); await expect(help(page)).not.toBeVisible();
    await page.reload(); await expect(page.locator('#shortcut-hint')).toBeHidden();
    await page.emulateMedia({ colorScheme: 'dark' }); await page.locator('#shortcut-help-button').click(); await capture('help-dark');
  } finally { await page.close(); await closeTestApp(f.app); }
});

test('character shortcuts preserve input, composition, dialogs and origin focus', async ({ page }) => {
  const f = await fixture(page);
  try {
    const button = page.locator('#shortcut-help-button');
    await page.locator('#search-input').fill('n/?'); await expect(help(page)).not.toBeVisible(); await expect(editor(page)).not.toBeVisible();
    await page.locator('#search-input').fill(''); await button.focus();
    await button.dispatchEvent('compositionstart'); await page.keyboard.press('?'); await page.keyboard.press('n');
    await expect(help(page)).not.toBeVisible(); await expect(editor(page)).not.toBeVisible();
    await button.dispatchEvent('compositionend');
    for (const props of [{repeat:true},{ctrlKey:true},{metaKey:true},{altKey:true}]) {
      await button.dispatchEvent('keydown', {key:'?', bubbles:true, ...props}); await expect(help(page)).not.toBeVisible();
    }
    await page.keyboard.press('Shift+?'); await expect(help(page)).toBeVisible();
    await page.keyboard.press('n'); await expect(editor(page)).not.toBeVisible();
    await page.keyboard.press('Escape'); await expect(button).toBeFocused();
    await page.keyboard.press('n'); await expect(editor(page)).toBeVisible();
    await page.locator('#ticket-title').fill('n/?'); await expect(help(page)).not.toBeVisible();
    await expect(page.locator('#ticket-title')).toHaveValue('n/?');
  } finally { await page.close(); await closeTestApp(f.app); }
});

test('sidebar creation uses the current board; custom views never create on the hidden board', async ({ page }) => {
  const f = await fixture(page);
  try {
    await page.locator('#shortcut-hint-dismiss').click(); await expect(page.locator('#shortcut-hint')).toBeHidden();
    await page.reload(); await expect(page.locator('#shortcut-hint')).toBeHidden();
    await page.locator('#shortcut-help-button').focus(); await page.keyboard.press('n');
    await expect(page.locator('#ticket-lane')).toHaveValue(String(f.lanes[0].id)); await page.keyboard.press('Escape');
    await page.locator('#new-custom-view-button').click();
    await expect(page.getByRole('textbox', { name: 'インボックス名' })).toBeFocused();
    await page.locator('#shortcut-help-button').focus(); await page.keyboard.press('n'); await expect(editor(page)).not.toBeVisible();
    await page.keyboard.press('?'); await expect(help(page)).toBeVisible();
  } finally { await page.close(); await closeTestApp(f.app); }
});

test('N creates ungrouped work on an empty Group board', async ({ page }) => {
  const f = await fixture(page);
  try {
    const { board, lanes } = await createBoard(page.request, f.base, { name: 'Empty Group board', laneNames: ['Todo'] });
    const events = page.waitForResponse(r => new URL(r.url()).pathname.endsWith(`/api/boards/${board.id}/events`));
    await page.goto(`${f.base}/boards/${board.id}/group`); await events;
    await expect(page.locator('[data-select-group][aria-current="true"]')).toHaveCount(0);
    await blur(page); await page.keyboard.press('n');
    if (process.env.SHORTCUT_BASELINE) {
      await expect(editor(page)).not.toBeVisible();
      if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/ja-empty-group.png` });
      return;
    }
    await expect(page.locator('#ticket-title')).toBeFocused();
    if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/ja-empty-group.png` });
    await expect(page.locator('#ticket-lane')).toHaveValue(String(lanes[0].id));
    await page.locator('#ticket-title').fill('First Group board ticket'); await page.keyboard.press('Control+Enter');
    await expect(editor(page)).not.toBeVisible();
    const saved = (await (await page.request.get(`${f.base}/api/boards/${board.id}/tickets`)).json()).tickets;
    expect(saved).toHaveLength(1); expect(saved[0].groupId).toBeNull(); expect(saved[0].laneId).toBe(lanes[0].id);
  } finally { await page.close(); await closeTestApp(f.app); }
});

test('consecutive N works while the saved board refresh is pending', async ({ page }) => {
  const f = await fixture(page);
  let release = () => {};
  try {
    await blur(page); await page.keyboard.press('n'); await expect(page.locator('#ticket-title')).toBeFocused();
    const pending = new Promise<void>(resolve => { release = resolve; });
    let arrived = () => {};
    const requested = new Promise<void>(resolve => { arrived = resolve; });
    await page.route(`${f.base}/api/boards/${f.board.id}`, async route => {
      arrived(); await pending; await route.continue();
    });
    await page.locator('#ticket-title').fill('First saved ticket'); await page.keyboard.press('Control+Enter');
    await expect(editor(page)).not.toBeVisible(); await requested;
    await page.keyboard.press('n'); await expect(editor(page)).not.toBeVisible();
    release();
    await expect(page.locator('#ticket-title')).toBeFocused();
    await expect(page.locator('#ticket-title')).toHaveValue('');
    await expect(page.locator('#ticket-title')).toBeFocused();
  } finally { release(); await page.close(); await closeTestApp(f.app); }
});

test('N never reuses a previous board during navigation', async ({ page }) => {
  const f = await fixture(page);
  let release = () => {};
  try {
    const { board, lanes } = await createBoard(page.request, f.base, { name: 'Next board', laneNames: ['Next lane'] });
    await page.reload();
    const next = page.getByRole('button', { name: 'Next board', exact: true }); await expect(next).toBeVisible();
    const pending = new Promise<void>(resolve => { release = resolve; });
    let arrived = () => {};
    const requested = new Promise<void>(resolve => { arrived = resolve; });
    await page.route(`${f.base}/api/boards/${board.id}`, async route => { arrived(); await pending; await route.continue(); });
    await next.click(); await requested; await blur(page); await page.keyboard.press('n');
    await expect(editor(page)).not.toBeVisible(); release();
    await expect(page.locator(`.lane[data-lane-id="${lanes[0].id}"]`)).toBeVisible();
    await blur(page); await page.keyboard.press('n'); await expect(page.locator('#ticket-title')).toBeFocused();
    await expect(page.locator('#ticket-lane')).toHaveValue(String(lanes[0].id));
  } finally { release(); await page.close(); await closeTestApp(f.app); }
});

test('the introductory tip never covers navigation in a short desktop sidebar', async ({ page }) => {
  const f = await fixture(page);
  try {
    for (let i = 1; i <= 4; i++) {
      await createBoard(page.request, f.base, { name: `Additional board ${i}`, laneNames: ['Todo'] });
    }
    await page.reload();
    await expect(page.locator('#board-list .board-button')).toHaveCount(5);
    await expect(page.locator('#shortcut-hint')).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 510 });
    await expect(page.locator('#shortcut-hint')).toBeHidden();
    await expect(page.locator('#shortcut-help-button')).toBeVisible();
    const navButton = page.locator('#new-custom-view-button');
    await expect(navButton).toBeVisible();
    expect(await navButton.evaluate(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
    if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/ja-short-sidebar.png` });
    await page.locator('#shortcut-help-button').click(); await expect(help(page)).toBeVisible();
  } finally { await page.close(); await closeTestApp(f.app); }
});

test('help backdrop closes only for an outside click and restores focus', async ({ page }) => {
  const f = await fixture(page);
  try {
    const button = page.locator('#shortcut-help-button');
    await button.click(); await expect(help(page)).toBeVisible();
    await page.mouse.click(1400, 950);
    if (process.env.SHORTCUT_BASELINE) {
      await expect(help(page)).toBeVisible();
    } else {
      await expect(help(page)).not.toBeVisible(); await expect(button).toBeFocused();
    }
    if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/outside-click.png` });
    if (process.env.SHORTCUT_BASELINE) return;
    await button.click();
    const rect = (await help(page).boundingBox())!;
    const inside = { x: rect.x + 8, y: rect.y + 8 };
    await page.mouse.click(inside.x, inside.y); await expect(help(page)).toBeVisible();
    await page.mouse.move(inside.x, inside.y); await page.mouse.down();
    await page.mouse.move(1400, 950); await page.mouse.up(); await expect(help(page)).toBeVisible();
    await page.mouse.down(); await page.mouse.move(inside.x, inside.y); await page.mouse.up();
    await expect(help(page)).toBeVisible();
    await page.keyboard.press('Escape'); await expect(button).toBeFocused();
    await button.click(); await page.locator('#shortcut-help-close').click(); await expect(button).toBeFocused();
    await page.reload(); await expect(page.locator('#shortcut-hint')).toBeHidden();
    const tickets = (await (await page.request.get(`${f.base}/api/boards/${f.board.id}/tickets`)).json()).tickets;
    expect(tickets).toHaveLength(1); expect(tickets[0].title).toBe('Review the release notes');
  } finally { await page.close(); await closeTestApp(f.app); }
});
