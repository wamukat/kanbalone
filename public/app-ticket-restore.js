import { t } from "./app-i18n.js";

// The first write request is also the fast path when restoration has no effects
// to review. A rejected request returns its reviewed context without saving.
export async function requestTicketRestore(ctx, url, { method, body, isCurrent = () => true, onSaving = () => {} }) {
  let restore;
  while (isCurrent()) {
    try {
      onSaving(true);
      return await ctx.sendJson(url, { method, body: { ...body, ...(restore ? { restore } : {}) } });
    } catch (error) {
      if (!isCurrent()) return null;
      const preview = error.details;
      if (error.code === "RESTORE_DESTINATION_REQUIRED" && preview) {
        onSaving(false);
        if (!preview.lanes.length) {
          await ctx.openConfirmDialog({ title: t("Restore ticket"), message: t("Add a lane in Kanban before restoring archived tickets.") });
          return null;
        }
        const missing = preview.tickets.filter(ticket => ticket.laneId === null);
        const escape = ctx.escapeHtml;
        const fields = missing.map(({ ticketId, title }) => `<label for="restore-lane-${ticketId}">${escape(`#${ticketId} ${title}`)}</label>
          <select id="restore-lane-${ticketId}" required><option value="">${escape(t("Choose a lane"))}</option>
          ${preview.lanes.map(lane => `<option value="${lane.id}">${escape(lane.name)}</option>`).join("")}</select>`).join("");
        const confirmed = await ctx.openFormDialog({
          title: t("Choose a restore lane"),
          message: t("The original lane was deleted."),
          fields,
          submitLabel: t("Continue"),
          onSubmit: () => {
            const destinations = new Map((restore?.destinations ?? []).map(item => [item.ticketId, item]));
            for (const { ticketId } of missing) {
              const laneId = Number(ctx.elements.uxFields.querySelector(`#restore-lane-${ticketId}`).value);
              if (!laneId) throw new Error(t("Choose a lane"));
              destinations.set(ticketId, { ticketId, laneId });
            }
            restore = { destinations: [...destinations.values()] };
          },
        });
        if (!confirmed) return null;
        continue;
      }
      if (!["RESTORE_CONFIRMATION_REQUIRED", "STALE_RESTORE_CONTEXT"].includes(error.code) || !preview) throw error;
      onSaving(false);
      const details = [];
      for (const ticket of preview.tickets) {
        const ref = `#${ticket.ticketId} ${ticket.title}`;
        details.push(t("{ticket} will return to {lane}.", { ticket: ref, lane: ticket.laneName }));
        if (ticket.lostGroup !== null) details.push(t("{ticket} will be unassigned because Group “{name}” was deleted.", { ticket: ref, name: ticket.lostGroup }));
        if (ticket.isResolved !== ticket.wasResolved) details.push(ticket.isResolved
          ? t("{ticket} will be resolved at the time of restoration.", { ticket: ref })
          : t("{ticket} will be reopened.", { ticket: ref }));
      }
      for (const relation of preview.conflicts) {
        const name = t({ parent: "Parent", blocker: "Blocker", related: "Related" }[relation.kind]);
        details.push(t("{relation} relationship between #{ticket} and #{peer} will be removed.", {
          relation: name, ticket: relation.ticketId, peer: relation.peerId,
        }));
      }
      for (const relation of preview.reblocked) {
        details.push(t("#{ticket} will be blocked by #{peer}.", { ticket: relation.ticketId, peer: relation.peerId }));
      }
      const content = {
        title: t("Review restoration"),
        message: error.code === "STALE_RESTORE_CONTEXT" ? t("The restore context changed. Review the current effects.") : "",
        submitLabel: t(preview.conflicts.length ? "Remove conflicting relationships and restore" : "Restore"),
      };
      const confirmed = preview.conflicts.length
        ? await ctx.openConfirmDialog({ ...content, detailsLabel: t("Restore effects"), details, submitIcon: "rotate-ccw" })
        : await ctx.openFormDialog({ ...content, fields: `<ul class="ux-confirm-detail-list">${details.map(detail => `<li>${ctx.escapeHtml(detail)}</li>`).join("")}</ul>` });
      if (!confirmed) return null;
      restore = { ...restore, expectedToken: preview.expectedToken, detachConflicts: preview.conflicts.length > 0 };
    }
  }
  return null;
}
