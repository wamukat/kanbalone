import { test, expect } from '@playwright/test';
import path from 'node:path';
import { buildApp, closeTestApp, createDbFile, getFreePort, createBoard, createCompletionLane, createTicket, createTag, startTestApp, updateTicket } from './helpers.js';
const baseline = Boolean(process.env.EVIDENCE_BASELINE_PUBLIC);
for (const locale of ['ja', 'en']) test(`${locale}: Group shares List metadata while preserving family actions`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(value => localStorage.setItem('kanbalone:language', value), locale);
  const app = buildApp({ dbFile: createDbFile(), staticDir: process.env.EVIDENCE_BASELINE_PUBLIC || path.join(process.cwd(), 'public') });
  await app.listen({ host: '127.0.0.1', port: await getFreePort() });
  const base = `http://127.0.0.1:${(app.server.address() as {port:number}).port}`;
  try {
    const { board, lanes } = await createBoard(page.request, base, { name: '製品開発', laneNames: ['未着手', '作業中', 'レビュー', '完了'] });
    const group = await (await page.request.post(`${base}/api/boards/${board.id}/groups`, { data: { name: '次回リリース', descriptionMarkdown: '日々の操作を揃え、保存と確認をスムーズにする。' } })).json();
    await page.request.post(`${base}/api/boards/${board.id}/groups`, { data: { name: '運用改善' } });
    const tags = [];
    for (const [name,color] of [['UI','#1f6f5f'],['品質','#6b65a8'],['文書','#8a652d']]) tags.push(await createTag(page.request, base, board.id, {name,color}));
    const parent = await createTicket(page.request, base, board.id, { laneId: lanes[1].id, groupId: group.id, title: 'チケット編集の操作を統一する', priority: 3, tagIds: [tags[0].id] });
    const child = await createTicket(page.request, base, board.id, { laneId: lanes[2].id, parentTicketId: parent.id, title: 'タグ選択後の保存操作を揃える', priority: 3, tagIds: [tags[0].id] });
    const child2 = await createTicket(page.request, base, board.id, { laneId: lanes[1].id, parentTicketId: parent.id, title: 'グループの下書きを保持する', tagIds: [tags[0].id] });
    const blocked = await createTicket(page.request, base, board.id, { laneId: lanes[0].id, groupId: group.id, title: 'キーボード操作を確認する', blockerIds: [child2.id], tagIds: [tags[1].id] });
    await createTicket(page.request, base, board.id, { laneId: lanes[0].id, groupId: group.id, title: 'リリースノートを更新する', priority: 1, tagIds: [tags[2].id] });
    await createTicket(page.request, base, board.id, { laneId: lanes[3].id, groupId: group.id, title: 'ボタンの配置を統一する', tagIds: [tags[0].id] });
    const link = await page.request.post(`${base}/api/tickets/${child.id}/change-request-links`, {data:{url:'https://github.com/example/product/pull/42'}}); expect(link.ok()).toBe(true);
    await page.goto(`${base}/boards/${board.id}/group`);
    await expect(page.locator('.group-ticket-row')).toHaveCount(6);
    if (process.env.EVIDENCE_DIR) await page.screenshot({path:`${process.env.EVIDENCE_DIR}/${locale}-group.png`});
    if (baseline) return;
    await expect(page.locator(".group-ticket-row.list-row")).toHaveCount(0);
    const row = (id:number) => page.locator(`[data-group-row-id="${id}"]`);
    await expect(row(child.id).locator('.list-remote-ref-row')).toContainText('example/product#42');
    await expect(row(blocked.id).locator('.group-ticket-blockers')).toContainText(`#${child2.id}`);
    await expect(page.locator('.group-list-header > [role="columnheader"]')).toHaveCount(4);
    await expect(page.locator(".group-list-header > div").nth(1)).toHaveText(locale === "ja" ? "優先度" : "Priority");
    await expect(page.locator(".group-ticket-row").first().locator(".group-ticket-priority + .group-ticket-meta")).toBeVisible();
    const columnStarts = await page.locator('.group-list-header, .group-ticket-row').evaluateAll(rows =>
      rows.map(row => Array.from(row.children, cell => cell.getBoundingClientRect().left)));
    for (const starts of columnStarts) {
      expect(starts).toHaveLength(4);
      starts.forEach((left, index) => expect(left).toBeCloseTo(columnStarts[0][index], 1));
    }
    expect((await row(child.id).locator('.group-ticket-title').boundingBox())!.x).toBeGreaterThan((await row(parent.id).locator('.group-ticket-title').boundingBox())!.x);
    await expect(page.locator('[data-group-remove]')).toHaveCount(4);
    await row(blocked.id).locator('[data-open-ticket-id]').focus(); await page.keyboard.press('Enter');
    await expect(page.locator('#header-edit-button')).toBeVisible(); await page.keyboard.press('Escape');
    await expect(row(blocked.id).locator('[data-open-ticket-id]')).toBeFocused();
    await page.request.patch(`${base}/api/tickets/${blocked.id}`, {data:{title:'Keyboard verification updated'}});
    await expect(row(blocked.id)).toContainText('Keyboard verification updated');
    await expect(row(blocked.id).locator('[data-open-ticket-id]')).toBeFocused();
    // API-only updates must invalidate retained rows without a manual reload.
    const outside = await createTicket(page.request, base, board.id, {laneId:lanes[0].id,title:'Dependency outside the Group'});
    await page.request.patch(`${base}/api/tickets/${blocked.id}`, {data:{blockerIds:[outside.id]}});
    await expect(row(blocked.id).locator('.group-ticket-blockers button')).toHaveAttribute('title',/Dependency outside/);
    await page.request.post(`${base}/api/tickets/${child.id}/change-request-links`, {data:{url:'https://github.com/example/product/pull/43'}});
    await expect(row(child.id).locator('.list-remote-ref-row')).toContainText('example/product#43');
    const hierarchy = async (selector: string, group: boolean) => page.locator(selector).evaluate((cell, group) => {
      // Group places the selection controls inside the title cell. List has a separate column.
      const controls = group ? cell.querySelector('.group-ticket-selection')!.getBoundingClientRect().width : 0;
      const left = cell.getBoundingClientRect().left + (group ? controls + parseFloat(getComputedStyle(cell).columnGap) : 0);
      return ['.ticket-hierarchy-icon', '.ticket-hierarchy-id', '.list-ticket-title'].map(part => {
        const box = cell.querySelector(part)!.getBoundingClientRect();
        return { left: box.left - left, width: part === '.list-ticket-title' ? null : box.width };
      });
    }, group);
    const groupTitle = await hierarchy(`[data-group-row-id="${child.id}"] .ticket-hierarchy-cell`, true);
    await page.locator('[data-view-mode="list"]').click();
    const listCell = page.locator(`[data-list-row-ticket-id="${child.id}"] .list-tag-cell`);
    await expect(listCell.locator('.tag > [aria-hidden="true"]')).toHaveText(tags[0].name);
    await expect(listCell.locator('.list-ticket-external-ref')).toHaveCount(2);
    expect(await hierarchy(`[data-list-row-ticket-id="${child.id}"] .ticket-hierarchy-cell`, false)).toEqual(groupTitle);
    await expect(page.locator('[data-list-sort-key="tags"]')).toContainText(locale === 'ja' ? 'タグ / 参照' : 'Tags / References');
    const listGeometry = await page.locator('.list-grid .list-header, .list-grid .list-row').evaluateAll(rows => rows.map(row => ({
      height: row.getBoundingClientRect().height,
      cells: Array.from(row.children, cell => ({ left: cell.getBoundingClientRect().left, width: cell.getBoundingClientRect().width })),
    })));
    for (const item of listGeometry.slice(1)) {
      expect(item.height).toBeGreaterThanOrEqual(52);
      item.cells.forEach((cell, index) => expect(cell.left).toBeCloseTo(listGeometry[0].cells[index].left, 1));
      expect(item.cells[1].width).toBeGreaterThan(item.cells[3].width);
    }
    const childSelection = page.locator(`.list-row [data-list-ticket-id="${child.id}"]`);
    await childSelection.check();
    await page.setViewportSize({ width: 930, height: 1000 });
    const narrowTitle = page.locator(`[data-list-row-ticket-id="${child.id}"] .list-ticket-title`);
    await expect(narrowTitle).toBeVisible();
    expect((await narrowTitle.boundingBox())!.width).toBeGreaterThan(100);
    expect((await page.locator(`[data-list-row-ticket-id="${child.id}"] .ticket-hierarchy-copy`).boundingBox())!.width).toBeGreaterThan(300);
    await expect(listCell.locator('.list-ticket-external-ref')).toHaveCount(2);
    await expect(childSelection).toBeChecked();
    await expect(childSelection).toBeFocused();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(childSelection).toBeFocused();
    await childSelection.uncheck();
    await page.locator('[data-view-mode="group"]').click();
    await page.locator('#search-input').fill(`#${parent.id}`);
    await expect(row(child.id)).toHaveCount(0);
    await expect(row(child2.id)).toHaveCount(0);
    const remove = row(parent.id).locator('[data-group-remove]');
    const removeLabel = locale === 'ja' ? `3 件をグループから解除（この行 #${parent.id} とその親子が対象）` : `Remove 3 tickets from Group · this row #${parent.id} and related tickets`;
    await expect(remove).toHaveAttribute('title', removeLabel);
    await expect(remove).toHaveAccessibleName(removeLabel);
    const actionBox = await remove.boundingBox();
    const rowBox = await row(parent.id).boundingBox();
    await remove.hover();
    expect(await remove.boundingBox()).toEqual(actionBox);
    expect(await row(parent.id).boundingBox()).toEqual(rowBox);
    await remove.press('Enter');
    await expect(page.locator('#ux-fields li')).toHaveCount(3);
    await page.locator('#ux-cancel-button').click();
    expect((await (await page.request.get(`${base}/api/tickets/${child.id}`)).json()).groupId).toBe(group.id);
    await expect(remove).toBeFocused();
    const membershipPath = `/api/boards/${board.id}/group-memberships`;
    const preview = page.waitForResponse(response => response.url().endsWith(membershipPath + '/preview') && response.request().method() === 'POST');
    await remove.click();
    const impact = await (await preview).json();
    expect(impact.changedTicketIds).toEqual([parent.id, child.id, child2.id]);
    const save = page.waitForResponse(response => response.url().endsWith(membershipPath) && response.request().method() === 'PATCH');
    await page.locator('#ux-submit-button').click();
    const savedResponse = await save;
    expect(savedResponse.ok()).toBe(true);
    expect(savedResponse.request().postDataJSON()).toMatchObject({ ticketIds: [parent.id], groupId: null, expectedToken: impact.expectedToken });
    await expect(row(parent.id)).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#search-input')).toHaveValue(`#${parent.id}`);
    await expect(row(parent.id)).toHaveCount(0);
    await page.locator('#search-clear-button').click();
    await expect(page.locator('.group-ticket-row')).toHaveCount(3);
    for (const id of [parent.id, child.id, child2.id]) {
      const saved = await (await page.request.get(`${base}/api/tickets/${id}`)).json();
      expect(saved).toMatchObject({ groupId: null, parentTicketId: id === parent.id ? null : parent.id });
    }
  } finally {await page.close();await closeTestApp(app);}
});

