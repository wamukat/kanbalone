type ListTicket = {
  id: number;
  priority: number;
  parentTicketId?: number | null;
  hasChildren?: boolean;
};

type ListActionTicket = {
  id: number;
  laneId?: number;
  isResolved?: boolean;
  isArchived?: boolean;
};

type ListTag = {
  name: string;
  color?: string | null;
};

type ListSortKey = "id" | "tags" | "priority";

type ListSort = {
  key: ListSortKey;
  direction: "asc" | "desc";
};

type ListBoardTicket = ListTicket & ListActionTicket & {
  title: string;
  laneId: number;
  blockerIds: number[];
  tags: ListTag[];
};

type ListBoardLane = {
  id: number;
  name: string;
};

type ListBoardDetail = {
  tickets: ListBoardTicket[];
  lanes: ListBoardLane[];
  tags: Array<{ id: number; name: string }>;
};

type ListBoardState = {
  activeBoardId: number | null;
  boardDetail: { lanes: ListBoardLane[] } | null;
  boards: Array<{ id: number; name: string }>;
  boardTickets: import("../src/types.js").ListTicketReferenceView[];
  filters: import("./app-preferences.js").BoardFilters;
  selectedListTicketIds: number[];
};

type ListBoardElements = {
  listBoard: HTMLElement;
  uxFields: HTMLElement;
  uxError: HTMLElement;
  uxMessage: HTMLElement;
  uxSubmitButton: HTMLButtonElement;
};

type ListBoardContext = {
  syncWritePending(): void;
  api(path: string, options?: unknown): Promise<unknown>;
  clearBoardSearch(): Promise<void>;
  confirmAndRun(options: unknown): Promise<unknown> | unknown;
  elements: ListBoardElements;
  escapeHtml(value: string): string;
  finishUxDialog(value: null): void;
  openConfirmDialog(options: { title: string; message: string; help?: string[]; fields?: string }): Promise<unknown>;
  openFormDialog(options: unknown): Promise<unknown>;
  openEditor(ticketId: number | null, mode: "view" | "edit", laneId?: number): Promise<unknown>;
  refreshBoardDetail(): Promise<unknown>;
  renderBoardDetail(): void;
  sendJson(path: string, options?: unknown): Promise<unknown>;
  showToast(message: string, tone?: string, action?: {
    label: string;
    run(isCurrent: () => boolean): Promise<boolean>;
  }): void;
  state: ListBoardState;
};

type ListBoardOptions = {
  group(): ReturnType<typeof import("./app-group-board.js").createGroupBoardModule>;
  hasActiveTicketFilters(options?: { ignoreSearch?: boolean }): boolean;
  renderEmptyState(options: {
    iconName: string;
    title: string;
    body: string;
    actions?: string;
  }): string;
  renderTicketStatusIcons(ticket: ListBoardTicket): string;
};

export const LIST_ROW_HEIGHT: number;
export const LIST_OVERSCAN: number;

export function getListTicketComparator<T extends ListTicket & { tags?: ListTag[] }>(sort?: ListSort | null): (left: T, right: T) => number;

export function getListTickets<T extends ListTicket & { tags?: ListTag[] }>(tickets: T[], sort?: ListSort | null): Array<{
  ticket: T;
  indent: number;
}>;

export function renderListActions<T extends ListActionTicket>(
  tickets: T[],
  selectedTicketIds: number[],
  hasMoveTarget?: boolean,
  resultCount?: string,
): string;

type ListAnchor = { id: number; index: number; offset: number; top: boolean; bottom: boolean };

export function createListBoardModule(ctx: ListBoardContext, options: ListBoardOptions): {
  closeContextMenu(): void;
  isWritePending(): boolean;
  getOrderedTicketIds(): number[];
  focusTicket(ticketId: number, options?: { scroll?: boolean }): boolean;
  revealTicket(ticketId: number, scroll?: boolean): HTMLElement | null;
  captureAnchor(): ListAnchor | null;
  restoreAnchor(anchor: ListAnchor): void;
  handleListBoardChange(event: Event): void;
  handleListBoardClick(event: Event): void;
  handleAuxTicketClick(event: Event): void;
  handleListBoardContextMenu(event: MouseEvent): void;
  handleListBoardKeydown(event: KeyboardEvent): void;
  handleListBoardScroll(event: Event): void;
  paintVisibleListRows(): void;
  renderListBoard(detail: ListBoardDetail): void;
  reset(): void;
};
