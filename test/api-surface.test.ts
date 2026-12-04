import assert from "node:assert/strict";
import diagnostics from "node:diagnostics_channel";
import fs from "node:fs";
import test from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";

test("registered public API methods and paths match OpenAPI", async () => {
  const registered = new Set<string>();
  const channel = diagnostics.channel("fastify.initialization");
  const collect = (message: unknown) => {
    const { fastify } = message as { fastify: FastifyInstance };
    fastify.addHook("onRoute", route => {
      for (const method of [route.method].flat()) {
        // All HEAD routes are outside this guard, including Fastify's automatic GET companions.
        // The OpenAPI document has a well-known URL outside the API prefix.
        if ((route.url.startsWith("/api/") || route.url === "/openapi.json") && method !== "HEAD") {
          registered.add(`${method} ${route.url.replace(/:([\w]+)/g, "{$1}")}`);
        }
      }
    });
  };
  channel.subscribe(collect);
  const app = buildApp({ dbFile: ":memory:", remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
  try {
    await app.ready();
  } finally {
    channel.unsubscribe(collect);
    await app.close();
  }

  // Read the repository's block-style paths section; the existing OpenAPI lint validates YAML.
  // Fail closed on a different path layout rather than silently skipping operations.
  const documented = new Set<string>();
  let inPaths = false;
  let path: string | undefined;
  for (const line of fs.readFileSync("docs/openapi.yaml", "utf8").split("\n")) {
    if (line === "paths:") { inPaths = true; continue; }
    if (!inPaths) continue;
    if (/^\S/.test(line)) break;
    if (/^  \S/.test(line)) {
      const match = /^  (\/[^:]+):\s*$/.exec(line);
      assert.ok(match, `Unsupported OpenAPI path layout: ${line}`);
      path = match[1];
    }
    const method = /^    ["']?(get|post|put|patch|delete|head|options|trace)["']?\s*:/.exec(line)?.[1];
    if (method) {
      assert.match(line, /^    (get|post|put|patch|delete|head|options|trace):\s*$/, "Use block-style unquoted OpenAPI operation keys for the surface guard");
      assert.ok(path);
      if (method !== "head") documented.add(`${method.toUpperCase()} ${path}`);
    }
  }
  assert.ok(documented.size > 0, "OpenAPI paths must not be empty");
  assert.deepEqual([...registered].sort(), [...documented].sort());
});
