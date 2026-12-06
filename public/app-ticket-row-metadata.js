import { t as tr } from "./app-i18n.js";
import { renderTag } from "./app-tags.js";
import { renderPriorityBadge } from "./app-priority.js";
import { renderRemoteRefBadge } from "./app-remote-provider.js";

export function renderTicketMetadataContent(ticket, options) {
  const escape = options.escapeHtml;
  const tags = ticket.tags
    .map((tag) => renderTag(tag, escape, { maxLength: Infinity }))
    .join("");
  const remoteReferences = [
    ticket.remote ? renderRemoteRefBadge(ticket.remote, options.escapeHtml, "list-ticket-remote-ref") : "",
    ...(ticket.externalReferences ?? [])
      .map((reference) => renderRemoteRefBadge(reference, options.escapeHtml, "list-ticket-external-ref")),
  ].filter(Boolean).join("");
  const blockers = renderBlockerReferences(ticket, options);
  const lane = options.lanes.find((item) => item.id === ticket.laneId);
  return { tags, remoteReferences, blockers, laneName: escape(lane?.name ?? ticket.archiveOrigin?.lane?.name ?? tr(ticket.isArchived ? "Archived" : "Open")), priority: renderPriorityBadge(ticket.priority) };
}

export function renderTicketRowMetadata(ticket, options) {
  const { tags, remoteReferences, blockers, laneName, priority } = renderTicketMetadataContent(ticket, options);
  const statusIcons = options.renderTicketStatusIcons(ticket);
  const compactLabel = label => `<span class="list-compact-label" aria-hidden="true">${tr(label)}</span>`;
  return `      <div class="list-cell muted list-blocker-cell" role="cell">${compactLabel("Blockers")}${blockers || `<span aria-hidden="true">-</span><span class="visually-hidden">${tr("No blockers")}</span>`}</div>
      <div class="list-tag-cell" role="cell">
        ${compactLabel("Tags / References")}
        ${tags ? `<div class="tag-list list-tag-row">${tags}</div>` : ""}
        ${remoteReferences ? `<div class="list-remote-ref-row">${remoteReferences}</div>` : ""}
        ${!tags && !remoteReferences ? '<span class="muted">-</span>' : ""}
      </div>
      <div class="list-cell list-priority-cell" role="cell">${compactLabel("Priority")}${priority || '<span class="muted">-</span>'}</div>
      <div class="list-cell muted list-lane-cell" role="cell">${compactLabel("Lane")}${laneName}</div>
      <div class="list-cell list-status-cell" role="cell">${compactLabel("Status")}${statusIcons || '<span class="muted">-</span>'}</div>`;
}

function renderBlockerReferences(ticket, { boardTickets, escapeHtml, showBlockerStatus = false }) {
  if (!ticket.blockerIds.length) return "";
  const references = ticket.blockerReferences ?? boardTickets.filter(candidate => ticket.blockerIds.includes(candidate.id));
  const byId = new Map(references.map(reference => [reference.id, reference]));
  return ticket.blockerIds.map(id => {
    const reference = byId.get(id);
    if (!reference) {
      const unavailable = escapeHtml(tr("Blocker #{id}: status unavailable", { id }));
      return `<span class="list-blocker-unavailable" title="${unavailable}"><span aria-hidden="true">(#${id})${showBlockerStatus ? ` ${tr("Status unavailable")}` : ""}</span><span class="visually-hidden">${unavailable}</span></span>`;
    }
    const state = tr(reference.isResolved ? "Resolved" : "Open");
    const status = reference.isArchived ? tr("{state}, {archived}", { state, archived: tr("Archived") }) : state;
    const tooltip = escapeHtml(tr("{title} ({status})", { title: reference.title, status }));
    const link = `<button type="button" class="ticket-ref-inline list-relation-ticket-link${reference.isResolved ? " ticket-ref-resolved" : ""}" data-open-ticket-id="${id}" title="${tooltip}" aria-label="#${id} ${tooltip}">#${id}</button>`;
    if (!showBlockerStatus) return link;
    return `<span class="group-blocker-reference">${reference.isResolved || reference.isArchived || ticket.isArchived ? "" : `<span class="group-blocker-waiting" aria-hidden="true">${tr("Waiting:")}</span>`}${link}<span aria-hidden="true">${escapeHtml(status)}</span></span>`;
  }).join(showBlockerStatus ? "" : ", ");
}
