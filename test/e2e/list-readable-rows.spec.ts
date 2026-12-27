import { expect, test, type Locator } from "@playwright/test";
import { createBoard, createCompletionLane, createTicket, startTestApp, updateTicket } from "./helpers.js";

test("wide list titles keep the same tickets, hierarchy, sort and selection", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "List widths", laneNames: ["Work"] });
    const parent = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, priority: 1, title: "Parent title with enough words to wrap in the regular layout ".repeat(3),
    });
    const child = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, priority: 4, parentTicketId: parent.id, title: "Child title",
    });
    await page.goto(`${baseUrl}/boards/${board.id}/list`);
    const wide = page.getByRole("button", { name: "Wide titles" });
    const checkbox = page.locator(`[data-list-ticket-id="${child.id}"]`);
    const row = (id: number) => page.locator(`[data-list-row-ticket-id="${id}"]`);
    const title = row(parent.id).locator(".ticket-hierarchy-cell");
    const titleWidth = async () => (await title.boundingBox())!.width;
    const order = () => page.locator("[data-list-row-ticket-id]").evaluateAll(rows => rows.map(element => element.getAttribute("data-list-row-ticket-id")));
    await expect(wide).toBeVisible();
    const defaultWidth = await titleWidth();
    const wideBounds = await wide.boundingBox();
    await checkbox.check();
    await expect(page.locator(".list-selected-actions")).toBeVisible();
    expect(await wide.boundingBox()).toEqual(wideBounds);
    await wide.press("Enter");
    await expect(wide).toBeFocused();
    await expect(wide).toHaveAttribute("aria-pressed", "true");
    expect(await titleWidth()).toBeGreaterThan(defaultWidth + 80);
    await expect(row(child.id).locator(".ticket-hierarchy-cell-child")).toBeVisible();
    await expect(checkbox).toBeChecked();
    expect(await order()).toEqual([String(parent.id), String(child.id)]);
    const priority = page.locator('[data-list-sort-key="priority"]');
    await priority.click();
    await priority.click();
    expect(await order()).toEqual([String(child.id), String(parent.id)]);
    await wide.press("Enter");
    await expect(wide).toBeFocused();
    await expect(wide).toHaveAttribute("aria-pressed", "false");
    expect(await titleWidth()).toBeCloseTo(defaultWidth, 0);
    expect(await order()).toEqual([String(child.id), String(parent.id)]);
    await expect(checkbox).toBeChecked();
    const parentTitle = row(parent.id).locator(".list-ticket-link");
    const childTitle = row(child.id).locator(".list-ticket-link");
    await childTitle.press("ArrowDown");
    await expect(parentTitle).toBeFocused();
    const saved = await (await page.request.get(`${baseUrl}/api/tickets/${child.id}`)).json();
    expect(saved.parentTicketId).toBe(parent.id);
    expect(saved.priority).toBe(4);
  } finally {
    await close();
  }
});

