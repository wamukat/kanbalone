import { t, getLocale } from "./app-i18n.js";
import { icon } from "./icons.js";
import { renderPriorityBadge } from "./app-priority.js";
import { renderRemoteProviderBadge, renderRemoteRefLink, isChangeRequest } from "./app-remote-provider.js";
import { renderTag } from "./app-tags.js";
import { historyMessage, renderHistoryDetails } from "./app-ticket-history.js";

const REMOTE_STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_DIFF_CELLS = 40000;

export function createTicketDetailRenderers(ctx) {
  function renderTicketMeta(ticket) {
    if (!ticket) {
      return "";
    }
    const tags = ticket.tags
      .map((tag) => renderTag(tag, ctx.escapeHtml))
      .join("");
    const lane = ctx.state.boardDetail?.lanes?.find((item) => item.id === ticket.laneId);
    const origin = ticket.archiveOrigin;
    const laneLabel = ticket.isArchived && origin?.lane
      ? t("Archived from {name}", { name: origin.lane.name }) : lane?.name ?? t("Unknown lane");
    const archivedGroup = ticket.isArchived ? origin?.group : null;
    const archivedGroupLabel = archivedGroup ? t("Archived from {name}", { name: archivedGroup.name }) : null;
    const group = ticket.group;
    const groupName = archivedGroup?.name === group?.name ? archivedGroupLabel : group?.name;
    const groupLink = group
      ? `<a href="/boards/${ticket.boardId}/group" data-ticket-group="${group.id}">${ctx.escapeHtml(groupName)}</a>`
      : "";
    const groupHistory = archivedGroupLabel && archivedGroup.name !== group?.name
      ? `<span class="muted">${ctx.escapeHtml(archivedGroupLabel)}</span>`
      : "";
    const unassigned = ticket.isArchived
      ? `<span class="muted">${t("Unassigned")}</span>`
      : `<button type="button" class="ghost ticket-group-assign" data-ticket-add-to-group>${t("Add to Group")}</button>`;
    const children = ticket.children ?? [];
    const done = children.filter(child => child.isResolved).length;
    const total = children.length;
    const childProgress = total
      ? `<div class="ticket-meta-row"><a class="ticket-child-progress" href="#ticket-child-relations" data-ticket-jump="children" aria-label="${ctx.escapeHtml(t("Children: {done} of {total} completed", { done, total }))}">${t("Children")} ${done}/${total}</a></div>`
      : "";
    return `
      <div class="ticket-meta-row ticket-lane-meta">${icon("columns-3")}<span class="visually-hidden">${t("Lane:")}</span> <span>${ctx.escapeHtml(laneLabel)}</span></div>
      <div class="ticket-meta-row ticket-group-meta">${icon("folder-tree")}<span class="visually-hidden">${t("Group:")}</span> ${groupLink || groupHistory ? groupLink + groupHistory : unassigned}</div>
      ${tags ? `<div class="ticket-meta-row ticket-tags-meta">${tags}</div>` : ""}
      ${childProgress}
    `;
  }

  function renderRemoteSummary(ticket) {
    const externalReferences = ticket?.externalReferences ?? [];
    if (!ticket?.remote && externalReferences.length === 0) {
      return {
        html: "",
        hidden: true,
        hasOnlyExternalReferences: false,
      };
    }
    const freshness = ticket.remote ? getRemoteSnapshotFreshness(ticket.remote) : null;
    return {
      hidden: false,
      hasOnlyExternalReferences: !ticket.remote,
      html: `
        ${ticket.remote ? `
          <div class="ticket-remote-summary-head">
            <div class="ticket-remote-summary-title">
              ${renderRemoteProviderBadge(ticket.remote.provider, ctx.escapeHtml)}
              ${renderRemoteRefLink(ticket.remote, ctx.escapeHtml)}
              <span class="ticket-remote-state muted">${ctx.escapeHtml(ticket.remote.state ?? t("state unknown"))}</span>
              ${freshness?.isStale ? `<span class="ticket-remote-stale-pill">${icon("circle-alert")}<span>${t("Possibly stale")}</span></span>` : ""}
            </div>
            <div class="ticket-remote-summary-actions">
              <button type="button" class="ghost action-with-icon" data-refresh-remote-ticket>
                ${icon("rotate-ccw")}<span>${t("Refresh")}</span>
              </button>
            </div>
          </div>
          <div class="ticket-remote-summary-meta muted">
            <span>${t("Imported snapshot")}</span>
            <span>${ctx.escapeHtml(t("Last sync {date}", { date: formatDateTime(ticket.remote.lastSyncedAt) }))}</span>
            <span>${ctx.escapeHtml(t("Remote updated {date}", { date: formatDateTime(ticket.remote.remoteUpdatedAt) }))}</span>
            ${freshness?.isStale ? `<span>${ctx.escapeHtml(freshness.message)}</span>` : ""}
          </div>
        ` : ""}
        ${externalReferences.length ? renderExternalReferences(externalReferences) : ""}
      `,
    };
  }

  function renderExternalReferences(references) {
    return `
      <div class="ticket-external-references">
        ${references.map((reference) => `
          <div class="ticket-external-reference-row">
            <span class="ticket-external-reference-kind">${ctx.escapeHtml(formatExternalReferenceKind(reference.kind))}</span>
            ${renderRemoteRefLink(reference, ctx.escapeHtml, "ticket-external-reference-ref")}
            ${isChangeRequest(reference) ? `<button type="button" class="ghost icon-button" data-refresh-external-reference="${ctx.escapeHtml(reference.kind)}" title="${ctx.escapeHtml(t("Refresh change request: {ref}", { ref: reference.displayRef }))}" aria-label="${ctx.escapeHtml(t("Refresh change request: {ref}", { ref: reference.displayRef }))}" ${ctx.isExternalReferenceRefreshing?.(reference.kind) ? 'disabled aria-busy="true"' : ""}>${icon("rotate-ccw")}</button>` : ""}
            ${isChangeRequest(reference) ? `<button type="button" class="ghost icon-button" data-unlink-change-request="${reference.id}" title="${ctx.escapeHtml(t("Unlink {ref}", {ref:reference.displayRef}))}" aria-label="${ctx.escapeHtml(t("Unlink {ref}", {ref:reference.displayRef}))}">${icon("x")}</button>` : ""}
            ${reference.title ? `<span class="ticket-external-reference-title muted">${ctx.escapeHtml(reference.title)}</span>` : ""}
          </div>
        `).join("")}
      </div>
    `;
  }

  function renderTicketRelations(ticket) {
    if (!ticket) {
      return "";
    }
    const parts = [];
    const blocking = ticket.blockedBy ?? [];
    if (ticket.parent) {
      parts.push(renderRelationRow(t("Parent"), "folder-up", renderRelationChip(ticket.parent, "parent", ticket.isArchived)));
    }
    if (ticket.children.length) {
      parts.push(renderRelationRow(t("Children"), "folder-tree", ticket.children.map((child) => renderRelationChip(child, "child", ticket.isArchived)).join(""), true));
    }
    if (ticket.blockers.length) {
      parts.push(renderRelationRow(t("Blocked By"), "octagon-alert", ticket.blockers.map((blocker) => renderRelationChip(blocker, "blocked-by", ticket.isArchived)).join("")));
    }
    if (blocking.length) {
      parts.push(renderRelationRow(t("Blocks"), "octagon-alert", blocking.map((blocked) => renderRelationChip(blocked, "blocks", ticket.isArchived)).join("")));
    }
    if (ticket.related.length) {
      parts.push(renderRelationRow(t("Related"), "link-plus", ticket.related.map((related) => renderRelationChip(related, "related", ticket.isArchived)).join("")));
    }
    return parts.join("");
  }

  function renderRelationRow(label, iconName, chips, children = false) {
    return `
      <div class="ticket-relation-row"${children ? ' id="ticket-child-relations" role="group" aria-labelledby="ticket-child-relations-label" tabindex="-1"' : ''}>
        <span class="ticket-relation-label muted"${children ? ' id="ticket-child-relations-label"' : ''}>${icon(iconName)}<span>${ctx.escapeHtml(label)}</span></span>
        <span class="ticket-relation-chips">${chips}</span>
      </div>
    `;
  }

  function renderRelationChip(ticket, kind, archivedSubject) {
    const paused = archivedSubject || ticket.isArchived;
    return `<a class="ticket-tag-chip ticket-ref-chip ticket-relation-chip ticket-relation-chip-${kind}" href="/tickets/${ticket.id}"><span class="ticket-ref-chip-id${ticket.isResolved ? " ticket-ref-resolved" : ""}">#${ticket.id}</span><span class="ticket-ref-chip-text">${ctx.escapeHtml(ticket.title)}</span>${paused ? `<span class="muted">${t("Paused")}</span>` : ""}</a>`;
  }

  function renderActivity(activity, events = [], comments = [], preserveOrder = false) {
    const currentComments = new Set(comments.map((comment) => comment.id));
    const failure = activity === null
      ? `<p class="muted" role="status">${t("Could not load activity. Reopen the ticket to retry.")}</p>` : "";
    const timeline = [
      ...(activity ?? []).map((entry) => ({ type: "activity", createdAt: entry.createdAt, entry })),
      ...events.map((entry) => ({ type: "event", createdAt: entry.createdAt, entry })),
    ];
    if (!preserveOrder) timeline.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      || (a.type === b.type ? (b.entry.id ?? 0) - (a.entry.id ?? 0) : a.type === "activity" ? -1 : 1));
    if (!timeline.length) {
      return failure || `<p class="muted">${t("No activity yet.")}</p>`;
    }
    return failure + timeline
      .map((item) => {
        if (item.type === "event") {
          return `
          <article class="activity-item">
            <div class="activity-meta muted">${ctx.escapeHtml(renderEventMeta(item.entry))}</div>
            <div class="activity-message">${ctx.escapeHtml(item.entry.title)}</div>
            ${item.entry.summary ? `<div class="activity-meta muted">${ctx.escapeHtml(item.entry.summary)}</div>` : ""}
          </article>
        `;
        }
        return `
          <article class="activity-item">
            <div class="activity-meta activity-operation-meta muted">
              <time datetime="${ctx.escapeHtml(item.entry.createdAt)}">${new Date(item.entry.createdAt).toLocaleString(getLocale())}</time>
              <bdi class="record-updater">${ctx.escapeHtml(item.entry.updater ?? t("Unrecorded"))}</bdi>
            </div>
            <div class="activity-message">${ctx.escapeHtml(historyMessage(item.entry, formatActivityMessage(item.entry)))}</div>
            ${renderHistoryDetails(item.entry, currentComments, ctx.escapeHtml)}
          </article>
        `;
      })
      .join("");
  }

  function formatActivityMessage(entry) {
    if (typeof entry.details?.taskNumber === "number") {
      const number = entry.details.taskNumber;
      if (entry.action === "task_created") return t("Added Task #{number}", { number });
      if (entry.action === "task_deleted") return t("Deleted Task #{number}", { number });
      if (entry.action === "task_updated") {
        if (typeof entry.details.done === "boolean" && typeof entry.details.previousDone === "boolean"
            && entry.details.done !== entry.details.previousDone) {
          if (entry.details.bodyChanged === true) {
            return t(entry.details.done ? "Completed Task #{number} and updated its text" : "Reopened Task #{number} and updated its text", { number });
          }
          return t(entry.details.done ? "Completed Task #{number}" : "Reopened Task #{number}", { number });
        }
        return t("Updated Task #{number}", { number });
      }
    }
    if (entry.action === "ticket_moved_board" && typeof entry.details?.toBoardName === "string" && typeof entry.details?.toLaneName === "string") {
      return t("Moved to {board} / {lane}", { board: entry.details.toBoardName, lane: entry.details.toLaneName });
    }
    return t(entry.message);
  }

  function renderRemoteBody(bodyHtml) {
    if (!bodyHtml) {
      return `<p class="muted">${t("No remote body snapshot.")}</p>`;
    }
    return `<div class="markdown ticket-remote-body-rendered">${bodyHtml}</div>`;
  }

  function renderBodyDiff(remoteMarkdown, localMarkdown) {
    const rows = buildBodyDiffRows(remoteMarkdown, localMarkdown);
    if (!rows.length) {
      return `<p class="muted">${t("No remote or local body content.")}</p>`;
    }
    return `
      <div class="ticket-body-diff" role="table" aria-label="${t("Remote and local body diff")}">
        ${rows.map((row) => `
          <div class="ticket-body-diff-row ticket-body-diff-row-${row.type}" role="row">
            <div class="ticket-body-diff-marker" role="cell">${ctx.escapeHtml(row.marker)}</div>
            <pre class="ticket-body-diff-line" role="cell">${ctx.escapeHtml(row.text || " ")}</pre>
          </div>
        `).join("")}
      </div>
    `;
  }

  function renderPrioritySelect(ticket) {
    const value = String(ticket.priority === 4 ? 4 : ticket.priority || 2);
    return `
      <select class="ticket-detail-select ticket-detail-priority-select" data-detail-priority-select aria-label="${t("Priority")}">
        ${[
          ["1", t("Low")],
          ["2", t("Medium")],
          ["3", t("High")],
          ["4", t("Urgent")],
        ].map(([optionValue, label]) => `<option value="${optionValue}" ${value === optionValue ? "selected" : ""}>${label}</option>`).join("")}
      </select>
    `;
  }

  function renderPriorityButton(ticket) {
    return `
      <button type="button" class="ticket-detail-badge-button" data-detail-edit="priority">
        ${renderPriorityBadge(ticket)}
      </button>
    `;
  }

  function renderEventMeta(entry) {
    const parts = [new Date(entry.createdAt).toLocaleString(getLocale()), entry.source, entry.kind];
    if (entry.severity) {
      parts.push(entry.severity);
    }
    return parts.filter(Boolean).join(" / ");
  }

  function formatDateTime(value) {
    if (!value) {
      return t("unknown");
    }
    return new Date(value).toLocaleString(getLocale());
  }

  function formatExternalReferenceKind(kind) {
    if (/^(pr|mr)-[0-9a-f]{8}-[0-9a-f-]{27}$/.test(kind)) return kind.slice(0,2).toUpperCase();
    return String(kind || t("reference")).replace(/[-_]+/g, " ");
  }

  return {
    renderActivity,
    renderBodyDiff,
    renderPriorityButton,
    renderPrioritySelect,
    renderRemoteBody,
    renderRemoteSummary,
    renderTicketMeta,
    renderTicketRelations,
  };
}