test("Group keeps all ticket metadata readable under its title", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: "dark" });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const laneName = "Review the live migration before publishing the release notes";
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Metadata layout", laneNames: [laneName] });
    const done = await createCompletionLane(page.request, baseUrl, board.id);
    const group = await (await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, { data: { name: "Release" } })).json();
    const open = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Open dependency" });
    const resolved = await createTicket(page.request, baseUrl, board.id, { laneId: done.id, title: "Resolved dependency", groupId: group.id });
    const archived = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Archived dependency" });
    const archivedDone = await createTicket(page.request, baseUrl, board.id, { laneId: done.id, title: "Archived completed", groupId: group.id, isArchived: true });
    const unavailable = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Dependency with omitted read projection" });
    const short = await createTag(page.request, baseUrl, board.id, { name: "Release", color: "#336699" });
    const longTag = await createTag(page.request, baseUrl, board.id, { name: "LongReleaseTag".repeat(5) });
    const parent = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Parent checklist", groupId: group.id, tagIds: [short.id] });
    const text = "Review the change, run the browser checks, and update the release notes. ".repeat(4).trim();
    const child = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: text, parentTicketId: parent.id, priority: 2,
      tagIds: [short.id, longTag.id], blockerIds: [open.id, resolved.id, archived.id, unavailable.id],
    });
    await updateTicket(page.request, baseUrl, archived.id, { isArchived: true });
    const empty = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Plain ticket", groupId: group.id });
    const owner = "release-documentation-owner";
    const project = "migration-and-release-notes-review";
    for (const url of [`https://github.com/${owner}/${project}/pull/42`, `https://gitlab.com/${owner}/${project}/-/merge_requests/13`]) {
      const response = await page.request.post(`${baseUrl}/api/tickets/${child.id}/change-request-links`, { data: { url } });
      expect(response.status(), await response.text()).toBe(200);
    }
    // Supply the synthetic linked issue and omit one blocker summary in the read projection.
    // The real blocker ID and change-request links remain stored.
    await page.route(`**/api/boards/${board.id}/group-tickets?**`, async route => {
      const response = await route.fetch();
      const body = await response.json();
      for (const ticket of body.tickets) {
        if (ticket.id !== child.id) continue;
        ticket.remote = { provider: "github", displayRef: `${owner}/${project}#18`, url: `https://github.com/${owner}/${project}/issues/18` };
        ticket.blockerReferences = ticket.blockerReferences.filter((reference: { id: number }) => reference.id !== unavailable.id);
      }
      await route.fulfill({ response, json: body });
    });
    const row = (id: number) => page.locator(`[data-group-row-id="${id}"]`);
    const blockers = row(child.id).locator(".group-ticket-blockers");
    await page.goto(`${baseUrl}/boards/${board.id}/group`);
    await expect(row(child.id).locator(".list-ticket-title")).toHaveText(text);
    await expect(row(child.id).locator(".group-ticket-meta")).toHaveText(laneName);
    await expect(row(child.id).locator(".group-ticket-priority")).toHaveText("Medium");
    await expect(row(child.id).locator(".group-ticket-tags .tag")).toHaveCount(2);
    await expect(row(child.id).locator(".list-ticket-remote-ref")).toContainText("#18");
    await expect(row(child.id).locator(".list-ticket-external-ref")).toHaveCount(2);
    await expect(row(child.id).locator(".list-remote-ref-row a, .list-remote-ref-row button")).toHaveCount(0);
    await expect(row(empty.id).locator(".ticket-hierarchy-notes")).toHaveCount(0);

    await expect(blockers.getByRole("button")).toHaveCount(3);
    await expect(blockers.locator(".group-blocker-waiting")).toHaveCount(1);
    await expect(blockers.locator(`[data-open-ticket-id="${open.id}"]`)).toHaveAccessibleName(`#${open.id} Open dependency (Open)`);
    await expect(blockers.locator(`[data-open-ticket-id="${resolved.id}"]`)).toHaveCSS("text-decoration-line", "line-through");
    const archivedLink = blockers.locator(`[data-open-ticket-id="${archived.id}"]`);
    await expect(archivedLink).toHaveAttribute("title", "Archived dependency (Open, Archived)");
    await expect(archivedLink.locator("..")).toContainText("Open, Archived");
    await expect(blockers.locator(".list-blocker-unavailable")).toContainText(`(#${unavailable.id}) Status unavailable`);
    await expect(blockers.locator(`[data-open-ticket-id="${unavailable.id}"]`)).toHaveCount(0);

    const geometry = await row(child.id).evaluate(element => {
      const title = element.querySelector(".list-ticket-title")!;
      const origin = title.getBoundingClientRect();
      const rows = Array.from(element.querySelectorAll(".ticket-hierarchy-notes > div"), metadata => metadata.getBoundingClientRect());
      const range = document.createRange();
      range.selectNodeContents(title);
      const lines = Array.from(range.getClientRects());
      const lane = element.querySelector(".group-ticket-meta > span")!.getBoundingClientRect();
      const priority = element.querySelector<HTMLElement>(".ticket-priority-badge")!;
      const priorityLabel = priority.lastElementChild as HTMLElement;
      range.selectNodeContents(priorityLabel);
      const priorityLines = range.getClientRects().length;
      return {
        noteOffsets: rows.map(metadata => metadata.left - origin.left),
        notesGap: rows[0].top - origin.bottom,
        wrapOffsets: lines.map(line => line.left - origin.left),
        laneHeight: lane.height,
        priorityFits: priority.scrollWidth <= priority.clientWidth && priorityLabel.scrollWidth <= priorityLabel.clientWidth,
        priorityLines,
        rowHeight: element.getBoundingClientRect().height,
      };
    });
    expect(geometry.noteOffsets).toEqual([0, 0, 0]);
    expect(geometry.notesGap).toBe(6);
    expect(geometry.wrapOffsets.every(offset => Math.abs(offset) < 0.5)).toBe(true);
    expect(geometry.wrapOffsets.length).toBeGreaterThan(1);
    expect(geometry.laneHeight).toBeGreaterThan(25);
    expect(geometry.priorityFits).toBe(true);
    expect(geometry.priorityLines).toBe(1);
    expect(geometry.rowHeight).toBeGreaterThan(76);
    const shortLane = row(resolved.id).locator(".group-ticket-meta > span:first-child");
    await expect(shortLane).toHaveText("Accepted");
    expect(await shortLane.evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length;
    })).toBe(1);
    await expect(row(resolved.id).locator(".group-ticket-meta .ticket-status-icon-resolved")).toHaveAttribute("aria-label", "Resolved");
    await page.locator("#include-archived-filter").click();
    await expect(row(archivedDone.id).locator(".group-ticket-meta .ticket-status-icon")).toHaveCount(2);
    await expect(row(archivedDone.id).locator(".ticket-status-icon-archived")).toHaveAttribute("aria-label", "Archived");
    await archivedLink.press("Enter");
    await expect(page.locator("#editor-header-title")).toHaveText("Archived dependency");
    await page.keyboard.press("Escape");
    await expect(archivedLink).toBeFocused();

    await page.locator("#search-input").fill(`#${child.id}`);
    await expect(row(parent.id)).toHaveClass(/group-ticket-context/);
    await expect(row(parent.id).locator("button, a, .group-ticket-tags")).toHaveCount(0);
    await expect(page.locator(".group-result-count")).toContainText("1 reference parent");
    const saved = await (await page.request.get(`${baseUrl}/api/tickets/${child.id}`)).json();
    expect(saved).toMatchObject({ parentTicketId: parent.id, groupId: group.id, blockerIds: [open.id, resolved.id, archived.id, unavailable.id], remote: null });
    expect(saved.externalReferences).toHaveLength(2);
  } finally { await close(); }
});
