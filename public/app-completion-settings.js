import { t as tr } from "./app-i18n.js";
import { icon } from "./icons.js";
export function createCompletionSettingsModule(ctx, { completion = true, beforeStart = () => {} } = {}) {
  const { state, elements } = ctx;
  const host = completion ? elements.sidebarLaneSettings : elements.sidebarProgressSettings;
  const key = completion ? "isCompletionLane" : "isProgressExcludedLane";
  const oppositeKey = completion ? "isProgressExcludedLane" : "isCompletionLane";
  const editAttribute = completion ? "data-completion-edit" : "data-progress-excluded-edit";
  const path = boardId => `/api/boards/${boardId}/${completion ? "completion" : "progress-excluded"}-lanes`;
  let edit = null;
  async function start() {
    if (!state.boardDetail) return;
    if (beforeStart() === false) return;
    const current = { boardId: state.activeBoardId, snapshot: null, selected: new Set(), review: null, busy: false, loading: true, error: "" };
    edit = current;
    render();
    try {
      const snapshot = await ctx.api(path(current.boardId));
      if (edit !== current || state.activeBoardId !== current.boardId) return;
      current.snapshot = snapshot;
      current.selected = new Set(snapshot.laneIds);
    } catch (error) {
      current.error = error.message;
    } finally {
      current.loading = false;
      if (edit === current) {
        render();
        host.querySelector("input:not(:disabled)")?.focus();
      }
    }
  }
  function cancel() {
    if (edit?.busy) return false;
    edit = null;
    render();
    return true;
  }
  function render() {
    const lanes = state.boardDetail?.lanes ?? [];
    if (edit && edit.boardId !== state.activeBoardId) edit = null;
    if (!state.boardDetail) { host.innerHTML = ""; return; }
    const heading = `<h3 class="sidebar-setting-label">${tr(completion ? "Completion lanes" : "Progress-excluded lanes")}</h3>`;
    if (!edit) {
      const names = lanes.filter((lane) => lane[key]).map((lane) => lane.name);
      const label = ctx.escapeHtml(tr(completion ? "Edit completion lanes" : "Edit progress-excluded lanes"));
      host.innerHTML = `${heading}<div class="completion-summary"><span>${ctx.escapeHtml(names.join(", ") || tr("Not configured"))}</span><button type="button" class="ghost icon-button" ${editAttribute} aria-label="${label}" title="${label}">${icon("pencil")}</button></div>`;
      host.querySelector(`[${editAttribute}]`).addEventListener("click", start);
      return;
    }
    const current = edit;
    const reviewedLanes = current.snapshot?.lanes ?? [];
    const changed = reviewedLanes.some((lane) => Boolean(lane[key]) !== current.selected.has(lane.id));
    const review = current.review;
    const reviewLabel = !review ? tr("Save") : review.reopened && review.resolved ? tr("Apply both changes")
      : review.reopened ? tr(review.reopened === 1 ? "Reopen 1 ticket and apply" : "Reopen {count} tickets and apply", { count: review.reopened })
        : tr(review.resolved === 1 ? "Resolve 1 ticket and apply" : "Resolve {count} tickets and apply", { count: review.resolved });
    const options = reviewedLanes.map(lane => {
      const latest = lanes.find(({ id }) => id === lane.id) ?? lane;
      const forbidden = Boolean(latest[oppositeKey]);
      const reason = forbidden ? tr(completion ? "Excluded from progress" : "Completion lane") : "";
      return `<label><input type="checkbox" data-completion-lane="${lane.id}" ${current.selected.has(lane.id) ? "checked" : ""}
        ${current.busy || review || forbidden ? "disabled" : ""}><span>${ctx.escapeHtml(latest.name)}${reason ? ` <small class="muted">(${ctx.escapeHtml(reason)})</small>` : ""}</span></label>`;
    });
    host.innerHTML = `${heading}<p class="completion-help">${tr(completion ? "Tickets in the selected lanes are treated as resolved." : "Tickets in the selected lanes do not count toward Group progress.")}</p>
      ${current.loading ? `<p role="status">${tr("Loading lanes...")}</p>` : ""}
      <div class="completion-options">${options.join("")}</div>
      ${current.error ? `<p class="completion-error" role="alert">${ctx.escapeHtml(current.error)}</p>` : ""}
      ${review ? `<div class="completion-review" role="status"><strong>${tr("Effect on tickets")}</strong>
        ${review.changes.map((lane) => `<p>${ctx.escapeHtml(lane.name)} → ${lane.next ? tr("Completion lane") : tr("Normal lane")}</p>`).join("")}
        ${review.reopened ? `<p class="completion-impact">${tr(review.reopened === 1 ? "1 resolved ticket will be reopened." : "{count} resolved tickets will be reopened.", { count: review.reopened })}</p>` : ""}
        ${review.resolved ? `<p>${tr(review.resolved === 1 ? "1 ticket will be resolved." : "{count} tickets will be resolved.", { count: review.resolved })}</p>` : ""}
        </div>` : ""}
      <div class="completion-actions">
        ${review ? `<button type="button" class="ghost" data-completion-back>${tr("Back")}</button>` : ""}
        <button type="button" class="ghost" data-completion-cancel>${tr("Cancel")}</button>
        <button type="button" class="primary-action" data-completion-save ${current.busy || current.stale || !changed ? "disabled" : ""}>${current.busy ? tr("Saving…") : reviewLabel}</button>
      </div>`;
    host.querySelectorAll("[data-completion-lane]").forEach((input) => input.addEventListener("change", () => {
      const id = Number(input.dataset.completionLane);
      input.checked ? current.selected.add(id) : current.selected.delete(id);
      if (!current.stale) current.error = "";
      render();
      host.querySelector(`[data-completion-lane="${id}"]`)?.focus();
    }));
    host.querySelector("[data-completion-cancel]").disabled = current.busy;
    host.querySelector("[data-completion-cancel]").addEventListener("click", cancel);
    host.querySelector("[data-completion-back]")?.addEventListener("click", () => { current.review = null; render(); });
    if (host.querySelector("[data-completion-back]")) host.querySelector("[data-completion-back]").disabled = current.busy;
    host.querySelector("[data-completion-save]").addEventListener("click", () => save(current));
  }

  async function save(current) {
    if (current.busy || current.stale || !current.snapshot) return;
    current.busy = true; current.error = ""; render();
    try {
      if (completion && !current.review) {
        const latestNames = new Map((state.boardDetail?.lanes ?? []).map(lane => [lane.id, lane.name]));
        const changes = current.snapshot.lanes.filter((lane) => lane.isCompletionLane !== current.selected.has(lane.id))
          .map((lane) => ({ ...lane, name: latestNames.get(lane.id) ?? lane.name, next: current.selected.has(lane.id) }));
        current.review = { changes, reopened: changes.filter((lane) => !lane.next).reduce((n, lane) => n + lane.liveTicketCount, 0), resolved: changes.filter((lane) => lane.next).reduce((n, lane) => n + lane.liveTicketCount, 0) };
        if (current.review.reopened || current.review.resolved) return;
      }
      await ctx.api(path(current.boardId), {
        method: "PUT",
        headers: { "If-Match": current.snapshot.etag },
        body: JSON.stringify({ laneIds: [...current.selected] }),
      });
      if (edit !== current) return;
      edit = null;
      await ctx.refreshBoardDetail();
      ctx.showToast(tr(completion ? "Completion lanes saved" : "Progress-excluded lanes saved"));
    } catch (error) {
      if (edit === current) {
        current.error = error.code === "PRECONDITION_FAILED"
          ? tr("Lane settings changed. Cancel and reopen these settings to review the latest selection.")
          : error.message;
        if (error.code === "PRECONDITION_FAILED") current.stale = true;
        current.review = null;
      }
    } finally {
      current.busy = false;
      render();
    }
  }
  return { start, cancel, render };
}
