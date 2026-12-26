import { t as tr } from "./app-i18n.js";
import { icon } from "./icons.js";
import { renderCreateTicketButton } from "./app-board-actions.js";

export function listMatchCount(count, total, references) {
  const matching = count === total
    ? tr(count === 1 ? "1 ticket" : "{count} tickets", { count })
    : tr("{count} of {total} tickets match", { count, total });
  return references ? `${matching} · ${tr(references === 1 ? "1 reference parent" : "{count} reference parents", { count: references })}` : matching;
}

export function renderListActions(tickets, selectedTicketIds, hasMoveTarget = false, resultCount = listMatchCount(tickets.length, tickets.length, 0), wideTitles = null, firstLaneId = null) {
  return `<div class="ticket-results-toolbar list-actions">
    <span class="ticket-result-count list-result-count" role="status">${resultCount}</span>
    ${selectedTicketIds.length ? renderSelectedActions(tickets, selectedTicketIds, hasMoveTarget) : ""}
    <span class="ticket-filter-scope muted">${tr("Search scope: entire board")}</span>
    ${wideTitles === null ? "" : `<button type="button" id="list-wide-titles" class="ghost filter-text-action" aria-pressed="${wideTitles}">${tr("Wide titles")}</button>`}
    ${firstLaneId ? renderCreateTicketButton(`id="list-create-ticket" data-list-create-ticket="${firstLaneId}"`) : ""}
  </div>`;
}

function renderSelectedActions(tickets, selectedTicketIds, hasMoveTarget) {
  const selectedIds = new Set(selectedTicketIds);
  const selectedTickets = tickets.filter((ticket) => selectedIds.has(ticket.id));
  if (selectedTickets.length === 0) return "";
  const archivedCount = selectedTickets.filter(ticket => ticket.isArchived).length;
  const openCount = selectedTickets.length - archivedCount;
  const buttons = [actionIcon("list-clear-selection", "", tr("Clear selection"), "x")];
  if (selectedTickets.every(ticket => ticket.groupId == null && !ticket.isArchived)) {
    buttons.push(actionIcon("list-bulk-add-group", "data-context-add-group", tr("Add to Group…"), "list-plus"));
  }
  if (hasMoveTarget && !archivedCount) {
    buttons.push(`<button type="button" id="list-bulk-move" class="list-action-button ghost filter-text-action"
      data-bulk-move-board="true" aria-keyshortcuts="Shift+m" title="${tr("Move")} (Shift+M → Enter)">
      ${icon("arrow-right")}<span>${tr("Move")}</span><kbd aria-hidden="true">Shift+M → Enter</kbd></button>`);
  }
  if (openCount) {
    const label = tr(openCount === 1 ? "Archive {count} ticket" : "Archive {count} tickets", { count: openCount });
    buttons.push(actionIcon("list-bulk-archive", 'data-bulk-archive="true"', label, "archive"));
  }
  if (archivedCount) {
    const label = tr(archivedCount === 1 ? "Restore {count} ticket" : "Restore {count} tickets", { count: archivedCount });
    buttons.push(actionIcon("list-bulk-restore", 'data-bulk-archive="false"', label, "rotate-ccw"));
  }
  buttons.push(actionIcon("list-bulk-delete", 'data-bulk-delete="true"', tr("Delete"), "trash-2", " danger"));
  return `
      <div class="list-selected-actions">
        <span class="list-selection-count">${tr("{count} selected", { count: selectedTickets.length })}</span>
        ${buttons.join("")}
      </div>
    `;
}

function actionIcon(id, attribute, label, glyph, extraClass = "") {
  return `<button type="button" id="${id}" class="list-action-button icon-button${extraClass}" ${attribute} aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
}
