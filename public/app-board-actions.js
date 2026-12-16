// @ts-check
import { t as tr } from "./app-i18n.js";
import { icon } from "./icons.js";

// Translate when rendering so that changing language updates every entry point.
export const createTicketIcon = "file-plus-2";
export const createTicketLabel = () => tr("Create ticket");

/** @param {string} attributes */
export function renderCreateTicketButton(attributes, empty = false) {
  const style = empty ? "empty-state-action action-with-icon" : "ghost ticket-toolbar-action ticket-create-action";
  return `<button type="button" class="${style}" ${attributes} aria-keyshortcuts="n">${icon(createTicketIcon)}<span>${createTicketLabel()}</span></button>`;
}

/**
 * A search-only recovery must not discard other saved filters.
 * @param {{hasSearchTerm: boolean, searchOnly: boolean, group?: boolean}} options
 */
export function renderFilterRecovery({ hasSearchTerm, searchOnly, group = false }) {
  const clear = group ? 'data-group-action="clear-search"' : "data-empty-clear-search";
  const reset = group ? 'data-group-action="reset-filters"' : "data-empty-reset-filters";
  const actions = [];
  if (hasSearchTerm) {
    const label = searchOnly ? tr("Clear search") : tr("Clear search term only");
    actions.push(`<button type="button" class="${searchOnly ? "" : "ghost "}action-with-icon" ${clear}>${icon("x")}<span>${label}</span></button>`);
  }
  if (!searchOnly) {
    actions.push(`<button type="button" class="action-with-icon" ${reset}>${icon("rotate-ccw")}<span>${tr("Clear search and filters")}</span></button>`);
  }
  return `<div class="empty-state-actions">${actions.join("")}</div>`;
}
