import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildApp } from "../src/app.js";

for (const method of ["PATCH", "PUT"] as const) {
  test(`${method} membership changes preserve unrelated members, stale retries and stored results`, async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kanbalone-membership-method-"));
    const options = { dbFile: path.join(directory, "db.sqlite"), remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] };
    let app = buildApp(options);
    try {
      const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Partial", laneNames: ["Todo"] } })).json();
      const group = (await app.inject({ method: "POST", url: `/api/boards/${board.board.id}/groups`, payload: { name: "Selected" } })).json();
      const create = async (title: string, extra = {}) => (await app.inject({ method: "POST", url: `/api/boards/${board.board.id}/tickets`, payload: { title, laneId: board.lanes[0].id, ...extra } })).json();
      const parent = await create("Parent");
      const child = await create("Archived child", { parentTicketId: parent.id, isArchived: true });
      const unrelated = await create("Unrelated", { groupId: group.id });
      const unrelatedBefore = (await app.inject(`/api/tickets/${unrelated.id}`)).body;
      const url = `/api/boards/${board.board.id}/group-memberships`;
      const change = { ticketIds: [child.id], groupId: group.id };
      const preview = (await app.inject({ method: "POST", url: `${url}/preview`, payload: change })).json();
      const payload = { ...change, expectedToken: preview.expectedToken, updater: "Membership client" };
      const applied = await app.inject({ method, url, payload });
      assert.equal(applied.statusCode, 200, applied.body);
      for (const id of [parent.id, child.id]) assert.equal((await app.inject(`/api/tickets/${id}`)).json().groupId, group.id);
      assert.equal((await app.inject(`/api/tickets/${unrelated.id}`)).body, unrelatedBefore);
      const activityUrl = `/api/tickets/${child.id}/activity`;
      const history = (await app.inject(activityUrl)).body;
      assert.match(history, /Membership client/);
      const stale = await app.inject({ method, url, payload });
      assert.equal(stale.statusCode, 409, stale.body);
      assert.equal((await app.inject(activityUrl)).body, history);
      const fresh = (await app.inject({ method: "POST", url: `${url}/preview`, payload: change })).json();
      const repeated = await app.inject({ method, url, payload: { ...change, expectedToken: fresh.expectedToken } });
      assert.equal(repeated.statusCode, 200, repeated.body);
      assert.deepEqual(repeated.json().changedTickets, []);
      assert.equal((await app.inject(activityUrl)).body, history);
      await app.close(); app = buildApp(options);
      for (const id of [parent.id, child.id, unrelated.id]) assert.equal((await app.inject(`/api/tickets/${id}`)).json().groupId, group.id);
      const removal = { ticketIds: [parent.id], groupId: null };
      const removePreview = (await app.inject({ method: "POST", url: `${url}/preview`, payload: removal })).json();
      assert.equal((await app.inject({ method, url, payload: { ...removal, expectedToken: removePreview.expectedToken } })).statusCode, 200);
      for (const id of [parent.id, child.id]) assert.equal((await app.inject(`/api/tickets/${id}`)).json().groupId, null);
      assert.equal((await app.inject(`/api/tickets/${unrelated.id}`)).body, unrelatedBefore);
    } finally {
      await app.close(); fs.rmSync(directory, { recursive: true, force: true });
    }
  });
}
