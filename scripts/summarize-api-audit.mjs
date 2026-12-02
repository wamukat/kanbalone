import fs from "node:fs";
import path from "node:path";

const [directory, sourceRevision] = process.argv.slice(2);
if (!directory || !/^[a-f0-9]{40}$/.test(sourceRevision ?? "")) {
  throw new Error("Usage: node scripts/summarize-api-audit.mjs CALL_DIRECTORY FULL_SOURCE_SHA");
}
const operations = new Map();
const testFiles = new Set();
for (const file of fs.readdirSync(directory).filter(name => name.endsWith(".json"))) {
  const report = JSON.parse(fs.readFileSync(path.join(directory, file), "utf8"));
  if (testFiles.has(report.testFile)) throw new Error(`Repeated test file ${report.testFile}; use a fresh directory for each test run`);
  testFiles.add(report.testFile);
  for (const key of report.operations ?? []) {
    if (!operations.has(key)) operations.set(key, new Map());
  }
  for (const [key, count] of Object.entries(report.counts)) {
    const [, method, url, status] = /^(\S+) (\S+) (\d+)$/.exec(key) ?? [];
    if (!method || method === "HEAD") continue;
    const operation = `${method} ${url}`;
    if (!operations.has(operation)) operations.set(operation, new Map());
    const evidence = operations.get(operation);
    const sample = `${report.testFile} (${status})`;
    evidence.set(sample, (evidence.get(sample) ?? 0) + count);
  }
}
const axes = ["resourceModel", "httpRetry", "inputOutput", "collections", "dataIntegrity", "boundaries", "specialOperations", "consumersRecovery"];
console.log(JSON.stringify({
  sourceRevision,
  scope: "Explicit /api/ methods; all HEAD and Web/static routes excluded. Coverage is not contract verification.",
  operations: [...operations].sort(([a], [b]) => a.localeCompare(b)).map(([operation, evidence]) => ({
    operation,
    testEvidence: Object.fromEntries([...evidence].sort(([a], [b]) => a.localeCompare(b))),
    assessment: Object.fromEntries(axes.map(axis => [axis, { status: "pending", reason: "Execution evidence collected; requires operation-specific contract assessment." }])),
  })),
}, null, 2));
