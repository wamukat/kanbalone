import { getLocale, t } from "./app-i18n.js";
import { readPatchFiles } from "./app-implementation-patch.js";
import { icon } from "./icons.js";

const maxPatchBytes = 1024 * 1024;
const itemUrl = id => "/api/implementation-records/" + id;
const collectionUrl = ticketId => "/api/tickets/" + ticketId + "/implementation-records";

export function createTicketImplementationRecords(ctx, { openComposer, isCurrent }) {
  const { elements, escapeHtml: escape } = ctx;
  const host = elements.implementationRecordsSection;
  const list = host.querySelector("[data-implementation-list]");
  const status = host.querySelector("[data-implementation-status]");
  const commentStatus = elements.commentsSection.querySelector("[data-comment-implementation-status]");
  const fields = document.querySelector("#comment-implementation-fields");
  const title = elements.commentForm.querySelector("[data-implementation-composer-title]");
  const commentLabel = elements.commentForm.querySelector('label[for="comment-body"]');
  const attachToggle = elements.commentForm.querySelector(".implementation-attach-toggle");
  const closeFields = fields.querySelector("[data-implementation-close]");
  const fileInput = fields.querySelector("[data-implementation-file]");
  const chooseFile = fields.querySelector("[data-implementation-choose]");
  const patchInput = fields.querySelector("[data-implementation-paste]");
  const repository = fields.querySelector("[data-implementation-repository]");
  const commitOid = fields.querySelector("[data-implementation-oid]");
  const restore = fields.querySelector("[data-implementation-restore]");
  const remove = fields.querySelector("[data-implementation-remove]");
  const fileStatus = elements.commentForm.querySelector("[data-implementation-file-status]");
  let ticketId = null;
  let listRevision = 0;
  let reading = 0;
  let readingFile = false;
  let fileText = null;
  let fileError = "";
  let pending = null;
  let records = [];
  const expanded = { list: null, comment: null };
  const commentMarkup = new WeakMap();
  const views = { list, comment: elements.ticketComments };
  let deleting = false;

  function clearFileError() {
    const saveState = elements.commentSaveState;
    if (fileError && saveState?.dataset.kind === "error" && saveState.textContent === fileError) {
      saveState.hidden = true;
      saveState.textContent = "";
      saveState.dataset.kind = "";
    }
    fileError = "";
  }

  function resetDraft() {
    reading++;
    readingFile = false;
    fields.hidden = true;
    fileInput.value = "";
    patchInput.value = "";
    repository.value = "";
    commitOid.value = "";
    fileStatus.textContent = "";
    fileText = null;
    clearFileError();
    pending = null;
    restore.hidden = true;
    setBusy(false);
    syncComposerControls();
  }

  function setBusy(busy) {
    for (const input of [fileInput, chooseFile, patchInput, repository, commitOid, restore, remove]) input.disabled = busy;
  }

  function reset() {
    listRevision++;
    ticketId = null;
    records = [];
    expanded.list = null;
    expanded.comment = null;
    deleting = false;
    list.replaceChildren();
    setListStatus("");
    syncCommentLinks();
  }

  function open(id) {
    if (ticketId !== id) {
      reset();
      ticketId = id;
      status.textContent = t("Loading implementation records…");
      void refresh();
    }
  }

  function hasDraft() {
    return Boolean(fileInput.value || patchInput.value || repository.value || commitOid.value || pending || fileError);
  }

  function isComposing() {
    return !fields.hidden || hasDraft();
  }

  function syncComposerControls() {
    const draft = hasDraft();
    const composing = isComposing();
    const label = t(composing ? "Post implementation record" : "Post comment");
    title.hidden = !composing;
    elements.commentBody.rows = composing ? 2 : 5;
    commentLabel.textContent = t(composing ? "Comment (optional)" : "Comment");
    elements.saveCommentButton.setAttribute("aria-label", label);
    elements.saveCommentButton.title = t("{action} (Ctrl/Cmd+Enter)", { action: label });
    const attachment = Boolean(fileInput.value || patchInput.value.trim());
    attachToggle.title = t(!fields.hidden ? "Hide patch input" : fileError ? "Review patch input"
      : attachment ? "Show attached patch" : draft ? "Show patch input" : "Attach patch");
    attachToggle.setAttribute("aria-label", attachToggle.title);
    attachToggle.setAttribute("aria-expanded", String(!fields.hidden));
    fileStatus.hidden = !fileStatus.textContent;
    attachToggle.classList.toggle("has-patch-draft", draft);
    remove.hidden = Boolean(pending) || !draft;
  }

  function syncCommentLinks() {
    const byComment = new Map();
    for (const record of records) {
      if (record.commentId === null) continue;
      const linked = byComment.get(record.commentId) ?? [];
      linked.push(record);
      byComment.set(record.commentId, linked);
    }
    for (const comment of elements.ticketComments.querySelectorAll("[data-comment-id]")) {
      const linked = byComment.get(Number(comment.dataset.commentId)) ?? [];
      let actions = comment.querySelector(".implementation-comment-links");
      if (!linked.length) {
        const hadFocus = actions?.contains(document.activeElement);
        actions?.remove();
        if (hadFocus) comment.focus({ preventScroll: true });
        continue;
      }
      if (!actions) {
        actions = document.createElement("div");
        actions.className = "implementation-comment-links";
        comment.querySelector(".comment-display").after(actions);
      }
      const markup = linked.map(record => recordMarkup(record, "comment")).join("");
      if (commentMarkup.get(actions) === markup) continue;
      const focused = document.activeElement?.closest("[data-comment-record-entry]");
      const focusedId = actions.contains(focused) ? focused.dataset.commentRecordEntry : null;
      actions.innerHTML = markup;
      commentMarkup.set(actions, markup);
      if (linked.some(record => record.id === expanded.comment?.id)) {
        renderRecord("comment", expanded.comment.id);
      }
      if (focusedId) {
        (actions.querySelector(`[data-comment-record="${focusedId}"]`) ?? comment).focus({ preventScroll: true });
      }
    }
  }

  function toggleTitle(id, open) {
    return t(open ? "Hide diff for implementation record #{id}" : "Show diff for implementation record #{id}", { id });
  }

  function recordMarkup(record, view) {
    const { id } = record;
    const inline = view === "comment";
    const name = record.summary || t("Implementation record #{id}", { id });
    const copyLabel = escape(t("Copy commit ID"));
    const commit = record.commitOid
      ? `<span class="implementation-commit"><code>${escape(record.commitOid.slice(0, 12))}</code>
          <button type="button" class="ghost icon-button" data-copy-commit="${id}" aria-label="${copyLabel}" title="${copyLabel}">${icon("copy")}</button></span>`
      : "";
    const metadata = inline ? commit : `
      ${record.repository ? "<bdi>" + escape(record.repository) + "</bdi>" : ""}${commit}
      <time datetime="${escape(record.createdAt)}">${escape(new Date(record.createdAt).toLocaleString(getLocale()))}</time>`;
    const label = escape(t("Diff for implementation record #{id}", { id }));
    const title = escape(toggleTitle(id, false));
    const panelId = `implementation-${view}-panel-${id}`;
    return `
      <article class="implementation-entry ${inline ? "implementation-comment-entry" : ""}"
        ${inline ? "data-comment-record-entry" : "data-implementation-record"}="${id}">
        <div class="implementation-record-header">
          <div>
            <div class="implementation-record-title">${escape(name)}</div>
            ${metadata ? '<div class="implementation-metadata muted">' + metadata + "</div>" : ""}
          </div>
          <div class="implementation-header-actions">
          <a class="ghost icon-button implementation-download" href="${itemUrl(id)}/patch" download aria-label="${escape(t("Download patch"))}"
            title="${escape(t("Download patch"))}">${icon("download")}</a>
          <button type="button" class="ghost icon-button implementation-record-toggle" ${inline ? "data-comment-record" : "data-open-record"}="${id}"
            aria-label="${label}" title="${title}" aria-pressed="false" aria-expanded="false" aria-controls="${panelId}">
            ${icon("file-diff")}
          </button>
          </div>
        </div>
        <div id="${panelId}" class="implementation-panel" hidden></div>
      </article>`;
  }

  function renderList() {
    const focused = document.activeElement;
    const focusedRecord = focused?.closest("[data-implementation-record]");
    list.innerHTML = records.map(record => recordMarkup(record, "list")).join("");
    if (expanded.list) renderRecord("list", expanded.list.id);
    syncCommentLinks();
    // Retain a keyboard location if a concurrent change removed the focused control.
    if (focusedRecord && !focused.isConnected) {
      list.querySelector('[data-open-record="' + Number(focusedRecord.dataset.implementationRecord) + '"]')?.focus({ preventScroll: true });
      if (document.activeElement === document.body) host.querySelector("[data-add-implementation-record]")?.focus({ preventScroll: true });
    }
  }

  function currentRecord(id) {
    return records.find(record => record.id === id);
  }

  function renderRecord(view, id) {
    const inline = view === "comment";
    const toggle = views[view].querySelector(`[${inline ? "data-comment-record" : "data-open-record"}="${id}"]`);
    if (!toggle) return;
    const panel = document.getElementById(toggle.getAttribute("aria-controls"));
    const selection = expanded[view];
    const open = selection?.id === id;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-pressed", String(open));
    toggle.title = toggleTitle(id, open);
    panel.hidden = !open;
    if (open) renderPanel(panel, currentRecord(id), selection, inline);
    else panel.replaceChildren();
  }

  function renderPanel(panel, record, selection, inline) {
    const info = `
      <div class="implementation-actions">
        ${!record.commitOid ? '<span class="muted">' + escape(t("Commit ID not recorded")) + "</span>" : ""}
        ${!record.repository ? '<span class="muted">' + escape(t("Repository not recorded")) + "</span>" : ""}
        ${!inline && record.commentId ? '<button type="button" class="ghost icon-button" data-record-comment="' + record.commentId + '" aria-label="' + escape(t("Show comment #{id}", { id: record.commentId })) + '" title="' + escape(t("Show comment #{id}", { id: record.commentId })) + '">' + icon("message-square") + "</button>" : ""}
      </div>`;
    const footer = `<div class="implementation-record-footer">
        <button type="button" class="ghost icon-button danger" data-delete-record aria-label="${escape(t("Delete implementation record"))}"
          title="${escape(t("Delete implementation record"))}">${icon("trash-2")}</button>
      </div>`;
    const result = selection.patch;
    if (!result) {
      panel.innerHTML = info + (selection.failed
        ? '<p role="status">' + escape(t("Could not load this patch.")) + ' <button class="ghost icon-button" type="button" data-retry-record aria-label="' + escape(t("Retry")) + '" title="' + escape(t("Retry")) + '">' + icon("rotate-ccw") + "</button></p>"
        : '<p class="muted" role="status">' + escape(t("Loading patch…")) + "</p>") + footer;
      return;
    }
    if (!result.files.length) {
      panel.innerHTML = info + '<p role="status">' + escape(t("This patch has no displayable files. Download the original patch.")) + "</p>" + footer;
      return;
    }
    panel.innerHTML = info + `
      ${result.files.length === 1
        ? '<div class="implementation-file-name"><code>' + escape(result.files[0].path || t("Unknown file")) + '</code></div>'
        : `<label class="implementation-file-select"><span>${escape(t("Changed files"))}</span>
        <select data-implementation-select>
          ${result.files.map((file, index) => '<option value="' + index + '"' + (selection.selected === index ? " selected" : "") + ">" + escape(file.path || t("Unknown file")) + "</option>").join("")}
        </select>
      </label>`}
      ${result.truncated ? '<p class="muted" role="status">' + escape(t("Preview limited. Download the patch to see all changes.")) + "</p>" : ""}
      <div data-implementation-file-preview></div>` + footer;
    renderSelectedFile(panel, selection);
  }

  function renderSelectedFile(panel, selection) {
    const file = selection.patch.files[selection.selected];
    const preview = panel.querySelector("[data-implementation-file-preview]");
    if (file.binary) {
      preview.innerHTML = '<p class="muted">' + escape(t("Binary file changed. The patch preview cannot display its contents.")) + "</p>";
    } else if (!file.rows.length) {
      preview.innerHTML = '<p class="muted">' + escape(t("No text changes are available for this file.")) + "</p>";
    } else {
      preview.innerHTML = '<pre class="implementation-diff" tabindex="0" aria-label="' + escape(t("Patch preview")) + '">' +
        file.rows.map(row => '<span class="implementation-line implementation-line-' + row.kind + '">' + escape(row.text || " ") + "</span>").join("") +
        "</pre>";
    }
  }

  function setListStatus(message) {
    status.textContent = message;
    commentStatus.hidden = true;
    commentStatus.replaceChildren();
  }

  function showListError() {
    for (const notice of [status, commentStatus]) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "ghost icon-button";
      retry.setAttribute("aria-label", t("Retry"));
      retry.title = t("Retry");
      retry.innerHTML = icon("rotate-ccw");
      retry.addEventListener("click", () => void refresh());
      notice.replaceChildren(t("Could not load implementation records."), " ", retry);
    }
    commentStatus.hidden = false;
  }

  async function refresh() {
    const id = ticketId;
    if (!id || !isCurrent()) return;
    const scope = ctx.captureDialogScope();
    const revision = ++listRevision;
    const current = () => scope() && ticketId === id && revision === listRevision;
    try {
      const result = await ctx.api(collectionUrl(id));
      if (!current()) return;
      const redraw = JSON.stringify(records) !== JSON.stringify(result.records);
      records = result.records;
      if (!currentRecord(expanded.list?.id)) expanded.list = null;
      if (!currentRecord(expanded.comment?.id)?.commentId) expanded.comment = null;
      if (redraw) renderList();
      setListStatus(records.length ? "" : t("No implementation records yet."));
    } catch {
      if (!current()) return;
      showListError();
    }
  }

  async function loadPatch(view, selection) {
    const scope = ctx.captureDialogScope();
    try {
      const response = await fetch(itemUrl(selection.id) + "/patch");
      if (!response.ok) throw new Error();
      const text = await response.text();
      if (!scope() || expanded[view] !== selection) return;
      selection.patch = readPatchFiles(text);
    } catch {
      if (!scope() || expanded[view] !== selection) return;
      selection.failed = true;
    }
    renderRecord(view, selection.id);
  }

  function toggleRecord(view, id) {
    if (!currentRecord(id)) return;
    const previous = expanded[view];
    const selection = previous?.id === id ? null : { id, selected: 0 };
    expanded[view] = selection;
    if (previous) renderRecord(view, previous.id);
    if (!selection) return;
    renderRecord(view, id);
    void loadPatch(view, selection);
  }

  async function deleteRecord(view, id) {
    if (deleting) return;
    const scope = ctx.captureDialogScope();
    deleting = true;
    try {
      const response = await fetch(itemUrl(id));
      if (!scope()) return;
      const etag = response.headers.get("ETag");
      const current = response.ok ? await response.json() : null;
      const record = currentRecord(id);
      if (!scope()) return;
      if (!etag || !current || !record || current.ticketId !== ticketId || current.commentId !== record.commentId) {
        ctx.showToast(t("The implementation record changed. Review it again."), "error");
        void refresh();
        return;
      }
      await ctx.confirmAndRun({
        title: t("Delete implementation record #{id}?", { id }),
        message: t("The saved patch will be deleted. Its comment will remain."),
        submitLabel: t("Delete"),
        run: async () => {
          if (!scope()) return;
          try {
            await ctx.api(itemUrl(id), { method: "DELETE", headers: { "If-Match": etag } });
          } catch (error) {
            if (scope() && (error.status === 412 || error.status === 404)) {
              void refresh();
              throw new Error(t("The implementation record changed. Review it again."));
            }
            throw error;
          }
          if (!scope()) return;
          if (expanded.list?.id === id) expanded.list = null;
          if (expanded.comment?.id === id) expanded.comment = null;
          records = records.filter(record => record.id !== id);
          renderList();
          if (view === "comment" && document.activeElement === document.body) {
            elements.ticketComments.querySelector(`[data-comment-id="${record.commentId}"]`)?.focus({ preventScroll: true });
          }
          void refresh();
          void ctx.refreshDialogTicket(ticketId).catch(() => null);
        },
      });
    } catch {
      if (scope()) ctx.showToast(t("Could not delete the implementation record."), "error");
    } finally {
      if (scope()) deleting = false;
    }
  }

  async function copyCommit(id) {
    const oid = currentRecord(id)?.commitOid;
    if (!oid) return;
    const scope = ctx.captureDialogScope();
    try {
      await navigator.clipboard.writeText(oid);
      if (scope()) ctx.showToast(t("Commit ID copied"));
    } catch {
      if (!scope() || elements.uxDialog.open) return;
      const closed = ctx.openConfirmDialog({
        title: t("Copy commit ID"),
        message: t("Automatic copying is unavailable. Copy the selected commit ID manually."),
        fields: `<label>${escape(t("Commit ID"))}<input data-manual-commit readonly value="${escape(oid)}"></label>`,
      });
      const input = elements.uxFields.querySelector("[data-manual-commit]");
      input.focus();
      input.select();
      await closed;
    }
  }

  function focusPatch() {
    patchInput.focus({ preventScroll: true });
    elements.commentForm.scrollIntoView({ block: "nearest" });
  }

  function handleRecordClick(event, view) {
    const button = event.target.closest("button");
    if (!button || !isCurrent()) return;
    if (button.matches("[data-add-implementation-record]")) {
      ctx.setDetailTab("comments");
      openComposer();
      fields.hidden = false;
      syncComposerControls();
      focusPatch();
      return;
    }
    if (button.matches("[data-open-record], [data-comment-record]")) {
      toggleRecord(view, Number(button.dataset.openRecord ?? button.dataset.commentRecord));
      return;
    }
    if (button.matches("[data-record-comment]")) {
      const comment = elements.ticketComments.querySelector('[data-comment-id="' + Number(button.dataset.recordComment) + '"]');
      if (comment) {
        ctx.setDetailTab("comments");
        comment.focus({ preventScroll: true });
        comment.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    if (button.matches("[data-copy-commit]")) {
      void copyCommit(Number(button.dataset.copyCommit));
      return;
    }
    const selection = expanded[view];
    if (!selection) return;
    if (button.matches("[data-delete-record]")) void deleteRecord(view, selection.id);
    if (button.matches("[data-retry-record]")) {
      selection.failed = false;
      renderRecord(view, selection.id);
      void loadPatch(view, selection);
    }
  }

  for (const [view, root] of Object.entries({ list: host, comment: elements.ticketComments })) {
    root.addEventListener("click", event => handleRecordClick(event, view));
    root.addEventListener("change", event => {
      const selection = expanded[view];
      if (!event.target.matches("[data-implementation-select]") || !selection?.patch) return;
      selection.selected = Number(event.target.value);
      renderSelectedFile(event.target.closest(".implementation-panel"), selection);
    });
  }
  attachToggle.addEventListener("click", () => {
    fields.hidden = !fields.hidden;
    syncComposerControls();
    if (!fields.hidden) focusPatch();
  });
  chooseFile.addEventListener("click", () => fileInput.click());
  fields.addEventListener("input", syncComposerControls);
  closeFields.addEventListener("click", () => {
    fields.hidden = true;
    syncComposerControls();
    attachToggle.focus();
  });
  remove.addEventListener("click", () => {
    if (!isCurrent() || pending) return;
    resetDraft();
    attachToggle.focus();
  });
  patchInput.addEventListener("input", () => {
    reading++;
    readingFile = false;
    fileText = null;
    if (patchInput.value.trim()) clearFileError();
    fileInput.value = "";
    fileStatus.textContent = fileError;
    syncComposerControls();
  });
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file || !isCurrent()) return;
    const scope = ctx.captureDialogScope();
    const request = ++reading;
    const current = () => scope() && reading === request;
    fileText = null;
    clearFileError();
    patchInput.value = "";
    fileStatus.textContent = "";
    if (pending) restore.hidden = false;
    readingFile = true;
    syncComposerControls();
    try {
      if (file.size > maxPatchBytes) throw new Error(t("Choose a patch of up to 1 MiB."));
      const contents = await file.arrayBuffer();
      if (!current()) return;
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(contents);
      fileText = text;
      patchInput.value = text;
      fileStatus.textContent = t("Loaded {name}", { name: file.name });
    } catch (error) {
      if (!current()) return;
      fileInput.value = "";
      fileError = error instanceof TypeError ? t("Choose a UTF-8 patch file.") : error.message;
      fileStatus.textContent = fileError;
    } finally {
      if (current()) readingFile = false;
    }
    syncComposerControls();
  });
  restore.addEventListener("click", () => {
    if (!pending || !isCurrent()) return;
    const payload = pending.payload;
    fileText = payload.patch;
    clearFileError();
    patchInput.value = payload.patch;
    fileInput.value = "";
    fileStatus.textContent = "";
    repository.value = payload.repository ?? "";
    commitOid.value = payload.commitOid ?? "";
    elements.commentBody.value = payload.commentMarkdown ?? "";
    fields.hidden = false;
    syncComposerControls();
    elements.saveCommentButton.focus();
  });

  function prepare(commentMarkdown) {
    if (readingFile) throw new Error(t("Wait for the patch file to finish loading."));
    if (fileError) throw new Error(fileError);
    const patch = fileText ?? patchInput.value;
    if (!patch.trim()) throw new Error(t("Attach a patch file or paste a diff."));
    if (new TextEncoder().encode(patch).length > maxPatchBytes) throw new Error(t("Choose a patch of up to 1 MiB."));
    const payload = { patch };
    if (repository.value.trim()) payload.repository = repository.value.trim();
    if (commitOid.value.trim()) payload.commitOid = commitOid.value.trim();
    if (commentMarkdown) payload.commentMarkdown = commentMarkdown;
    const body = JSON.stringify(payload);
    if (pending && body !== pending.body) {
      restore.hidden = false;
      throw new Error(t("The previous submission may have succeeded. Restore and retry it before posting changes."));
    }
    return pending ?? { body, payload, key: Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, "0")).join("") };
  }

  async function submit(id, commentMarkdown, scope) {
    const attempt = prepare(commentMarkdown);
    try {
      const { record } = await ctx.api(collectionUrl(id), {
        method: "POST", headers: { "Idempotency-Key": attempt.key }, body: attempt.body,
      });
      if (!scope()) return;
      ++listRevision;
      records = [record, ...records.filter(existing => existing.id !== record.id)];
      renderList();
      setListStatus("");
      resetDraft();
    } catch (error) {
      if (scope() && (!error.status || error.status >= 500 || error.status === 408)) {
        pending = attempt;
        restore.hidden = false;
        syncComposerControls();
        throw new Error(t("The submission result is unknown. Retry to check it without posting twice."));
      }
      if (scope() && error.status === 409) {
        void refresh();
        throw new Error(t("Check the existing records before starting another submission."));
      }
      if (scope() && error.code === "INVALID_IMPLEMENTATION_PATCH") throw new Error(t("Check that the patch contains a supported unified diff and valid commit information."));
      throw error;
    }
  }

  return { hasDraft, isComposing, open, refresh, reset, resetDraft, setBusy, submit, syncCommentLinks };
}
