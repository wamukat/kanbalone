import { t as tr } from "./app-i18n.js";
import { renderTicketHierarchyIcon } from "./app-ticket-hierarchy.js";

/**
 * @param {{id: number, title: string, parentTicketId: number | null, hasChildren?: boolean, isArchived?: boolean, isResolved?: boolean}} ticket
 * @param {{escapeHtml: (value: string) => string, digits: number, view: "list" | "group", context?: boolean, hiddenChildren?: number, parentOutside?: boolean, tasks?: string, metadata?: string, controls?: string, renderIcon?: (name: string) => string}} options
 */
export function renderTicketHierarchyTitle(ticket, options) {
  const { escapeHtml: esc, view, context, hiddenChildren, parentOutside, tasks, renderIcon } = options;
  const group = view === "group";
  const rowTitle = `<span class="ticket-hierarchy-id">#${ticket.id}</span><span class="list-ticket-title">${esc(ticket.title)}</span>`;
  const linkClass = `list-ticket-link ticket-hierarchy-open${group ? " group-ticket-title" : ""}`;
  const link = context ? `<span class="${linkClass}">${rowTitle}</span>`
    : `<button type="button" class="${linkClass}" ${group ? "data-group-ticket" : "data-open-ticket-id"}="${ticket.id}">${rowTitle}</button>`;
  const notes = [];
  if (context) {
    const status = [ticket.isResolved ? tr("Resolved") : tr("Open")];
    if (ticket.isArchived) status.push(tr("Archived"));
    notes.push(`<small class="group-context-reason">${tr("Reference parent · outside filters")}</small><small>${tr("Status: {status}", { status: status.join(" · ") })}</small>`);
  }
  if (parentOutside) notes.push(`<small>${tr("Parent is outside this scope")}</small>`);
  if (hiddenChildren) notes.push(`<small>${tr(hiddenChildren === 1 ? "1 hidden child ticket" : "{count} hidden child tickets", { count: hiddenChildren })}</small>`);
  if (options.metadata && !context) notes.push(options.metadata);
  if (tasks && !context) notes.push(tasks);
  const child = ticket.parentTicketId !== null;
  return `<div role="cell" class="list-ticket-title-cell ticket-hierarchy-cell${child ? " ticket-hierarchy-cell-child" : ""}${group ? " group-ticket-title-cell" : ""}" style="--ticket-hierarchy-id-digits:${options.digits + 1}">
    ${options.controls ?? ""}
    ${renderTicketHierarchyIcon(ticket, [], { renderIcon, selectableParent: !group && !context })}
    <div class="ticket-hierarchy-copy">${link}${notes.length ? `<div class="ticket-hierarchy-notes">${notes.join("")}</div>` : ""}</div>
  </div>`;
}