export function getRemoteSnapshotFreshness(remote, now = Date.now()) {
  const lastSyncedAt = Date.parse(remote?.lastSyncedAt ?? "");
  if (!Number.isFinite(lastSyncedAt)) {
    return {
      isStale: true,
      message: t("Refresh recommended: last sync is unknown"),
    };
  }
  if (now - lastSyncedAt > REMOTE_STALE_THRESHOLD_MS) {
    return {
      isStale: true,
      message: t("Refresh recommended: last sync is over 24 hours old"),
    };
  }
  return {
    isStale: false,
    message: "",
  };
}

export function buildBodyDiffRows(remoteMarkdown = "", localMarkdown = "") {
  const remoteLines = splitMarkdownLines(remoteMarkdown);
  const localLines = splitMarkdownLines(localMarkdown);
  if (remoteLines.length * localLines.length > MAX_BODY_DIFF_CELLS) {
    return buildLinearBodyDiffRows(remoteLines, localLines);
  }
  const table = Array.from({ length: remoteLines.length + 1 }, () => Array(localLines.length + 1).fill(0));
  for (let remoteIndex = remoteLines.length - 1; remoteIndex >= 0; remoteIndex -= 1) {
    for (let localIndex = localLines.length - 1; localIndex >= 0; localIndex -= 1) {
      table[remoteIndex][localIndex] = remoteLines[remoteIndex] === localLines[localIndex]
        ? table[remoteIndex + 1][localIndex + 1] + 1
        : Math.max(table[remoteIndex + 1][localIndex], table[remoteIndex][localIndex + 1]);
    }
  }

  const rows = [];
  let remoteIndex = 0;
  let localIndex = 0;
  while (remoteIndex < remoteLines.length || localIndex < localLines.length) {
    if (remoteLines[remoteIndex] === localLines[localIndex]) {
      rows.push({ type: "same", marker: " ", text: remoteLines[remoteIndex] ?? "" });
      remoteIndex += 1;
      localIndex += 1;
    } else if (localIndex >= localLines.length || table[remoteIndex + 1]?.[localIndex] >= table[remoteIndex]?.[localIndex + 1]) {
      rows.push({ type: "remote", marker: "-", text: remoteLines[remoteIndex] ?? "" });
      remoteIndex += 1;
    } else {
      rows.push({ type: "local", marker: "+", text: localLines[localIndex] ?? "" });
      localIndex += 1;
    }
  }
  return rows;
}

function splitMarkdownLines(value) {
  if (!value) {
    return [];
  }
  return String(value).replace(/\r\n?/g, "\n").split("\n");
}

function buildLinearBodyDiffRows(remoteLines, localLines) {
  const rows = [];
  const length = Math.max(remoteLines.length, localLines.length);
  for (let index = 0; index < length; index += 1) {
    const remoteLine = remoteLines[index];
    const localLine = localLines[index];
    if (remoteLine === localLine) {
      rows.push({ type: "same", marker: " ", text: remoteLine ?? "" });
    } else {
      if (remoteLine != null) {
        rows.push({ type: "remote", marker: "-", text: remoteLine });
      }
      if (localLine != null) {
        rows.push({ type: "local", marker: "+", text: localLine });
      }
    }
  }
  return rows;
}
