import { t } from "./app-i18n.js";
import { icon } from "./icons.js";
import { createTicketCommentRenderers } from "./app-ticket-comment-renderers.js";
import { createTicketImplementationRecords } from "./app-ticket-implementation-records.js";

export function createTicketCommentsModule(ctx) {
  const { state, elements } = ctx;
  let commentStateTimer = null;
  let isCommentComposerOpen = false;
  let expandedRemoteErrorCommentId = null;
  let remoteRetryConfirmation = null;
  let remoteReconciliation = null;
  const pendingRemotePushes = new Set();
  const commentRenderers = createTicketCommentRenderers(ctx, {
    getExpandedRemoteErrorCommentId: () => expandedRemoteErrorCommentId,
    getRemoteRetryConfirmation: () => remoteRetryConfirmation,
    getRemoteReconciliation: () => remoteReconciliation,
  });
  const { humanizeRemoteSyncError, renderComments } = commentRenderers;
  const isCurrent = () => ctx.isDialogCurrent() && state.dialogMode === "view";
  const implementationRecords = createTicketImplementationRecords(ctx, { openComposer, isCurrent });
  ctx.imageAttachments.bind(elements.commentBody, isCurrent);

  elements.ticketComments.addEventListener("input", event => {
    if (remoteReconciliation && event.target.matches("[data-remote-reconciliation-id]")) {
      remoteReconciliation.remoteCommentId = event.target.value;
    }
  });
  elements.ticketComments.addEventListener("submit", event => {
    if (!event.target.matches("[data-remote-reconciliation]")) return;
    event.preventDefault();
    void reconcileCommentRemote();
  });

  elements.ticketComments.addEventListener("keydown", event => {
    const confirmation = event.target.closest?.("[data-comment-delete-confirm]");
    if (confirmation && !confirmation.hidden && isCurrent() && ctx.isSaveShortcut(event)) {
      event.preventDefault();
      const button = confirmation.querySelector("[data-confirm-comment-delete-id]");
      if (!event.repeat && button && !button.disabled) button.click();
      return;
    }
    const form = event.target.closest?.("[data-comment-edit-form]");
    if (form && !form.hidden && isCurrent() && event.key === "Escape" && !event.defaultPrevented && !ctx.isComposing(event)) {
      event.preventDefault();
      if (!event.repeat) void cancelCommentFromKeyboard(form);
      return;
    }
    if (!form || form.hidden || !isCurrent() || !ctx.isSaveShortcut(event)) return;
    event.preventDefault();
    const button = form.querySelector("[data-save-comment-id]");
    if (!event.repeat && button && !button.disabled) void saveCommentInline(button);
  });

  elements.commentForm.addEventListener("keydown", async event => {
    if (event.key !== "Escape" || event.defaultPrevented || ctx.isComposing(event) || !isCurrent()) return;
    event.preventDefault();
    if (event.repeat) return;
    const scope = ctx.captureDialogScope();
    if (!await ctx.confirmDiscardChanges(() => elements.commentBody.value.trim() ||
        implementationRecords.hasDraft() || ctx.imageAttachments.isPending(elements.commentBody)) || !scope()) return;
    resetCommentComposer();
    elements.commentComposeToggle.focus({ preventScroll: true });
  });

  function inlineInputs() {
    return [...elements.ticketComments.querySelectorAll("[data-comment-edit-body]")];
  }

  function resetImageUploads() {
    ctx.imageAttachments.reset(elements.commentBody);
    for (const input of inlineInputs()) ctx.imageAttachments.reset(input);
  }

  function hasUnsavedComments() {
    if (state.dialogMode !== "view") return false;
    const composer = elements.commentBody;
    if (composer.value.trim() || implementationRecords.hasDraft()) return true;
    return inlineInputs().some(input => input.readOnly || input.value !== input.defaultValue);
  }

  function isSaving() {
    return elements.commentBody.readOnly || inlineInputs().some(input => input.readOnly);
  }

  function syncComments(comments, { preserveEdits = true } = {}) {
    const list = elements.ticketComments;
    const template = document.createElement("template");
    template.innerHTML = renderComments(comments);
    const active = document.activeElement;
    const activeRecordId = active?.closest("[data-comment-record-entry]")?.dataset.commentRecordEntry;
    const activeCommentId = activeRecordId
      ? active.closest(".comment-item")?.dataset.commentId
      : active?.matches(".comment-item[data-comment-id]") ? active.dataset.commentId : null;
    const restoreCommentFocus = () => {
      if (activeCommentId && !active.isConnected && document.activeElement === document.body) {
        const comment = list.querySelector(`[data-comment-id="${activeCommentId}"]`);
        const toggle = activeRecordId && comment?.querySelector(`[data-comment-record="${activeRecordId}"]`);
        (toggle || comment)?.focus({ preventScroll: true });
      }
    };
    const drafts = new Map();
    if (preserveEdits) {
      for (const input of inlineInputs()) {
        if (input.closest("form").hidden || input.closest("form").dataset.saved) continue;
        const item = input.closest(".comment-item");
        drafts.set(item.dataset.commentId, item);
      }
    }
    if (drafts.size === 0) {
      for (const input of inlineInputs()) ctx.imageAttachments.reset(input);
      list.replaceChildren(template.content);
      implementationRecords.syncCommentLinks();
      restoreCommentFocus();
      return;
    }
    const desiredItems = [...template.content.children].map((item) =>
      item.querySelector("[data-edit-comment-id]") ? drafts.get(item.dataset.commentId) ?? item : item);
    const retained = new Set(desiredItems);
    for (const oldItem of [...list.children]) {
      if (retained.has(oldItem)) continue;
      ctx.imageAttachments.reset(oldItem.querySelector("[data-comment-edit-body]"));
      oldItem.remove();
    }
    for (const [index, item] of desiredItems.entries()) {
      const currentItem = list.children[index];
      if (item !== currentItem) list.insertBefore(item, currentItem ?? null);
    }
    if (active instanceof HTMLElement && list.contains(active) && document.activeElement !== active) active.focus({ preventScroll: true });
    implementationRecords.syncCommentLinks();
    restoreCommentFocus();
  }

  function syncCommentComposer() {
    if (!elements.commentForm || !elements.commentComposeToggle) {
      return;
    }
    elements.commentForm.hidden = !isCommentComposerOpen;
    const toggle = elements.commentComposeToggle;
    const next = isCommentComposerOpen ? elements.saveCommentButton : elements.commentForm;
    if (toggle.nextElementSibling !== next) next.before(toggle);
    toggle.setAttribute("aria-expanded", String(isCommentComposerOpen));
    toggle.title = t(isCommentComposerOpen ? "Hide Comment Form" : "Add Comment");
    toggle.setAttribute("aria-label", toggle.title);
    toggle.innerHTML = icon(isCommentComposerOpen ? "x" : "plus");
    toggle.classList.toggle("icon-button", isCommentComposerOpen);
    toggle.classList.toggle("action-with-icon", !isCommentComposerOpen);
    toggle.classList.toggle("filter-text-action", !isCommentComposerOpen);
    if (!isCommentComposerOpen) toggle.append(toggle.title);
    ctx.syncDialogScrollLock?.();
  }

  function toggleCommentComposer() {
    isCommentComposerOpen = !isCommentComposerOpen;
    if (!isCommentComposerOpen) {
      clearCommentState();
    }
    syncCommentComposer();
    if (isCommentComposerOpen) {
      queueMicrotask(() => elements.commentBody?.focus());
    } else {
      elements.commentComposeToggle.focus();
    }
  }

  function openComposer() {
    if (!isCommentComposerOpen) {
      isCommentComposerOpen = true;
      syncCommentComposer();
    }
  }

  function resetCommentComposer() {
    isCommentComposerOpen = false;
    remoteRetryConfirmation = null;
    remoteReconciliation = null;
    ctx.imageAttachments.reset(elements.commentBody);
    elements.commentBody.value = "";
    elements.commentBody.readOnly = false;
    elements.saveCommentButton.disabled = false;
    implementationRecords.resetDraft();
    clearCommentState();
    syncCommentComposer();
  }

  function discardDrafts() {
    resetCommentComposer();
    syncComments(state.dialogTicket?.comments ?? [], { preserveEdits: false });
  }

  function clearCommentState() {
    if (commentStateTimer) {
      window.clearTimeout(commentStateTimer);
      commentStateTimer = null;
    }
    if (!elements.commentSaveState) {
      return;
    }
    elements.commentSaveState.hidden = true;
    elements.commentSaveState.textContent = "";
    elements.commentSaveState.dataset.kind = "";
  }

  function setCommentState(kind, message) {
    if (!elements.commentSaveState) {
      return;
    }
    if (commentStateTimer) {
      window.clearTimeout(commentStateTimer);
      commentStateTimer = null;
    }
    elements.commentSaveState.hidden = false;
    elements.commentSaveState.dataset.kind = kind;
    elements.commentSaveState.textContent = message;
    if (kind === "saved") {
      commentStateTimer = window.setTimeout(() => {
        if (elements.commentSaveState.dataset.kind === "saved") {
          clearCommentState();
        }
      }, 1400);
    }
  }

  async function addComment(event) {
    event?.preventDefault?.();
    const ticketId = state.editingTicketId;
    if (!ticketId || !isCurrent() || elements.saveCommentButton.disabled || !ctx.imageAttachments.canSave(elements.commentBody)) {
      return;
    }
    const stillCurrent = ctx.captureDialogScope();
    const bodyMarkdown = elements.commentBody.value.trim();
    const postingRecord = implementationRecords.isComposing();
    if (!bodyMarkdown && !postingRecord) {
      ctx.showToast(t("Comment is required"), "error");
      return;
    }
    try {
      elements.saveCommentButton.disabled = true;
      elements.commentBody.readOnly = true;
      implementationRecords.setBusy(true);
      if (postingRecord) {
        await implementationRecords.submit(ticketId, bodyMarkdown, stillCurrent);
        if (!stillCurrent()) return;
        ctx.imageAttachments.reset(elements.commentBody);
        elements.commentBody.value = "";
        setCommentState("saved", t("Implementation record saved"));
        await Promise.allSettled([ctx.refreshDialogTicket(ticketId), ctx.refreshBoardDetail()]);
        return;
      }
      await ctx.sendJson(`/api/tickets/${ticketId}/comments`, {
        method: "POST",
        body: { bodyMarkdown },
      });
      if (!stillCurrent()) return;
      await ctx.refreshDialogTicket(ticketId);
      if (!stillCurrent()) return;
      ctx.imageAttachments.reset(elements.commentBody);
      elements.commentBody.value = "";
      await ctx.refreshBoardDetail();
      if (stillCurrent()) setCommentState("saved", t("Comment saved"));
    } catch (error) {
      if (stillCurrent()) {
        setCommentState("error", postingRecord ? error.message : t("Save failed"));
        ctx.showToast(error.message, "error");
      }
    } finally {
      if (stillCurrent()) {
        elements.saveCommentButton.disabled = false;
        elements.commentBody.readOnly = false;
        implementationRecords.setBusy(false);
      }
    }
  }

  async function handleCommentAction(event) {
    const toggleButton = event.target.closest("[data-toggle-comment-actions]");
    if (toggleButton) {
      toggleCommentActions(toggleButton);
      return;
    }

    const editButton = event.target.closest("[data-edit-comment-id]");
    if (editButton) {
      editCommentInline(editButton);
      return;
    }

    const cancelButton = event.target.closest("[data-cancel-comment-edit]");
    if (cancelButton) {
      cancelCommentInlineEdit(cancelButton);
      return;
    }

    const saveButton = event.target.closest("[data-save-comment-id]");
    if (saveButton) {
      await saveCommentInline(saveButton);
      return;
    }

    if (event.target.closest("[data-cancel-remote-retry]")) {
      const commentId = remoteRetryConfirmation?.commentId;
      remoteRetryConfirmation = null;
      syncComments(state.dialogTicket?.comments ?? []);
      elements.ticketComments.querySelector(`[data-push-comment-id="${commentId}"]`)?.focus();
      return;
    }
    const pushButton = event.target.closest("[data-push-comment-id]");
    if (pushButton) {
      await pushCommentRemote(pushButton);
      return;
    }

    const reconciliationButton = event.target.closest("[data-open-remote-reconciliation]");
    if (reconciliationButton) {
      const commentId = Number(reconciliationButton.dataset.openRemoteReconciliation);
      if (!isCurrent() || remoteReconciliation?.pending === "apply" || pendingRemotePushes.has(commentId)) return;
      remoteRetryConfirmation = null;
      remoteReconciliation = { commentId, remoteCommentId: "" };
      redrawReconciliation("[data-remote-reconciliation-id]");
      return;
    }
    if (event.target.closest("[data-cancel-remote-reconciliation]")) {
      const commentId = remoteReconciliation?.commentId;
      remoteReconciliation = null;
      redrawReconciliation(`[data-open-remote-reconciliation="${commentId}"]`);
      return;
    }

    const toggleRemoteErrorButton = event.target.closest("[data-toggle-remote-error-details-id]");
    if (toggleRemoteErrorButton) {
      toggleRemoteErrorDetails(Number(toggleRemoteErrorButton.dataset.toggleRemoteErrorDetailsId));
      return;
    }

    const deleteButton = event.target.closest("[data-delete-comment-id]");
    if (deleteButton) {
      startCommentDeleteConfirm(deleteButton);
      return;
    }

    const cancelDeleteButton = event.target.closest("[data-cancel-comment-delete]");
    if (cancelDeleteButton) {
      cancelCommentDeleteConfirm();
      return;
    }

    const confirmDeleteButton = event.target.closest("[data-confirm-comment-delete-id]");
    if (confirmDeleteButton) {
      await deleteComment(Number(confirmDeleteButton.dataset.confirmCommentDeleteId), confirmDeleteButton);
    }
  }

  function toggleCommentActions(toggleButton) {
    const menu = toggleButton.parentElement?.querySelector(".inline-action-menu");
    if (!menu) {
      return;
    }
    const isExpanded = toggleButton.getAttribute("aria-expanded") === "true";
    state.confirmingCommentDeleteId = null;
    hideCommentDeleteConfirms();
    toggleButton.setAttribute("aria-expanded", String(!isExpanded));
    menu.hidden = false;
    menu.classList.toggle("expanded", !isExpanded);
    menu.toggleAttribute("inert", isExpanded);
    if (isExpanded) {
      window.setTimeout(() => {
        if (!menu.classList.contains("expanded")) {
          menu.hidden = true;
        }
      }, 180);
    }
  }

  function editCommentInline(editButton) {
    const item = editButton.closest(".comment-item");
    if (!item) {
      return;
    }
    const commentId = Number(item.dataset.commentId);
    if (pendingRemotePushes.has(commentId)) {
      ctx.showToast(t("Pushing to remote..."), "error");
      return;
    }
    if (remoteRetryConfirmation?.commentId === commentId) {
      remoteRetryConfirmation = null;
      item.querySelector("[data-remote-retry-confirmation]")?.remove();
    }
    const toggleButton = item.querySelector("[data-toggle-comment-actions]");
    const menu = item.querySelector(".inline-action-menu");
    toggleButton?.setAttribute("aria-expanded", "false");
    menu?.classList.remove("expanded");
    menu?.toggleAttribute("inert", true);
    if (menu) {
      menu.hidden = true;
    }
    state.confirmingCommentDeleteId = null;
    hideCommentDeleteConfirms();
    item.querySelector(".comment-display").hidden = true;
    const form = item.querySelector("[data-comment-edit-form]");
    form.hidden = false;
    const input = form.querySelector("[data-comment-edit-body]");
    ctx.imageAttachments.bind(input, isCurrent);
    input.focus();
    ctx.syncDialogScrollLock?.();
  }

  function cancelCommentInlineEdit(cancelButton) {
    const item = cancelButton.closest(".comment-item");
    if (!item) {
      return;
    }
    const form = item.querySelector("[data-comment-edit-form]");
    const textarea = item.querySelector("[data-comment-edit-body]");
    if (textarea) {
      if (textarea.readOnly) return;
      ctx.imageAttachments.reset(textarea);
      textarea.value = textarea.defaultValue;
    }
    form.hidden = true;
    item.querySelector(".comment-display").hidden = false;
    ctx.syncDialogScrollLock?.();
  }

  async function cancelCommentFromKeyboard(form) {
    const input = form.querySelector("[data-comment-edit-body]");
    const scope = ctx.captureDialogScope();
    if (!await ctx.confirmDiscardChanges(() => input.value !== input.defaultValue ||
        ctx.imageAttachments.isPending(input)) || !scope() || !form.isConnected) return;
    const button = form.querySelector("[data-cancel-comment-edit]");
    const entry = form.closest(".comment-item");
    cancelCommentInlineEdit(button);
    entry.querySelector("[data-toggle-comment-actions]")?.focus({ preventScroll: true });
  }

  async function saveCommentInline(saveButton) {
    const item = saveButton.closest(".comment-item");
    const textarea = item?.querySelector("[data-comment-edit-body]");
    if (!isCurrent() || saveButton.disabled || !ctx.imageAttachments.canSave(textarea)) return;
    const ticketId = state.editingTicketId;
    const stillCurrent = ctx.captureDialogScope();
    const bodyMarkdown = textarea?.value.trim() ?? "";
    if (!bodyMarkdown) {
      ctx.showToast(t("Comment is required"), "error");
      return;
    }
    try {
      saveButton.disabled = true;
      textarea.readOnly = true;
      setCommentState("saving", t("Saving..."));
      await ctx.sendJson(`/api/comments/${saveButton.dataset.saveCommentId}`, {
        method: "PATCH",
        body: { bodyMarkdown },
      });
      if (!stillCurrent()) return;
      textarea.closest("form").dataset.saved = "true";
      await ctx.refreshDialogTicket(ticketId);
      if (!stillCurrent()) return;
      await ctx.refreshBoardDetail();
      if (stillCurrent()) setCommentState("saved", t("Saved"));
    } catch (error) {
      if (stillCurrent()) {
        setCommentState("error", t("Save failed"));
        ctx.showToast(error.message, "error");
      }
    } finally {
      saveButton.disabled = false;
      textarea.readOnly = false;
      delete textarea.closest("form").dataset.saved;
    }
  }

  function startCommentDeleteConfirm(deleteButton) {
    const item = deleteButton.closest(".comment-item");
    if (!item) {
      return;
    }
    state.confirmingCommentDeleteId = Number(deleteButton.dataset.deleteCommentId);
    const toggleButton = item.querySelector("[data-toggle-comment-actions]");
    const menu = item.querySelector(".inline-action-menu");
    toggleButton?.setAttribute("aria-expanded", "false");
    menu?.classList.remove("expanded");
    menu?.toggleAttribute("inert", true);
    if (menu) {
      menu.hidden = true;
    }
    syncCommentDeleteConfirms();
    item.querySelector("[data-cancel-comment-delete]")?.focus();
  }

  function cancelCommentDeleteConfirm() {
    state.confirmingCommentDeleteId = null;
    hideCommentDeleteConfirms();
  }

  function syncCommentDeleteConfirms() {
    for (const confirm of elements.ticketComments.querySelectorAll("[data-comment-delete-confirm]")) {
      confirm.hidden = Number(confirm.dataset.commentDeleteConfirm) !== state.confirmingCommentDeleteId;
    }
  }

  function hideCommentDeleteConfirms() {
    for (const confirm of elements.ticketComments.querySelectorAll("[data-comment-delete-confirm]")) {
      confirm.hidden = true;
    }
  }

  async function deleteComment(commentId, deleteButton) {
    try {
      deleteButton.disabled = true;
      setCommentState("saving", t("Deleting..."));
      await ctx.api(`/api/comments/${commentId}`, { method: "DELETE" });
      state.confirmingCommentDeleteId = null;
      await ctx.refreshDialogTicket();
      await ctx.refreshBoardDetail();
      setCommentState("saved", t("Deleted"));
    } catch (error) {
      setCommentState("error", t("Delete failed"));
      ctx.showToast(error.message, "error");
    } finally {
      deleteButton.disabled = false;
    }
  }

  async function pushCommentRemote(pushButton) {
    const commentId = Number(pushButton.dataset.pushCommentId);
    if (!Number.isInteger(commentId) || !isCurrent() || pendingRemotePushes.has(commentId)) {
      return;
    }
    const editForm = pushButton.closest(".comment-item")?.querySelector("[data-comment-edit-form]");
    if (editForm && !editForm.hidden) {
      ctx.showToast(t("Save or cancel the comment edit before sending"), "error");
      editForm.querySelector("[data-comment-edit-body]")?.focus();
      return;
    }
    const ticketId = state.editingTicketId;
    const stillCurrent = ctx.captureDialogScope();
    pendingRemotePushes.add(commentId);
    try {
      pushButton.disabled = true;
      setCommentState("saving", t("Pushing to remote..."));
      const retryToken = pushButton.hasAttribute("data-confirm-remote-retry") && remoteRetryConfirmation?.commentId === commentId
        ? remoteRetryConfirmation.retryToken : undefined;
      remoteRetryConfirmation = null;
      if (retryToken) syncComments(state.dialogTicket?.comments ?? []);
      await ctx.api(`/api/comments/${commentId}/push-remote`, {
        method: "POST", ...(retryToken ? { body: JSON.stringify({ retryToken }) } : {}),
      });
      if (!stillCurrent()) return;
      await ctx.refreshDialogTicket(ticketId);
      if (!stillCurrent()) return;
      await ctx.refreshBoardDetail();
      if (!stillCurrent()) return;
      expandedRemoteErrorCommentId = null;
      setCommentState("saved", t("Pushed to remote"));
    } catch (error) {
      if (!stillCurrent()) return;
      await ctx.refreshDialogTicket(ticketId).catch(() => null);
      if (!stillCurrent()) return;
      await ctx.refreshBoardDetail().catch(() => null);
      if (!stillCurrent()) return;
      if (error.code === "REMOTE_COMMENT_PUSH_UNRESOLVED" || error.code === "REMOTE_COMMENT_ID_IN_USE") {
        setCommentState("error", t("Send outcome unknown"));
        ctx.showToast(t("Check the remote issue for an existing comment before confirming an association."), "error");
        return;
      }
      if (error.code === "REMOTE_COMMENT_PUSH_CONFLICT") {
        const message = t("The send completed after the local state changed. Check the activity.");
        setCommentState("error", message);
        ctx.showToast(message, "error");
        return;
      }
      setCommentState("error", t("Push failed"));
      if (error.code === "REMOTE_COMMENT_OUTCOME_UNKNOWN" && typeof error.details?.retryToken === "string"
        && state.dialogTicket?.comments?.some(comment => comment.id === commentId && comment.sync?.status === "push_failed")) {
        remoteRetryConfirmation = { commentId, retryToken: error.details.retryToken };
        syncComments(state.dialogTicket.comments);
        elements.ticketComments.querySelector("[data-cancel-remote-retry]")?.focus();
        clearCommentState();
        return;
      }
      ctx.showToast(humanizeRemoteSyncError(error.message), "error");
    } finally {
      pendingRemotePushes.delete(commentId);
      pushButton.disabled = false;
    }
  }

  function redrawReconciliation(focusSelector, review) {
    // Capture focus at this synchronous redraw. It may have moved during a request.
    const activeReview = document.activeElement?.closest("[data-remote-reconciliation]");
    const focusHere = !review || activeReview?.closest("[data-comment-id]")?.dataset.commentId === String(review.commentId);
    syncComments(state.dialogTicket?.comments ?? []);
    if (focusHere) elements.ticketComments.querySelector(focusSelector)?.focus({ preventScroll: true });
  }

  async function showReconciledComment(review, comment, stillCurrent, recovered = false) {
    remoteReconciliation = null;
    state.dialogTicket.comments = state.dialogTicket.comments.map(item => item.id === comment.id ? comment : item);
    redrawReconciliation(`[data-comment-id="${review.commentId}"]`, review);
    if (comment.sync.status === "pushed") {
      const message = recovered && comment.sync.remoteCommentId
        ? t("Current remote association is comment #{id}.", { id: comment.sync.remoteCommentId })
        : t("Remote comment associated");
      setCommentState("saved", message);
      if (recovered) ctx.showToast(message);
    } else {
      ctx.showToast(t("The comment status changed. Check it before taking another action."), "error");
    }
    await ctx.refreshDialogTicket(comment.ticketId).catch(() => null);
    if (stillCurrent()) await ctx.refreshBoardDetail().catch(() => null);
  }

  async function reconcileCommentRemote() {
    const review = remoteReconciliation;
    if (!review || review.pending || !isCurrent()) return;
    const stillCurrent = ctx.captureDialogScope();
    const isCurrentReview = () => stillCurrent() && remoteReconciliation === review;
    const remoteCommentId = review.remoteCommentId.trim();
    if (!/^[1-9][0-9]{0,31}$/.test(remoteCommentId)) {
      review.error = t("Enter a positive numeric comment ID.");
      redrawReconciliation("[data-remote-reconciliation-id]");
      return;
    }
    const confirmationToken = review.preview?.confirmationToken;
    const commentUrl = `/api/comments/${review.commentId}`;
    review.pending = confirmationToken ? "apply" : "lookup";
    review.error = null;
    redrawReconciliation(confirmationToken ? "[data-remote-reconciliation]" : "[data-cancel-remote-reconciliation]", review);
    try {
      const result = await ctx.sendJson(`${commentUrl}/reconcile-remote`, {
        method: "POST", body: confirmationToken ? { remoteCommentId, confirmationToken } : { remoteCommentId },
      });
      if (!isCurrentReview()) return;
      review.pending = null;
      if (result.status === "preview") {
        review.preview = result;
        redrawReconciliation("[data-remote-reconciliation] [type=submit]", review);
        return;
      }
      await showReconciledComment(review, result.comment, stillCurrent);
    } catch (error) {
      if (!isCurrentReview()) return;
      let message = reconciliationError(error.code);
      if (confirmationToken || error.code === "REMOTE_COMMENT_RECONCILIATION_STALE") {
        const current = await ctx.api(commentUrl).catch(() => null);
        if (!isCurrentReview()) return;
        if (current && current.sync.status !== "pushing") {
          await showReconciledComment(review, current, stillCurrent, true);
          return;
        }
        if (!current) message = t("Could not verify the saved result. Reload the comment and check its status before taking another action.");
      }
      review.pending = null;
      review.preview = null;
      review.error = message;
      redrawReconciliation("[data-remote-reconciliation-id]", review);
    }
  }

  function reconciliationError(code) {
    switch (code) {
      case "REMOTE_COMMENT_PUSH_BUSY": return t("A send is still running. Wait, then check the comment again.");
      case "REMOTE_COMMENT_NOT_VERIFIED": return t("The remote comment could not be verified. Check its ID, issue and text.");
      case "REMOTE_COMMENT_ID_IN_USE": return t("Another comment is already associated with this remote ID.");
      case "REMOTE_COMMENT_LOOKUP_FAILED":
      case "REMOTE_COMMENT_LOOKUP_UNSUPPORTED": return t("Could not read the remote comment. Check the issue, ID and configured credential.");
      default: return t("Could not confirm the association. Check the comment again.");
    }
  }

  function toggleRemoteErrorDetails(commentId) {
    if (!Number.isInteger(commentId)) {
      return;
    }
    expandedRemoteErrorCommentId = expandedRemoteErrorCommentId === commentId ? null : commentId;
    syncComments(state.dialogTicket?.comments ?? []);
  }

  return {
    addComment,
    clearCommentState,
    discardDrafts,
    handleCommentAction,
    hasUnsavedComments,
    isSaving,
    syncComments,
    resetImageUploads,
    resetCommentComposer,
    toggleCommentComposer,
    openImplementationRecords: implementationRecords.open,
    refreshImplementationRecords: implementationRecords.refresh,
    resetImplementationRecords: implementationRecords.reset,
  };
}
