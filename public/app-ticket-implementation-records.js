import { getLocale, t } from "./app-i18n.js";
import { readPatchFiles } from "./app-implementation-patch.js";
import { icon } from "./icons.js";

const maxPatchBytes = 1024 * 1024;
const itemUrl = id => "/api/implementation-records/" + id;
const collectionUrl = ticketId => "/api/tickets/" + ticketId + "/implementation-records";

export function createTicketImplementationRecords(ctx, { openComposer, isCurrent }) {
  const { elements, escapeHtml: escape } = ctx;
  const host = document.querySelector("#ticket-implementation-records");
  const list = host.querySelector("[data-implementation-list]");
  const status = host.querySelector("[data-implementation-status]");
  const fields = document.querySelector("#comment-implementation-fields");
  const fileInput = fields.querySelector("[data-implementation-file]");
  const patchInput = fields.querySelector("[data-implementation-paste]");
  const repository = fields.querySelector("[data-implementation-repository]");
  const commitOid = fields.querySelector("[data-implementation-oid]");
  const restore = fields.querySelector("[data-implementation-restore]");
  const remove = fields.querySelector("[data-implementation-remove]");
  const fileStatus = fields.querySelector("[data-implementation-file-status]");
  let ticketId = null;
  let listRevision = 0;
  let reading = 0;
  let readingFile = false;
  let fileText = null;
  let pending = null;
  let records = [];
  let expanded = null;
  let deleting = false;

  function resetDraft() {
    reading++;
    readingFile = false;
    fields.open = false;
    fileInput.value = "";
    patchInput.value = "";
    repository.value = "";
    commitOid.value = "";
    fileStatus.textContent = "";
    fileText = null;
    pending = null;
    restore.hidden = true;
    setBusy(false);
    syncSubmitLabel();
  }

  function setBusy(busy) {
    for (const input of [fileInput, patchInput, repository, commitOid, restore, remove]) input.disabled = busy;
  }

  function reset() {
    listRevision++;
    ticketId = null;
    records = [];
    expanded = null;
    deleting = false;
    list.replaceChildren();
    status.textContent = "";
    host.hidden = true;
    syncCommentLinks();
  }

  function open(id) {
    if (ticketId !== id) {
      reset();
      ticketId = id;
      host.hidden = false;
      status.textContent = t("Loading implementation records…");
      void refresh();
    }
  }

  function hasDraft() {
    return Boolean(fileInput.value || patchInput.value || repository.value || commitOid.value || pending);
  }

  function isComposing() {
    return fields.open || hasDraft();
  }

  function syncSubmitLabel() {
    const patch = t("Post implementation record");
    const label = isComposing() ? patch : t("Add Comment");
    elements.saveCommentButton.textContent = label;
    elements.saveCommentButton.title = t("{action} (Ctrl/Cmd+Enter)", { action: label });
    remove.hidden = Boolean(pending) || !hasDraft();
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
        actions?.remove();
        continue;
      }
      if (!actions) {
        actions = document.createElement("div");
        actions.className = "implementation-comment-links";
        comment.querySelector(".comment-display").after(actions);
      }
      const markup = linked.map(record =>
        '<button type="button" class="ghost implementation-text-action" data-comment-record="' + record.id + '">' +
        escape(t("View implementation record #{id}", { id: record.id })) + "</button>",
      ).join("");
      if (actions.innerHTML !== markup) actions.innerHTML = markup;
    }
  }

  function renderList() {
    const focused = document.activeElement;
    const focusedRecord = focused?.closest("[data-implementation-record]");
    list.innerHTML = records.map(record => {
      const id = record.id;
      const name = record.summary || t("Implementation record #{id}", { id });
      const commit = record.commitOid ? '<code title="' + escape(record.commitOid) + '">' + escape(record.commitOid.slice(0, 12)) + "</code>" : "";
      return `
        <article class="implementation-entry" data-implementation-record="${id}">
          <button type="button" class="ghost implementation-title" data-open-record="${id}"
            aria-expanded="false" aria-controls="implementation-record-panel-${id}">
            ${icon("chevron-right")}<span>${escape(name)}</span>
          </button>
          <p class="implementation-metadata muted">
            ${record.repository ? "<bdi>" + escape(record.repository) + "</bdi>" : ""}${commit}
            <time datetime="${escape(record.createdAt)}">${escape(new Date(record.createdAt).toLocaleString(getLocale()))}</time>
          </p>
          <div id="implementation-record-panel-${id}" class="implementation-panel" hidden></div>
        </article>`;
    }).join("");
    if (expanded) renderExpanded();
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

  function renderExpanded() {
    const record = currentRecord(expanded?.id);
    if (!record) return;
    const article = list.querySelector('[data-implementation-record="' + record.id + '"]');
    const panel = article.querySelector(".implementation-panel");
    article.querySelector("[data-open-record]").setAttribute("aria-expanded", "true");
    panel.hidden = false;
    const info = `
      ${record.commitOid ? '<code class="implementation-full-oid">' + escape(record.commitOid) + "</code>" : ""}
      <div class="implementation-actions">
        ${record.commitOid
          ? '<button type="button" class="ghost implementation-text-action" data-copy-commit>' + escape(t("Copy commit ID")) + "</button>"
          : '<span class="muted">' + escape(t("Commit ID not recorded")) + "</span>"}
        ${!record.repository ? '<span class="muted">' + escape(t("Repository not recorded")) + "</span>" : ""}
        <a class="implementation-text-action" href="${itemUrl(record.id)}/patch" download>${escape(t("Download patch"))}</a>
        ${record.commentId ? '<button type="button" class="ghost implementation-text-action" data-record-comment="' + record.commentId + '">' +
          escape(t("Show comment #{id}", { id: record.commentId })) + "</button>" : ""}
        <button type="button" class="ghost icon-button danger" data-delete-record aria-label="${escape(t("Delete implementation record"))}"
          title="${escape(t("Delete implementation record"))}">${icon("trash-2")}</button>
      </div>`;
    const result = expanded.patch;
    if (!result) {
      panel.innerHTML = info + (expanded.failed
        ? '<p role="status">' + escape(t("Could not load this patch.")) + ' <button class="ghost implementation-text-action" type="button" data-retry-record>' + escape(t("Retry")) + "</button></p>"
        : '<p class="muted" role="status">' + escape(t("Loading patch…")) + "</p>");
      return;
    }
    if (!result.files.length) {
      panel.innerHTML = info + '<p role="status">' + escape(t("This patch has no displayable files. Download the original patch.")) + "</p>";
      return;
    }
    panel.innerHTML = info + `
      <label class="implementation-file-select"><span>${escape(t("Changed files"))}</span>
        <select data-implementation-select>
          ${result.files.map((file, index) => '<option value="' + index + '"' + (expanded.selected === index ? " selected" : "") + ">" + escape(file.path || t("Unknown file")) + "</option>").join("")}
        </select>
      </label>
      ${result.truncated ? '<p class="muted" role="status">' + escape(t("Preview limited. Download the patch to see all changes.")) + "</p>" : ""}
      <div data-implementation-file-preview></div>`;
    renderSelectedFile(panel);
  }

  function renderSelectedFile(panel) {
    const file = expanded.patch.files[expanded.selected];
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
      if (expanded && !currentRecord(expanded.id)) expanded = null;
      if (redraw) renderList();
      status.textContent = records.length ? "" : t("No implementation records yet.");
    } catch {
      if (!current()) return;
      status.textContent = t("Could not load implementation records.");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "ghost implementation-text-action";
      retry.textContent = t("Retry");
      retry.addEventListener("click", () => void refresh());
      status.append(" ", retry);
    }
  }

  async function loadPatch() {
    const selection = expanded;
    const scope = ctx.captureDialogScope();
    try {
      const response = await fetch(itemUrl(selection.id) + "/patch");
      if (!response.ok) throw new Error();
      const text = await response.text();
      if (!scope() || expanded !== selection) return;
      selection.patch = readPatchFiles(text);
    } catch {
      if (!scope() || expanded !== selection) return;
      selection.failed = true;
    }
    renderExpanded();
    if (selection.revealOnLoad) {
      selection.revealOnLoad = false;
      const toggle = recordToggle(selection.id);
      // The completed preview changes the available scroll range. Only reposition if the
      // comment jump still owns focus, so reading or navigating elsewhere is uninterrupted.
      if (toggle && document.activeElement === toggle) toggle.scrollIntoView({ block: "start" });
    }
  }

  function recordToggle(id) {
    return list.querySelector('[data-open-record="' + id + '"]');
  }

  function revealRecord(id) {
    const toggle = recordToggle(id);
    toggle?.focus({ preventScroll: true });
    toggle?.scrollIntoView({ block: "start" });
  }

  function expandRecord(id, fromComment = false) {
    if (!isCurrent() || !currentRecord(id)) return;
    if (expanded?.id === id && fromComment) {
      expanded.revealOnLoad = !expanded.patch && !expanded.failed;
      revealRecord(id);
      return;
    }
    if (expanded) {
      const previous = list.querySelector('[data-implementation-record="' + expanded.id + '"]');
      previous.querySelector("[data-open-record]").setAttribute("aria-expanded", "false");
      const panel = previous.querySelector(".implementation-panel");
      panel.hidden = true;
      panel.replaceChildren();
    }
    if (expanded?.id === id) {
      expanded = null;
      return;
    }
    expanded = { id, selected: 0, revealOnLoad: fromComment };
    renderExpanded();
    if (fromComment) revealRecord(id);
    void loadPatch();
  }

  async function deleteRecord(id) {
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
          if (expanded?.id === id) expanded = null;
          records = records.filter(record => record.id !== id);
          renderList();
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
    try {
      await navigator.clipboard.writeText(oid);
      ctx.showToast(t("Commit ID copied"));
    } catch {
      ctx.showToast(t("Could not copy commit ID."), "error");
    }
  }

  host.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || !isCurrent()) return;
    if (button.matches("[data-add-implementation-record]")) {
      openComposer();
      fields.open = true;
      syncSubmitLabel();
      patchInput.focus();
      return;
    }
    if (button.matches("[data-open-record]")) {
      expandRecord(Number(button.dataset.openRecord));
      return;
    }
    if (button.matches("[data-record-comment]")) {
      const comment = elements.ticketComments.querySelector('[data-comment-id="' + Number(button.dataset.recordComment) + '"]');
      comment?.focus();
      return;
    }
    if (!expanded) return;
    if (button.matches("[data-copy-commit]")) void copyCommit(expanded.id);
    if (button.matches("[data-delete-record]")) void deleteRecord(expanded.id);
    if (button.matches("[data-retry-record]")) {
      expanded.failed = false;
      renderExpanded();
      void loadPatch();
    }
  });
  host.addEventListener("change", event => {
    if (!event.target.matches("[data-implementation-select]") || !expanded?.patch) return;
    expanded.selected = Number(event.target.value);
    renderSelectedFile(event.target.closest(".implementation-panel"));
  });
  elements.ticketComments.addEventListener("click", event => {
    const link = event.target.closest("[data-comment-record]");
    if (link && isCurrent()) expandRecord(Number(link.dataset.commentRecord), true);
  });
  fields.addEventListener("toggle", syncSubmitLabel);
  fields.addEventListener("input", syncSubmitLabel);
  remove.addEventListener("click", () => {
    if (!isCurrent() || pending) return;
    resetDraft();
    fields.querySelector("summary").focus();
  });
  patchInput.addEventListener("input", () => {
    reading++;
    readingFile = false;
    fileText = null;
    fileInput.value = "";
    fileStatus.textContent = "";
    syncSubmitLabel();
  });
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file || !isCurrent()) return;
    const scope = ctx.captureDialogScope();
    const request = ++reading;
    const current = () => scope() && reading === request;
    fileText = null;
    patchInput.value = "";
    fileStatus.textContent = "";
    if (pending) restore.hidden = false;
    readingFile = true;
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
      fileStatus.textContent = error instanceof TypeError ? t("Choose a UTF-8 patch file.") : error.message;
    } finally {
      if (current()) readingFile = false;
    }
    syncSubmitLabel();
  });
  restore.addEventListener("click", () => {
    if (!pending || !isCurrent()) return;
    const payload = pending.payload;
    fileText = payload.patch;
    patchInput.value = payload.patch;
    fileInput.value = "";
    fileStatus.textContent = "";
    repository.value = payload.repository ?? "";
    commitOid.value = payload.commitOid ?? "";
    elements.commentBody.value = payload.commentMarkdown ?? "";
    fields.open = true;
    syncSubmitLabel();
    elements.saveCommentButton.focus();
  });

  function prepare(commentMarkdown) {
    if (readingFile) throw new Error(t("Wait for the patch file to finish loading."));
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
      status.textContent = "";
      resetDraft();
    } catch (error) {
      if (scope() && (!error.status || error.status >= 500 || error.status === 408)) {
        pending = attempt;
        restore.hidden = false;
        syncSubmitLabel();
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
