import { expect, test, type Page } from "@playwright/test";

import { createBoard, createCompletionLane, createTag, createTicket, startTestApp, showCurrentTicket } from "./helpers.js";

async function addRelation(page: Page, type: "blocker" | "related" | "parent" | "child") {
  await page.locator("#ticket-relation-add-button").click();
  await page.locator(`[data-relation-add-type="${type}"]`).click();
}

test("ticket editor manages parent blocker and child relations", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Relation Editor Board",
      laneNames: ["Todo"],
    });
    const lane = boardPayload.lanes[0];
    const mainTicket = await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: lane.id,
      title: "Main relation ticket",
    });
    await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: lane.id,
      title: "Parent relation candidate",
      priority: 4,
    });
    await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: lane.id,
      title: "Parent relation alternate",
      priority: 3,
    });
    await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: lane.id,
      title: "Blocker relation candidate",
      priority: 3,
    });
    await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: lane.id,
      title: "Blocker relation alternate",
      priority: 1,
    });
    await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: lane.id,
      title: "Related relation candidate",
      priority: 4,
    });
    await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: lane.id,
      title: "Related relation alternate",
      priority: 1,
    });
    await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: lane.id,
      title: "Child relation candidate",
      priority: 2,
    });
    await createTag(page.request, baseUrl, boardPayload.board.id, {
      name: "Focus alpha",
      color: "#1f6f5f",
    });
    await createTag(page.request, baseUrl, boardPayload.board.id, {
      name: "Focus beta",
      color: "#1f6f5f",
    });
    const cancelTag = await createTag(page.request, baseUrl, boardPayload.board.id, {
      name: "Cancel tag",
      color: "#1f6f5f",
    });
    const taggedTicket = await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: lane.id,
      title: "Tagged cancel ticket",
      tagIds: [cancelTag.id],
    });

    await page.goto(`${baseUrl}/tickets/${taggedTicket.id}`);
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await page.locator("#header-edit-button").click();
    await expect(page.locator("#ticket-tag-summary")).toContainText("Cancel tag");
    await page.locator("[data-remove-tag-id]").click();
    await expect(page.locator("#ticket-tag-summary")).not.toContainText("Cancel tag");
    await page.locator("#cancel-edit-button").click();
    await expect(page.locator("#ux-title")).toHaveText("Discard changes?");
    await page.locator("#ux-submit-button").click();
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view-meta")).toContainText("Cancel tag");
    await page.locator("#header-edit-button").click();
    await expect(page.locator("#ticket-tag-summary")).toContainText("Cancel tag");

    await page.goto(`${baseUrl}/tickets/${mainTicket.id}`);
    await expect(page.locator("#editor-dialog")).toHaveJSProperty("open", true);
    await page.locator("#header-edit-button").click();

    await page.locator("#ticket-tag-search").focus();
    await expect(page.locator("#ticket-tag-options")).toHaveJSProperty("hidden", true);
    await page.locator("#ticket-tag-search").fill("Focus");
    await expect(page.locator("#ticket-tag-options")).toHaveJSProperty("hidden", false);
    await expect(page.locator("#ticket-tag-options .tag-picker-item.active")).toContainText("Focus alpha");
    await page.locator("#ticket-tag-search").press("ArrowDown");
    await expect(page.locator("#ticket-tag-options .tag-picker-item.active")).toContainText("Focus beta");
    await page.locator("#ticket-tag-search").press("ArrowUp");
    await expect(page.locator("#ticket-tag-options .tag-picker-item.active")).toContainText("Focus alpha");
    await page.locator("#ticket-tag-search").press("Enter");
    await expect(page.locator("#ticket-tag-summary")).toContainText("Focus alpha");
    await page.locator("#ticket-tag-search").fill("Focus");
    await expect(page.locator("#ticket-tag-options [data-tag-id]")).toHaveCount(1);
    await expect(page.locator("#ticket-tag-options")).not.toContainText("Focus alpha");
    await expect(page.locator("#ticket-tag-options")).toContainText("Focus beta");

    await addRelation(page, "parent");
    await page.locator("#ticket-parent-search").focus();
    await expect(page.locator("#ticket-parent-options")).toHaveJSProperty("hidden", true);
    await page.locator("#ticket-parent-search").fill("Parent relation");
    await expect(page.locator("#ticket-parent-options")).toHaveJSProperty("hidden", false);
    await expect(page.locator("#ticket-tag-options")).toHaveJSProperty("hidden", true);
    await expect(page.locator("#ticket-parent-options .tag-picker-item.active")).toContainText("Parent relation candidate");
    await page.locator("#ticket-parent-search").press("ArrowDown");
    await expect(page.locator("#ticket-parent-options .tag-picker-item.active")).toContainText("Parent relation alternate");
    await page.locator("#ticket-parent-search").press("ArrowUp");
    await page.locator("#ticket-parent-search").press("Enter");
    await expect(page.locator("#ticket-parent-summary")).toContainText("Parent relation candidate");

    await addRelation(page, "blocker");
    await page.locator("#ticket-blocker-search").focus();
    await expect(page.locator("#ticket-blocker-options")).toHaveJSProperty("hidden", true);
    await page.locator("#ticket-blocker-search").fill("Blocker relation");
    await expect(page.locator("#ticket-blocker-options")).toHaveJSProperty("hidden", false);
    await expect(page.locator("#ticket-parent-options")).toHaveJSProperty("hidden", true);

    const parentSaveResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/tickets/${mainTicket.id}`) &&
        response.request().method() === "PATCH",
    );
    await page.locator("#save-ticket-button").click();
    expect((await parentSaveResponse).status()).toBe(200);
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view")).toBeVisible();
    await expect(page.locator("#ticket-relations")).toContainText("Parent");
    await expect(page.locator("#ticket-relations")).toContainText("Parent relation candidate");

    await page.locator("#header-edit-button").click();
    const parentSearch = page.locator("#ticket-parent-search");
    const pending = page.locator("#editor-relation-changes");
    await parentSearch.fill("Parent relation alternate");
    await expect(page.locator("#ticket-parent-options .tag-picker-item.active")).toContainText("Parent relation alternate");
    await parentSearch.press("Enter");
    await expect(page.locator("#ticket-parent-summary")).toContainText("Parent relation alternate");
    await expect(page.locator("#ticket-parent-toggle .ticket-relation-removals")).toContainText("Parent relation candidate");
    await expect(pending).toHaveText("Relations +1 / −1");
    await page.locator("#ticket-parent-toggle [data-undo-relation-id]").click();
    await expect(page.locator("#ticket-parent-summary")).toContainText("Parent relation candidate");
    await expect(pending).toBeHidden();
    await page.locator("[data-remove-parent-id]").click();
    await expect(page.locator("#ticket-parent-summary")).not.toContainText("Parent relation candidate");

    await addRelation(page, "blocker");
    await page.locator("#ticket-blocker-search").fill("Blocker relation");
    await expect(page.locator("#ticket-blocker-options .tag-picker-item.active")).toContainText("Blocker relation candidate");
    await page.locator("#ticket-blocker-search").press("ArrowDown");
    await expect(page.locator("#ticket-blocker-options .tag-picker-item.active")).toContainText("Blocker relation alternate");
    await page.locator("#ticket-blocker-search").press("ArrowUp");
    await page.locator("#ticket-blocker-search").press("Enter");
    await expect(page.locator("#ticket-blocker-summary")).toContainText("Blocker relation candidate");
    await page.locator("#ticket-blocker-search").fill("Blocker relation");
    await expect(page.locator("#ticket-blocker-options [data-blocker-id]")).toHaveCount(1);
    await expect(page.locator("#ticket-blocker-options")).not.toContainText("Blocker relation candidate");
    await expect(page.locator("#ticket-blocker-options")).toContainText("Blocker relation alternate");
    await page.locator("[data-remove-blocker-id]").click();
    await expect(page.locator("#ticket-blocker-summary")).not.toContainText("Blocker relation candidate");
    await page.locator("#ticket-blocker-search").fill("Blocker relation");
    await page.locator("#ticket-blocker-search").press("Enter");

    await addRelation(page, "related");
    await page.locator("#ticket-related-search").fill("Related relation");
    await expect(page.locator("#ticket-related-options .tag-picker-item.active")).toContainText("Related relation candidate");
    await page.locator("#ticket-related-search").press("ArrowDown");
    await expect(page.locator("#ticket-related-options .tag-picker-item.active")).toContainText("Related relation alternate");
    await page.locator("#ticket-related-search").press("ArrowUp");
    await page.locator("#ticket-related-search").press("Enter");
    await expect(page.locator("#ticket-related-summary")).toContainText("Related relation candidate");
    await page.locator("#ticket-related-search").fill("Related relation");
    await expect(page.locator("#ticket-related-options [data-related-id]")).toHaveCount(1);
    await expect(page.locator("#ticket-related-options")).not.toContainText("Related relation candidate");
    await expect(page.locator("#ticket-related-options")).toContainText("Related relation alternate");
    await page.locator("[data-remove-related-id]").click();
    await expect(page.locator("#ticket-related-summary")).not.toContainText("Related relation candidate");
    await page.locator("#ticket-related-search").fill("Related relation");
    await page.locator("#ticket-related-search").press("Enter");

    await addRelation(page, "child");
    await page.locator("#ticket-child-search").fill("Child relation");
    await page.locator("#ticket-child-search").press("Enter");
    await expect(page.locator("#ticket-child-summary")).toContainText("Child relation candidate");
    await expect(page.locator("#ticket-parent-row")).toBeHidden();
    await expect(page.locator("#ticket-relation-add-button")).toBeHidden();
    await page.locator("#ticket-child-search").fill("Child relation");
    await expect(page.locator("#ticket-child-options [data-child-id]")).toHaveCount(0);
    await page.locator("[data-remove-child-id]").click();
    await expect(page.locator("#ticket-child-summary")).not.toContainText("Child relation candidate");
    await page.locator("#ticket-child-search").fill("Child relation");
    await page.locator("#ticket-child-search").press("Enter");

    const relationSaveResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/tickets/${mainTicket.id}`) &&
        response.request().method() === "PATCH",
    );
    await page.locator("#save-ticket-button").click();
    expect((await relationSaveResponse).status()).toBe(200);
    await showCurrentTicket(page);
    await expect(page.locator("#ticket-view")).toBeVisible();
    await expect(page.locator("#ticket-relations")).not.toContainText("Parent relation candidate");
    await expect(page.locator("#ticket-relations")).toContainText("Blocked By");
    await expect(page.locator("#ticket-relations")).toContainText("Blocker relation candidate");
    await expect(page.locator("#ticket-relations")).toContainText("Related");
    await expect(page.locator("#ticket-relations")).toContainText("Related relation candidate");
    await expect(page.locator("#ticket-relations")).toContainText("Children");
    await expect(page.locator("#ticket-relations")).toContainText("Child relation candidate");
  } finally {
    await close();
  }
});

