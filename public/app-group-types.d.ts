import type { GroupTicketView, GroupView } from "../src/types.js";
import type { BoardFilters } from "./app-preferences.js";

export type { GroupView };
export type GroupSummary = Omit<GroupView, "descriptionMarkdown" | "descriptionHtml">;
export type GroupSelection = number | "ungrouped" | null;
export type GroupTicket = GroupTicketView;
export type GroupTicketRow = {
  ticket: GroupTicket;
  familyId: number;
  child: boolean;
  context: boolean;
  searchable?: boolean;
  canRemove: boolean;
  lastInFamily: boolean;
};
export type GroupTicketFocus = { id: number; index: number; order: readonly number[]; remove: boolean; selector?: string };
export type GroupTicketAnchor = { id: number; index: number; offset: number; bottom: boolean };
export type GroupTicketWindowModel = {
  rows: GroupTicketRow[];
  renderRow(row: GroupTicketRow): string;
};
export type GroupTarget = Pick<GroupView, "id" | "revision">;
export type GroupPreview = {
  expectedToken: string;
  requiresResolution: boolean;
  tickets: Array<{ id: number; title: string; isArchived: boolean; groupId: number | null }>;
  candidates: Array<{
    group: { id: number; name: string };
    changedTicketIds: number[];
  }>;
};
export type FormDialogOptions = {
  title: string;
  message: string;
  fields: string;
  submitLabel: string;
};
export type GroupContext = {
  state: {
    activeBoardId: number | null;
    viewMode: string;
    filters: BoardFilters;
    boardDetail: { lanes: Array<{ id: number; name: string; isProgressExcludedLane?: boolean }>; tags?: Array<{ id: number; name: string }> } | null;
  };
  elements: { groupBoard: HTMLElement };
  escapeHtml(value: string): string;
  api(url: string, options?: RequestInit): Promise<unknown>;
  buildTicketListUrl(groupSelection?: GroupSelection): string;
  captureBoardNavigation(): () => boolean;
  hasActiveTicketFilters(options?: { ignoreSearch?: boolean }): boolean;
  clearBoardSearch(): Promise<void>;
  sendJson(
    url: string,
    options: { method: string; body: unknown },
  ): Promise<unknown>;
  openEditor(
    id: number | null,
    mode: string,
    laneId?: number | null,
    group?: { id: number; name: string },
  ): Promise<void>;
  beforeGroupRender?(): void;
  closeTicketContextMenu?(): void;
  afterGroupRender?(): void;
  syncExternalUpdateScope?(): void;
  syncBoardUrl(): void;
  clearUnavailableGroupUrl(selection: Exclude<GroupSelection, null>): void;
  showToast(message: string, tone?: "error"): void;
  refreshBoardDetail(options?: { awaitGroupLoad?: boolean }): Promise<boolean | undefined>;
  deferBoardUpdatesDuringCreationRefresh(boardId: number): (() => void) | undefined;
  openFormDialog(options: FormDialogOptions): Promise<boolean>;
  confirmAndRun(options: {
    title: string;
    message: string;
    details?: string[];
    warning: string;
    submitLabel: string;
    run(): Promise<void>;
  }): Promise<unknown>;
};
export type GroupConflictContext = {
  elements: {
    uxSubmitButton: HTMLButtonElement;
    uxForm: HTMLFormElement;
    uxFields: HTMLElement;
  };
  escapeHtml(value: string): string;
  openFormDialog(options: FormDialogOptions): Promise<boolean>;
};

export type GroupSearchState = {
  candidates: GroupTicket[];
  chosen: number[];
  query: string;
  activeOption: number;
};
export type GroupViewState = GroupSearchState & {
  groups: GroupSummary[];
  selectedId: GroupSelection;
  selected: GroupView | null;
  ungroupedTicketCount: number;
  tickets: GroupTicket[];
  all: boolean;
  sort: string;
  showArchived: boolean;
  openOnly?: boolean;
  matchingIds?: ReadonlySet<number>;
  actionSelection?: readonly number[];
  boardIdDigits?: number;
  referenceCount?: number;
  hasFilters?: boolean;
  filterStatus?: "ready" | "loading" | "error";
  ticketLoadError?: string;
  filterDescription?: string;
  hasSearchTerm?: boolean;
  searchOnly?: boolean;
  creating: boolean;
  createName: string;
  descriptionEditing: boolean;
  descriptionDraft: string;
  descriptionPreview: string | null;
  expanded: boolean;
  adding: boolean;
  busy: boolean;
  error: string;
};
export type GroupViewOptions = {
  escapeHtml(value: string): string;
  rowIcon?: (name: string) => string;
  lanes: Array<{ id: number; name: string; isProgressExcludedLane?: boolean }>;
};
