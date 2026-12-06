import { t } from "./app-i18n.js";
import { icon } from "./icons.js";

export function createTicketRelationRenderers(ctx) {
  function formatTicketChoice(ticket) {
    return `#${ticket.id} ${ticket.title}`;
  }

  function matchTicketQuery(ticket, query) {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return true;
    }
    const idText = String(ticket.id);
    const hashText = `#${ticket.id}`;
    return idText.includes(normalized) || hashText.includes(normalized) || ticket.title.toLowerCase().includes(normalized);
  }

  function renderTicketSummaryChip(ticket, removeAttr, stage) {
    const removed = stage === "removed";
    const reference = formatTicketChoice(ticket);
    const label = ctx.escapeHtml(t(removed ? "Undo removal of {ticket}" : "Remove {ticket}", { ticket: reference }));
    const status = stage ? `<span class="ticket-relation-draft-status">${t(removed ? "Pending removal" : "Pending addition")}</span>` : "";
    return `<span class="ticket-tag-chip ticket-relation-draft-chip${stage ? " is-" + stage : ""}">
      <span class="ticket-ref-chip-id">#${ticket.id}</span>
      <span class="ticket-ref-chip-text" title="${ctx.escapeHtml(reference)}">${ctx.escapeHtml(ticket.title)}</span>
      ${status}
      <button type="button" class="ghost icon-button" ${removed ? "data-undo-relation-id" : removeAttr}="${ticket.id}" aria-label="${label}" title="${label}">${icon(removed ? "rotate-ccw" : "x")}</button>
    </span>`;
  }

  function renderDownstream(ticket) {
    const tickets = (ticket?.blockedBy ?? []).filter(entry => Number.isSafeInteger(entry.id) && entry.id > 0);
    const heading = `<h3 id="editor-downstream-heading" class="editor-relation-row-label">${t("Downstream (blocked by this ticket)")}<span class="muted">(${tickets.length})</span></h3>`;
    if (!tickets.length) return heading + `<p class="muted">${t("No downstream tickets")}</p>`;
    const rows = tickets.map(entry => {
      const reference = formatTicketChoice(entry);
      const label = ctx.escapeHtml(t("Open {ref} in a new tab", { ref: reference }));
      return `<li>
        <a class="ticket-tag-chip ticket-relation-draft-chip" href="/tickets/${entry.id}" target="_blank" rel="noopener" aria-label="${label}" title="${label}">
          <span class="ticket-ref-chip-id">#${entry.id}</span><span class="ticket-ref-chip-text">${ctx.escapeHtml(entry.title)}</span><span aria-hidden="true">↗</span>
        </a>
        <span class="muted">${t(entry.isResolved ? "Resolved" : "Open")}${ticket.isArchived || entry.isArchived ? ` · ${t("Paused")}` : ""}</span>
      </li>`;
    });
    return heading + `<ul>${rows.join("")}</ul>`;
  }

  function renderTicketOption(ticket, attrName, isSelected) {
    const meta = ticket.isResolved ? `<span class="ticket-picker-meta">${t("Resolved")}</span>` : "";
    return `
      <button type="button" class="tag-picker-item ${isSelected ? "selected" : ""}" ${attrName}="${ticket.id}" role="option" aria-selected="${isSelected}">
        <span class="ticket-picker-id">#${ticket.id}</span>
        <span class="tag-picker-text">${ctx.escapeHtml(ticket.title)}</span>
        ${meta}
      </button>
    `;
  }

  return {
    matchTicketQuery,
    renderTicketOption,
    renderTicketSummaryChip,
    renderDownstream,
  };
}