test("staged blockers and the body draft survive opening a saved downstream ticket and a failed save", async ({ page }) => {
  test.setTimeout(60_000);
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Release work", laneNames: ["Todo"] });
    await createBoard(page.request, baseUrl, { name: "Move target", laneNames: ["Todo"] });
    const laneId = lanes[0].id;
    const done = await createCompletionLane(page.request, baseUrl, board.id);
    const oldBlocker = await createTicket(page.request, baseUrl, board.id, { laneId, title: "先に確認する / Check first" });
    const keptBlocker = await createTicket(page.request, baseUrl, board.id, { laneId: done.id, title: "完了した前提 / Completed prerequisite" });
    const newBlocker = await createTicket(page.request, baseUrl, board.id, { laneId, title: "New prerequisite" });
    const related = await createTicket(page.request, baseUrl, board.id, { laneId, title: "Release notes" });
    const subject = await createTicket(page.request, baseUrl, board.id, {
      laneId, title: "Prepare release", bodyMarkdown: "Saved content", blockerIds: [oldBlocker.id, keptBlocker.id], relatedIds: [related.id],
    });
    const downstream = await createTicket(page.request, baseUrl, board.id, {
      laneId: done.id, title: "Publish release", blockerIds: [subject.id],
    });
    await createTicket(page.request, baseUrl, board.id, {
      laneId, title: "Previous release", blockerIds: [subject.id], isArchived: true,
    });
    const url = `${baseUrl}/tickets/${subject.id}`;
    const endpoint = `${baseUrl}/api/tickets/${subject.id}`;
    const getTicket = async () => (await page.request.get(endpoint)).json();
    await page.goto(url);
    await page.locator("#header-edit-button").click();
    const attributes = await page.locator(".editor-inline-row > *").evaluateAll(fields =>
      fields.map(field => ({ top: field.getBoundingClientRect().top, left: field.getBoundingClientRect().left })));
    expect(attributes).toHaveLength(3);
    expect(new Set(attributes.map(field => field.top)).size).toBe(1);
    expect(attributes.map(field => field.left)).toEqual(attributes.map(field => field.left).sort((a, b) => a - b));
    const changeCount = page.locator("#editor-relation-changes");
    const selected = page.locator("#ticket-blocker-summary");
    const removed = page.locator("#ticket-blocker-toggle .ticket-relation-removals");
    const body = page.getByRole("textbox", { name: "Ticket body" });
    const downstreamSection = page.locator("#editor-downstream");
    const downstreamLink = downstreamSection.getByRole("link", { name: `Open #${downstream.id} Publish release in a new tab` });
    const remove = selected.getByRole("button", { name: `Remove #${oldBlocker.id} ${oldBlocker.title}` });
    const undo = removed.getByRole("button", { name: `Undo removal of #${oldBlocker.id} ${oldBlocker.title}` });
    await expect(downstreamSection.getByRole("link")).toHaveCount(2);
    await expect(downstreamSection.getByRole("button")).toHaveCount(0);
    await expect(downstreamSection.locator("li").filter({ hasText: "Publish release" })).toContainText("Resolved");
    await expect(downstreamSection.locator("li").filter({ hasText: "Previous release" })).toContainText("Paused");
    await expect(changeCount).toBeHidden();
    await selected.getByText(oldBlocker.title, { exact: true }).click();
    await expect(remove).toBeVisible();
    await expect(changeCount).toBeHidden();

    await body.fill("Unsaved release notes");
    const footer = page.locator("#editor-form .editor-actions");
    const footerGeometry = () => footer.evaluate(container => {
      const bounds = container.getBoundingClientRect();
      const buttons = [...container.querySelectorAll("button")].filter(button => button.getClientRects().length);
      return {
        height: bounds.height,
        actions: buttons.map(button => {
          const { x, y, width, height } = button.getBoundingClientRect();
          return { id: button.id, x: x - bounds.x, y: y - bounds.y, width, height };
        }),
      };
    });
    const verifyRemovalFooter = async () => {
      const cleanFooter = await footerGeometry();
      expect(cleanFooter.actions).toHaveLength(5);
      await remove.press("Enter");
      await expect(removed).toContainText("Pending removal");
      await expect(changeCount).toHaveText("Relations +0 / −1");
      const fullLabel = "Unsaved relations: 0 to add · 1 to remove";
      await expect(changeCount).toHaveAccessibleName(fullLabel);
      await expect(changeCount).toHaveAttribute("title", fullLabel);
      expect(await changeCount.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      expect(await footerGeometry()).toEqual(cleanFooter);
    };
    await verifyRemovalFooter();
    await undo.press("Enter");
    await expect(changeCount).toBeHidden();
    // Exercise a different system font and a tighter residual gap on every OS.
    const alternateFooterFont = await page.addStyleTag({ content: `
      #editor-form .editor-actions :is(button, .editor-relation-changes) {
        font-family: Arial, sans-serif;
        letter-spacing: 0.045em;
      }
    ` });
    await verifyRemovalFooter();
    await alternateFooterFont.evaluate(style => style.parentNode?.removeChild(style));
    const popup = page.waitForEvent("popup");
    await downstreamLink.press("Enter");
    const target = await popup;
    try {
      await expect(target).toHaveURL(`${baseUrl}/tickets/${downstream.id}`);
      await expect(target.locator("#editor-header-title")).toContainText("Publish release");
      expect(await target.evaluate(() => window.opener === null)).toBe(true);
    } finally { await target.close(); }
    await expect(page).toHaveURL(url);
    await expect(body).toHaveValue("Unsaved release notes");
    await expect(undo).toBeVisible();
    expect(await getTicket()).toMatchObject({ bodyMarkdown: "Saved content", blockerIds: [oldBlocker.id, keptBlocker.id] });

    await undo.press("Enter");
    await expect(remove).toBeVisible();
    await expect(changeCount).toBeHidden();
    await remove.click();
    const search = page.locator("#ticket-blocker-search");
    await search.fill("New prerequisite");
    await expect(page.locator(`[data-blocker-id="${newBlocker.id}"]`)).toBeVisible();
    await search.press("Enter");
    await expect(selected).toContainText("Pending addition");
    await expect(changeCount).toHaveText("Relations +1 / −1");
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      const contrast = await page.locator("#ticket-blocker-toggle .ticket-relation-draft-status").evaluateAll(labels => {
        const luminance = (color: string) => {
          const channels = color.match(/[\d.]+/g)!.slice(0, 3).map(value => {
            const channel = Number(value) / 255;
            return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
        };
        const ratio = (foreground: number, background: number) =>
          (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
        return labels.map(label => {
          const chip = label.parentElement!;
          const background = luminance(getComputedStyle(chip).backgroundColor);
          return {
            text: ratio(luminance(getComputedStyle(label).color), background),
            icon: ratio(luminance(getComputedStyle(chip.querySelector("button svg")!).color), background),
          };
        });
      });
      expect(contrast).toHaveLength(2);
      for (const colors of contrast) {
        expect(colors.text).toBeGreaterThanOrEqual(4.5);
        expect(colors.icon).toBeGreaterThanOrEqual(3);
      }
    }
    await page.locator("#cancel-edit-button").click();
    await expect(page.locator("#ux-title")).toHaveText("Discard changes?");
    await page.locator("#ux-cancel-button").click();
    await expect(changeCount).toHaveText("Relations +1 / −1");

    await page.route(endpoint, route => route.request().method() === "PATCH"
      ? route.fulfill({ status: 503, json: { error: "Injected relation save failure" } })
      : route.continue());
    const save = page.locator("#save-ticket-button");
    await save.click();
    await expect(page.locator("#toast")).toContainText("Injected relation save failure");
    await expect(body).toHaveValue("Unsaved release notes");
    await expect(changeCount).toHaveText("Relations +1 / −1");
    expect(await getTicket()).toMatchObject({ bodyMarkdown: "Saved content", blockerIds: [oldBlocker.id, keptBlocker.id], relatedIds: [related.id] });
    await page.unroute(endpoint);

    await save.click();
    await showCurrentTicket(page);
    const saved = { bodyMarkdown: "Unsaved release notes", blockerIds: [keptBlocker.id, newBlocker.id], relatedIds: [related.id] };
    expect(await getTicket()).toMatchObject(saved);
    await page.reload();
    await page.locator("#header-edit-button").click();
    await expect(body).toHaveValue(saved.bodyMarkdown);
    await expect(selected).toContainText("New prerequisite");
    await expect(removed).toBeHidden();
    await expect(changeCount).toBeHidden();
    await expect(downstreamLink).toBeVisible();
  } finally { await close(); }
});
