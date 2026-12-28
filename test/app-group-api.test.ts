import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.js";
import { createDbFile } from "./app-test-helpers.js";
import type { FastifyInstance } from "fastify";

async function setup() {
  const app = buildApp({dbFile: createDbFile()});
  const board = (await app.inject({method: "POST", url: "/api/boards", payload: {name: "Groups", laneNames: ["Todo", "Done"]}})).json();
  return {app, boardId: board.board.id as number, todo: board.lanes[0].id as number, done: board.lanes[1].id as number};
}
async function group(app: FastifyInstance, boardId: number, name: string) {
  const r = await app.inject({method: "POST", url: `/api/boards/${boardId}/groups`, payload: {name}});
  assert.equal(r.statusCode, 201, r.body);
  return r.json();
}
async function ticket(app: FastifyInstance, boardId: number, laneId: number, title: string, extra = {}) {
  const r = await app.inject({method: "POST", url: `/api/boards/${boardId}/tickets`, payload: {laneId, title, ...extra}});
  assert.equal(r.statusCode, 201, r.body);
  return r.json();
}
async function assign(app: FastifyInstance, boardId: number, ticketIds: number[], groupId: number|null) {
  const body = {ticketIds, groupId};
  const preview = await app.inject({method: "POST", url: `/api/boards/${boardId}/group-memberships/preview`, payload: body});
  assert.equal(preview.statusCode, 200, preview.body);
  const result = await app.inject({method: "PUT", url: `/api/boards/${boardId}/group-memberships`, payload: {...body, expectedToken: preview.json().expectedToken}});
  assert.equal(result.statusCode, 200, result.body);
  return result.json();
}

test("groupId remains a creation input and rejected update fields cannot silently succeed", async t => {
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  t.after(() => app.close());
  const board = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Contract", laneNames: ["Todo"] } })).json();
  const boardId = board.board.id;
  const membership = await group(app, boardId, "Group");
  const created = await ticket(app, boardId, board.lanes[0].id, "Before", { groupId: membership.id });
  assert.equal(created.groupId, membership.id);
  const url = `/api/tickets/${created.id}`;
  const edited = await app.inject({ method: "PATCH", url, payload: { title: "After" } });
  assert.equal(edited.statusCode, 200);
  assert.equal(edited.json().groupId, membership.id);
  const before = (await app.inject(url)).body;
  const activity = (await app.inject(`${url}/activity`)).body;
  for (const groupId of [null, membership.id, "invalid", 0, {}]) {
    for (const [method, target] of [["PATCH", url], ["POST", `${url}/change-preview`]] as const) {
      const response = await app.inject({ method, url: target, payload: { title: "Must not save", groupId } });
      assert.equal(response.statusCode, 400);
      assert.equal(response.json().code, "GROUP_MEMBERSHIP_API_REQUIRED");
      assert.equal(response.json().error, method === "PATCH"
        ? "use group-memberships to change group membership"
        : "Use group-memberships to change Group membership");
      assert.equal((await app.inject(url)).body, before);
      assert.equal((await app.inject(`${url}/activity`)).body, activity);
    }
  }
  await assign(app, boardId, [created.id], null);
  assert.equal((await app.inject(url)).json().groupId, null);
});