test("List measures complex rows without clipping and preserves a deep anchor", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1024, height: 768 });
    const tags = Array.from({ length: 8 }, (_, index) => ({
      id: index + 1, name: `復元後の添付ファイル確認項目 ${index + 1}`, color: "#276b59",
    }));
    const haystack = "復元資料を確認担当者に渡す前に、チケットと画像をそれぞれ照合する。";
    const records = Array.from({ length: 180 }, (_, index) => {
      const n = index + 1;
      return {
        id: n, laneId: n === 2 ? 2 : 1, position: n,
        title: [1, 2, 87].includes(n) ? `Review ${n} ${haystack.repeat(3)}` : `Review ${n}`,
        bodyMarkdown: "", priority: 2, isResolved: n === 2, isArchived: false, parentTicketId: null, groupId: null,
        tags: [1, 2, 87].includes(n) ? tags : [], comments: [], blockerIds: [],
      };
    });
    const imported = await page.request.post(`${baseUrl}/api/boards/import`, { data: {
      formatVersion: 2, board: { name: "Readable rows" }, tags, groups: [],
      lanes: [{ id: 1, name: "Work", position: 0, isCompletionLane: false },
        { id: 2, name: "Done", position: 1, isCompletionLane: true }],
      tickets: records,
    } });
    expect(imported.status(), await imported.text()).toBe(201);
    const fixture = await imported.json();
    const matching: Array<{ title: string; id: number }> =
      (await (await page.request.get(`${baseUrl}/api/boards/${fixture.board.id}/tickets`)).json()).tickets;
    const ids = Object.fromEntries(matching.map(ticket => [ticket.title.split(" ")[1], ticket.id] as const));
    const row = (ordinal: number) => page.locator(`.list-row[data-list-row-ticket-id="${ids[ordinal]}"]`);
    const viewport = page.locator(".list-viewport");
    await page.goto(`${baseUrl}/boards/${fixture.board.id}/list`);
    await expect(page.getByRole("table", { name: "Ticket list" })).toHaveAttribute("aria-rowcount", "181");
    await expect(page.getByRole("checkbox", { name: "Select all matching tickets" })).toBeVisible();
    await expect(page.locator(".list-result-count")).toHaveText("180 tickets");
    const short = await row(3).evaluate(element => {
      const style = getComputedStyle(element);
      const title = getComputedStyle(element.querySelector(".list-ticket-title")!);
      return {
        height: element.getBoundingClientRect().height,
        verticalPadding: [style.paddingTop, style.paddingBottom],
        title: [title.fontSize, title.lineHeight, title.fontWeight],
      };
    });
    expect(short).toEqual({ height: 52, verticalPadding: ["8px", "8px"], title: ["14px", "21px", "600"] });
    for (const ordinal of [1, 2]) {
      const element = row(ordinal);
      await expect(element.locator(".tag")).toHaveCount(8);
      await expect(element.locator(".tag").last()).toContainText(tags.at(-1)!.name);
      const geometry = await element.evaluate(item => {
        const bounds = item.getBoundingClientRect();
        const terms = [...item.querySelectorAll(".list-ticket-title, .list-tag-row .tag")];
        return { height: bounds.height, contained: terms.every(term => {
          const rect = term.getBoundingClientRect();
          return rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1 &&
            rect.right <= bounds.right + 1 && term.scrollWidth <= term.clientWidth + 1;
        }) };
      });
      expect(geometry.height).toBeGreaterThan(64);
      expect(geometry.contained).toBe(true);
    }

    const deep = row(87);
    // Scroll through measured rows: compact layouts need more than the minimum height.
    await expect.poll(async () => {
      if (await deep.count()) return true;
      await viewport.evaluate(element => { element.scrollTop += element.clientHeight; });
      return false;
    }, { timeout: 15_000, intervals: [100] }).toBe(true);
    await deep.evaluate(element => {
      const root = element.closest(".list-viewport")!;
      root.scrollTop += element.getBoundingClientRect().top - root.getBoundingClientRect().top + 105;
    });
    const top = () => deep.evaluate(element =>
      element.getBoundingClientRect().top - element.closest(".list-viewport")!.getBoundingClientRect().top);
    await expect.poll(top).toBeLessThan(-100);
    const before = await top();
    const replacement = `Review 87 改訂 ${haystack.repeat(4)}`;
    await updateTicket(page.request, baseUrl, ids[87], { title: replacement });
    await expect(deep.locator(".list-ticket-title")).toHaveText(replacement);
    await expect.poll(async () => Math.abs((await top()) - before)).toBeLessThan(2);

    const checkbox = deep.getByRole("checkbox", { name: `Select ticket #${ids[87]} ${replacement}` });
    await checkbox.check();
    await expect(checkbox).toBeFocused();
    await expect(page.locator(".list-selection-count").first()).toHaveText("1 selected");
    await page.setViewportSize({ width: 930, height: 768 });
    await expect(checkbox).toBeFocused();
    await expect(checkbox).toBeChecked();
    await page.setViewportSize({ width: 1180, height: 768 });
    await expect(checkbox).toBeFocused();
    await expect(checkbox).toBeChecked();
    const visibleCount = () => page.locator(".list-window .list-row").count();
    expect(await visibleCount()).toBeLessThan(50);

    await viewport.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(row(180)).toBeAttached();
    await expect.poll(() => viewport.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
    expect(await visibleCount()).toBeLessThan(50);
    await expect.poll(() => viewport.evaluate(element => {
      const { top, bottom } = element.getBoundingClientRect();
      const rows = Array.from(element.querySelectorAll(".list-row"), row => ({
        index: Number(row.getAttribute("aria-rowindex")),
        rect: row.getBoundingClientRect(),
      })).filter(({ rect }) => rect.bottom > top && rect.top < bottom);
      return rows.length > 1 && rows.every(({ index, rect }, i) => {
        const previous = rows[i - 1];
        return !previous || (index === previous.index + 1 && Math.abs(rect.top - previous.rect.bottom) <= 1);
      });
    })).toBe(true);
    const kept = await page.request.get(`${baseUrl}/api/tickets/${ids[87]}`);
    expect((await kept.json()).title).toBe(replacement);
  } finally {
    await close();
  }
});

