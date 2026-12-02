// Optional test-only preload: NODE_OPTIONS="--import ./scripts/audit-api-coverage.mjs".
// Records route templates and status counts, never request/response data or credentials.
import diagnostics from "node:diagnostics_channel";
import fs from "node:fs";
import path from "node:path";

const directory = process.env.KANBALONE_API_AUDIT_DIR;
if (directory) {
  const counts = new Map();
  const operations = new Set();
  diagnostics.channel("fastify.initialization").subscribe(({ fastify }) => {
    fastify.addHook("onRoute", route => {
      if (!route.url.startsWith("/api/")) return;
      for (const method of [route.method].flat()) {
        if (method !== "HEAD") operations.add(`${method} ${route.url}`);
      }
    });
    fastify.addHook("onResponse", (request, reply, done) => {
      const template = request.routeOptions.url;
      if (template?.startsWith("/api/")) {
        const key = `${request.method} ${template} ${reply.statusCode}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      done();
    });
  });
  process.once("exit", () => {
    if (!counts.size) return;
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, `${process.pid}.json`), JSON.stringify({
      testFile: process.argv[1] ? path.relative(process.cwd(), process.argv[1]) : null,
      operations: [...operations].sort(),
      counts: Object.fromEntries([...counts].sort()),
    }, null, 2) + "\n");
  });
}
