import { test, expect, type Page } from '@playwright/test';
import { buildApp, closeTestApp, createDbFile, getFreePort, createBoard, createTicket, createTag } from './helpers.js';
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
for (const locale of ['ja', 'en']) {
  test(`${locale}: Group drafts survive selection and board changes without overwriting remote edits`, async ({ page }) => {
    test.setTimeout(60_000);
    const { app, base } = await setup(page, locale);
    try {
      const { board, lanes } = await createBoard(page.request, base, { name: 'Release work', laneNames: ['Work'] });
      const otherBoard = await createBoard(page.request, base, { name: 'Other work', laneNames: ['Work'] });
      await createTicket(page.request, base, board.id, { laneId: lanes[0].id, title: 'Unassigned work' });
      const group = await (await page.request.post(`${base}/api/boards/${board.id}/groups`, { data: { name: 'Release' } })).json();
      const other = await (await page.request.post(`${base}/api/boards/${board.id}/groups`, { data: { name: 'Review' } })).json();
      const api = `${base}/api/groups/${group.id}`;
      await page.goto(`${base}/boards/${board.id}/group`);
      await page.locator(`[data-select-group="${group.id}"]`).click();
      await page.locator('[data-group-action="edit-description"]').click();
      const input = page.locator('[data-group-form="description"] textarea');
      await input.fill('Draft release instructions'); await capture(page, `${locale}-group-draft`);
      await page.locator('[data-select-group="ungrouped"]').click();
      await page.locator(`[data-select-group="${group.id}"]`).click();
      if (baseline) {
        await page.locator('[data-group-action="edit-description"]').click();
        await expect(input).toHaveValue(''); await capture(page, `${locale}-group-return`); return;
      }
      await expect(input).toHaveValue('Draft release instructions'); await capture(page, `${locale}-group-return`);
      expect((await (await page.request.get(api)).json()).descriptionMarkdown).toBe('');
      await page.locator(`[data-select-group="${other.id}"]`).click();
      await expect(input).toBeHidden();
      await page.locator('[data-group-action="edit-description"]').click(); await input.fill('Other draft');
      await page.locator(`[data-select-group="${group.id}"]`).click(); await expect(input).toHaveValue('Draft release instructions');
      await page.locator('[data-view-mode="list"]').click(); await page.locator('[data-view-mode="group"]').click();
      await expect(input).toHaveValue('Draft release instructions');
      await page.getByRole('button', { name: 'Other work', exact: true }).click();
      await page.getByRole('button', { name: 'Release work', exact: true }).click();
      await page.locator('[data-view-mode="group"]').click(); await page.locator(`[data-select-group="${group.id}"]`).click();
      await expect(input).toHaveValue('Draft release instructions');
      await page.locator('[data-group-form="description"] button[type="submit"]').click();
      await expect(input).toBeHidden(); expect((await (await page.request.get(api)).json()).descriptionMarkdown).toBe('Draft release instructions');
      await page.locator(`[data-select-group="${other.id}"]`).click(); await expect(input).toHaveValue('Other draft');
      await page.locator('[data-group-action="cancel-description"]').click();
      await page.locator(`[data-select-group="${group.id}"]`).click();
      await page.locator(`[data-select-group="${other.id}"]`).click(); await expect(input).toBeHidden();
      await page.locator('[data-group-action="edit-description"]').click(); await expect(input).toHaveValue('');
      await page.locator('[data-group-action="cancel-description"]').click();
      await page.locator(`[data-select-group="${group.id}"]`).click();
      await page.locator('[data-group-action="rename-actions"]').click();
      await page.locator('[data-group-action="rename"]').click();
      const name = page.locator('[data-group-form="rename"] input'); await name.fill('Release renamed');
      await page.locator(`[data-select-group="${other.id}"]`).click(); await page.locator(`[data-select-group="${group.id}"]`).click();
      await expect(name).toHaveCount(0);
      expect((await (await page.request.get(api)).json()).name).toBe(group.name);
      await page.locator('[data-group-action="rename-actions"]').click();
      await page.locator('[data-group-action="rename"]').click();
      await name.fill('Release renamed');
      await name.press('Enter');
      await expect(name).toBeHidden(); expect((await (await page.request.get(api)).json()).name).toBe('Release renamed');
      await page.locator('[data-group-action="edit-description"]').click(); await input.fill('Local conflict draft');
      await page.locator(`[data-select-group="${other.id}"]`).click();
      const current = await (await page.request.get(api)).json();
      expect((await page.request.patch(api, { data: { descriptionMarkdown: 'Remote revision', expectedRevision: current.revision } })).status()).toBe(200);
      await page.locator(`[data-select-group="${group.id}"]`).click(); await expect(input).toHaveValue('Local conflict draft');
      const failed = page.waitForResponse(r => r.url() === api && r.request().method() === 'PATCH');
      await page.locator('[data-group-form="description"] button[type="submit"]').click(); expect((await failed).status()).toBe(409);
      await expect(input).toHaveValue('Local conflict draft');
      expect((await (await page.request.get(api)).json()).descriptionMarkdown).toBe('Remote revision');
    } finally { await page.close(); await closeTestApp(app); }
  });

  test(`${locale}: tag pickers save committed existing and new tags once`, async ({ page }) => {
    const { app, base } = await setup(page, locale);
    try {
      const { board, lanes } = await createBoard(page.request, base, { name: 'Release work', laneNames: ['Work'] });
      const ticket = await createTicket(page.request, base, board.id, { laneId: lanes[0].id, title: 'Review notes' });
      await createTag(page.request, base, board.id, { name: 'Reviewed', color: '#1f6f5f' });
      const url = `${base}/api/tickets/${ticket.id}`;
      let saves = 0; page.on('request', r => { if (r.url() === url && r.method() === 'PATCH') saves++; });
      for (const [index, modifier] of ['Control', 'Meta'].entries()) {
        await page.goto(`${base}/tickets/${ticket.id}`); await page.locator('#header-edit-button').click();
        const input = page.locator('#ticket-tag-search');
        await input.fill(index ? 'New label' : 'Reviewed');
        await expect(page.locator('#ticket-tag-options button').first()).toBeVisible();
        if (!baseline) { await input.press(`${modifier}+Enter`); expect(saves).toBe(index); await expect(page.locator('#ticket-tag-options')).toBeVisible(); }
        await input.press('Enter'); await expect(page.locator('#ticket-tag-options')).toBeHidden();
        await expect(input).toBeFocused(); if (index === 0) await capture(page, `${locale}-tag-selected`);
        if (!baseline) {
          for (const props of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { altKey: true }, { shiftKey: true }])
            await input.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, ...props });
          await input.dispatchEvent('compositionstart'); await input.press('Control+Enter'); await input.dispatchEvent('compositionend');
          expect(saves).toBe(index);
        }
        await input.press(`${modifier}+Enter`);
        if (baseline) { await expect(page.locator('#editor-form')).toBeVisible(); expect((await (await page.request.get(url)).json()).tags).toEqual([]); await capture(page, `${locale}-tag-result`); return; }
        await expect(page.locator('#editor-form')).toBeHidden(); expect(saves).toBe(index + 1);
        const names = (await (await page.request.get(url)).json()).tags.map((t: {name: string}) => t.name);
        expect(names.sort()).toEqual(index ? ['New label', 'Reviewed'] : ['Reviewed']);
        if (index === 0) await capture(page, `${locale}-tag-result`);
      }
      await page.reload(); expect((await (await page.request.get(url)).json()).tags).toHaveLength(2);
    } finally { await page.close(); await closeTestApp(app); }
  });
}
