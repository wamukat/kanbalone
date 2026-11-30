import { renderTicketRowMetadata } from "./app-ticket-row-metadata.js";
import { t as tr } from "./app-i18n.js";
import { renderTicketHierarchyIcon } from "./app-ticket-hierarchy.js";
import { renderTicketTaskCount } from "./app-ticket-task-count.js";

export function renderListRow(entry, options) {
  const { ticket, indent } = entry;
  const escape = options.escapeHtml;
  const taskCount = renderTicketTaskCount(ticket, options.escapeHtml);
  const isSelected = options.selectedTicketIds instanceof Set
    ? options.selectedTicketIds.has(ticket.id) : options.selectedTicketIds.includes(ticket.id);
  const checkbox = escape(tr("Select ticket #{id} {title}", { id: ticket.id, title: ticket.title }));
  const title = `<button type="button" class="list-ticket-link" data-open-ticket-id="${ticket.id}">
    <span class="ticket-id">#${ticket.id}</span>
    <span class="list-ticket-title">${options.escapeHtml(ticket.title)}</span>
  </button>`;
  return `
    <div class="ticket-table-row list-row ${ticket.isResolved ? "resolved" : ""} ${ticket.isArchived ? "archived" : ""}" role="row" data-list-row-ticket-id="${ticket.id}">
      <div class="list-checkbox-cell" role="cell"><input type="checkbox" data-list-ticket-id="${ticket.id}" aria-label="${checkbox}" ${isSelected ? "checked" : ""} /></div>
      <div class="list-ticket-title-cell indent-${indent}" role="cell">
        ${options.showHierarchy === false ? "" : renderTicketHierarchyIcon(ticket, options.boardTickets, { selectableParent: true })}
        ${taskCount ? `<div class="ticket-title-stack">${title}${taskCount}</div>` : title}
      </div>
      ${renderTicketRowMetadata(ticket, options)}
    </div>
  `;
}
