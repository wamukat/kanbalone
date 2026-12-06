export interface FlowTicket {
  id: number;
  laneId: number | null;
  position: number;
  parentTicketId?: number | null;
  isArchived?: boolean;
  isResolved?: boolean;
  hasChildren?: boolean;
  blockerIds?: number[];
  taskCount?: number;
  doneTaskCount?: number;
}

export interface FlowLane {
  id: number;
  position: number;
  isProgressExcludedLane?: boolean;
}

export interface FlowEdge {
  from: number;
  to: number;
  kind: "blocker" | "child";
}

export function createFlow<T extends FlowTicket>(tickets: T[], lanes: FlowLane[]): {
  byId: Map<number, T>;
  children: Map<number, number[]>;
  isParent(id: number): boolean;
  taskWait(id: number): boolean;
  blockers: Map<number, number[]>;
  excluded(id: number): boolean;
  columns: Map<number, number>;
  done: Set<number>;
  cyclic: Set<number>;
  plan: number[];
  waits(id: number): number[];
  inspect(unfinishedOnly: boolean): {
    visible: T[];
    edges: FlowEdge[];
  };
};