function priorityColors(badge: Locator) {
  return badge.evaluate(element => {
    const style = getComputedStyle(element);
    const opacity = Number(getComputedStyle(element.closest(".list-row")!).opacity);
    const canvas = document.createElement("canvas");
    canvas.width = 3;
    canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    // Open badges can be translucent. Composite them over the List surface.
    ctx.fillStyle = getComputedStyle(element.closest(".list-board")!).backgroundColor;
    ctx.fillRect(0, 0, 3, 1);
    ctx.fillStyle = getComputedStyle(element.closest(".list-row")!).backgroundColor;
    ctx.fillRect(0, 0, 2, 1);
    ctx.filter = style.filter;
    ctx.fillStyle = style.color;
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = style.backgroundColor;
    ctx.fillRect(1, 0, 1, 1);
    const pixels = ctx.getImageData(0, 0, 3, 1).data;
    const gray = pixels[0] === pixels[1] && pixels[1] === pixels[2]
      && pixels[4] === pixels[5] && pixels[5] === pixels[6];
    const linear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    const luminance = (offset: number) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, channel) => {
      const value = (pixels[offset + channel] * opacity + pixels[8 + channel] * (1 - opacity)) / 255;
      return sum + weight * linear(value);
    }, 0);
    const [darkest, lightest] = [luminance(0), luminance(4)].sort((a, b) => a - b);
    return { gray, contrast: (lightest + 0.05) / (darkest + 0.05) };
  });
}

function selectedTextContrast(text: Locator) {
  return text.evaluate(element => {
    const row = getComputedStyle(element.closest(".list-row")!);
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    const tint = row.backgroundImage.match(/color\(srgb[^)]+\)/)![0];
    for (const color of [getComputedStyle(element.closest(".list-board")!).backgroundColor, row.backgroundColor, tint]) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 2, 1);
    }
    ctx.fillStyle = getComputedStyle(element).color;
    ctx.fillRect(0, 0, 1, 1);
    const pixels = ctx.getImageData(0, 0, 2, 1).data;
    const luminance = (offset: number) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, channel) => {
      const value = pixels[offset + channel] / 255;
      const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      return sum + weight * linear;
    }, 0);
    const [darkest, lightest] = [luminance(0), luminance(4)].sort((a, b) => a - b);
    return (lightest + 0.05) / (darkest + 0.05);
  });
}

