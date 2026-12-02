import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import diagnostics from "node:diagnostics_channel";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";

test("OpenAPI closes registered JSON request objects without closing shared response bases", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kanbalone-request-schema-"));
  const require = createRequire(import.meta.url);
  const cliPackage = require.resolve("@redocly/cli/package.json");
  const cli = path.join(path.dirname(cliPackage), JSON.parse(fs.readFileSync(cliPackage, "utf8")).bin.redocly);
  const output = path.join(directory, "openapi.json");
  const registrations: Array<{ method: string; path: string }> = [];
  const onInitialize = (event: unknown) => {
    const { fastify } = event as { fastify: FastifyInstance };
    fastify.addHook("onRoute", route => {
      const body = route.schema?.body as { additionalProperties?: boolean } | undefined;
      if (!route.url.startsWith("/api/") || body?.additionalProperties !== false) return;
      for (const method of [route.method].flat()) if (method !== "HEAD") {
        registrations.push({ method, path: route.url.replace(/:([^/]+)/g, "{$1}") });
      }
    });
  };
  const channel = diagnostics.channel("fastify.initialization");
  channel.subscribe(onInitialize);
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  channel.unsubscribe(onInitialize);
  try {
    await app.ready();
    execFileSync(process.execPath, [cli, "bundle", "docs/openapi.yaml", "--output", output], { stdio: "pipe" });
    const document = JSON.parse(fs.readFileSync(output, "utf8"));
    // Formats and full field equivalence require separate contract assessment.
    const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
    const compile = (schema: object) => ajv.compile({ ...schema, components: document.components });
    const request = (method: string, url: string) => compile(document.paths[url][method.toLowerCase()].requestBody.content["application/json"].schema);
    assert.ok(registrations.length > 30, "guard must inspect the real registered JSON bodies");
    for (const { method, path: url } of registrations) {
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
      ["PATCH", "/api/boards/{boardId}/group-memberships", { ticketIds: [1], groupId: null, expectedToken: "token", updater: "Client" }, { ticketIds: [1], groupId: null, expectedToken: "token", unknown: true }],
    ];
    for (const [method, url, valid, invalid] of cases) {
      const validate = request(method, url);
      assert.equal(validate(valid), true, method + " " + url + " " + JSON.stringify(validate.errors));
      assert.equal(validate(invalid), false, method + " " + url + " must reject the regression payload");
    }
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
  } finally {
    await app.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
