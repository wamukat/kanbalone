import { expect, test } from "@playwright/test";
import { startTestApp, createBoard, createTicket, showCurrentTicket } from "./helpers.js";

test("inline body Escape keeps changes until explicit discard", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const board = await createBoard(page.request, baseUrl, { name: "Draft safety", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.board.id, { laneId: board.lanes[0].id, title: "Draft", bodyMarkdown: "Original" });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await showCurrentTicket(page);
    await page.locator('[data-detail-edit="body"]').click();
    const draft = page.locator('[data-detail-body-input]');
    await draft.fill("Unsaved body");
    await page.keyboard.press("Escape");
    await expect(page.locator('#ux-title')).toHaveText("Discard changes?");
    await page.locator('#ux-cancel-button').click();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("Unsaved body");
    await draft.press("Escape");
    await page.locator('#ux-submit-button').click();
    await expect(page.locator('#editor-dialog')).toHaveJSProperty('open', true);
    await expect(page.locator('[data-detail-edit="body"]')).toBeFocused();
    expect((await (await page.request.get(`${baseUrl}/api/tickets/${ticket.id}`)).json()).bodyMarkdown).toBe("Original");

    await showCurrentTicket(page);
    await expect(page.locator('#ticket-view-body')).toContainText("Original");
    await expect(draft).toHaveCount(0);
  } finally { await close(); }
});

test("full editor protects changes on outside click and Back, saved edits close without confirmation", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const board = await createBoard(page.request, baseUrl, { name: "Draft safety", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.board.id, { laneId: board.lanes[0].id, title: "Draft", bodyMarkdown: "Original" });
    await page.goto(`${baseUrl}/boards/${board.board.id}`);
    await page.getByRole('button', { name: 'Draft', exact: true }).click();
    await page.locator('#header-edit-button').click();
    await page.locator('#ticket-body').fill('Keep this');
    await page.mouse.click(5, 5);
    await expect(page.locator('#ux-title')).toHaveText('Discard changes?');
    await page.locator('#ux-cancel-button').click();
    await expect(page.locator('#ticket-body')).toHaveValue('Keep this');
    await page.goBack();
    await expect(page.locator('#ux-dialog')).toHaveJSProperty('open', true);
    await expect(page.locator('#ux-title')).toHaveText('Discard changes?');
    await page.locator('#ux-cancel-button').click();
    await expect(page).toHaveURL(`${baseUrl}/tickets/${ticket.id}`);
    await expect(page.locator('#ticket-body')).toHaveValue('Keep this');
    await page.locator('#editor-form').getByRole('button', {name:'Save',exact:true}).click();
    await showCurrentTicket(page);
    await expect(page.locator('#ticket-view-body')).toContainText('Keep this');
    // The detail updates before the post-save board refresh releases the saving guard.
    await expect(page.locator('#editor-form')).toHaveJSProperty('inert', false);
    await page.keyboard.press('Escape');
    await expect(page.locator('#editor-dialog')).toHaveJSProperty('open', false);
    await expect(page.locator('#ux-dialog')).toHaveJSProperty('open', false);
  } finally { await close(); }
});

test("failed inline save and comment refresh preserve the body draft", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const board = await createBoard(page.request, baseUrl, { name: "Failed save", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.board.id, { laneId: board.lanes[0].id, title: "Draft", bodyMarkdown: "Original" });
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await showCurrentTicket(page);
    await page.locator('[data-detail-edit="body"]').click();
    await page.locator('[data-detail-body-input]').fill('Recoverable draft');
    await page.route(`**/api/tickets/${ticket.id}`, async route => {
      if (route.request().method() === 'PATCH') await route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'Test save failure'})});
      else await route.continue();
    });
    await page.locator('[data-detail-save-body]').click();
    await expect(page.locator('#editor-save-state')).toHaveText('Save failed');
    await page.locator('[data-detail-body-input]').press('Escape');
    await expect(page.locator('#ux-title')).toHaveText('Discard changes?');
    await page.locator('#ux-cancel-button').click();
    await expect(page.locator('[data-detail-body-input]')).toHaveValue('Recoverable draft');
    await page.locator('#comment-compose-toggle').click();
    await page.locator('#comment-body').fill('Review note');
    await page.locator('#save-comment-button').click();
    await expect(page.locator('#ticket-comments')).toContainText('Review note');
    await expect(page.locator('[data-detail-body-input]')).toHaveValue('Recoverable draft');
    await page.locator('#header-edit-button').click();
    await expect(page.locator('#ux-title')).toHaveText('Discard changes?');
    await page.locator('#ux-cancel-button').click();
    await expect(page.locator('[data-detail-body-input]')).toHaveValue('Recoverable draft');
  } finally { await close(); }
});

