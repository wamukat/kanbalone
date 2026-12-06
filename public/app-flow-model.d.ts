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

export function createFlow<T extends FlowTicket>(tickets: T[], lanes: FlowLane[], rootId?: number | null): {
  byId: Map<number, T>;
  children: Map<number, number[]>;
  isParent(id: number): boolean;
  taskWait(id: number): boolean;
  blockers: Map<number, number[]>;
  excluded(id: number): boolean;
  allowed: Set<number>;
  columns: Map<number, number>;
  work: number[];
  inspect(trial: number[], unfinishedOnly: boolean): {
    done: Set<number>;
    cyclic: Set<number>;
    plan: number[];
    run: number | undefined;
    visible: T[];
    edges: FlowEdge[];
    waits(id: number): number[];
  };
};
