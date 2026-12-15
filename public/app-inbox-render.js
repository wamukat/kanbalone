import { getLocale, t } from "./app-i18n.js";
import { completionLabel, missingBoard, missingLane, missingTag, sortLabel } from "./app-custom-view-settings.js";

// A bounded excerpt may end mid-token. Keep unfamiliar or incomplete syntax
// as escaped text and offer the original when the excerpt has been truncated.
function readableExcerpt(value) {
  // Keep code and deleted text as written so presentation changes do not
  // change their meaning. A clipped fenced block retains the rest verbatim.
  const protectedText = /(^[ \t]{0,3}(?:`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:\n[ \t]{0,3}(?:`{3,}|~{3,})[^\n]*$|$(?![\s\S]))|$)|`+[^`\n]*`+|~~[^\n]+?~~)/gm;
  return value.split(protectedText).map((chunk, index) => index % 2 ? chunk : chunk
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/!\[([^\]\n]*)\]\([^\s)]+\)|\[([^\]\n]+)\]\([^\s)]+\)/g,
      (_, alt, label) => label ?? (alt || t("Image")))
    .replace(/(\*\*|__)([^\n]+?)\1/g, "$2")
    .replace(/^[ \t]*[-+*][ \t]+/gm, "• ")).join("").trim();
}

function renderViewWarnings(warnings, catalog, esc) {
  const boards = new Map(catalog.map(board => [board.id, board]));
  return warnings.filter(warning => ["missing_board", "missing_tag", "missing_lane"].includes(warning.kind)).map(warning => {
    const board = boards.get(warning.boardId)?.name ?? missingBoard(warning.boardId);
    let message = t("{board} is unavailable.", { board });
    if (warning.kind === "missing_tag") message = t("{board}: {tag} is unavailable.", { board, tag: missingTag(warning.tagId) });
    if (warning.kind === "missing_lane") message = t("{board}: {lane} is unavailable.", { board, lane: missingLane(warning.laneId) });
    return `<p class="cv-warning">${esc(message)}</p>`;
  }).join("");
}

const emptyDraft = { commentMarkdown: "", laneId: null, removeTagIds: [] };

export function inboxDraft(drafts, ticketId) {
  return drafts[ticketId]?.manual ?? emptyDraft;
}

export function inboxChanges(action, board, includeSupplement = true) {
  const lane = action.laneId && (board.lanes.find(lane => lane.id === action.laneId)?.name ?? missingLane(action.laneId));
  const tags = action.removeTagIds.map(id => board.tags.find(tag => tag.id === id)?.name ?? missingTag(id));
  return [
    action.commentMarkdown.trim() && t("Post “{comment}”", { comment: action.commentMarkdown.trim() }),
    includeSupplement && action.requiresSupplement && t("Enter a supplement"),
    lane && t("Move to {lane}", { lane }),
    tags.length && t("Remove tags {tags}", { tags: tags.join(" / ") }),
  ].filter(Boolean).join(" · ");
}

function reason(row, view) {
  const rule = view.rules.find(rule => rule.boardId === row.boardId);
  const tags = rule?.mode === "tags" ? row.tags.filter(tag => rule.tagIds.includes(tag.id)).map(tag => tag.name) : [];
  return [
    rule?.laneMode === "selected" && t("Lane: {lane}", { lane: row.laneName }),
    tags.length && t("Tags: {tags}", { tags: tags.join(" / ") }),
    view.completion !== "all" && completionLabel(view.completion),
  ].filter(Boolean).join(" · ") || t("All lanes and tags");
}

function time(value, esc) {
  return value
    ? `<time datetime="${esc(value)}">${esc(new Date(value).toLocaleString(getLocale(), { dateStyle: "short", timeStyle: "short" }))}</time>`
    : "";
}

export function renderInbox(model, esc) {
  const { view, page, catalog, mode, rows, activeRow, targetCount, heldCount, answered,
    history, rowDraft, notice, failure, pending, busy, index, pinnedId, storageWarning, undoneOutside } = model;
  const labels = { target: t("Target"), held: t("Held"), history: t("This session’s answers") };
  const counts = { target: targetCount, held: heldCount, history: history.length };
  const boardName = row => catalog.find(board => board.id === row.boardId)?.name ?? row.boardName ?? t("Deleted board #{id}", { id: row.boardId });
  return `<div class="inbox">
    <header class="inbox-header"><span>${t("Inbox")} <span aria-hidden="true">/</span></span><h2 id="custom-view-heading" tabindex="-1">${esc(view.name)}</h2></header>
    <div class="inbox-toolbar">
      <div class="inbox-modes" role="group" aria-label="${t("Inbox lists")}">
        ${Object.entries(labels).map(([key, label]) => `<button type="button" data-inbox-mode="${key}" aria-pressed="${mode === key}">
          ${label} <span ${key === "target" ? 'id="custom-view-total"' : ""} data-inbox-count="${key}">${counts[key]}</span></button>`).join("")}
      </div>
      <div class="cv-heading-actions">
        <button type="button" data-view-action="edit">${t("Inbox settings")}</button>
        <button type="button" data-inbox-task="actions" ${catalog.length ? "" : "disabled"}>${t("Actions by board")}</button>
      </div>
    </div>
    ${notice && (mode !== "history" || !notice.entry) ? `<div class="inbox-notice">
      <span role="status">${esc(notice.message)}${undoneOutside ? " " + t("This ticket is outside the inbox results.") : ""}</span>
      ${notice.entry ? undoButton(notice.entry, esc, busy || pending) : ""}
      ${notice.undoneId ? undoneOutside
        ? `<a href="/tickets/${notice.undoneId}" data-view-ticket="${notice.undoneId}" data-inbox-undo-followup>${t("Open ticket")}</a>`
        : `<button type="button" data-inbox-task="return-undone" data-inbox-undo-followup ${busy || pending ? "disabled" : ""}>
          ${esc(t("Return to #{id}", { id: notice.undoneId }))}</button>` : ""}
    </div>` : ""}
    ${storageWarning ? `<p class="inbox-error" role="status">${t("Browser storage is unavailable. Recent drafts, holds or answers may be lost on reload.")}</p>` : ""}
    ${failure || pending ? `<div class="inbox-error" role="${failure ? "alert" : "status"}">${esc(failure || t("The result of the last action is pending."))}
      ${pending && !busy ? `<button type="button" data-inbox-task="retry">${t("Check and retry action")}</button>` : ""}
    </div>` : ""}
    ${renderViewWarnings(page.warnings, catalog, esc)}
    <div class="inbox-work" aria-busy="${busy}">
      <section class="inbox-queue" aria-label="${t("Inbox tickets")}">
        <div class="inbox-queue-header">
          <span>${esc(t("{label} · {count}", { label: labels[mode], count: counts[mode] }))}</span>
          ${mode === "history" ? "" : `<span>${esc(mode === "held" ? t("Oldest comment first") : sortLabel(view.sort))}</span>`}
        </div>
        <div class="inbox-rows">
          ${rows.map(row => {
            const ticket = row.ticket ?? row;
            const slot = row.requestId ?? row.id;
            const comment = mode === "history" ? row.comment?.bodyMarkdown : row.latestComment?.excerpt;
            const markers = [
              `#${ticket.id}`,
              mode === "target" && answered.has(ticket.id) && t("Answered"),
              pinnedId === ticket.id && t("Selected from another page"),
              mode === "history" ? row.actionName : reason(ticket, view),
            ].filter(Boolean);
            return `<button type="button" class="inbox-row" data-inbox-select="${ticket.id}" data-inbox-slot="${esc(slot)}" aria-pressed="${activeRow === row}">
              <span class="inbox-row-meta"><span>${esc(boardName(ticket))}</span>${time(mode === "history" ? row.executedAt : row.latestComment?.createdAt, esc)}</span>
              <strong>${esc(ticket.title)}</strong>
              ${comment ? `<span class="inbox-row-excerpt">${esc(readableExcerpt(comment))}</span>` : ""}
              <span class="inbox-row-meta">${esc(markers.join(" · "))}
                ${mode !== "history" ? `<span class="inbox-draft-marker" data-inbox-draft-marker ${rowDraft(ticket.id) ? "" : "hidden"}>${t("Draft")}</span>` : ""}
              </span>
            </button>`;
          }).join("")}
          ${!rows.length && mode !== "history" ? `<p class="inbox-empty">${mode === "held" ? t("No held tickets.") : t("No tickets on this page.")}</p>` : ""}
        </div>
        ${mode === "target" && (index || page.nextCursor) ? `<nav class="cv-paging inbox-paging" aria-label="${t("Result pages")}">
          <button type="button" data-view-action="previous" ${index && !busy ? "" : "disabled"}>${t("Previous")}</button>
          <span>${esc(t("Page {page}", { page: index + 1 }))}</span>
          <button type="button" data-view-action="next" ${page.nextCursor && !busy ? "" : "disabled"}>${t("Next")}</button>
        </nav>` : ""}
      </section>
      <section class="inbox-reading" aria-label="${t("Request and reply")}">
        <div class="inbox-reading-scroll">
          ${activeRow ? renderReading(model, boardName(activeRow.ticket ?? activeRow), esc) :
            `<div class="inbox-finished"><h3>${esc(mode === "target" && !targetCount
              ? t("0 to answer · {count} held", { count: heldCount })
              : mode === "history" ? t("No answers this session.") : t("Select a ticket"))}</h3>
              ${mode === "history" ? `<p>${t("Answers sent from this inbox appear here.")}</p>` : ""}
              ${mode === "target" && !targetCount && answered.size ? `<p>${t("Answered tickets that still match the filters are marked in the list.")}</p>` : ""}
            </div>`}
        </div>
        ${activeRow && mode !== "history" && catalog.some(board => board.id === activeRow.boardId) ? `
          <div class="inbox-reply-bar">
            <button class="cv-text-action" type="button" data-inbox-task="${mode === "held" ? "restore" : "hold"}" ${busy ? "disabled" : ""}>
              ${mode === "held" ? t("Return to target") : t("Hold and go next")}</button>
            <button type="button" data-inbox-task="jump-to-reply" ${busy ? "disabled" : ""}>${t("Reply")}</button>
          </div>` : ""}
      </section>
    </div>
  </div>`;
}

function undoButton(entry, esc, disabled) {
  return `<button type="button" data-inbox-task="undo" data-inbox-request="${esc(entry.requestId)}" ${disabled ? "disabled" : ""}>
    ${esc(t("Undo answer for #{id}", { id: entry.ticketId }))}</button>`;
}

function renderReading(model, boardName, esc) {
  const { activeRow, view, catalog, details, presets, supplementId, drafts, disabled, mode, manualOpen, boardError } = model;
  const row = activeRow.ticket ?? activeRow;
  const board = catalog.find(board => board.id === row.boardId);
  const history = mode === "history" ? activeRow : null;
  const comment = history?.sourceComment;
  const draft = drafts[row.id] ?? {};
  const title = history ? t("Comment before the answer") : t("Latest comment");
  const content = history ? comment?.bodyMarkdown : details.comment?.text;
  return `<div class="inbox-ticket-meta">
      <span>${esc(boardName)} / #${row.id} / ${esc(row.laneName)}</span>
      <a href="/tickets/${row.id}" data-view-ticket="${row.id}" data-owner="${row.boardId}">${t("Open ticket")}</a>
    </div>
    <h3>${esc(row.title)}</h3>
    ${history ? "" : `<p class="inbox-reason">${esc(t("Matches: {reason}", { reason: reason(row, view) }))}</p>`}
    <div class="inbox-request">
      <div class="inbox-request-label"><span>${title}</span>${time(history ? comment?.createdAt : row.latestComment?.createdAt, esc)}</div>
      ${!history && details.comment?.html
        ? `<div class="inbox-comment-markdown markdown">${details.comment.html}</div>
          <details class="inbox-disclosure" data-inbox-disclosure="original-comment" ${details.originalCommentOpen ? "open" : ""}>
            <summary id="inbox-original-comment">${t("Original Markdown")}</summary>
            <p class="inbox-original">${esc(content)}</p>
          </details>`
        : `<p class="inbox-original">${esc(content ?? details.comment?.error ?? (row.latestComment && !history ? t("Loading...") : t("No comment")))}</p>`}
      ${details.comment?.previewFailed || details.comment?.previewLimit ? `<p class="muted" role="status">${t(details.comment.previewLimit
        ? "This text exceeds the Markdown preview limit." : "Markdown unavailable; showing plain text.")}</p>` : ""}
      ${details.comment?.error || details.comment?.previewFailed ? `<button type="button" data-inbox-task="reload-text" data-inbox-text="comment">${t("Retry")}</button>` : ""}
    </div>
    ${history ? renderHistory(history, board, esc, disabled) : `
      <details class="inbox-disclosure" data-inbox-disclosure="body" ${details.body ? "open" : ""}>
        <summary>${t("Open body")}</summary>
        <p class="inbox-original">${esc(details.body?.text || details.body?.error || (details.body?.text === "" ? t("No description") : t("Loading...")))}</p>
        ${details.body?.error ? `<button type="button" data-inbox-task="reload-text" data-inbox-text="body">${t("Retry")}</button>` : ""}
      </details>
      ${board ? `<section class="inbox-actions">
        <div class="inbox-action-heading"><h4 id="inbox-actions-heading" tabindex="-1">${esc(t("Actions for {board}", { board: board.name }))}</h4>
          <button class="cv-text-action" type="button" data-inbox-task="actions" data-inbox-board="${board.id}">${t("Register or edit")}</button>
        </div>
        ${boardError ? `<p class="inbox-error">${esc(boardError)} <button type="button" data-inbox-task="reload-actions">${t("Retry")}</button></p>` : ""}
        ${renderPresets({ presets, board, supplementId, draft, disabled, stale: model.supplementStale }, esc)}
      </section>
      ${renderManual(row, board, inboxDraft(drafts, row.id), manualOpen, disabled, esc, model.manualStale)}` : ""}`}`;
}

function reviewNotice(kind) {
  return `<div class="inbox-error" role="alert">${t("The request or action changed. Check the latest details before continuing.")}
    <button type="button" data-inbox-task="review-${kind}">${t("I reviewed the changes")}</button></div>`;
}

function renderPresets({ presets, board, supplementId, draft, disabled, stale }, esc) {
  if (!presets) return `<p class="muted">${t("Loading...")}</p>`;
  if (!presets.actions.length) return `<p class="muted">${t("No actions registered for this board.")}</p>`;
  const chosen = presets.actions.find(action => action.id === supplementId && action.requiresSupplement);
  if (chosen) {
    const value = draft.supplements?.[`action:${chosen.id}`] ?? "";
    const changes = inboxChanges(chosen, board, false);
    return `<div class="inbox-compose">
      <label class="cv-field" for="inbox-supplement">${esc(t("Supplement for {action}", { action: chosen.name }))}</label>
      <textarea id="inbox-supplement" rows="4" maxlength="32768" ${disabled ? "readonly" : ""}>\n${esc(value)}</textarea>
      ${changes ? `<p class="muted inbox-original">${esc(changes)}</p>` : ""}
      <div class="cv-confirm-actions">
        <button type="button" data-inbox-task="close-supplement">${t("Close and keep draft")}</button>
        ${stale ? reviewNotice("supplement") : ""}
        <button class="primary-action" type="button" data-inbox-task="submit-supplement" ${disabled || stale || !value.trim() ? "disabled" : ""}>${t("Execute and go next")}</button>
      </div></div>`;
  }
  return `<div class="inbox-presets">${presets.actions.map(action => {
    const effect = action.requiresSupplement ? "Add supplement…" : action.commentMarkdown.trim() ? "Reply now" : "Apply now";
    const changes = inboxChanges(action, board, false);
    return `<button type="button" data-inbox-preset="${esc(action.id)}" ${disabled ? "disabled" : ""}>
      <strong>${esc(action.name)}</strong><span class="inbox-preset-effect">${t(effect)}</span>
      ${changes ? `<span class="inbox-original">${esc(changes)}</span>` : ""}</button>`;
  }).join("")}</div>`;
}

export function hasManualChange(draft) {
  return Boolean(draft.commentMarkdown.trim() || draft.laneId || draft.removeTagIds.length);
}

function renderManual(row, board, draft, open, disabled, esc, stale) {
  const laneIds = new Set(board.lanes.map(lane => lane.id));
  const tags = new Map(row.tags.map(tag => [tag.id, tag.name]));
  for (const id of draft.removeTagIds) if (!tags.has(id)) tags.set(id, board.tags.find(tag => tag.id === id)?.name ?? missingTag(id));
  return `<details class="inbox-disclosure inbox-manual" data-inbox-disclosure="manual" ${open ? "open" : ""}>
    <summary>${t("Manual comment, lane and tag changes")}</summary>
    <div class="inbox-compose">
      <label class="cv-field" for="inbox-manual-comment">${t("Comment")}</label>
      <textarea id="inbox-manual-comment" rows="4" maxlength="32768" ${disabled ? "readonly" : ""}>\n${esc(draft.commentMarkdown)}</textarea>
      <label class="cv-field">${t("Move to lane")}<select id="inbox-manual-lane" ${disabled ? "disabled" : ""}>
        <option value="">${t("Keep current lane")}</option>
        ${draft.laneId && !laneIds.has(draft.laneId) ? `<option value="${draft.laneId}" selected>${esc(missingLane(draft.laneId))}</option>` : ""}
        ${board.lanes.filter(lane => lane.id !== row.laneId || draft.laneId === lane.id).map(lane => `<option value="${lane.id}" ${draft.laneId === lane.id ? "selected" : ""}>${esc(lane.name)}</option>`).join("")}
      </select></label>
      ${tags.size ? `<fieldset><legend>${t("Tags to remove")}</legend><div class="cv-choices">${[...tags].map(([id, name]) => `<label>
        <input type="checkbox" id="inbox-manual-tag-${id}" data-inbox-manual-tag="${id}" ${draft.removeTagIds.includes(id) ? "checked" : ""} ${disabled ? "disabled" : ""}> ${esc(name)}</label>`).join("")}</div></fieldset>` : ""}
      ${stale ? reviewNotice("manual") : ""}
      <div class="cv-confirm-actions"><button class="primary-action" type="button" data-inbox-task="manual-submit" ${disabled || stale || !hasManualChange(draft) ? "disabled" : ""}>${t("Apply and go next")}</button></div>
    </div></details>`;
}

function renderHistory(entry, board, esc, disabled) {
  const laneName = id => board?.lanes.find(lane => lane.id === id)?.name ?? entry.laneNames[id] ?? missingLane(id);
  const tagNames = ids => ids.map(id => board?.tags.find(tag => tag.id === id)?.name ?? entry.tagNames[id] ?? missingTag(id)).join(" / ") || t("No tags");
  return `<div class="inbox-answer">
      <div class="inbox-request-label"><strong>${esc(entry.actionName ?? t("Manual action"))}</strong>${time(entry.executedAt, esc)}</div>
      <p class="inbox-original">${esc(entry.comment?.bodyMarkdown || t("No comment was posted."))}</p>
    </div>
    <dl class="inbox-history-changes">
      <dt>${t("Lane")}</dt><dd>${esc(laneName(entry.before.laneId))} → ${esc(laneName(entry.after.laneId))}</dd>
      <dt>${t("Tags")}</dt><dd>${esc(tagNames(entry.before.tagIds))} → ${esc(tagNames(entry.after.tagIds))}</dd>
    </dl>
    ${undoButton(entry, esc, disabled)}
    <p class="inbox-history-note">${t("Undo affects this ticket. Work already started by AI continues independently.")}</p>`;
}