test("inline body is readonly during save, preventing a later draft from being lost", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  try {
    const board = await createBoard(page.request, baseUrl, { name: 'Slow save', laneNames: ['Todo'] });
    const ticket = await createTicket(page.request, baseUrl, board.board.id, {laneId:board.lanes[0].id,title:'Slow',bodyMarkdown:'Original'});
    await page.goto(`${baseUrl}/tickets/${ticket.id}`);
    await showCurrentTicket(page);
    await page.locator('[data-detail-edit="body"]').click();
    await page.locator('[data-detail-body-input]').fill('Submitted draft');
    await page.route(`**/api/tickets/${ticket.id}`, async route => {
      if (route.request().method() === 'PATCH') await gate;
      await route.continue();
    });
    await page.locator('[data-detail-save-body]').click();
    await expect(page.locator('[data-detail-body-input]')).toHaveJSProperty('readOnly',true);
    await page.locator('[data-detail-body-input]').press('Escape');
    await expect(page.locator('#editor-dialog')).toHaveJSProperty('open',true);
    await page.locator('#comment-compose-toggle').click();
    await page.locator('#comment-body').fill('Note during save');
    await page.locator('#save-comment-button').click();
    await expect(page.locator('#ticket-comments')).toContainText('Note during save');
    await expect(page.locator('[data-detail-body-input]')).toHaveValue('Submitted draft');
    await expect(page.locator('[data-detail-body-input]')).toHaveJSProperty('readOnly', true);
    release();
    await expect(page.locator('#ticket-view-body')).toContainText('Submitted draft');
    await expect(page.locator('[data-detail-body-input]')).toHaveCount(0);
  } finally { release(); await close(); }
});

for (const commentFails of [false, true]) {
  test(`inline body retry clears only its own failure toast (comment fails: ${commentFails})`, async ({ page }) => {
    const { baseUrl, close } = await startTestApp(page);
    let releaseRetry = () => {};
    const retryGate = new Promise<void>(resolve => { releaseRetry = resolve; });
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Draft retry", laneNames: ["Todo"] });
      const ticket = await createTicket(page.request, baseUrl, board.id, {
        laneId: lanes[0].id, title: "Retry", bodyMarkdown: "Original",
      });
      const ticketPath = `${baseUrl}/api/tickets/${ticket.id}`;
      const storedBody = async () => (await (await page.request.get(ticketPath)).json()).bodyMarkdown;
      let attempts = 0;
      await page.route(ticketPath, async route => {
        if (route.request().method() === "PATCH") {
          attempts++;
          if (attempts <= 2) {
            await route.fulfill({ status: 500, json: { error: `Body failure ${attempts}` } });
            return;
          }
          await retryGate;
        }
        await route.continue();
      });
      await page.goto(`${baseUrl}/tickets/${ticket.id}`);
      await showCurrentTicket(page);
      await page.locator('[data-detail-edit="body"]').click();
      const input = page.locator('[data-detail-body-input]');
      const save = page.locator("[data-detail-save-body]");
      const toast = page.locator("#toast");
      await input.fill("Retry draft");
      for (let attempt = 1; attempt <= 2; attempt++) {
        await save.click();
        await expect(toast).toHaveText(`Body failure ${attempt}`);
        await expect(toast).toBeVisible();
        await expect(input).toHaveValue("Retry draft");
        expect(await storedBody()).toBe("Original");
      }
      await save.click();
      await expect(input).toHaveJSProperty("readOnly", true);
      if (commentFails) {
        await page.route(`${ticketPath}/comments`, async route => {
          if (route.request().method() === "POST") {
            await route.fulfill({ status: 500, json: { error: "Comment failure" } });
          } else {
            await route.continue();
          }
        });
        await page.locator("#comment-compose-toggle").click();
        await page.locator("#comment-body").fill("Separate comment");
        await page.locator("#save-comment-button").click();
        await expect(toast).toHaveText("Comment failure");
      }
      releaseRetry();
      await expect(page.locator("#editor-save-state")).toHaveText("Saved");
      if (commentFails) {
        await expect(toast).toHaveText("Comment failure");
        await expect(toast).toBeVisible();
      } else {
        await expect(toast).toBeHidden({ timeout: 500 });
      }
      expect(attempts).toBe(3);
      expect(await storedBody()).toBe("Retry draft");
      await page.reload();
      await showCurrentTicket(page);
      await expect(page.locator("#ticket-view-body")).toContainText("Retry draft");
    } finally { releaseRetry(); await close(); }
  });
}
