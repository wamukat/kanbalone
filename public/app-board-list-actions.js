import { t as tr } from "./app-i18n.js";
import { icon } from "./icons.js";

export function listMatchCount(count, total, references) {
  const matching = count === total
    ? tr(count === 1 ? "1 ticket" : "{count} tickets", { count })
    : tr("{count} of {total} tickets match", { count, total });
  return references ? `${matching} · ${tr(references === 1 ? "1 reference parent" : "{count} reference parents", { count: references })}` : matching;
}

export function renderListActions(tickets, selectedTicketIds, hasMoveTarget = false, showTotal = false, resultCount = listMatchCount(tickets.length, tickets.length, 0)) {
  const total = showTotal ? `<span class="list-result-count" role="status">${resultCount}</span>` : "";
  const scope = showTotal ? `<span class="ticket-filter-scope muted">${tr("Search scope: entire board")}</span>` : "";
  const selectedIds = new Set(selectedTicketIds);
  const selectedTickets = tickets.filter((ticket) => selectedIds.has(ticket.id));
  if (selectedTickets.length === 0) {
    return `<div class="list-actions">${total}${scope}</div>`;
  }
  const buttons = [];
  if (hasMoveTarget && selectedTickets.every(ticket => !ticket.isArchived)) {
    buttons.push(actionIcon('data-bulk-move-board="true"', "Move", "columns-3"));
  }
  if (selectedTickets.some((ticket) => !ticket.isArchived)) {
    buttons.push(actionIcon('data-bulk-archive="true"', "Archive", "archive"));
  }
  if (selectedTickets.some((ticket) => ticket.isArchived)) {
    buttons.push(actionIcon('data-bulk-archive="false"', "Restore", "rotate-ccw"));
  }
  buttons.push(actionIcon('data-bulk-delete="true"', "Delete", "trash-2", " danger"));
  return `
      <div class="list-actions">
        ${total}
        <span class="list-selection-count">${tr("{count} selected", { count: selectedTickets.length })}</span>
        ${buttons.join("")}
        ${scope}
      </div>
    `;
}

function actionIcon(attribute, wording, glyph, extraClass = "") {
  const label = tr(wording);
  return `<button type="button" class="list-action-button icon-button${extraClass}" ${attribute} aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
}
