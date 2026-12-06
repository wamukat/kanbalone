import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import diagnostics from "node:diagnostics_channel";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { FastifyInstance, FastifySchema } from "fastify";
import { buildApp } from "../src/app.js";
import type { BoardDetailView, BoardExport } from "../src/types.js";

test("OpenAPI closes registered JSON request objects without closing shared response bases", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kanbalone-request-schema-"));
  const require = createRequire(import.meta.url);
  const cliPackage = require.resolve("@redocly/cli/package.json");
  const cli = path.join(path.dirname(cliPackage), JSON.parse(fs.readFileSync(cliPackage, "utf8")).bin.redocly);
  const output = path.join(directory, "openapi.json");
  const registrations: Array<{ method: string; path: string; url: string; schema: FastifySchema }> = [];
  const onInitialize = (event: unknown) => {
    const { fastify } = event as { fastify: FastifyInstance };
    fastify.addHook("onRoute", route => {
      const { schema } = route;
      if (!route.url.startsWith("/api/") || !schema) return;
      for (const method of [route.method].flat()) if (method !== "HEAD") {
        registrations.push({ method, path: route.url.replace(/:([^/]+)/g, "{$1}"), url: route.url, schema });
      }
    });
  };
  const channel = diagnostics.channel("fastify.initialization");
  channel.subscribe(onInitialize);
  const app = buildApp({ dbFile: ":memory:", openApiFile: output, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  channel.unsubscribe(onInitialize);
  try {
    await app.ready();
    execFileSync(process.execPath, [cli, "bundle", "docs/openapi.yaml", "--output", output], { stdio: "pipe" });
    const bundled = JSON.parse(fs.readFileSync(output, "utf8"));
    const meta = (await app.inject("/api/meta")).json();
    const index = await app.inject(meta.api.docs);
    assert.equal(index.statusCode, 200);
    assert.equal(index.json().links.openapi, meta.api.openapi);
    assert.equal(index.json().version, meta.version);
    assert.match(index.json().pagination.boardTickets, /page\.nextCursor/);
    const openApi = await app.inject(index.json().links.openapi);
    assert.equal(openApi.statusCode, 200);
    assert.match(openApi.headers["content-type"]!, /^application\/json/);
    const document = openApi.json();
    assert.equal(document.info.version, meta.version);
    assert.deepEqual(document, { ...bundled, servers: [{ url: "/" }] });
    // Formats and full field equivalence require separate contract assessment.
    const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
    const compile = (schema: object) => ajv.compile({ ...schema, components: document.components });
    const diagnostic = document.paths["/api/remote-diagnostics"].post.responses["400"];
    const validateDiagnosticError = compile(diagnostic.content["application/json"].schema);
    const invalidDiagnostic = await app.inject({ method: "POST", url: "/api/remote-diagnostics", payload: {} });
    assert.equal(validateDiagnosticError(invalidDiagnostic.json()), true);
    assert.equal(validateDiagnosticError({ provider: "other", hasCredential: false, status: "unsupported_provider" }), true);
    const invalidLimit = await app.inject("/api/boards/1/tickets?limit=500");
    const validateError = compile(document.components.responses.Error.content["application/json"].schema);
    assert.equal(validateError(invalidLimit.json()), true);
    assert.equal(validateError({ error: "message", code: "VALIDATION_ERROR" }), false);
    assert.equal(validateError({ error: "unclassified" }), true);
    const request = (method: string, url: string) => compile(document.paths[url][method.toLowerCase()].requestBody.content["application/json"].schema);
    const closedBodies = registrations.filter(({ schema }) => (schema.body as { additionalProperties?: boolean } | undefined)?.additionalProperties === false);
    assert.ok(closedBodies.length > 30, "guard must inspect the real registered JSON bodies");
    for (const { method, path: url } of closedBodies) {
      const validate = request(method, url);
      assert.equal(validate({ __unknown_contract_field: true }), false, method + " " + url);
      assert.ok(validate.errors?.some(error =>
        error.params.additionalProperty === "__unknown_contract_field"
        || error.params.unevaluatedProperty === "__unknown_contract_field"
      ), method + " " + url + " must reject unknown properties independently of required fields");
    }

    const definition = { name: "Fixture", scope: "all", boardIds: [], rules: [], completion: "all", showBody: false, showLatestComment: false };
    const cases: Array<[string, string, object, object]> = [
      ["PATCH", "/api/tickets/{ticketId}", { title: "Fixture", updater: "Client" }, { title: "Fixture", mystery: true }],
      ["POST", "/api/tickets/{ticketId}/change-preview", { title: "Fixture" }, { title: "Fixture", updater: "Not supported on preview" }],
      ["POST", "/api/remote-diagnostics", { provider: "github" }, { provider: "github", unknown: true }],
      ["POST", "/api/custom-views/query", { definition }, { definition: { ...definition, id: 1, version: 1 } }],
      ["PUT", "/api/custom-views/{viewId}", { ...definition, expectedVersion: 1 }, { ...definition, expectedVersion: 1, id: 1 }],
      ["POST", "/api/custom-views", definition, { ...definition, rules: [{ boardId: 1, mode: "all", tagIds: [], unknown: true }] }],
      ["POST", "/api/boards/{boardId}/tickets", { title: "Fixture", laneId: 1, updater: "Client" }, { title: "Fixture", laneId: 1, groupResolution: { groupId: 1, unknown: true } }],
      ["PATCH", "/api/tickets/{ticketId}", { childTicketIds: [], expectedEditToken: "token", expectedSelectedParents: [] }, { title: "Fixture", expectedSelectedParents: [{ ticketId: 1, parentTicketId: null, unknown: true }] }],
      ["POST", "/api/boards/{boardId}/group-memberships/preview", { ticketIds: [1], groupId: null, expectedToken: "optional" }, { ticketIds: [1], groupId: null, updater: "Not supported on preview" }],
      ["PATCH", "/api/boards/{boardId}/group-memberships", { ticketIds: [1], groupId: null, updater: "Client" }, { ticketIds: [1], groupId: null, expectedToken: "token", unknown: true }],
      ["PATCH", "/api/tickets/{ticketId}/tasks/{taskNumber}", { bodyMarkdown: "Reviewed body", done: true }, { bodyMarkdown: "Reviewed body", done: true, expectedRevision: 0 }],
    ];
    for (const [method, url, valid, invalid] of cases) {
      const validate = request(method, url);
      assert.equal(validate(valid), true, method + " " + url + " " + JSON.stringify(validate.errors));
      assert.equal(validate(invalid), false, method + " " + url + " must reject the regression payload");
    }
    const runtime = (method: string, url: string, httpPart: "body" | "params" | "querystring") => {
      const route = registrations.find(entry => entry.method === method && entry.path === url);
      assert.ok(route?.schema[httpPart], method + " " + url + " " + httpPart);
      assert.ok(app.validatorCompiler);
      return app.validatorCompiler({ method, url: route.url, httpPart, schema: route.schema[httpPart] });
    };
    const max = Number.MAX_SAFE_INTEGER;
    const bounds: Array<[string, string, object, object]> = [
      ["POST", "/api/boards", { name: "A", laneNames: ["T"] }, { name: "A", laneNames: [""] }],
      ["POST", "/api/boards/{boardId}/tags", { name: "A", color: "" }, { name: "", color: "" }],
      ["POST", "/api/boards/{boardId}/remote-import/preview", { provider: "github", laneId: 1 }, { provider: "github", laneId: 0 }],
      ["POST", "/api/boards/{boardId}/tickets", { laneId: 1, title: "A", parentTicketId: null, relatedIds: null, tagIds: [] }, { laneId: 1, title: "A", relatedIds: [0] }],
      ["PATCH", "/api/tickets/{ticketId}", { bodyMarkdown: "", blockerIds: null, expectedEditToken: "x" }, { bodyMarkdown: "", blockerIds: null, expectedEditToken: "" }],
      ["PATCH", "/api/tickets/{ticketId}/position", { laneId: 1, position: 0, beforeTicketId: null }, { laneId: 1, position: 0, beforeTicketId: 0 }],
      ["POST", "/api/tickets/{ticketId}/move", { boardId: 1, laneId: 1 }, { boardId: 0, laneId: 1 }],
      ["POST", "/api/boards/{boardId}/tickets/bulk-transition", { ticketIds: [1], laneName: "T" }, { ticketIds: [1], laneName: "" }],
      ["PATCH", "/api/comments/{commentId}", { bodyMarkdown: "A" }, { bodyMarkdown: "" }],
      ["POST", "/api/tickets/{ticketId}/events", { source: "A", kind: "note", title: "A" }, { source: "", kind: "note", title: "A" }],
      ["POST", "/api/tickets/{ticketId}/tags/{tagId}", { reason: null, reasonCommentId: null }, { reason: null, reasonCommentId: 0 }],
      ["POST", "/api/custom-views/query", { definition: { ...definition, boardIds: [max] } }, { definition: { ...definition, boardIds: [max + 1] } }],
      ["PUT", "/api/custom-views/{viewId}", { ...definition, expectedVersion: max }, { ...definition, expectedVersion: max + 1 }],
    ];
    for (const [method, url, valid, invalid] of bounds) {
      const lowLevel = runtime(method, url, "body");
      const documented = request(method, url);
      for (const [value, expected] of [[valid, true], [invalid, false]] as const) {
        assert.equal(lowLevel(structuredClone(value)), expected, method + " " + url + " runtime body");
        assert.equal(documented(structuredClone(value)), expected, method + " " + url + " OpenAPI body");
      }
    }
    const resolve = (value: { $ref?: string; in?: string; name?: string; schema?: object }): { in?: string; name?: string; schema?: object } =>
      value.$ref ? resolve(value.$ref.slice(2).split("/").reduce((node, key) => node[key], document)) : value;
    const wire: Array<[string, string, "path" | "query", string, number | string | boolean, number | string, Record<string, string>]> = [
      ["GET", "/api/boards/{boardId}", "path", "boardId", 1, 0, {}],
      ["GET", "/api/tickets/{ticketId}/tasks", "path", "ticketId", max, max + 1, {}],
      ["POST", "/api/tickets/{ticketId}/external-references/{kind}/refresh", "path", "kind", "review_1", "-review", { ticketId: "1" }],
      ["DELETE", "/api/custom-views/{viewId}", "query", "expectedVersion", max, max + 1, {}],
      ["GET", "/api/boards/{boardId}/tickets", "query", "lane_id", 1, 0, {}],
      ["GET", "/api/boards/{boardId}/tickets", "query", "resolved", false, "no", {}],
    ];
    for (const [method, url, location, name, valid, invalid, other] of wire) {
      const pathEntry = document.paths[url];
      const spec = [...(pathEntry.parameters ?? []), ...(pathEntry[method.toLowerCase()].parameters ?? [])]
        .map(resolve).find(parameter => parameter.in === location && parameter.name === name);
      assert.ok(spec?.schema, method + " " + url + " " + name);
      const validate = compile(spec.schema);
      const validateWire = runtime(method, url, location === "path" ? "params" : "querystring");
      for (const [value, expected] of [[valid, true], [invalid, false]] as const) {
        assert.equal(validateWire({ ...other, [name]: String(value) }), expected, method + " " + url + " runtime " + name);
        assert.equal(validate(value), expected, method + " " + url + " OpenAPI " + name);
      }
    }
    const taskInput = request("POST", "/api/tickets/{ticketId}/tasks");
    const taskUpdateInput = request("PATCH", "/api/tickets/{ticketId}/tasks/{taskNumber}");
    const updateInput = request("PATCH", "/api/tickets/{ticketId}");
    assert.equal(taskInput({ bodyMarkdown: "😀" }), true);
    assert.equal(taskInput({ bodyMarkdown: "\uD800" }), false);
    assert.equal(taskUpdateInput({ done: true }), true);
    assert.equal(taskUpdateInput({ done: true, expectedRevision: "1" }), false);
    assert.equal(updateInput({ title: "A", updater: "😀" }), true);
    assert.equal(updateInput({ title: "A", updater: "\uD800" }), false);
    const response = compile(document.components.responses.CustomView.content["application/json"].schema);
    assert.equal(response({ ...definition, id: 1, version: 1 }), true, "shared response composition must retain its metadata");
    const push = document.paths["/api/comments/{commentId}/push-remote"].post;
    const validateRetry = request("POST", "/api/comments/{commentId}/push-remote");
    const retryToken = "a".repeat(64);
    assert.equal(push.requestBody.required, false);
    assert.equal(validateRetry({ retryToken, updater: "Verified" }), true);
    assert.equal(validateRetry({ retryToken: true }), false);
    const validateConflict = compile(push.responses["409"].content["application/json"].schema);
    const uncertain = { error: "Check the destination first", code: "REMOTE_COMMENT_OUTCOME_UNKNOWN" };
    const unresolved = { error: "Check the destination without retrying", code: "REMOTE_COMMENT_PUSH_UNRESOLVED" };
    assert.equal(validateConflict({ ...uncertain, details: { retryToken } }), true);
    assert.equal(validateConflict(uncertain), false);
    assert.equal(validateConflict(unresolved), true);
    assert.equal(validateConflict({ ...unresolved, details: { retryToken } }), false);

    await t.test("portable imports allow an omitted completion flag while outputs require a Boolean", async () => {
      const validateImport = request("POST", "/api/boards/import");
      const validateExport = compile(document.paths["/api/boards/{boardId}/export"].get.responses["200"].content["application/json"].schema);
      const validateLegacyExport = compile(document.components.schemas.LegacyBoardExport);
      const validateLane = compile(document.components.schemas.Lane);
      const created = await app.inject({ method: "POST", url: "/api/boards", payload: { name: "Portable lane fixture", laneNames: ["Todo", "Done"] } });
      assert.equal(created.statusCode, 201, created.body);
      const { board, lanes } = created.json<BoardDetailView>();
      const done = lanes.find(lane => lane.name === "Done")!;
      const setCompletion = await app.inject({ method: "PATCH", url: `/api/lanes/${done.id}`, headers: { "if-match": (await app.inject(`/api/boards/${board.id}/completion-lanes`)).headers.etag! }, payload: { isCompletionLane: true } });
      assert.equal(setCompletion.statusCode, 200, setCompletion.body);
      const ticket = await app.inject({ method: "POST", url: `/api/boards/${board.id}/tickets`, payload: { title: "Completed fixture", laneId: done.id } });
      assert.equal(ticket.statusCode, 201, ticket.body);
      const output = await app.inject(`/api/boards/${board.id}/export`);
      assert.equal(output.statusCode, 200, output.body);
      const source = output.json<BoardExport>();
      assert.equal(validateExport(source), true, JSON.stringify(validateExport.errors));
      assert.equal(validateImport({ ...source, attachments: [] }), false, "format 2 forbids a manifest");
      assert.equal(validateImport({ ...source, formatVersion: 3 }), false, "format 3 requires a manifest");
      assert.equal(validateImport({ ...source, formatVersion: 4 }), false, "format 4 requires Task data");

      type LaneInput = Omit<BoardExport["lanes"][number], "isCompletionLane"> & { isCompletionLane?: boolean | null | "false" };
      type ImportFixture = Omit<BoardExport, "lanes"> & { lanes: LaneInput[] };
      for (const version of [undefined, 2, 3, 4] as const) {
        for (const flag of [undefined, false, true, null, "false"] as const) {
          const input: ImportFixture = structuredClone(source);
          const sourceLane = input.lanes.find(lane => lane.id === done.id)!;
          const sourceTicket = input.tickets[0];
          const label = `${version ?? "unversioned"} / ${flag === undefined ? "omitted" : JSON.stringify(flag)}`;
          input.formatVersion = version;
          if (flag === undefined) delete sourceLane.isCompletionLane;
          else sourceLane.isCompletionLane = flag;
          if (flag === false) {
            sourceTicket.isResolved = false;
            sourceTicket.resolvedAt = null;
          }
          if (version === undefined) {
            delete input.formatVersion;
            delete input.groups;
            delete sourceTicket.groupId;
            sourceTicket.isCompleted = sourceTicket.isResolved;
            delete (sourceTicket as Partial<typeof sourceTicket>).isResolved;
          }
          if (version === 3) input.attachments = [];
          if (version === 4) sourceTicket.taskState = { lastNumber: 1, tasks: [{ number: 1, revision: 1, done: false, bodyMarkdown: "Task fixture" }] };

          const booleanFlag = typeof flag === "boolean";
          const validInput = flag === undefined || booleanFlag;
          const outputContract = version === undefined ? validateLegacyExport : validateExport;
          assert.equal(validateLane(sourceLane), booleanFlag, label + " Lane output");
          assert.equal(outputContract(input), booleanFlag, label + " export output");
          assert.equal(validateImport(input), validInput, label + " OpenAPI import " + JSON.stringify(validateImport.errors));

          const before = validInput ? null : (await app.inject("/api/boards")).body;
          const imported = await app.inject({ method: "POST", url: "/api/boards/import", payload: input });
          assert.equal(imported.statusCode, validInput ? 201 : 400, label + " runtime " + imported.body);
          if (!validInput) {
            assert.equal((await app.inject("/api/boards")).body, before, label + " must not leave a board");
            continue;
          }
          const saved = imported.json<BoardDetailView>();
          const savedBoard = (await app.inject(`/api/boards/${saved.board.id}`)).json<BoardDetailView>();
          const savedLane = savedBoard.lanes.find(lane => lane.name === "Done")!;
          const savedTicket = (await app.inject(`/api/tickets/${saved.tickets[0].id}`)).json<BoardDetailView["tickets"][number]>();
          assert.equal(savedLane.isCompletionLane, flag === true, label + " stored lane flag");
          assert.equal(savedTicket.isResolved, flag !== false, label + " stored completion");
          const ticketLane = savedBoard.lanes.find(lane => lane.id === savedTicket.laneId)!;
          assert.equal(ticketLane.name, flag === undefined ? "Completed (migration)" : savedLane.name, label + " stored ticket lane");
          assert.equal(ticketLane.isCompletionLane, flag !== false, label + " stored ticket lane flag");
        }
      }
    });
  } finally {
    await app.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