test("Group HTTP CRUD, sanitized Markdown, sorting, duplicate names and empty deletion", async t => {
  const {app, boardId} = await setup();t.after(()=>app.close());
  const a = await group(app,boardId,"Zebra"), b = await group(app,boardId,"Alpha");
  const duplicate = await app.inject({method:"POST",url:`/api/boards/${boardId}/groups`,payload:{name:" Alpha "}});
  assert.equal(duplicate.statusCode,409,duplicate.body);
  const sorted = (await app.inject(`/api/boards/${boardId}/groups?sort=name&order=asc`)).json();
  assert.deepEqual(sorted.groups.map((g: {id:number})=>g.id),[b.id,a.id]);
  assert.equal(sorted.groups[0].isActive,true);
  const updated=await app.inject({method:"PATCH",url:`/api/groups/${a.id}`,payload:{expectedRevision:a.revision,descriptionMarkdown:"**purpose** <script>alert(1)</script>"}});
  assert.equal(updated.statusCode,200,updated.body);assert.match(updated.json().descriptionHtml,/<strong>purpose<\/strong>/);assert.doesNotMatch(updated.json().descriptionHtml,/<script>/);
  const stale=await app.inject({method:"PATCH",url:`/api/groups/${a.id}`,payload:{expectedRevision:a.revision,name:"New"}});
  assert.equal(stale.statusCode,409,stale.body);
  const missing=await app.inject({method:"DELETE",url:`/api/groups/${a.id}`});assert.equal(missing.statusCode,428);
  const removed=await app.inject({method:"DELETE",url:`/api/groups/${a.id}`,headers:{"if-match":updated.headers.etag}});assert.equal(removed.statusCode,204,removed.body);
  const c=await group(app,boardId,"Next");assert.ok(c.id>a.id);
  const markdown=await app.inject({method:"POST",url:"/api/markdown/preview",payload:{bodyMarkdown:"[bad](javascript:alert(1)) **safe**"}});assert.equal(markdown.statusCode,200);assert.doesNotMatch(markdown.json().bodyHtml,/href="javascript:/);
});

test("reviewed family moves reject a renamed destination and concurrent reassignment atomically", async t => {
  const { app, boardId, todo } = await setup();
  t.after(() => app.close());
  const source = await group(app, boardId, "Source");
  const target = await group(app, boardId, "Target");
  const parent = await ticket(app, boardId, todo, "Parent", { groupId: source.id });
  const child = await ticket(app, boardId, todo, "Child", { parentTicketId: parent.id });
  const sibling = await ticket(app, boardId, todo, "Sibling", { parentTicketId: parent.id });
  const other = await ticket(app, boardId, todo, "Independent", { groupId: source.id });
  const url = `/api/boards/${boardId}/group-memberships`;
  const payload = { ticketIds: [child.id, parent.id, other.id], groupId: target.id };
  const preview = async () => (await app.inject({ method: "POST", url: url + "/preview", payload })).json();
  const commit = (expectedToken: string) => app.inject({ method: "PATCH", url, payload: { ...payload, expectedToken } });
  const first = await preview();
  assert.deepEqual(first.changedTicketIds, [parent.id, child.id, sibling.id, other.id]);
  assert.equal(first.targetGroupRevision, target.revision);
  assert.equal((await app.inject({ method: "PATCH", url: `/api/groups/${target.id}`,
    payload: { expectedRevision: target.revision, name: "Renamed" } })).statusCode, 200);
  assert.equal((await commit(first.expectedToken)).json().code, "STALE_GROUP_CONTEXT");
  const next = await preview();
  await assign(app, boardId, [other.id], null);
  assert.equal((await commit(next.expectedToken)).statusCode, 409);
  for (const id of first.changedTicketIds) {
    assert.equal((await app.inject(`/api/tickets/${id}`)).json().groupId, id === other.id ? null : source.id);
  }
});

test("Group membership changes leave archived children in their original Group", async t => {
  const {app,boardId,todo,done}=await setup();t.after(()=>app.close());
  await app.inject({method:"PATCH",url:`/api/lanes/${done}`,headers:{"if-match":(await app.inject(`/api/boards/${boardId}/completion-lanes`)).headers.etag!},payload:{isCompletionLane:true}});
  const a=await group(app,boardId,"Work"), other=await group(app,boardId,"Other");
  const p=await ticket(app,boardId,todo,"Parent",{groupId:a.id});
  const c=await ticket(app,boardId,todo,"Archived child",{parentTicketId:p.id,isArchived:true});
  assert.equal((await app.inject({method:"PATCH",url:`/api/boards/${boardId}/group-memberships`,payload:{ticketIds:[c.id],groupId:other.id}})).statusCode,409);
  const detail=(await app.inject(`/api/tickets/${p.id}`)).json();assert.equal(detail.group.id,a.id);assert.equal(detail.groupId,a.id);assert.equal(detail.children[0].groupId,a.id);assert.equal(typeof detail.editToken,"string");
  const visible=(await app.inject(`/api/boards/${boardId}/tickets?groupId=${a.id}`)).json();assert.equal(visible.tickets.length,1);assert.equal(visible.tickets[0].group.name,"Work");
  const all=(await app.inject(`/api/boards/${boardId}/tickets?groupId=${a.id}&archived=all`)).json();assert.equal(all.tickets.length,2);
  assert.equal((await app.inject(`/api/boards/${boardId}/tickets?groupId=${a.id}&ungrouped=true`)).statusCode,400);
  const direct=await app.inject({method:"PATCH",url:`/api/tickets/${p.id}`,payload:{groupId:other.id}});assert.equal(direct.statusCode,400);
  const move=await app.inject({method:"POST",url:`/api/boards/${boardId}/group-memberships/preview`,payload:{ticketIds:[p.id],groupId:other.id}});
  assert.equal(move.statusCode,200);
  assert.deepEqual(move.json().changedTicketIds,[p.id]);
  await app.inject({method:"PATCH",url:`/api/tickets/${p.id}`,payload:{laneId:done}});
  const inactive=(await app.inject(`/api/groups/${a.id}`)).json();assert.equal(inactive.isActive,false);
  const active=(await app.inject(`/api/boards/${boardId}/groups`)).json();assert.ok(!active.groups.some((g:{id:number})=>g.id===a.id));
  assert.equal((await app.inject({method:"DELETE",url:`/api/groups/${a.id}`,headers:{"if-match":`"${inactive.revision}"`}})).statusCode,409);
  await assign(app,boardId,[p.id],null);
  assert.equal((await app.inject(`/api/groups/${a.id}`)).json().isActive,false);
  assert.equal((await app.inject({method:"DELETE",url:`/api/groups/${a.id}`,headers:{"if-match":`"${inactive.revision}"`}})).statusCode,204);
  const archived=(await app.inject(`/api/tickets/${c.id}`)).json();
  assert.equal(archived.groupId,null);
  assert.deepEqual(archived.archiveOrigin.group,{id:a.id,name:a.name});
});

test("atomic child editing conflicts preserve error details and cancel does not partially save", async t => {
  const {app,boardId,todo}=await setup();t.after(()=>app.close());
  const a=await group(app,boardId,"A"),b=await group(app,boardId,"B"),c=await group(app,boardId,"C");
  const p=await ticket(app,boardId,todo,"Parent",{groupId:a.id});
  const child=await ticket(app,boardId,todo,"Child",{groupId:b.id});
  const third=await ticket(app,boardId,todo,"Third",{groupId:c.id});
  const original=(await app.inject(`/api/tickets/${p.id}`)).json();
  const body={title:"Edited",childTicketIds:[child.id,third.id],expectedEditToken:original.editToken,expectedSelectedParents:[{ticketId:child.id,parentTicketId:null},{ticketId:third.id,parentTicketId:null}]};
  const preview=await app.inject({method:"POST",url:`/api/tickets/${p.id}/change-preview`,payload:body});assert.equal(preview.statusCode,200,preview.body);assert.equal(preview.json().requiresResolution,true);assert.equal(preview.json().candidates.length,3);
  const blocked=await app.inject({method:"PATCH",url:`/api/tickets/${p.id}`,payload:body});assert.equal(blocked.statusCode,409,blocked.body);assert.equal(blocked.json().code,"GROUP_CONFLICT");assert.ok(blocked.json().details);
  assert.equal((await app.inject(`/api/tickets/${p.id}`)).json().title,"Parent");
  assert.equal((await app.inject(`/api/tickets/${child.id}`)).json().parentTicketId,null);
  const commit=await app.inject({method:"PATCH",url:`/api/tickets/${p.id}`,payload:{...body,expectedToken:preview.json().expectedToken,groupResolution:{groupId:b.id}}});assert.equal(commit.statusCode,200,commit.body);assert.equal(commit.json().groupId,b.id);
  for(const id of [child.id,third.id]){const value=(await app.inject(`/api/tickets/${id}`)).json();assert.equal(value.groupId,b.id);assert.equal(value.parentTicketId,p.id);}
});

test("stale membership review and stale editor both reject without changing data", async t=>{
  const {app,boardId,todo}=await setup();t.after(()=>app.close());
  const a=await group(app,boardId,"A");const p=await ticket(app,boardId,todo,"Parent");
  const original=(await app.inject(`/api/tickets/${p.id}`)).json();
  const change={ticketIds:[p.id],groupId:a.id};
  const preview=(await app.inject({method:"POST",url:`/api/boards/${boardId}/group-memberships/preview`,payload:change})).json();
  const c=await ticket(app,boardId,todo,"New child",{parentTicketId:p.id});
  const membership=await app.inject({method:"PUT",url:`/api/boards/${boardId}/group-memberships`,payload:{...change,expectedToken:preview.expectedToken}});assert.equal(membership.statusCode,409,membership.body);
  const edit=await app.inject({method:"POST",url:`/api/tickets/${p.id}/change-preview`,payload:{childTicketIds:[],expectedEditToken:original.editToken,expectedSelectedParents:[]}});assert.equal(edit.statusCode,409,edit.body);
  assert.equal((await app.inject(`/api/tickets/${c.id}`)).json().parentTicketId,p.id);
  assert.equal((await app.inject(`/api/tickets/${p.id}`)).json().groupId,null);
});

test("Group ticket creation preview handles parent conflict and JSON round trip preserves memberships",async t=>{
  const {app,boardId,todo}=await setup();t.after(()=>app.close());
  const a=await group(app,boardId,"A"),b=await group(app,boardId,"B");
  const p=await ticket(app,boardId,todo,"Parent",{groupId:a.id});
  const body={laneId:todo,title:"New child",parentTicketId:p.id,groupId:b.id};
  const preview=await app.inject({method:"POST",url:`/api/boards/${boardId}/tickets/preview`,payload:body});assert.equal(preview.statusCode,200,preview.body);assert.equal(preview.json().requiresResolution,true);
  const created=await app.inject({method:"POST",url:`/api/boards/${boardId}/tickets`,payload:{...body,expectedToken:preview.json().expectedToken,groupResolution:{groupId:b.id}}});assert.equal(created.statusCode,201,created.body);assert.equal(created.json().groupId,b.id);
  assert.equal((await app.inject(`/api/tickets/${p.id}`)).json().groupId,b.id);
  const exported=(await app.inject(`/api/boards/${boardId}/export`)).json();assert.equal(exported.formatVersion,2);assert.equal(exported.groups.length,2);assert.ok(!("group" in exported.tickets[0]));
  const imported=await app.inject({method:"POST",url:"/api/boards/import",payload:exported});assert.equal(imported.statusCode,201,imported.body);
  const importedBoard=imported.json().board.id;
  const read=(await app.inject(`/api/boards/${importedBoard}/tickets?archived=all`)).json();assert.equal(read.tickets.length,2);assert.ok(read.tickets.every((v:{group:{name:string}})=>v.group.name==="B"));
  const invalid={...exported};delete invalid.formatVersion;
  assert.equal((await app.inject({method:"POST",url:"/api/boards/import",payload:invalid})).statusCode,400);
});