for (const [language, theme] of [["en", "light"], ["ja", "dark"]] as const) {
  test(`List uses neutral resolved priority badges with readable labels (${language}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript(locale => localStorage.setItem("kanbalone:language", locale), language);
    await page.emulateMedia({ colorScheme: theme });
    const { baseUrl, close } = await startTestApp(page);
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Priority reading", laneNames: ["Done"] });
      const completion = await createCompletionLane(page.request, baseUrl, board.id);
      const groupResponse = await page.request.post(`${baseUrl}/api/boards/${board.id}/groups`, {
        data: { name: "Comparison group" },
      });
      expect(groupResponse.status()).toBe(201);
      const group = await groupResponse.json();
      const fixtures = [];
      for (const [index, icon] of ["priority-low", "priority-medium", "priority-high", "circle-alert"].entries()) {
        const priority = index + 1;
        const open = await createTicket(page.request, baseUrl, board.id, {
          laneId: lanes[0].id, groupId: group.id, title: `Open priority ${priority}`, priority,
        });
        const done = await createTicket(page.request, baseUrl, board.id, {
          laneId: completion.id, groupId: group.id, title: `Resolved priority ${priority}`, priority,
        });
        expect(open.isResolved).toBe(false);
        expect(done.isResolved).toBe(true);
        fixtures.push({ open, done, icon });
      }
      const list = `${baseUrl}/boards/${board.id}/list`;
      const badge = (id: number) => page.locator(`.list-row[data-list-row-ticket-id="${id}"] .ticket-priority-badge`);
      await page.goto(list);
      for (const { open, done, icon } of fixtures) {
        const resolvedBadge = badge(done.id);
        const label = await badge(open.id).textContent();
        expect(label?.trim()).toBeTruthy();
        await expect(resolvedBadge).toHaveText(label!);
        await expect(resolvedBadge.locator("use")).toHaveAttribute("href", `/icons.svg#${icon}`);
        await expect(badge(open.id)).toHaveCSS("filter", "none");
        expect((await priorityColors(badge(open.id))).contrast).toBeGreaterThanOrEqual(4.5);
        const visual = await priorityColors(resolvedBadge);
        expect(visual.gray).toBe(true);
        expect(visual.contrast).toBeGreaterThanOrEqual(4.5);
      }
      const urgent = fixtures[3];
      const urgentFill = await badge(urgent.open.id).evaluate(el => getComputedStyle(el).backgroundColor);
      await expect(badge(urgent.open.id)).toHaveCSS("border-top-color", urgentFill);
      await expect(badge(fixtures[2].open.id)).not.toHaveCSS("background-color", urgentFill);
      await expect(badge(urgent.done.id)).not.toHaveCSS("background-color", urgentFill);
      const openRow = page.locator(`.list-row[data-list-row-ticket-id="${urgent.open.id}"]`);
      const resolvedRow = page.locator(`.list-row[data-list-row-ticket-id="${urgent.done.id}"]`);
      const contrastLabels = [".list-ticket-title", ".ticket-hierarchy-id", ".list-lane-cell"];
      for (const row of [openRow, resolvedRow]) {
        await row.locator("input").press("Space");
        await expect(row).toHaveCSS("background-image", /linear-gradient/);
        for (const label of contrastLabels) {
          expect(await selectedTextContrast(row.locator(label))).toBeGreaterThanOrEqual(4.5);
        }
      }
      await expect(resolvedRow.locator("input")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(resolvedRow.locator("[data-list-context-trigger]")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(resolvedRow.locator(".list-ticket-link")).toBeFocused();
      await expect(resolvedRow).toHaveCSS("background-image", /linear-gradient/);
      for (const label of contrastLabels) {
        expect(await selectedTextContrast(resolvedRow.locator(label))).toBeGreaterThanOrEqual(4.5);
      }
      if (language === "en") {
        await page.locator('[data-view-mode="group"]').click();
        const groupRow = page.locator(`.group-ticket-row[data-group-row-id="${urgent.done.id}"]`);
        await expect(groupRow.locator(".ticket-priority-badge")).toHaveCSS("filter", "grayscale(1)");
        const openGroupRow = page.locator(`.group-ticket-row[data-group-row-id="${urgent.open.id}"]`);
        await expect(openGroupRow.locator(".ticket-priority-badge")).toHaveCSS("filter", "none");
        await groupRow.locator(".group-ticket-title").press("Enter");
        await expect(page.locator("[data-detail-edit=priority] .ticket-priority-badge")).toHaveCSS("filter", "grayscale(1)");
        await page.keyboard.press("Escape");
        expect((await groupRow.boundingBox())!.height).toBeGreaterThanOrEqual(76);
        await page.locator('[data-view-mode="list"]').click();
        const saved = await updateTicket(page.request, baseUrl, urgent.open.id, { laneId: completion.id });
        expect(saved.isResolved).toBe(true);
        await expect(badge(urgent.open.id)).toHaveCSS("filter", "grayscale(1)");
        const reopened = await updateTicket(page.request, baseUrl, urgent.open.id, { laneId: lanes[0].id });
        expect(reopened.isResolved).toBe(false);
        await expect(badge(urgent.open.id)).toHaveCSS("filter", "none");
        await page.reload();
        await expect(badge(urgent.open.id)).toHaveCSS("filter", "none");
      }
      const archived = await updateTicket(page.request, baseUrl, urgent.done.id, { isArchived: true });
      expect(archived).toMatchObject({ isResolved: true, isArchived: true });
      await updateTicket(page.request, baseUrl, fixtures[0].open.id, { isArchived: true });
      await page.locator("#include-archived-filter").click();
      const lowBadge = badge(fixtures[0].open.id);
      await expect(lowBadge).toHaveCSS("filter", "none");
      expect((await priorityColors(lowBadge)).contrast).toBeGreaterThanOrEqual(4.5);
      const lowTitle = page.locator(`.list-row[data-list-row-ticket-id="${fixtures[0].open.id}"] .list-ticket-link`);
      await page.mouse.move(0, 0);
      const restingColor = await lowTitle.evaluate(element => getComputedStyle(element).color);
      await lowTitle.hover();
      await expect(lowTitle).not.toHaveCSS("color", restingColor);
      await page.mouse.move(0, 0);
      await expect(resolvedRow).toHaveCSS("opacity", "1");
      await expect(resolvedRow.locator(".ticket-status-icon-archived")).toBeVisible();
      await expect(resolvedRow.locator(".list-ticket-title")).toHaveCSS("font-weight", "400");
      expect((await priorityColors(resolvedRow.locator(".list-ticket-title"))).contrast).toBeGreaterThanOrEqual(4.5);
      const archivedBadge = page.locator(`.list-row.archived[data-list-row-ticket-id="${urgent.done.id}"] .ticket-priority-badge`);
      await expect(archivedBadge.locator("use")).toHaveAttribute("href", "/icons.svg#circle-alert");
      const visual = await priorityColors(archivedBadge);
      expect(visual.gray).toBe(true);
      expect(visual.contrast).toBeGreaterThanOrEqual(4.5);
      await resolvedRow.locator("input").check();
      await expect(resolvedRow).toHaveCSS("background-image", /linear-gradient/);
      expect(await selectedTextContrast(resolvedRow.locator(".list-ticket-title"))).toBeGreaterThanOrEqual(4.5);
    } finally {
      await close();
    }
  });
}
