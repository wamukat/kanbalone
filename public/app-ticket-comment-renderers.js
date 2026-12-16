import { t, getLocale, translateError } from "./app-i18n.js";
import { icon } from "./icons.js";

export function createTicketCommentRenderers(ctx, options) {
  const { state } = ctx;

  function renderComments(comments) {
    if (comments.length === 0) {
      return `<p class="muted">${t("No comments yet.")}</p>`;
    }
    return comments
      .map(
        (comment) => {
          const canPushRemote = Boolean(state.dialogTicket?.remote);
          const isPushed = comment.sync?.status === "pushed";
          const isPushing = comment.sync?.status === "pushing";
          const localActions = !isPushed && !isPushing;
          const remoteSync = canPushRemote ? renderRemoteSync(comment) : "";
          return `
          <article class="comment-item" data-comment-id="${comment.id}" tabindex="-1">
            <div class="comment-meta muted">
              <span class="comment-meta-main">
                <time datetime="${ctx.escapeHtml(comment.createdAt)}">${new Date(comment.createdAt).toLocaleString(getLocale())}</time>
                <bdi class="record-updater">${ctx.escapeHtml(comment.updater ?? t("Unrecorded"))}</bdi>
                <span>#${comment.id}</span>
                ${remoteSync}
              </span>
              <span class="comment-actions">
                ${localActions ? `
                  <button type="button" class="ghost icon-button action-menu-toggle" data-toggle-comment-actions title="${t("Comment actions")}" aria-label="${t("Comment actions")}" aria-expanded="false">${icon("ellipsis")}</button>
                  <span class="inline-action-menu" hidden>
                    <button type="button" class="ghost icon-button" data-edit-comment-id="${comment.id}" title="${t("Edit comment")}" aria-label="${t("Edit comment")}">${icon("pencil")}</button>
                    <button type="button" class="ghost icon-button danger" data-delete-comment-id="${comment.id}" title="${t("Delete comment")}" aria-label="${t("Delete comment")}">${icon("trash-2")}</button>
                  </span>
                ` : ""}
                <span class="comment-delete-confirm" data-comment-delete-confirm="${comment.id}" ${localActions && state.confirmingCommentDeleteId === comment.id ? "" : "hidden"}>
                  <span>${t("Delete this comment?")}</span>
                  <button type="button" class="ghost" data-cancel-comment-delete>${t("Cancel")}</button>
                  <button type="button" class="danger action-with-icon danger-confirm-action" aria-keyshortcuts="Control+Enter Meta+Enter" title="${ctx.escapeHtml(t("{action} (Ctrl/Cmd+Enter)", { action: t("Delete") }))}" data-confirm-comment-delete-id="${comment.id}">${icon("trash-2")}<span>${t("Delete")}</span></button>
                </span>
              </span>
            </div>
            <div class="markdown comment-display">${comment.bodyHtml}</div>
            ${canPushRemote && comment.sync?.status === "pushing" ? renderRemoteReconciliation(comment.id) : ""}
            ${canPushRemote && comment.sync?.status === "push_failed" && options.getRemoteRetryConfirmation?.()?.commentId === comment.id ? `
              <div class="comment-sync-error-details" role="alert" data-remote-retry-confirmation>
                <p>${t("The previous send may have succeeded. Check the remote issue before retrying. If the comment is already there, cancel. Retrying can create a duplicate.")}</p>
                <button type="button" class="ghost" data-cancel-remote-retry>${t("Cancel")}</button>
                <button type="button" class="ghost" data-push-comment-id="${comment.id}" data-confirm-remote-retry>${t("I checked remote; retry")}</button>
              </div>` : ""}
            <form class="comment-edit-form" data-comment-edit-form hidden>
              <textarea data-comment-edit-body rows="5" aria-label="${t("Comment")}">${ctx.escapeHtml(comment.bodyMarkdown)}</textarea>
              <div class="comment-edit-actions">
                <button type="button" class="ghost" data-cancel-comment-edit>${t("Cancel")}</button>
                <button type="button" class="primary-action" aria-keyshortcuts="Control+Enter Meta+Enter" title="${t("Save (Ctrl/Cmd+Enter)")}" data-save-comment-id="${comment.id}">${t("Save")}</button>
              </div>
            </form>
          </article>
        `;
        },
      )
      .join("");
  }

  function renderRemoteSync(comment) {
    if (comment.sync?.status === "pushed") {
      return `<span class="comment-sync-pill comment-sync-pill-pushed">${icon("upload")}<span>${t("Pushed")}</span></span>`;
    }
    if (comment.sync?.status === "pushing") {
      return `<span class="comment-sync-pill comment-sync-pill-pushing" title="${ctx.escapeHtml(t("Sending or awaiting confirmation. If this persists, check the remote issue; do not resend."))}">${icon("loader-circle")}<span>${t("Pushing")}</span></span>
        <button type="button" class="ghost comment-sync-action" data-open-remote-reconciliation="${comment.id}"
          aria-expanded="${options.getRemoteReconciliation()?.commentId === comment.id}">${t("Check remote comment")}</button>`;
    }
    if (comment.sync?.status === "push_failed") {
      const details = renderRemoteSyncErrorDetails(comment);
      const expanded = options.getExpandedRemoteErrorCommentId() === comment.id;
      return `
        <button
          type="button"
          class="ghost comment-sync-pill comment-sync-pill-failed comment-sync-failed-toggle"
          data-toggle-remote-error-details-id="${comment.id}"
          aria-expanded="${String(expanded)}"
        >${icon("circle-alert")}<span>${t("Send outcome unknown")}</span></button>
        <button type="button" class="ghost comment-sync-action" data-push-comment-id="${comment.id}">${t("Review before retry")}</button>
        ${details}
      `;
    }
    return `<button type="button" class="ghost comment-sync-action" data-push-comment-id="${comment.id}">${t("Push to remote")}</button>`;
  }

  function renderRemoteReconciliation(commentId) {
    const review = options.getRemoteReconciliation();
    if (review?.commentId !== commentId) return "";
    const preview = review.preview;
    const escape = ctx.escapeHtml;
    const busy = review.pending ? "disabled" : "";
    return `<form class="comment-reconciliation" data-remote-reconciliation tabindex="-1" aria-busy="${Boolean(review.pending)}">
      ${preview ? `
        <p>${escape(t("Match found on {destination}, comment #{id}.", { destination: preview.destination, id: preview.remoteCommentId }))}</p>
        <p>${t("Confirming links this existing comment. Its original send attempt remains unknown.")}</p>
      ` : `
        <p>${t("Find the existing comment on the remote issue and enter its numeric ID.")}</p>
        <label>${t("Remote comment ID")}
          <input data-remote-reconciliation-id type="text" inputmode="numeric" maxlength="32" autocomplete="off" value="${escape(review.remoteCommentId)}" ${busy}>
        </label>
      `}
      ${review.error ? `<p class="comment-sync-error-summary" role="alert">${escape(review.error)}</p>` : ""}
      <div class="comment-edit-actions">
        <button type="button" class="ghost" data-cancel-remote-reconciliation ${review.pending === "apply" ? "disabled" : ""}>${t("Cancel")}</button>
        <button type="submit" class="primary-action" ${busy}>${t(preview
          ? review.pending ? "Confirming association..." : "Confirm association"
          : review.pending ? "Checking remote comment..." : "Verify comment ID")}</button>
      </div>
    </form>`;
  }

  function renderRemoteSyncErrorDetails(comment) {
    const rawError = comment.sync?.lastError?.trim();
    if (!rawError) {
      return "";
    }
    const expanded = options.getExpandedRemoteErrorCommentId() === comment.id;
    const summary = humanizeRemoteSyncError(rawError);
    return `
      <div class="comment-sync-error-details" ${expanded ? "" : "hidden"}>
        <div class="comment-sync-error-summary">${ctx.escapeHtml(summary)}</div>
        ${summary === rawError ? "" : `<pre class="comment-sync-error-raw">${ctx.escapeHtml(rawError)}</pre>`}
      </div>
    `;
  }

  return {
    humanizeRemoteSyncError,
    renderComments,
  };
}

export function humanizeRemoteSyncError(message) {
  if (/403/i.test(message) && /Resource not accessible by personal access token/i.test(message)) {
    return t("GitHub token does not have permission to post comments to this repository or issue.");
  }
  if (/401/i.test(message) || /Bad credentials/i.test(message) || message === "Remote provider authentication failed. Check the configured token.") {
    return t("Remote provider authentication failed. Check the configured token.");
  }
  if (/404/i.test(message) && /GitHub request failed/i.test(message)) {
    return t("The remote issue or repository could not be found with the current token.");
  }
  return translateError(message);
}
