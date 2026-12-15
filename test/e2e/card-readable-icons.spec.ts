import { expect, test } from "@playwright/test";
import { createBoard, createCompletionLane, createTicket, startTestApp, updateTicket } from "./helpers.js";

test("card titles use the former ID column and only resolved priority loses its color", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Title width", laneNames: ["Todo"] });
    const done = await createCompletionLane(page.request, baseUrl, board.id);
    const tickets = [];
    for (const priority of [1, 2, 3, 4]) {
      for (const resolved of [false, true]) {
        tickets.push(await createTicket(page.request, baseUrl, board.id, {
          laneId: resolved ? done.id : lanes[0].id, priority,
          title: `Priority ${priority}: a long title that uses the available card width without reducing its text size or hiding the status`,
        }));
      }
    }
    const archived = await createTicket(page.request, baseUrl, board.id, {
      laneId: lanes[0].id, title: "Archived open urgent", priority: 4, isArchived: true,
    });
    const archivedResolved = await createTicket(page.request, baseUrl, board.id, {
      laneId: done.id, title: "Archived resolved urgent", priority: 4, isArchived: true,
    });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.getByRole("button", { name: "Include archived tickets", exact: true }).click();
    const shapes = ["priority-low", "priority-medium", "priority-high", "circle-alert"];
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const ticket of [...tickets, archived, archivedResolved]) {
        const card = page.locator(`.ticket-card[data-ticket-id="${ticket.id}"]`);
        await expect(card).toBeVisible();
        await expect(card).toHaveJSProperty("draggable", !ticket.isArchived);
        if (ticket.isArchived) {
          await expect(card).toHaveCSS("opacity", "1");
          await expect(card.locator(".ticket-link")).toHaveCSS("font-weight", "400");
          await expect(card.locator(".ticket-status-icon-archived")).toBeVisible();
        }
        await expect(card.locator(".ticket-priority-icon .icon")).toHaveAttribute("data-kanban-card-icon", shapes[ticket.priority - 1]);
        await expect(card.locator(".ticket-priority-icon")).toHaveCSS("filter", ticket.isResolved ? "grayscale(1)" : "none");
        if (ticket.priority === 4 && !ticket.isResolved) {
          await expect(card.locator(".ticket-priority-icon")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
        }
        await expect(card.locator(".ticket-id")).toHaveText(`#${ticket.id}`);
        const bounds = await card.evaluate(c => {
          const title = c.querySelector(".ticket-link")!;
          const id = c.querySelector(".ticket-id")!;
          const style = getComputedStyle(c);
          const titleStyle = getComputedStyle(title);
          return {
            titleLeft: title.getBoundingClientRect().left,
            contentLeft: c.getBoundingClientRect().left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth),
            idLeft: id.getBoundingClientRect().left,
            idTop: id.getBoundingClientRect().top,
            titleBottom: title.getBoundingClientRect().bottom,
            clamp: titleStyle.webkitLineClamp,
            height: title.getBoundingClientRect().height,
            lineHeight: parseFloat(titleStyle.lineHeight),
          };
        });
        expect(bounds.titleLeft).toBe(bounds.contentLeft);
        expect(bounds.idLeft).toBe(bounds.contentLeft);
        expect(bounds.idTop).toBeGreaterThan(bounds.titleBottom);
        expect(bounds.clamp).toBe("3");
        expect(bounds.height).toBeLessThanOrEqual(bounds.lineHeight * 3 + 1);
      }
      const archivedCard = page.locator(`.ticket-card[data-ticket-id="${archivedResolved.id}"]`);
      const openTitle = page.locator(`.ticket-card[data-ticket-id="${archived.id}"] .ticket-link`);
      await page.mouse.move(0, 0);
      const restingColor = await openTitle.evaluate(element => getComputedStyle(element).color);
      await openTitle.hover();
      await expect(openTitle).not.toHaveCSS("color", restingColor);
      if (colorScheme === "light") {
        await archivedCard.hover();
        await expect(archivedCard).toHaveCSS("background-color", "rgb(251, 252, 251)");
        const contrast = await archivedCard.evaluate(c => {
          const rgb = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number);
          const style = getComputedStyle(c);
          const opacity = Number(style.opacity);
          const foreground = rgb(getComputedStyle(c.querySelector(".ticket-priority-icon")!).color);
          const gray = foreground[0] * .2126 + foreground[1] * .7152 + foreground[2] * .0722;
          const surface = rgb(style.backgroundColor);
          const luminance = (channels: number[]) => channels.map(value => {
            value /= 255;
            return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
          }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
          // Include archive opacity against the surface; the icon's filter
          // affects only its color, not the card or the other metadata.
          const ink = surface.map(value => gray * opacity + value * (1 - opacity));
          const values = [luminance(ink), luminance(surface)].sort((a, b) => b - a);
          return (values[0] + .05) / (values[1] + .05);
        });
        expect(contrast).toBeGreaterThanOrEqual(3);
      }
    }
  } finally { await close(); }
});

