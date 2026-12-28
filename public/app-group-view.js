// @ts-check
import { t as tr } from "./app-i18n.js";
import { renderTicketStatusIcons } from "./app-ticket-status.js";
import { icon } from "./icons.js";
import { renderCreateTicketButton, renderFilterRecovery } from "./app-board-actions.js";
import { ticketInlineIcon } from "./app-ticket-inline-icons.js";
import { renderTicketMetadataContent } from "./app-ticket-row-metadata.js";
import { getListTicketComparator } from "./app-ticket-sort.js";
import { indexTicketHierarchy } from "./app-ticket-hierarchy.js";
import { renderTicketHierarchyTitle } from "./app-ticket-hierarchy-title.js";
import { renderTicketTaskCount } from "./app-ticket-task-count.js";
/**
 * @typedef {import("./app-group-types.js").GroupView} GroupView
 * @typedef {import("./app-group-types.js").GroupSummary} GroupSummary
 * @typedef {import("./app-group-types.js").GroupTicket} GroupTicket
 * @typedef {{parent: GroupTicket, children: GroupTicket[], context: boolean, canRemove: boolean}} TicketFamily
 */
/** @param {number} id @param {GroupTicket[]} source */
export function relatedTickets(id, source) {
  const t = source.find((t) => t.id === id);
  if (!t) return [];
  const parent =
    t.parentTicketId == null
      ? t
      : source.find((p) => p.id === t.parentTicketId) || t;
  return [parent, ...source.filter((c) => c.parentTicketId === parent.id)];
}
/** @param {import("./app-group-types.js").GroupSearchState} state */
export function searchGroupCandidates({ query, candidates, chosen }) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const byId = new Map(candidates.map((ticket) => [ticket.id, ticket]));
  const selected = new Set(chosen);
  return candidates.filter(
    (t) =>
      !selected.has(t.parentTicketId != null && byId.has(t.parentTicketId) ? t.parentTicketId : t.id) &&
      (t.title.toLowerCase().includes(q) ||
        String(t.id).includes(q.replace(/^#/, ""))),
  );
}
/** @param {import("./app-group-types.js").GroupSearchState} state @param {(value: string) => string} esc */
export function renderGroupOptions(state, esc) {
  const { query, candidates, activeOption } = state;
  const matches = searchGroupCandidates(state);
  const { relatedCount } = indexTicketHierarchy(candidates);
  return !query.trim()
    ? ""
    : matches.length
      ? matches
          .map(
            (t, i) =>
              `<button type="button" role="option" id="group-option-${t.id}" aria-selected="${i === activeOption}" data-group-pick="${t.id}"><span>#${t.id} ${esc(t.title)}</span><small>${relatedCount(t.id) > 1 ? tr("{count} parent/child tickets", { count: relatedCount(t.id) }) : tr("Single ticket")}${t.isArchived ? tr(" · Archived") : ""}</small></button>`,
          )
          .join("")
      : `<p class="muted">${tr("No unassigned tickets match.")}</p>`;
}

/** @param {import("./app-group-types.js").GroupViewState} view @param {import("./app-group-types.js").GroupViewOptions} options */
export function renderGroupView(view, options) {
  const sections = renderGroupViewSections(view, options);
  return sections.list + `<div class="group-content-panel">${sections.header}<div class="group-ticket-table" role="table">${sections.columns}${sections.tickets}</div>${sections.footer}</div>`;
}

/** @param {import("./app-group-types.js").GroupViewState} view @param {import("./app-group-types.js").GroupViewOptions} options @param {boolean | "auto"} [includeTickets] */
export function renderGroupViewSections(view, { escapeHtml: esc, lanes, rowIcon = ticketInlineIcon }, includeTickets = true) {
  const {
    groups,
    selectedId,
    selected,
    ungroupedTicketCount,
    tickets,
    all,
    sort,
    showArchived,
    openOnly = false,
    matchingIds,
    actionSelection = [],
    boardIdDigits = 1,
    referenceCount = 0,
    hasFilters = false,
    filterStatus = "ready",
    ticketLoadError = "",
    filterDescription = "",
    hasSearchTerm = false,
    searchOnly = false,
    creating,
    createName,
    descriptionEditing,
    descriptionDraft,
    descriptionPreview,
    expanded,
    adding,
    busy,
    error,
    candidates,
    chosen,
    query,
  } = view;
  const showUngrouped = selectedId === "ungrouped";
  const actionIds = new Set(actionSelection);
  const firstGroup = groups.length === 0 && filterStatus === "ready";
  const ungroupedCount = ungroupedTicketCount === 1 ? tr("1 ticket") : tr("{count} tickets", { count: ungroupedTicketCount });
  /** @type {ReturnType<typeof indexTicketHierarchy<GroupTicket>> | null} */
  let ticketHierarchy = null;
  const hierarchy = () => ticketHierarchy ??= indexTicketHierarchy(tickets);
  const candidateHierarchy = adding ? indexTicketHierarchy(candidates) : null;
  /** @param {number} id @param {GroupTicket[]} [source] */
  const related = (id, source = tickets) => source === tickets
    ? hierarchy().related(id)
    : (candidateHierarchy ?? indexTicketHierarchy(source)).related(id);
  const optionsHtml = () => renderGroupOptions(view, esc);
  /** @param {GroupSummary} group */
  const progressCaption = (group) => {
    if (!group.progressTicketCount) {
      return tr(group.totalTicketCount ? "No tickets in progress scope" : "No tickets in this Group");
    }
    return tr("Progress: {completed}/{total} complete", {
      completed: group.progressResolvedTicketCount,
      total: group.progressTicketCount,
    });
  };
  /** @param {GroupSummary} group */
  function groupChoice(group) {
    const { id, name, isActive, progressResolvedTicketCount, progressTicketCount } = group;
    const isSelected = id === selectedId;
    const completed = progressTicketCount > 0 && progressResolvedTicketCount === progressTicketCount;
    const completedLabel = tr("Progress scope complete");
    const caption = esc(progressCaption(group));
    return `<button type="button" class="ghost group-choice ${isSelected ? "selected" : ""}" data-select-group="${id}" aria-current="${isSelected}">
      <span class="group-choice-heading"><span class="group-choice-name">${esc(name)}</span>${completed ? `<span class="ticket-status-icon ticket-status-icon-resolved group-choice-completed" aria-hidden="true" title="${esc(completedLabel)}">${icon("check")}</span><span class="visually-hidden">${esc(completedLabel)}</span>` : ""}</span>
      ${progressTicketCount > 0 ? `<progress class="group-choice-progress" aria-hidden="true" title="${caption}" value="${progressResolvedTicketCount}" max="${progressTicketCount}"></progress>` : ""}
      <small>${caption}${isActive ? "" : tr(" · Inactive")}</small>
    </button>`;
  }
  /** @param {GroupTicket} t @param {boolean} [canRemove] @param {boolean} [context] */
  function row(t, canRemove = false, context = false) {
    const children = hierarchy().childrenByParent.get(t.id) ?? [];
    const fields = context ? null : renderTicketMetadataContent(t, { boardTickets: tickets, escapeHtml: esc, lanes, showBlockerStatus: true });
    const metadata = fields ? [
      fields.tags ? `<div class="tag-list group-ticket-tags">${fields.tags}</div>` : "",
      fields.remoteReferences ? `<div class="list-remote-ref-row">${fields.remoteReferences}</div>` : "",
      fields.blockers ? `<div class="group-ticket-blockers" role="group" aria-label="${tr("Blockers")}">${fields.blockers}</div>` : "",
    ].join("") : "";
    const status = fields ? renderTicketStatusIcons(t, { renderIcon: rowIcon }) : "";
    const excluded = !t.isArchived && lanes.some(lane => lane.id === t.laneId && lane.isProgressExcludedLane);
    const count = canRemove ? hierarchy().relatedCount(t.id) : 0;
    const removeLabel = count > 1 ? tr("Remove {count} tickets from Group", { count }) : tr("Remove from Group");
    const rowLabel = esc(tr("{action} · this row #{id} and related tickets", {
      action: canRemove ? removeLabel : tr("Add to Group…"), id: t.id,
    }));
    const title = renderTicketHierarchyTitle(t, {
      escapeHtml: esc, digits: boardIdDigits, view: "group", context, renderIcon: rowIcon,
      tasks: renderTicketTaskCount(t, esc),
      metadata,
      controls: context ? '<span aria-hidden="true"></span>' : `<div class="list-checkbox-cell group-ticket-selection">
        <input type="checkbox" tabindex="-1" data-list-ticket-id="${t.id}" aria-label="${esc(tr("Select ticket #{id} {title}", { id: t.id, title: t.title }))}" ${actionIds.has(t.id) ? "checked" : ""}>
        <button type="button" tabindex="-1" class="list-context-trigger" data-list-context-trigger aria-haspopup="menu" aria-expanded="false" aria-label="${esc(tr("Actions for ticket #{id}", { id: t.id }))}">${icon("ellipsis")}</button>
      </div>`,
      parentOutside: t.parentTicketId !== null && !hierarchy().byId.has(t.parentTicketId),
      hiddenChildren: children.filter(child => !matchesFilters(child)).length,
    });
    return `<div data-group-row-id="${t.id}" role="row" class="ticket-table-row group-ticket-row ${context ? "group-ticket-context" : ""} ${actionIds.has(t.id) ? "is-selected" : ""} ${t.isResolved ? "group-ticket-resolved" : ""} ${t.isArchived ? "group-ticket-archived" : ""}">
    ${title}
    <div role="cell" class="group-ticket-priority">${fields?.priority ?? ""}</div>
    <div role="cell" class="group-ticket-meta">${fields ? `<span>${fields.laneName}${excluded ? ` <small class="muted" data-progress-excluded>${esc(tr("Excluded from progress"))}</small>` : ""}</span>${status ? `<span class="ticket-status-icons group-ticket-status">${status}</span>` : ""}` : ""}</div>
    <div role="cell" class="group-row-actions">
    ${canRemove ? `<button class="ghost icon-button group-remove-button group-text-action" data-group-remove="${t.id}" title="${rowLabel}" aria-label="${rowLabel}" ${busy ? "disabled" : ""}>${rowIcon("folder-minus")}</button>`
      : showUngrouped && !context && !t.isArchived ? `<button type="button" tabindex="-1" class="ghost icon-button group-text-action" data-context-add-group data-context-ticket-id="${t.id}" title="${rowLabel}" aria-label="${rowLabel}">${icon("list-plus")}</button>` : ""}
    </div>
  </div>`;
  }
  /** @param {GroupTicket} ticket */
  const matchesFilters = ticket => matchingIds ? matchingIds.has(ticket.id)
    : (showArchived || !ticket.isArchived) && (!openOnly || !ticket.isResolved);
  function ticketFamilies() {
    const comparator = getListTicketComparator(null);
    return tickets
      .filter((t) => t.parentTicketId == null || !hierarchy().byId.has(t.parentTicketId))
      .sort(comparator)
      .flatMap((parent) => {
        const children = (hierarchy().childrenByParent.get(parent.id) ?? []).filter(matchesFilters).sort(comparator);
        const context = !matchesFilters(parent);
        if (context && !children.length) return [];
        return [{ parent, children, context, canRemove: !showUngrouped && !context && !parent.isArchived }];
      });
  }
  /** @param {TicketFamily} family */
  function renderFamily({ parent, children, context, canRemove }) {
    return `<div class="group-ticket-family">${row(parent, canRemove, context)}${children.map(t => `<div class="group-ticket-child">${row(t)}</div>`).join("")}</div>`;
  }
  /** @param {import("./app-group-types.js").GroupTicketRow} item */
  function renderWindowRow(item) {
    const html = row(item.ticket, item.canRemove, item.context);
    return item.child ? `<div class="group-ticket-child">${html}</div>` : html;
  }
  function description() {
    if (!selected) return "";
    if (descriptionEditing)
      return `<form data-group-form="description" class="group-edit-form"><label>${tr("Description")} <span class="muted">Markdown</span><textarea name="description" rows="7" maxlength="100000" ${busy ? "readonly" : ""}>${esc(descriptionDraft)}</textarea></label>${descriptionPreview !== null ? `<div class="markdown group-description-preview">${descriptionPreview}</div>` : ""}<div class="group-actions"><button type="button" data-group-action="preview-description">${tr("Preview")}</button><button type="button" class="ghost" data-group-action="cancel-description">${tr("Cancel")}</button><button type="submit" class="primary-action" aria-keyshortcuts="Control+Enter Meta+Enter" title="${esc(tr("{action} (Ctrl/Cmd+Enter)", { action: tr("Save") }))}" ${busy ? "disabled" : ""}>${tr("Save")}</button></div></form>`;
    if (!selected.descriptionMarkdown)
      return actionIcon("edit-description", "Add description", "pencil", "group-description-add");
    // Parse the already-sanitized HTML in an inert template. A plain summary cannot
    // leave invisible links, tables or images focusable behind a CSS height clip.
    const template = document.createElement("template");
    template.innerHTML = selected.descriptionHtml;
    const text = (template.content.textContent || "")
      .replace(/\s+/g, " ")
      .trim();
    const first =
      template.content
        .querySelector("p, li")
        ?.textContent?.replace(/\s+/g, " ")
        .trim() || text;
    const long =
      text.length > 180 ||
      template.content.children.length > 1 ||
      !!template.content.querySelector(
        "h1,h2,h3,h4,h5,h6,pre,table,img,ul,ol,blockquote",
      );
    const summary =
      first.length > 180 ? `${first.slice(0, 177).trimEnd()}…` : first;
    return `<div class="group-description"><div id="group-description-body" class="${long && !expanded ? "group-description-summary" : "markdown group-description-body"}">${long && !expanded ? esc(summary) : selected.descriptionHtml}</div><div class="group-description-actions">${long ? `<button class="ghost group-text-action" data-group-action="expand-description" aria-controls="group-description-body" aria-expanded="${expanded}">${icon(expanded ? "chevron-left" : "chevron-right")}${expanded ? tr("Show less") : tr("Read more")}</button>` : "<span></span>"}${actionIcon("edit-description", "Edit description", "pencil")}</div></div>`;
  }
  function addForm() {
    const count = chosen.flatMap((id) => related(id, candidates)).length;
    return `<form data-group-form="members" class="group-edit-form"><label for="group-ticket-search">${tr("Find unassigned tickets")}</label><p class="muted">${tr("To move tickets here from another Group, remove them from that Group first.")}</p><div class="group-selection" aria-live="polite">${chosen
      .map((id) => {
        const family = related(id, candidates);
        return `<span class="group-selected-ticket">#${id} ${esc(family[0].title)}${family.length > 1 ? tr(" · {count} tickets", { count: family.length }) : ""}<button type="button" class="ghost icon-button" aria-label="${tr("Deselect #{id}", { id })}" data-group-unpick="${id}">${icon("x")}</button></span>`;
      })
      .join(
        "",
      )}</div><input id="group-ticket-search" role="combobox" aria-autocomplete="list" aria-controls="group-ticket-options" aria-expanded="${!!query.trim()}" autocomplete="off" placeholder="${tr("Title or #123")}" value="${esc(query)}"><div id="group-ticket-options" class="group-ticket-options" role="listbox" aria-label="${tr("Unassigned tickets")}">${optionsHtml()}</div><div class="group-actions"><button type="button" class="ghost" data-group-action="cancel-add">${tr("Cancel")}</button><button type="submit" class="primary-action" ${!count || busy ? "disabled" : ""}>${count === 0 ? tr("Add tickets") : count === 1 ? tr("Add ticket") : tr("Add {count} tickets", { count })}</button></div></form>`;
  }
  /** @param {string} value */
  function sortButtons(value) {
    const [current, direction] = value.split(":");
    const options = [
      { key: "createdAt", label: tr("Created"), subjectIcon: "calendar" },
      { key: "name", label: tr("Name"), subjectIcon: "type" },
    ];
    return `<div class="group-sort-buttons" role="group" aria-label="${tr("Group order")}">${options
      .map(({ key, label, subjectIcon }) => {
        const active = current === key;
        const tooltip = tr("{label}: {direction}. Click for {next} order.", { label, direction: active ? (direction === "asc" ? tr("ascending") : tr("descending")) : tr("not sorted"), next: active && direction === "asc" ? tr("descending") : tr("ascending") });
        return `<button type="button" id="group-sort-groups-${key}" class="list-sort-button icon-button group-sort-button ${active ? "active" : ""}" title="${tooltip}" data-group-sort-key="${key}" aria-pressed="${active}" aria-label="${label}, ${active ? tr("sorted {direction}", { direction: direction === "asc" ? tr("ascending") : tr("descending") }) : tr("not sorted")}">${icon(subjectIcon)}<span class="list-sort-indicator" aria-hidden="true">${icon(active ? (direction === "asc" ? "arrow-up" : "arrow-down") : "arrow-up-down")}</span></button>`;
      })
      .join("")}</div>`;
  }

  function groupCreateForm() {
    if (!creating) {
      return `<button type="button" class="ghost group-add-button action-with-icon" data-group-action="create" aria-label="${tr("Add Group")}" title="${tr("Add Group")}">${icon("plus")}${firstGroup ? `<span>${tr("Add Group")}</span>` : ""}</button>`;
    }
    return [
      '<form data-group-form="create" class="group-edit-form">',
      `<label>${tr("Group name")}<input name="name" value="${esc(createName)}" required maxlength="100" autocomplete="off"></label>`,
      `<div class="group-actions"><button type="button" class="ghost" data-group-action="cancel-create">${tr("Cancel")}</button>`,
      `<button type="submit" class="primary-action" ${busy ? "disabled" : ""}>${tr("Create")}</button></div></form>`,
    ].join("");
  }

  function groupList() {
    const visible = groups.filter((g) => all || g.isActive);
    const ungroupedChoice = ungroupedTicketCount || showUngrouped
      ? `<button type="button" class="ghost group-choice ${showUngrouped ? "selected" : ""}" data-select-group="ungrouped" aria-current="${showUngrouped}"><span class="group-choice-name">${tr("No Group")}</span>${showUngrouped ? "" : `<small>${ungroupedCount}</small>`}</button>`
      : "";
    const choices = visible.map(groupChoice).join("") + ungroupedChoice;
    return [
      `<div class="group-list-panel"><div class="group-list-heading"><h3>${tr("Groups")}</h3></div>`,
      groups.length ? [
        `<div class="group-list-controls"><div class="filter-toggle" aria-label="${tr("Group visibility")}">`,
        `<button data-group-action="active" class="${!all ? "active" : ""}">${tr("Active")}</button>`,
        `<button data-group-action="all" class="${all ? "active" : ""}">${tr("All")}</button></div>`,
        sortButtons(sort),
        "</div>",
      ].join("") : "",
      `<div class="group-choices">${choices || (groups.length ? `<p class="muted">${tr("No active Groups. No Groups have open tickets in the progress scope.")}</p><button class="ghost group-text-action" data-group-action="all">${tr("Show all Groups")}</button>` : "")}</div>`,
      groupCreateForm(),
      "</div>",
    ].join("");
  }

  /** @param {GroupView} group */
  function groupHeading(group) {
    const name = esc(group.name);
    const detailsLabel = esc(tr("Group progress breakdown"));
    const detailsId = `group-progress-breakdown-${group.id}`;
    const nameControl = descriptionEditing ? name
      : `<button type="button" class="ticket-inline-title-button" data-group-action="rename-title" title="${tr("Rename Group")}">${name}</button>`;
    return [
      '<div class="group-detail-heading group-editable-heading">',
      `<div class="group-name-slot" data-group-name-slot><h3 class="group-name" title="${name}">${nameControl}</h3></div>`,
      `<div class="group-progress-summary">
        <span class="muted group-ticket-count">${esc(progressCaption(group))}</span>
        <button type="button" id="group-progress-help-${group.id}" class="ghost icon-button" data-section-help aria-controls="${detailsId}" aria-expanded="false" aria-label="${detailsLabel}" title="${detailsLabel}">${icon("info")}</button>
        <div id="${detailsId}" class="group-progress-breakdown" hidden>
          <strong>${detailsLabel}</strong>
          <dl>
            <dt>${tr("Progress scope")}</dt><dd>${group.progressTicketCount}</dd>
            <dt class="group-progress-subtotal">${tr("Completed")}</dt><dd>${group.progressResolvedTicketCount}</dd>
            <dt class="group-progress-subtotal">${tr("Open")}</dt><dd>${group.progressOpenTicketCount}</dd>
            <dt>${tr("Progress-excluded lanes (unarchived)")}</dt><dd>${group.progressExcludedTicketCount}</dd>
            <dt>${tr("Archived")}</dt><dd>${group.archivedTicketCount}</dd>
            <dt class="group-progress-total">${tr("Total Group tickets")}</dt><dd class="group-progress-total">${group.totalTicketCount}</dd>
          </dl>
          <p class="muted">${tr("Filters do not affect progress. Parent and child tickets each count once. Tasks are excluded.")}</p>
        </div>
      </div>`,
      '</div>',
    ].join("");
  }

  /** @param {string} action @param {string} wording @param {string} glyph */
  function actionIcon(action, wording, glyph, extraClass = "") {
    const label = esc(tr(wording));
    return `<button type="button" class="ghost icon-button${extraClass ? " " + extraClass : ""}" data-group-action="${action}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
  }

  const createTicket = renderCreateTicketButton('data-group-action="new-ticket"');
  const scopeTotal = showArchived ? tickets.length : tickets.filter(ticket => !ticket.isArchived).length;
  const matchedArchives = matchingIds ? tickets.filter(ticket => ticket.isArchived && matchingIds.has(ticket.id)).length : 0;
  const resultsLabel = filterStatus === "ready" && matchingIds && (selected || showUngrouped)
    ? (hasFilters ? [
      tr("{count} matching", { count: matchingIds.size })
        + (matchedArchives ? ` ${tr("({count} archived)", { count: matchedArchives })}` : "")
        + (referenceCount ? ` + ${tr(referenceCount === 1 ? "1 reference parent" : "{count} reference parents", { count: referenceCount })}` : ""),
      tr("{count} searchable", { count: scopeTotal }),
    ].join(" · ") : tr(matchingIds.size === 1 ? "1 ticket" : "{count} tickets", { count: matchingIds.size }))
    : "";
  const resultCount = resultsLabel
    ? `<p class="ticket-result-count group-result-count" role="status" title="${esc(resultsLabel)}${hasFilters ? `&#10;${esc(tr("The search population includes tickets in this scope before filtering. It includes archived tickets when they are shown."))}` : ""}">${esc(resultsLabel)}</p>`
    : "";
  const resultStatus = filterStatus === "ready" ? resultCount : `<p class="ticket-result-count group-result-count" data-group-load-status role="status">${tr(
    filterStatus === "loading" ? "Loading tickets..." : "Could not load tickets",
  )}${matchingIds?.size ? ` · ${tr("Showing previous results")}` : ""}</p>`;
  const scopeLabel = tr(selected ? "Search scope: selected Group" : "Search scope: no Group");
  const scopeTitle = selected ? tr("Search scope: {name}", { name: selected.name }) : scopeLabel;
  const scope = selected || hasFilters
    ? `<span class="ticket-filter-scope muted" title="${esc(scopeTitle)}">${esc(scopeLabel)}</span>`
    : "";
  const addTickets = selected
    ? `<button type="button" class="ghost ticket-toolbar-action" data-group-action="add">${icon("list-plus")}<span>${esc(tr("Add existing tickets"))}</span></button>`
    : "";
  const addSelected = tr("Add {count} selected tickets to Group…", { count: actionIds.size });
  const selectedActions = filterStatus === "ready" && actionIds.size ? `<div class="list-selected-actions">
    <span class="list-selection-count">${tr("{count} selected", { count: actionIds.size })}</span>
    <button type="button" class="list-action-button icon-button" data-context-clear-selection aria-label="${tr("Clear selection")}" title="${tr("Clear selection")}">${icon("x")}</button>
    ${showUngrouped && tickets.every(ticket => !actionIds.has(ticket.id) || !ticket.isArchived) ? `<button type="button" class="list-action-button icon-button" data-context-add-group aria-label="${addSelected}" title="${addSelected}">${icon("list-plus")}</button>` : ""}
  </div><small class="muted">${tr("Row-end +/− applies to that ticket and its family only.")}</small>` : "";
  const toolbar = `<div class="ticket-results-toolbar group-ticket-toolbar">${resultStatus}${selectedActions}${scope}${addTickets}${createTicket}</div>`;
  const header = selected ? [
    groupHeading(selected),
    description(),
    toolbar,
    !selected.isActive
      ? `<p class="muted">${tr("This Group has no open tickets in the progress scope.")}</p>`
      : "",
    adding ? addForm() : "",
  ].join("") : showUngrouped ? [
    `<div class="group-detail-heading"><h3>${tr("No Group")}</h3></div>`,
    toolbar,
  ].join("") : resultStatus;
  const families = includeTickets && (selected || showUngrouped) ? ticketFamilies() : null;
  /** @type {import("./app-group-types.js").GroupTicketWindowModel | null} */ let ticketWindow = null;
  if (includeTickets === "auto" && families && families.reduce((count, family) => count + family.children.length + 1, 0) >= 1000) {
    const rows = families.flatMap(({ parent, children, context, canRemove }) => [
      { ticket: parent, familyId: parent.id, child: false, context, canRemove, searchable: !context, lastInFamily: !children.length },
      ...children.map((ticket, index) => ({
        ticket, familyId: parent.id, child: true, context: false, canRemove: false, searchable: true, lastInFamily: index === children.length - 1,
      })),
    ]);
    ticketWindow = { rows, renderRow: renderWindowRow };
  }
  const allArchived = tickets.length > 0 && !showArchived && tickets.every(ticket => ticket.isArchived);
  function emptyTicketMessage() {
    if (showUngrouped && !tickets.length) return tr("No unassigned tickets.");
    if (!tickets.length) return tr("Add or create tickets to get started.");
    if (allArchived) return tr("All tickets are archived.");
    if (matchingIds) return tr("No matching tickets");
    if (openOnly) return tickets.every(ticket => ticket.isResolved)
      ? tr("All tickets are resolved. Turn off Open only to see them.")
      : tr("All open tickets are archived. Show archived tickets to see them.");
    return tr("No matching tickets");
  }
  const showFilterRecovery = filterStatus === "ready" && tickets.length > 0 && hasFilters;
  const filterRecovery = showFilterRecovery ? `
    ${filterDescription ? `<p>${esc(filterDescription)}</p>` : ""}
    ${renderFilterRecovery({ hasSearchTerm, searchOnly, group: true })}` : "";
  const rows = !includeTickets || ticketWindow ? null : families
    ? families.map(renderFamily).join("") || (filterStatus === "ready" ? `<div class="group-empty muted"><p>${emptyTicketMessage()}</p>${allArchived ? `<button type="button" class="ghost group-text-action" data-group-action="include-archived">${tr("Include archived tickets")}</button>` : ""}${filterRecovery}</div>` : "")
    : `<p class="group-empty muted">${groups.length ? tr("Select All to see your inactive Groups.") : tr("Create a Group to organize tickets.")}</p>`;
  const footer = [
    selected && selected.totalTicketCount === selected.archivedTicketCount
      ? actionIcon("delete", selected.archivedTicketCount ? "Delete Group" : "Delete empty Group", "trash-2", "danger group-delete")
      : "",
    `<p class="group-error" role="alert">${esc(error)}</p>`,
    ticketLoadError ? `<p class="group-error" data-group-load-error role="alert">${esc(ticketLoadError)}</p>` : "",
  ].join("");
  const columns = selected || showUngrouped ? `<div class="list-header group-list-header" role="row">${["ID / Title", "Priority", "Lane / Status"].map(label => `<div role="columnheader">${tr(label)}</div>`).join("")}<div role="columnheader">${tr("Row")}</div></div>` : "";
  const actionOrder = families?.flatMap(({ parent, children, context }) =>
    [...(context ? [] : [parent.id]), ...children.map(child => child.id)]) ?? [];
  return { list: groupList(), header, columns, tickets: rows, footer, ticketWindow, actionOrder };
}
