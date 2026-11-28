import { test, expect } from '@playwright/test';
import { buildApp, closeTestApp, createDbFile, getFreePort, createBoard, createTicket } from './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
const baseline = Boolean(process.env.EVIDENCE_BASELINE_PUBLIC);
for (const locale of ['ja', 'en']) test(`${locale}: relation menu toggling preserves surrounding geometry`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(value => localStorage.setItem('kanbalone:language', value), locale);
  const app = buildApp({ dbFile: createDbFile(), staticDir: process.env.EVIDENCE_BASELINE_PUBLIC || path.join(process.cwd(), 'public') });
  await app.listen({ host: '127.0.0.1', port: await getFreePort() });
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  try {
    const { board, lanes } = await createBoard(page.request, base, { name: '関連メニューの位置', laneNames: ['作業中'] });
    const ticket = await createTicket(page.request, base, board.id, { laneId: lanes[0].id, title: '公開前の確認事項', bodyMarkdown: '関連する作業を確認します。' });
    const read = async () => (await (await page.request.get(`${base}/api/tickets/${ticket.id}`)).json());
    const stored = await read();
    await page.goto(`${base}/tickets/${ticket.id}`); await page.locator('#header-edit-button').click();
    const button = page.locator('#ticket-relation-add-button'), options = page.locator('[data-relation-add-type]');
    await button.scrollIntoViewIfNeeded();
    const geometry = () => page.evaluate(() => Object.fromEntries(['#ticket-relation-add', '#ticket-relation-add-button', '.editor-relations-content', '#save-ticket-button'].map(selector => {
      const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect(); return [selector, { x, y, width, height }];
    })));
    const capture = async (name: string) => { if (process.env.EVIDENCE_DIR && locale === 'ja') await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/${name}.png` }); };
    const closed = await geometry(); await capture('closed'); await expect(options.first()).toBeHidden();
    await button.focus(); await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('#ticket-relation-add-options')))).toBe(false);
    await button.focus(); await button.press('Enter'); await expect(button).toHaveAttribute('aria-expanded', 'true'); await expect(options.first()).toBeVisible();
    const opened = await geometry(); await capture('open');
    if (baseline) expect(opened['#ticket-relation-add'].height).toBeGreaterThan(closed['#ticket-relation-add'].height);
    else { expect(opened).toEqual(closed); expect(closed['#ticket-relation-add'].height).toBeLessThan(40); }
    await button.click(); await expect(options.first()).toBeHidden(); expect(await geometry()).toEqual(closed);
    if (!baseline) for (let i = 0; i < 2; i++) {
      await button.click(); expect(await geometry()).toEqual(closed); await button.click(); expect(await geometry()).toEqual(closed);
    }
    expect(await read()).toEqual(stored);
    if (process.env.EVIDENCE_DIR) fs.writeFileSync(`${process.env.EVIDENCE_DIR}/${locale}-geometry.json`, JSON.stringify({ closed, opened }, null, 2));
  } finally { await page.close(); await closeTestApp(app); }
});
