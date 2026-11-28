import { test, expect } from '@playwright/test';
import { buildApp, closeTestApp, createDbFile, getFreePort, createBoard, createTicket } from './helpers.js';
import path from 'node:path';
const baseline = Boolean(process.env.EVIDENCE_BASELINE_PUBLIC);
test('the initial view prioritizes readable changes, otherwise the ticket body', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('kanbalone:language', 'ja'));
  const app = buildApp({ dbFile: createDbFile(), staticDir: process.env.EVIDENCE_BASELINE_PUBLIC || path.join(process.cwd(), 'public') });
  await app.listen({ host: '127.0.0.1', port: await getFreePort() });
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  try {
    const { board, lanes } = await createBoard(page.request, base, { name: '読むべき内容の表示', laneNames: ['作業中'] });
    const body = '本文を読み、次の作業を確認します。';
    const ticket = await createTicket(page.request, base, board.id, { laneId: lanes[0].id, title: '公開前の確認事項', bodyMarkdown: body });
    const root = `${base}/api/tickets/${ticket.id}`;
    const saved = async () => {
      const snapshot = await (await page.request.get(root + '/change-snapshot')).json();
      await expect.poll(() => page.evaluate(id => new Promise(resolve => {
        const r = indexedDB.open('kanbalone-previous-visit'); r.onupgradeneeded = () => r.transaction?.abort(); r.onerror = () => resolve(undefined); r.onsuccess = () => { const db = r.result; const tx = db.transaction('tickets'); const g = tx.objectStore('tickets').get(id); g.onsuccess = () => resolve(g.result?.fingerprint); tx.oncomplete = () => db.close(); };
      }), ticket.id)).toBe(snapshot.fingerprint);
    };
    const normal = page.locator('#ticket-visit-normal-tab'), changes = page.locator('#ticket-visit-changes-tab');
    await page.goto(`${base}/tickets/${ticket.id}`); await saved();
    await expect(normal).toHaveAttribute('aria-selected', 'true'); await expect(changes).toBeHidden();
    await page.reload(); await saved();
    await expect(baseline ? changes : normal).toHaveAttribute('aria-selected', 'true');
    if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/unchanged.png` });
    if (baseline) return;
    await expect(page.locator('#ticket-view-body')).toContainText(body);
    // A previous observation still permits explicit inspection of its range and activity.
    await changes.click(); await expect(page.locator('#ticket-visit-changes')).toContainText('前回表示からの変更なし');
    await normal.click();
    const patch = async (bodyMarkdown: string) => expect((await page.request.patch(root, { data: { bodyMarkdown } })).status()).toBe(200);
    await patch('一時的な変更'); await patch(body); await page.reload(); await saved();
    await expect(normal).toHaveAttribute('aria-selected', 'true');
    await patch(body + '\n新しい確認事項'); await page.reload(); await saved();
    await expect(changes).toHaveAttribute('aria-selected', 'true'); await expect(page.locator('#ticket-visit-changes')).toContainText('新しい確認事項');
    if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/changed.png` });
    await page.reload(); await saved(); await expect(normal).toHaveAttribute('aria-selected', 'true');
    expect((await page.request.post(root + '/comments', { data: { bodyMarkdown: 'レビューコメント' } })).status()).toBe(201);
    await page.reload(); await saved(); await expect(changes).toHaveAttribute('aria-selected', 'true'); await expect(page.locator('#ticket-visit-changes')).toContainText('レビューコメント');
    expect((await page.request.post(root + '/tasks', { data: { bodyMarkdown: '公開を確認' } })).status()).toBe(201);
    await page.reload(); await saved(); await expect(changes).toHaveAttribute('aria-selected', 'true'); await expect(page.locator('#ticket-visit-changes')).toContainText('公開を確認');
    await page.reload(); await saved(); await expect(normal).toHaveAttribute('aria-selected', 'true');
    await page.addInitScript(() => {
      IDBObjectStore.prototype.put = function () { const request = this.get(1); this.transaction.abort(); return request; };
    });
    await page.reload(); await expect(normal).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#ticket-visit-storage')).toBeVisible();
    await expect(page.locator('#ticket-view-body')).toContainText(body);
    const stored = await (await page.request.get(root)).json(); expect(stored.bodyMarkdown).toBe(body + '\n新しい確認事項');
  } finally { await page.close(); await closeTestApp(app); }
});
