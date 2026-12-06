import { expect, test } from "@playwright/test";

import {
  createBoard,
  createTag,
  createTicket,
  startTestApp,
  selectBoardFilter,
} from "./helpers.js";

test("toolbar search aligns with active content edge in kanban and list views", async ({
  page,
}) => {
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Layout Board",
      laneNames: ["todo", "review"],
    });
    await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: boardPayload.lanes[0].id,
      title: "Layout ticket",
      priority: 2,
    });

    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}`);
    await expect(page.locator(".lane").first()).toBeVisible();

    const kanbanLayout = await page.evaluate(() => {
      const search = document.querySelector(".toolbar-search");
      const firstLane = document.querySelector(
        ".lane:not(.lane-create-column)",
      );
      const firstBoard = document.querySelector("#board-title");
      if (!search || !firstLane || !firstBoard) {
        throw new Error("Kanban layout fixture is missing");
      }
      return {
        searchLeft: search.getBoundingClientRect().left,
        searchTop: search.getBoundingClientRect().top,
        contentLeft: firstLane.getBoundingClientRect().left,
        titleBottom: firstBoard.getBoundingClientRect().bottom,
      };
    });
    expect(
      Math.abs(kanbanLayout.searchLeft - kanbanLayout.contentLeft),
    ).toBeLessThan(2);
    expect(kanbanLayout.searchTop).toBeGreaterThan(kanbanLayout.titleBottom);

    await page.getByRole("button", { name: "List" }).click();
    await expect(page.locator("#list-board .list-header")).toBeVisible();

    const listLayout = await page.evaluate(() => {
      const search = document.querySelector(".toolbar-search");
      const listHeader = document.querySelector(".list-header");
      const firstBoard = document.querySelector("#board-title");
      if (!search || !listHeader || !firstBoard) {
        throw new Error("List layout fixture is missing");
      }
      return {
        searchLeft: search.getBoundingClientRect().left,
        searchTop: search.getBoundingClientRect().top,
        contentLeft: listHeader.getBoundingClientRect().left,
        titleBottom: firstBoard.getBoundingClientRect().bottom,
      };
    });
    expect(
      Math.abs(listLayout.searchLeft - listLayout.contentLeft),
    ).toBeLessThan(2);
    expect(listLayout.searchTop).toBeGreaterThan(listLayout.titleBottom);
    expect(
      Math.abs(listLayout.contentLeft - kanbanLayout.contentLeft),
    ).toBeLessThan(2);

    const headerToggleOffset = () => page.evaluate(() => {
      const centerY = (selector: string) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      return Math.abs(centerY("#sidebar-toggle-button") - centerY("#board-title"));
    });
    expect(await headerToggleOffset()).toBeLessThan(1);
    await page.getByRole("button", { name: "Kanban" }).click();
    await expect(page.locator("#lane-board")).toBeVisible();
    expect(await headerToggleOffset()).toBeLessThan(1);
  } finally {
    await close();
  }
});

for (const language of ["en", "ja"] as const) {
  test(`board title and reset placement stay consistent when switching views (${language})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.addInitScript(locale => localStorage.setItem("kanbalone:language", locale), language);
    const { baseUrl, close } = await startTestApp(page);
    try {
      const { board, lanes } = await createBoard(page.request, baseUrl, {
        name: "Toolbar layout",
        laneNames: ["Plan", "Design", "Build", "Review", "Ship", "Done"],
      });
      for (const title of ["Focus task", "Other task"]) {
        await createTicket(page.request, baseUrl, board.id, { laneId: lanes[0].id, title });
      }
      const title = page.locator("#board-title");
      const search = page.locator("#search-input");
      const reset = page.locator("#reset-filters-button");
      const geometry = () => page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        return {
          searchY: rect(".toolbar-search").y,
          archiveY: rect("#include-archived-filter").y,
          titleCenter: rect("#board-title").y + rect("#board-title").height / 2,
          viewCenter: rect("#view-mode-toggle").y + rect("#view-mode-toggle").height / 2,
          reset: rect("#reset-filters-button").toJSON(),
        };
      });

      await page.goto(`${baseUrl}/boards/${board.id}`);
      await expect(page.locator(".ticket-card")).toHaveCount(2);
      await expect(page.locator(".kanban-scroll-controls")).toBeVisible();
      await expect(title).toHaveText(board.name);
      await expect(reset).toBeVisible();
      await expect(reset).toBeDisabled();
      const disabledColor = await reset.evaluate(button => getComputedStyle(button).color);
      const startingGeometry = await geometry();
      expect(Math.abs(startingGeometry.titleCenter - startingGeometry.viewCenter)).toBeLessThan(1);
      expect(startingGeometry.searchY).toBeGreaterThan(startingGeometry.viewCenter);

      await search.fill("Focus");
      await expect(page.locator(".ticket-card")).toHaveCount(1);
      await expect(reset).toBeEnabled();
      await expect(reset).not.toHaveCSS("color", disabledColor);
      expect(await geometry()).toEqual(startingGeometry);

      for (const [mode, rows] of [
        ["list", "#list-board .list-row"],
        ["group", "#group-board .group-ticket-row"],
      ]) {
        await page.locator(`button[data-view-mode="${mode}"]`).click();
        await expect(title).toHaveText(board.name);
        await expect(page.locator(`button[data-view-mode="${mode}"]`)).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator(rows)).toHaveCount(1);
        await expect(reset).toBeEnabled();
        expect(await geometry()).toEqual(startingGeometry);
      }

      await reset.press("Enter");
      await expect(reset).toBeDisabled();
      await expect(search).toHaveValue("");
      await expect(page.locator("#group-board .group-ticket-row")).toHaveCount(2);
      expect(await geometry()).toEqual(startingGeometry);
      await page.reload();
      await expect(title).toHaveText(board.name);
      await expect(page.locator("#group-board .group-ticket-row")).toHaveCount(2);
      await expect(reset).toBeDisabled();
      expect(await geometry()).toEqual(startingGeometry);

      await page.locator("#sidebar-toggle-button").press("Enter");
      await expect(page.locator("#sidebar-reopen-button")).toBeFocused();
      const kanban = page.locator('button[data-view-mode="kanban"]');
      await page.keyboard.press("Tab");
      await expect(kanban).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator(".ticket-card")).toHaveCount(2);
      await expect(kanban).toHaveAttribute("aria-pressed", "true");
    } finally {
      await close();
    }
  });
}

