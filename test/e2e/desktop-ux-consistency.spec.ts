import { test, expect, type Page } from '@playwright/test';
import { buildApp, closeTestApp, createDbFile, getFreePort, createBoard, createTicket } from './helpers.js';
import path from 'node:path';
const baseline = Boolean(process.env.EVIDENCE_BASELINE_PUBLIC);
async function setup(page: Page, locale: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(value => localStorage.setItem('kanbalone:language', value), locale);
  const app = buildApp({ dbFile: createDbFile(), staticDir: process.env.EVIDENCE_BASELINE_PUBLIC || path.join(process.cwd(), 'public') });
  await app.listen({ host: '127.0.0.1', port: await getFreePort() });
  return { app, base: `http://127.0.0.1:${(app.server.address() as { port: number }).port}` };
}
async function capture(page: Page, name: string) {
  if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/${name}.png` });
}
async function order(page: Page, cancel: string, submit: string) {
  const a = page.locator(cancel), b = page.locator(submit);
  await expect(a).toBeVisible(); await expect(b).toBeVisible();
  if (baseline) return;
  expect((await a.boundingBox())!.x).toBeLessThan((await b.boundingBox())!.x);
  await a.focus(); await page.keyboard.press('Tab'); await expect(b).toBeFocused();
}
for (const locale of ['ja', 'en']) {
  test(`${locale}: selected relations save once from their picker with either modifier`, async ({ page }) => {
    const { app, base } = await setup(page, locale);
    try {
      const { board, lanes } = await createBoard(page.request, base, { name: 'Desktop work', laneNames: ['Work'] });
      const ticket = await createTicket(page.request, base, board.id, { laneId: lanes[0].id, title: 'Release notes' });
      const related = await createTicket(page.request, base, board.id, { laneId: lanes[0].id, title: 'Review notes' });
      const url = `${base}/api/tickets/${ticket.id}`;
      let saves = 0;
      page.on('request', r => { if (r.url() === url && r.method() === 'PATCH') saves++; });
      for (const [index, modifier] of ['Control', 'Meta'].entries()) {
        await page.goto(`${base}/tickets/${ticket.id}`); await page.locator('#header-edit-button').click();
        { await page.locator('#ticket-relation-add-button').click(); await page.locator('[data-relation-add-type="related"]').click(); }
        const input = page.locator('#ticket-related-search');
        await input.fill('Review'); await expect(page.locator('[data-related-id]')).toBeVisible();
        if (!baseline) {
          await input.press(`${modifier}+Enter`); // Open candidates must not select or save.
          expect(saves).toBe(index); await expect(page.locator('[data-related-id]')).toBeVisible();
        }
        await input.press('Enter'); // Plain Enter selects the candidate, never submits.
        await expect(page.locator('#ticket-related-options')).toBeHidden();
        await expect(input).toBeFocused();
        if (!baseline) {
          for (const props of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { altKey: true }, { shiftKey: true }]) {
            await input.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, ...props });
          }
          await input.dispatchEvent('compositionstart'); await input.press('Control+Enter'); await input.dispatchEvent('compositionend');
          expect(saves).toBe(index);
        }
        await capture(page, `${locale}-relation-selected`);
        await input.press(`${modifier}+Enter`);
        if (baseline) {
          await expect(page.locator('#editor-form')).toBeVisible();
          expect((await (await page.request.get(url)).json()).relatedIds).toEqual([]);
          await capture(page, `${locale}-relation-result`); return;
        }
        await expect(page.locator('#editor-form')).toBeHidden();
        expect(saves).toBe(index + 1);
        expect((await (await page.request.get(url)).json()).relatedIds).toEqual([related.id]);
        await capture(page, `${locale}-relation-result`);
        if (index === 0) {
          // Reset only this fixture's relation to exercise the other modifier.
          await page.request.patch(url, { data: { relatedIds: [] } });
        }
      }
      await page.reload();
      expect((await (await page.request.get(url)).json()).relatedIds).toEqual([related.id]);
    } finally { await page.close(); await closeTestApp(app); }
  });

  test(`${locale}: inline cancel precedes submit and writes still persist`, async ({ page }) => {
    const { app, base } = await setup(page, locale);
    try {
      const { board, lanes } = await createBoard(page.request, base, { name: 'Desktop work', laneNames: ['Work'] });
      const ticket = await createTicket(page.request, base, board.id, { laneId: lanes[0].id, title: 'Review notes' });
      await page.goto(`${base}/boards/${board.id}/group`);
      await page.locator('[data-group-action="create"]').click();
      await page.locator('[data-group-form="create"] input').fill('Release');
      await order(page, '[data-group-action="cancel-create"]', '[data-group-form="create"] button[type="submit"]');
      await capture(page, `${locale}-group-create`);
      await page.locator('[data-group-form="create"] button[type="submit"]').click();
      {
        await page.locator('[data-group-action="rename"]').click();
        await order(page, '[data-group-action="cancel-rename"]', '[data-group-form="rename"] button[type="submit"]');
        await page.locator('[data-group-form="rename"] input').fill('Release review');
        await page.locator('[data-group-form="rename"] button[type="submit"]').click();
        await expect(page.locator('[data-group-action="rename"]')).toHaveText('Release review');
        await page.locator('[data-group-action="edit-description"]').click();
        await order(page, '[data-group-action="cancel-description"]', '[data-group-form="description"] button[type="submit"]');
        await page.locator('[data-group-form="description"] textarea').fill('Keep the review notes');
        await page.locator('[data-group-form="description"] button[type="submit"]').click();
        await expect(page.locator('#group-description-body')).toContainText('Keep the review notes');
      }
      await page.locator('[data-group-action="add"]').click();
      await page.locator('#group-ticket-search').fill('Review');
      await expect(page.locator('#group-ticket-options [role="option"]').first()).toBeVisible();
      await page.locator('#group-ticket-search').press('Enter');
      await expect(page.locator('[data-group-form="members"] button[type="submit"]')).toBeEnabled();
      await order(page, '[data-group-action="cancel-add"]', '[data-group-form="members"] button[type="submit"]');
      await capture(page, `${locale}-group-members`);
      await page.locator('[data-group-form="members"] button[type="submit"]').click();
      await expect.poll(async () => (await (await page.request.get(`${base}/api/tickets/${ticket.id}`)).json()).groupId).not.toBeNull();
      await page.goto(`${base}/boards/${board.id}`); await page.locator('#board-settings-toggle-button').click();
      await page.locator('[data-completion-edit]').click();
      await page.locator(`[data-completion-lane="${lanes[0].id}"]`).check();
      await order(page, '[data-completion-cancel]', '[data-completion-save]');
      await capture(page, `${locale}-completion-edit`);
      await page.locator('[data-completion-save]').click();
      await expect(page.locator('[data-completion-back]')).toBeVisible();
      await capture(page, `${locale}-completion-review`);
      await order(page, '[data-completion-cancel]', '[data-completion-save]');
      await page.locator('[data-completion-cancel]').click();
      expect((await (await page.request.get(`${base}/api/tickets/${ticket.id}`)).json()).isResolved).toBe(false);
      await page.locator('[data-completion-edit]').click(); await page.locator(`[data-completion-lane="${lanes[0].id}"]`).check();
      await page.locator('[data-completion-save]').click(); await page.locator('[data-completion-save]').click();
      await expect.poll(async () => (await (await page.request.get(`${base}/api/tickets/${ticket.id}`)).json()).isResolved).toBe(true);
    } finally { await page.close(); await closeTestApp(app); }
  });

  test(`${locale}: board move scope is explicit at entry and in the dialog`, async ({ page }) => {
    const { app, base } = await setup(page, locale);
    try {
      const { board, lanes } = await createBoard(page.request, base, { name: 'Desktop work', laneNames: ['Work'] });
      await createBoard(page.request, base, { name: 'Archive workspace', laneNames: ['Queue'] });
      const ticket = await createTicket(page.request, base, board.id, { laneId: lanes[0].id, title: 'Review notes' });
      await page.goto(`${base}/tickets/${ticket.id}`); await page.locator('#header-edit-button').click();
      if (!baseline) await expect(page.locator('#move-ticket-button')).toHaveText(locale === 'ja' ? '別のボードへ移動' : 'Move to another board');
      await capture(page, `${locale}-move-entry`); await page.locator('#move-ticket-button').click();
      if (!baseline) await expect(page.locator('#ux-title')).toHaveText(locale === 'ja' ? '別のボードへ移動' : 'Move to another board');
      await capture(page, `${locale}-move-dialog`); await page.locator('#ux-dismiss-button').click();
      expect((await (await page.request.get(`${base}/api/tickets/${ticket.id}`)).json()).boardId).toBe(board.id);
    } finally { await page.close(); await closeTestApp(app); }
  });
}
