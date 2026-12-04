import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";

test("diagnostic validation returns serializable 400 errors without calling a provider", async t => {
  let calls = 0;
  const unexpected = async () => { calls++; throw new Error("provider must not run"); };
  const app = buildApp({ dbFile: ":memory:", remoteCredentialProviders: [], remoteCredentialScopes: [], remoteAdapters: {
    github: { provider: "github", fetchIssue: unexpected, refreshIssue: unexpected, postComment: unexpected },
  } });
  t.after(() => app.close());
  const url = "/api/remote-diagnostics";
  for (const payload of ["{", "", "null", "[]", "{}", '{"provider":[]}', '{"provider":{}}', '{"provider":null}', '{"provider":123}', '{"provider":true}', '{"provider":"github","unknown":true}']) {
    const response = await app.inject({ method: "POST", url, headers: { "content-type": "application/json" }, payload });
    assert.equal(response.statusCode, 400, response.body);
    const problem = response.json();
    assert.deepEqual(Object.keys(problem).sort(), ["code", "details", "error"]);
    assert.equal(typeof problem.error, "string");
    assert.equal(problem.code, payload === "{" || payload === "" ? "INVALID_JSON" : "VALIDATION_ERROR");
    assert.equal(problem.details.location, "body");
    assert.ok(problem.details.issues.length > 0);
    assert.doesNotMatch(response.body, /FST_ERR_FAILED_ERROR_SERIALIZATION/);
  }
  for (const [provider, status] of [["unknown", "unsupported_provider"], ["github", "missing_credential"]]) {
    const response = await app.inject({ method: "POST", url, payload: { provider } });
    assert.equal(response.statusCode, 400, response.body);
    assert.equal(response.json().provider, provider);
    assert.equal(response.json().status, status);
    assert.equal(response.json().hasCredential, false);
    assert.equal("error" in response.json(), false);
  }
  assert.equal(calls, 0);
});