test("sidebar toggle stays usable on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Narrow Layout",
      laneNames: ["todo"],
    });
    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}`);
    await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
    await expect(page.locator("#sidebar-toggle-button")).toBeVisible();

    const toggleBox = await page
      .locator("#sidebar-toggle-button")
      .evaluate((button) => {
        const rect = button.getBoundingClientRect();
        return {
          top: rect.top,
          right: rect.right,
          viewportWidth: window.innerWidth,
        };
      });

    expect(toggleBox.top).toBeGreaterThanOrEqual(15);
    expect(toggleBox.top).toBeLessThan(18);
    expect(toggleBox.right).toBeLessThanOrEqual(toggleBox.viewportWidth - 15);
  } finally {
    await close();
  }
});

for (const width of [1100, 980]) test(`reset filters compacts in a constrained toolbar at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 720 });
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Compact Toolbar",
      laneNames: ["todo"],
    });
    await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: boardPayload.lanes[0].id,
      title: "Compact ticket",
      priority: 3,
    });

    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}`);
    if (width === 980) await page.locator("#sidebar-toggle-button").click();
    if (width === 980) await expect(page.locator(".shell")).toHaveClass(/sidebar-collapsed/);
    await page.locator("#priority-filter .filter-menu-edge-toggle").click();
    await page.locator("#priority-filter [data-priority-filter='high']").click();
    await expect(page.getByRole("button", { name: "Reset filters" })).toBeVisible();

    const toolbarMetrics = await page.evaluate(() => {
      const visibleControls = [
        ...document.querySelectorAll(".toolbar-filters > *:not([hidden]), #reset-filters-button"),
      ];
      const resetButton = document.querySelector("#reset-filters-button");
      const resetLabel = resetButton?.querySelector("span");
      const priorityFilter = document.querySelector("#priority-filter");
      if (!resetButton || !resetLabel || !priorityFilter) {
        throw new Error("Compact toolbar fixture is missing");
      }
      return {
        rowCount: new Set(
          visibleControls.map((control) => {
            const rect = control.getBoundingClientRect();
            return Math.round(rect.top + rect.height / 2);
          }),
        ).size,
        resetWidth: resetButton.getBoundingClientRect().width,
        resetLabelPosition: getComputedStyle(resetLabel).position,
        resetLabelWidth: resetLabel.getBoundingClientRect().width,
        priorityExpanded: priorityFilter.classList.contains("is-expanded"),
      };
    });

    // The remaining controls fit on one row while Reset keeps its compact form.
    expect(toolbarMetrics.rowCount).toBe(1);
    if (width === 1100) {
      expect(toolbarMetrics.resetWidth).toBeLessThan(42);
      expect(toolbarMetrics.resetLabelPosition).toBe("absolute");
      expect(toolbarMetrics.resetLabelWidth).toBeLessThanOrEqual(1);
    }
    expect(toolbarMetrics.priorityExpanded).toBe(false);
  } finally {
    await close();
  }
});

test("board filter buttons use the shared toolbar color states", async ({
  page,
}) => {
  const { baseUrl, close } = await startTestApp(page);

  try {
    const boardPayload = await createBoard(page.request, baseUrl, {
      name: "Select Filter Visuals",
      laneNames: ["todo", "review"],
    });
    const tag = await createTag(page.request, baseUrl, boardPayload.board.id, {
      name: "focus",
      color: "#1f6f5f",
    });
    await createTicket(page.request, baseUrl, boardPayload.board.id, {
      laneId: boardPayload.lanes[0].id,
      title: "Select color ticket",
      priority: 2,
      tagIds: [tag.id],
    });

    await page.goto(`${baseUrl}/boards/${boardPayload.board.id}`);
    await expect(page.locator("#tag-filter")).toBeVisible();

    const readFilterColors = () =>
      page.evaluate(() => {
        function tokenColor(token: string): string {
          const probe = document.createElement("span");
          probe.style.color = `var(${token})`;
          document.body.append(probe);
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        }

        const search = document.querySelector(".toolbar-search");
        const tagFilter = document.querySelector("#tag-filter-button");
        const laneFilter = document.querySelector("#lane-filter-button");
        if (!search || !tagFilter || !laneFilter) {
          throw new Error("Filter controls are missing");
        }

        return {
          accent: tokenColor("--accent"),
          muted: tokenColor("--muted"),
          search: getComputedStyle(search).color,
          tag: getComputedStyle(tagFilter).color,
          lane: getComputedStyle(laneFilter).color,
        };
      });

    const kanbanColors = await readFilterColors();
    expect(kanbanColors.tag).toBe(kanbanColors.search);
    expect(kanbanColors.tag).toBe(kanbanColors.muted);
    expect(kanbanColors.tag).not.toBe("rgb(0, 0, 0)");

    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(page.locator("#lane-filter")).toBeVisible();
    const listColors = await readFilterColors();
    expect(listColors.lane).toBe(listColors.search);
    expect(listColors.lane).toBe(listColors.muted);
    expect(listColors.lane).not.toBe("rgb(0, 0, 0)");

    await selectBoardFilter(page, "tag", "focus");
    await expect(page.locator("#tag-filter-button")).toHaveClass(/is-filter-active/);
    await selectBoardFilter(page, "lane", boardPayload.lanes[0].name);
    await expect(page.locator("#lane-filter-button")).toHaveClass(/is-filter-active/);

    const activeColors = await readFilterColors();
    expect(activeColors.tag).toBe(activeColors.accent);
    expect(activeColors.lane).toBe(activeColors.accent);
  } finally {
    await close();
  }
});
