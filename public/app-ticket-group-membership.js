import { t } from "./app-i18n.js";

// Keep the native picker for short lists. For longer lists show eight rows
// and let the user match any part of the name without changing the selection silently.
function groupPicker(groups, escapeHtml, searchable) {
  if (!searchable && groups.length <= 8) {
    return `<label>${t("Group")}<select name="group-id" required>
      <option value="">${t("Select a Group")}</option>
      ${groups.map(item => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}
    </select></label>`;
  }
  return `<div class="group-picker">
    <label>${t("Filter Groups by name")}<input type="search" autocomplete="off"></label>
    <span class="muted" role="status"></span>
    <div class="group-picker-options" role="radiogroup" aria-label="${t("Group")}">
      ${groups.map(item => `<label><input type="radio" name="group-id" value="${item.id}"><span>${escapeHtml(item.name)}</span></label>`).join("")}
    </div>
  </div>`;
}

function bindGroupFilter(picker, submit) {
  const search = picker.querySelector("input[type=search]");
  const options = picker.querySelector(".group-picker-options");
  const status = picker.querySelector("[role=status]");
  const normalize = value => value.normalize("NFKC").toLowerCase();
  const rows = [...options.children].map(label => ({
    label, radio: label.querySelector("input"), name: normalize(label.textContent),
  }));
  function filter() {
    const query = normalize(search.value.trim());
    let count = 0;
    for (const row of rows) {
      row.radio.checked = false;
      row.label.hidden = !row.name.includes(query);
      if (!row.label.hidden) count++;
    }
    options.scrollTop = 0;
    status.textContent = count ? t("Matching Groups: {count}", { count }) : t("No matching Groups");
    submit.disabled = true;
  }
  search.addEventListener("input", filter);
  options.addEventListener("change", () => { submit.disabled = false; });
  filter();
}

export async function chooseTicketGroup(ctx, { boardId, ticketIds, isCurrentAction, save, showImpact = false, mode = "add", sources = new Map() }) {
  const { elements, escapeHtml } = ctx;
  const path = `/api/boards/${boardId}`;
  const memberships = `${path}/group-memberships`;
  const stale = () => new Error(t("Ticket relationships or Group membership changed. Cancel and review again."));
  const selectedIds = new Set(ticketIds);
  const removing = mode === "remove";
  const changing = mode === "change";
  const title = removing ? t("Remove from Group") : changing ? t("Change Group") : t("Add to Group");
  function verifySources(preview) {
    const rows = new Map(preview.tickets.map(row => [row.id, row]));
    if (!ticketIds.every(id => rows.get(id)?.groupId === (sources.get(id) ?? null))) throw stale();
  }
  let group;
  let preview;
  if (removing) {
    preview = await ctx.sendJson(`${memberships}/preview`, { method: "POST", body: { ticketIds, groupId: null } });
    if (!isCurrentAction() || elements.uxDialog.open) return;
    verifySources(preview);
  } else {
    const { groups: allGroups } = await ctx.api(`${path}/groups?status=all&sort=name&order=asc`);
    if (!isCurrentAction() || elements.uxDialog.open) return;
    const groups = changing ? allGroups.filter(item => ticketIds.some(id => sources.get(id) !== item.id)) : allGroups;
    if (!groups.length) {
      await ctx.openConfirmDialog({
        title,
        message: changing ? t("No other Groups available.") : t("No Groups yet."),
      });
      return;
    }

    const review = ctx.openFormDialog({
      title,
      fields: groupPicker(groups, escapeHtml, showImpact),
      submitLabel: t("Review"),
      onSubmit: async () => {
        if (!isCurrentAction()) throw stale();
        const selector = elements.uxFields.querySelector('select[name="group-id"], input[name="group-id"]:checked');
        group = groups.find(item => item.id === Number(selector?.value));
        if (!group) return false;
        const request = { ticketIds, groupId: group.id };
        elements.uxFields.inert = true;
        try {
          preview = await ctx.sendJson(`${memberships}/preview`, { method: "POST", body: request });
        } finally {
          elements.uxFields.inert = false;
        }
        verifySources(preview);
        if (!isCurrentAction() || preview.targetGroupRevision !== group.revision
          || (!changing && preview.tickets.some(item => item.groupId != null && item.groupId !== group.id))) throw stale();
      },
    });
    const picker = elements.uxFields.querySelector(".group-picker");
    if (picker) bindGroupFilter(picker, elements.uxSubmitButton);
    const reviewed = await review;
    if (!reviewed || !isCurrentAction()) return;
  }
  const changed = new Set(preview.changedTicketIds);
  const targets = preview.tickets.filter(item => changed.has(item.id));
  if (!targets.length || targets.some(item => item.isArchived)) throw stale();
  const single = targets.length === 1;
  const extras = targets.filter(item => !selectedIds.has(item.id)).length;
  return ctx.openFormDialog({
    title,
    message: removing ? t(single ? "Remove this ticket from its Group?" : "Remove {count} tickets from their Groups?", { count: targets.length })
      : changing ? t(single ? "Move this ticket to “{name}”?" : "Move {count} tickets to “{name}”?", { count: targets.length, name: group.name })
      : t(showImpact ? "Add {count} tickets to “{name}”?" : "Add these tickets to “{name}”?", { count: targets.length, name: group.name }),
    fields: `${showImpact && extras ? `<p>${escapeHtml(t("{selected} selected · {related} additional parent/child tickets", { selected: targets.length - extras, related: extras }))}</p>` : ""}
      <ul class="group-impact-list">${targets.map(item => `<li>#${item.id} ${escapeHtml(item.title)}</li>`).join("")}</ul>`,
    submitLabel: title,
    onSubmit: async () => {
      if (!isCurrentAction()) throw stale();
      try {
        return await save(memberships, { ticketIds, groupId: group?.id ?? null, expectedToken: preview.expectedToken });
      } catch (error) {
        if (error.code === "STALE_GROUP_CONTEXT") throw stale();
        throw error;
      }
    },
  });
}

export function createTicketGroupMembership(ctx, applyMembership) {
  const { state, elements } = ctx;
  let pending = false;

  return async function addToGroup() {
    const ticket = state.dialogTicket;
    if (!ticket || ticket.isArchived || ticket.groupId != null || pending || elements.uxDialog.open) return;
    const isCurrent = ctx.captureDialogScope();
    const isCurrentAction = () => isCurrent() && state.dialogMode === "view"
      && !state.dialogTicket.isArchived && state.dialogTicket.groupId == null;
    pending = true;
    try {
      const saved = await chooseTicketGroup(ctx, {
        boardId: ticket.boardId, ticketIds: [ticket.id], isCurrentAction,
        async save(path, body) {
          const result = await ctx.sendJson(path, { method: "PATCH", body });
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
