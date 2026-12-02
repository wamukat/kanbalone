import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildApp } from "../src/app.js";

test("board, lane and tag edits persist; invalid board and lane orders do not partially apply", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kanbalone-contract-"));
  const options = { dbFile: path.join(directory, "test.sqlite"), remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] };
  let app = buildApp(options);
  try {
    const first = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "First", laneNames: ["todo"] } })).json();
    const second = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Second", laneNames: ["todo"] } })).json();
    const boardId = first.board.id;
    const renamed = await app.inject({ method: "PATCH", url: `/api/boards/${boardId}`, payload: { name: "Renamed" } });
    assert.equal(renamed.statusCode, 200);
    const lane = await app.inject({ method: "POST", url: `/api/boards/${boardId}/lanes`, payload: { name: "Review" } });
    assert.equal(lane.statusCode, 201);
    const laneIds = [lane.json().id, first.lanes[0].id];
    assert.equal((await app.inject({ method: "POST", url: `/api/boards/${boardId}/lanes/reorder`, payload: { laneIds } })).statusCode, 200);
    const readLanes = async () => (await app.inject({ method: "GET", url: `/api/boards/${boardId}/lanes` })).json();
    const savedLanes = await readLanes();
    assert.deepEqual(savedLanes.lanes.map((item: { id: number }) => item.id), laneIds);
    assert.equal((await app.inject({ method: "POST", url: `/api/boards/${boardId}/lanes/reorder`, payload: { laneIds: [second.lanes[0].id, first.lanes[0].id] } })).statusCode, 400);
    assert.deepEqual(await readLanes(), savedLanes);

    const tag = (await app.inject({ method: "POST", url: `/api/boards/${boardId}/tags`, payload: { name: "Before" } })).json();
    assert.equal((await app.inject({ method: "PATCH", url: `/api/tags/${tag.id}`, payload: { name: "After", color: "#123456" } })).statusCode, 200);
    const boardIds = [second.board.id, boardId];
    const reorder = (ids: number[]) => app.inject({ method: "POST", url: "/api/boards/reorder", payload: { boardIds: ids } });
    assert.equal((await reorder(boardIds)).statusCode, 200);
    const readBoards = async () => (await app.inject({ method: "GET", url: "/api/boards" })).json();
    const savedBoards = await readBoards();
    assert.deepEqual(savedBoards.boards.map((item: { id: number }) => item.id), boardIds);
    for (const invalid of [[boardId], [boardId, boardId], [boardId, 999999]]) {
      assert.equal((await reorder(invalid)).statusCode, 400);
      assert.deepEqual(await readBoards(), savedBoards);
    }
    assert.equal((await reorder(boardIds)).statusCode, 200);
    assert.deepEqual(await readBoards(), savedBoards);
    await app.close();
    app = buildApp(options);
    assert.deepEqual(await readBoards(), savedBoards);
    assert.deepEqual(await readLanes(), savedLanes);
    const shell = (await app.inject({ method: "GET", url: `/api/boards/${boardId}` })).json();
    assert.equal(shell.board.name, "Renamed");
    assert.equal(shell.tags[0].name, "After");
    assert.equal(shell.tags[0].color, "#123456");
    assert.equal((await app.inject({ method: "PATCH", url: "/api/boards/999999", payload: { name: "Missing" } })).statusCode, 404);
    assert.equal((await app.inject({ method: "PATCH", url: "/api/tags/999999", payload: { name: "Missing" } })).statusCode, 404);
  } finally {
    await app.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
