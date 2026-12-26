import { renderTicketRowMetadata } from "./app-ticket-row-metadata.js";
import { t as tr } from "./app-i18n.js";
import { renderTicketHierarchyTitle } from "./app-ticket-hierarchy-title.js";
import { renderTicketTaskCount } from "./app-ticket-task-count.js";
import { icon } from "./icons.js";

export function renderListRow(entry, options) {
  const { ticket } = entry;
  const escape = options.escapeHtml;
  const context = !options.matchedIds.has(ticket.id);
  const isSelected = !context && (options.selectedTicketIds instanceof Set
    ? options.selectedTicketIds.has(ticket.id) : options.selectedTicketIds.includes(ticket.id));
  const checkbox = escape(tr("Select ticket #{id} {title}", { id: ticket.id, title: ticket.title }));
  const menuLabel = escape(tr("Actions for ticket #{id}", { id: ticket.id }));
  const hiddenChildren = (options.fullHierarchy.childrenByParent.get(ticket.id) ?? []).filter(child => !options.matchedIds.has(child.id)).length;
  const title = renderTicketHierarchyTitle(ticket, {
    escapeHtml: escape, digits: options.digits, view: "list", context, hiddenChildren,
    tasks: renderTicketTaskCount(ticket, escape),
    parentOutside: ticket.parentTicketId !== null && !options.fullHierarchy.byId.has(ticket.parentTicketId),
  });
  return `
    <div class="ticket-table-row list-row${ticket.isResolved ? " resolved" : ""}${ticket.isArchived ? " archived" : ""}${isSelected ? " is-selected" : ""}" role="row" data-list-row-ticket-id="${ticket.id}"${context ? ' data-reference-parent="true"' : ""}>
      <div class="list-checkbox-cell" role="cell">${context ? "" : `
        <input type="checkbox" data-list-ticket-id="${ticket.id}" aria-label="${checkbox}" ${isSelected ? "checked" : ""} />
        <button type="button" class="list-context-trigger" data-list-context-trigger aria-haspopup="menu" aria-expanded="false" aria-label="${menuLabel}" title="${menuLabel}">${icon("ellipsis")}</button>
      `}</div>
      ${title}
      ${context ? '<div role="cell"></div>'.repeat(5) : renderTicketRowMetadata(ticket, options)}
    </div>
  `;
}