test("card metadata separates urgency, blockers and Tasks without moving titles", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Card metadata", laneNames: ["Todo"] });
    const laneId = lanes[0].id;
    const dependency = await createTicket(page.request, baseUrl, board.id, { laneId, title: "Dependency" });
    const urgent = await createTicket(page.request, baseUrl, board.id, { laneId, title: "Urgent", priority: 4, blockerIds: [dependency.id] });
    const task = await page.request.post(`${baseUrl}/api/tickets/${urgent.id}/tasks`, { data: { bodyMarkdown: "Verify" } });
    expect(task.status()).toBe(201);
    await page.goto(`${baseUrl}/boards/${board.id}`);
    const card = page.locator(`.ticket-card[data-ticket-id="${urgent.id}"]`);
    await expect(card.locator('.ticket-priority-icon .icon')).toHaveAttribute('data-kanban-card-icon', 'circle-alert');
    await expect(card.locator('.ticket-blocker-indicator .icon')).toHaveAttribute('data-kanban-card-icon', 'lock');
    await expect(card.locator('.ticket-task-count .icon')).toHaveAttribute('data-kanban-card-icon', 'list-checks');
    await expect(card.locator('.ticket-task-count')).toHaveText('0/1');
    await expect(card.locator('.ticket-task-count')).toHaveAttribute('aria-label', 'Tasks completed: 0 of 1');
    await expect(card.locator('.ticket-link')).toHaveAccessibleDescription(/Urgent priority.*Blocked by 1 unresolved ticket.*Tasks completed: 0 of 1/);
    const offset = () => card.evaluate(c => c.querySelector('.ticket-link')!.getBoundingClientRect().left - c.getBoundingClientRect().left);
    const before = await offset();
    const done = await createCompletionLane(page.request, baseUrl, board.id);
    await updateTicket(page.request, baseUrl, dependency.id, { laneId: done.id });
    await expect(card.locator('.ticket-blocker-indicator')).toHaveCount(0);
    expect(await offset()).toBe(before);
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(card).toHaveCSS("background-color", colorScheme === "light" ? "rgb(255, 255, 255)" : "rgb(29, 37, 32)");
      const ratio = await card.evaluate(c => {
        const id = c.querySelector('.ticket-id')!;
        const luminance = (color: string) => {
          const [r, g, b] = color.match(/[\d.]+/g)!.map(Number).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
          return .2126 * r + .7152 * g + .0722 * b;
        };
        const colors = [getComputedStyle(id).color, getComputedStyle(c).backgroundColor].map(luminance).sort((a, b) => b - a);
        return (colors[0] + .05) / (colors[1] + .05);
      });
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
  } finally { await close(); }
});

test("card descriptions escape lane clipping and dismiss on Escape, scroll and unmount", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Tooltip edges", laneNames: ["Todo"] });
    const ticket = await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: "Last card", priority: 4 });
    await page.setViewportSize({ width: 390, height: 480 });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    const card = page.locator(`.ticket-card[data-ticket-id="${ticket.id}"]`);
    const icon = card.locator('.ticket-priority-icon');
    const tooltip = page.locator('body > .ticket-card-tooltip');
    // Exercise the real clipping boundary, even when this small fixture fits.
    await card.locator('..').evaluate(list => { list.style.maxHeight = `${list.clientHeight}px`; list.style.overflow = 'hidden'; });
    await icon.hover();
    await expect(tooltip).toHaveText('Urgent priority');
    const box = (await tooltip.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(8);
    expect(box.x + box.width).toBeLessThanOrEqual(390 - 8);
    expect(box.y + box.height).toBeLessThanOrEqual(480 - 8);
    const laneBox = (await card.locator('..').boundingBox())!;
    expect(box.y + box.height).toBeGreaterThan(laneBox.y + laneBox.height);
    await tooltip.hover();
    await page.waitForTimeout(200); // Beyond the pointer bridge grace period.
    await expect(tooltip).toBeVisible();
    await tooltip.click();
    await expect(tooltip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
    await page.mouse.move(0, 0);
    await icon.hover();
    await expect(tooltip).toBeVisible();
    await page.evaluate(() => document.querySelector('.ticket-list')!.dispatchEvent(new Event('scroll')));
    await expect(tooltip).toBeHidden();
    await card.locator('.ticket-link').focus();
    await expect(tooltip).toContainText('Standalone ticket');
    await expect(tooltip).toContainText('Urgent priority');
    await card.evaluate(c => c.remove()); // Virtual window/source replacement cleanup.
    await expect(tooltip).toBeHidden();
  } finally { await close(); }
});

test("keyboard descriptions remain visible after native lane scrolling", async ({ page }) => {
  const { baseUrl, close } = await startTestApp(page);
  try {
    const { board, lanes } = await createBoard(page.request, baseUrl, { name: "Focus scroll", laneNames: ["Todo"] });
    for (let i = 0; i < 9; i++) await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title: `Card ${i}` });
    await page.setViewportSize({ width: 390, height: 480 });
    await page.goto(`${baseUrl}/boards/${board.id}`);
    await page.getByRole('button', { name: 'Card 7', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Card 8', exact: true })).toBeFocused();
    await expect(page.locator('.ticket-card-tooltip')).toBeVisible();
    await expect(page.locator('.ticket-card-tooltip')).toContainText('Standalone ticket');
    expect(await page.locator('.ticket-list').evaluate(list => list.scrollTop)).toBeGreaterThan(0);
    const box = (await page.locator('.ticket-card-tooltip').boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(8);
    expect(box.y + box.height).toBeLessThanOrEqual(472);
    await page.keyboard.press('Escape');
    await expect(page.locator('.ticket-card-tooltip')).toBeHidden();
    await expect(page.locator('#search-input')).toBeFocused();
    await page.getByRole('button', { name: 'Card 8', exact: true }).focus();
    await expect(page.locator('.ticket-card-tooltip')).toBeVisible();
  } finally { await close(); }
});
