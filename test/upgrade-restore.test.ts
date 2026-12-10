import test from "node:test";
import assert from "node:assert/strict";
const script = "../scripts/verify-upgrade-restore.mjs";
const { compareUpgrade } = await import(script);

function fixture() {
  return {
    integrity: [{ integrity_check: "ok" }],
    foreignKeys: [],
    ticketSequence: 7,
    tables: {
      boards: [{ id: 1, name: "Board" }],
      lanes: [{ id: 1, board_id: 1, name: "Todo", is_completion_lane: 0 }],
      tickets: [
        {
          id: 1,
          board_id: 1,
          lane_id: 1,
          position: 0,
          is_archived: 0,
          is_resolved: 0,
          group_id: 1,
          body_markdown: "Keep",
        },
      ],
      groups: [{ id: 1, name: "Keep Group" }],
      comments: [{ id: 1, ticket_id: 1, body_markdown: "Keep comment", updater: null }],
      activity_logs: [],
    },
  };
}

function migratedFixture(before = fixture()) {
  const snapshot = structuredClone(before);
  return {
    ...snapshot,
    tables: {
      ...snapshot.tables,
      lanes: snapshot.tables.lanes.map((lane) => ({ ...lane, is_progress_excluded_lane: 0 })),
      tickets: snapshot.tables.tickets.map((ticket) => ({ ...ticket, archive_origin: null as string | null })),
    },
  };
}

test("upgrade reconciliation accepts data with the documented new defaults", () => {
  const before = fixture();
  compareUpgrade(before, migratedFixture(before), false);
});

test("upgrade reconciliation checks the archive origin against existing relation and Group data", () => {
  const base = fixture();
  const parent = base.tables.tickets[0];
  const before = {
    ...base,
    tables: {
      ...base.tables,
      tickets: [
        parent,
        { ...parent, id: 2, parent_ticket_id: 1, is_archived: 1 },
        { ...parent, id: 3, position: 1 },
      ],
      ticket_blockers: [
        { ticket_id: 2, blocker_ticket_id: 1 },
        { ticket_id: 3, blocker_ticket_id: 2 },
      ],
      ticket_related_links: [
        { ticket_id: 1, related_ticket_id: 2 },
        { ticket_id: 2, related_ticket_id: 3 },
      ],
    },
  };
  const after = migratedFixture(before);
  const origin = {
    lane: { id: 1, name: "Todo" },
    group: { id: 1, name: "Keep Group" },
    parentTicketId: 1,
    childTicketIds: [],
    blockerIds: [1],
    blockedTicketIds: [3],
    relatedIds: [1, 3],
  };
  after.tables.tickets[1].archive_origin = JSON.stringify(origin);
  compareUpgrade(before, after, false);

  after.tables.tickets[1].archive_origin = JSON.stringify({ ...origin, group: null, relatedIds: [3] });
  assert.throws(() => compareUpgrade(before, after, false), /Archive origin \(2\)/);
});

for (const [name, corrupt] of [
  [
    "lost ticket",
    (s: any) => {
      s.tables.tickets = [];
    },
  ],
  [
    "changed comment",
    (s: any) => {
      s.tables.comments[0].body_markdown = "Lost";
    },
  ],
  [
    "guessed historical updater",
    (s: any) => {
      s.tables.comments[0].updater = "API";
    },
  ],
  [
    "lost Group membership",
    (s: any) => {
      s.tables.tickets[0].group_id = null;
    },
  ],
  [
    "changed completion",
    (s: any) => {
      s.tables.tickets[0].is_resolved = 1;
    },
  ],
  [
    "unexpected lane",
    (s: any) => {
      s.tables.lanes.push({ id: 2 });
    },
  ],
  [
    "broken integrity",
    (s: any) => {
      s.integrity = [{ integrity_check: "corrupt" }];
    },
  ],
  [
    "foreign key violation",
    (s: any) => {
      s.foreignKeys = [{ table: "tickets" }];
    },
  ],
  [
    "unexpected progress exclusion",
    (s: any) => {
      s.tables.lanes[0].is_progress_excluded_lane = 1;
    },
  ],
  [
    "a reset ticket ID high-water mark",
    (s: any) => {
      s.ticketSequence = s.tables.tickets[0].id;
    },
  ],
] as const) {
  test(`upgrade reconciliation rejects ${name}`, () => {
    const before = fixture(),
      after = migratedFixture(before);
    corrupt(after);
    assert.throws(() => compareUpgrade(before, after, false));
  });
}
