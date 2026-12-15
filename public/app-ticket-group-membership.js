import { t } from "./app-i18n.js";

export function createTicketGroupMembership(ctx, applyMembership) {
  const { state, elements, escapeHtml } = ctx;
  let pending = false;

  return async function addToGroup() {
    const ticket = state.dialogTicket;
    if (!ticket || ticket.isArchived || ticket.groupId != null || pending || elements.uxDialog.open) return;

    const isCurrent = ctx.captureDialogScope();
    const canAdd = () => isCurrent() && state.dialogMode === "view"
      && !state.dialogTicket.isArchived && state.dialogTicket.groupId == null;
    const path = `/api/boards/${ticket.boardId}`;
    const memberships = `${path}/group-memberships`;
    const stale = () => new Error(t("Ticket relationships or Group membership changed. Cancel and review again."));
    let group;
    let preview;
    pending = true;

    try {
      const { groups } = await ctx.api(`${path}/groups?status=all&sort=name&order=asc`);
      if (!canAdd() || elements.uxDialog.open) return;
      if (!groups.length) {
        await ctx.openConfirmDialog({
          title: t("Add to Group"),
          message: t("No Groups yet."),
        });
        return;
      }

      const reviewed = await ctx.openFormDialog({
        title: t("Add to Group"),
        fields: `<label>${t("Group")}<select name="group-id" required>
          <option value="">${t("Select a Group")}</option>
          ${groups.map(item => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}
        </select></label>`,
        submitLabel: t("Review"),
        onSubmit: async () => {
          if (!canAdd()) throw stale();
          const selector = elements.uxFields.querySelector('[name="group-id"]');
          group = groups.find(item => item.id === Number(selector.value));
          if (!group) return false;
          const request = { ticketIds: [ticket.id], groupId: group.id };
          preview = await ctx.sendJson(`${memberships}/preview`, { method: "POST", body: request });
          if (!canAdd() || !preview.tickets.some(item => item.id === ticket.id && item.groupId == null)
            || preview.tickets.some(item => item.groupId != null && item.groupId !== group.id)) throw stale();
        },
      });
      if (!reviewed || !canAdd()) return;

      const saved = await ctx.openFormDialog({
        title: t("Add to Group"),
        message: t("Add these tickets to “{name}”?", { name: group.name }),
        fields: `<ul class="group-impact-list">${preview.tickets
          .filter(item => item.groupId == null)
          .map(item => `<li>#${item.id} ${escapeHtml(item.title)}</li>`).join("")}</ul>`,
        submitLabel: t("Add to Group"),
        onSubmit: async () => {
          if (!canAdd()) throw stale();
          const result = await ctx.sendJson(memberships, {
            method: "PATCH",
            body: { ticketIds: [ticket.id], groupId: group.id, expectedToken: preview.expectedToken },
          }).catch(error => {
            if (error.code === "STALE_GROUP_CONTEXT") throw stale();
            throw error;
          });
          if (isCurrent()) applyMembership(result.changedTickets.find(item => item.id === ticket.id));
        },
      });
      if (saved && isCurrent()) {
        ctx.refreshBoardDetail().catch(() => {
          if (isCurrent()) ctx.showToast(t("Ticket saved, but the view could not refresh. Reload to continue."), "error");
        });
      }
    } catch (error) {
      if (isCurrent()) ctx.showToast(error.message, "error");
    } finally {
      pending = false;
      if (isCurrent() && !elements.uxDialog.open
        && [document.body, elements.editorDialog].includes(document.activeElement)) {
        elements.ticketViewMeta.querySelector("[data-ticket-add-to-group], [data-ticket-group]")?.focus({ preventScroll: true });
      }
    }
  };
}
