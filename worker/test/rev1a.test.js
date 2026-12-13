// Agent review 2026-12-13 (TODO-6 REV1), batch A: W7, W10, W21, W24a, W26. (W22 is in received.test.js.)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker, { _resetRateLimiter } from "../src/index.js";
import { loadConfig, _resetConfigCache } from "../src/config.js";
import { readOwner, _resetOwnerCache, NO_RECORD_TTL_MS } from "../src/owners.js";
import { errorEntry } from "../src/errorlog.js";

const wf = (f) => fs.readFileSync(new URL("../../.github/workflows/" + f, import.meta.url), "utf8");

test("W7: config file gone (404) after a good read keeps the last good config (stale), not an empty one", async () => {
  _resetConfigCache();
  const env = { LOG_REPO: "o/logs", LOG_REPO_TOKEN: "t", CONFIG_BRANCH: "config", CONFIG_TTL_SEC: "5" };
  let status = 200;
  globalThis.fetch = async () => status === 200
    ? new Response(JSON.stringify({ people: { ravi: { agents: ["github"], role: "readOnly" } } }), { status: 200 })
    : new Response("nf", { status });
  const a = await loadConfig(env, 1000);
  assert.equal(a.data.people.ravi.role, "readOnly");
  status = 404;
  const b = await loadConfig(env, 1000 + 6000); // TTL passed -> re-read -> 404
  assert.equal(b.stale, true, "stale, not silently empty");
  assert.equal(b.data.people.ravi.role, "readOnly", "per-person rule kept");
});

test("W7: a repo that never had the config file still means an empty config (not an error)", async () => {
  _resetConfigCache();
  globalThis.fetch = async () => new Response("nf", { status: 404 });
  const r = await loadConfig({ LOG_REPO: "o/logs", LOG_REPO_TOKEN: "t", CONFIG_BRANCH: "config" }, 1000);
  assert.ok(r.data && !r.error && !r.stale);
  assert.deepEqual(Object.keys(r.data.people), []);
});

test("W10: 'no owner record' is cached only briefly; a later read that finds the record wins", async () => {
  _resetOwnerCache();
  const env = { LOG_REPO: "o/logs", LOG_REPO_TOKEN: "t" };
  let have = false, reads = 0;
  globalThis.fetch = async () => { reads++; return have ? new Response(JSON.stringify({ owner: "abc" }), { status: 200 }) : new Response("nf", { status: 404 }); };
  assert.equal(await readOwner(env, "Conv-1", 1000), "");
  have = true; // the record appears (a slow write / a read that briefly missed)
  assert.equal(await readOwner(env, "Conv-1", 1000 + 1000), "", "still cached inside the TTL");
  assert.equal(await readOwner(env, "Conv-1", 1000 + NO_RECORD_TTL_MS + 1), "abc", "re-read after the TTL");
  const n = reads;
  assert.equal(await readOwner(env, "Conv-1", 1000 + 10 * NO_RECORD_TTL_MS), "abc", "found owners stay cached");
  assert.equal(reads, n);
});

test("W21: an unknown route answers unknown_route and is NOT written to the error log; other 404s still are", async () => {
  _resetRateLimiter();
  const req = new Request("https://w.example/wp-login.php", { headers: { Origin: "https://silicon-valley-mafia.github.io" } });
  const res = await worker.fetch(req, { ALLOWED_ORIGINS: "https://silicon-valley-mafia.github.io", DIRECTLINE_SECRET: "s", ACCESS_CODE: "c" });
  assert.equal(res.status, 404);
  assert.equal((await res.clone().json()).error, "unknown_route");
  assert.equal(await errorEntry(req, res), null, "skipped");
  const other = await errorEntry(new Request("https://w.example/file", { method: "POST" }), Response.json({ error: "not_found" }, { status: 404 }));
  assert.equal(other.kind, "not_found", "a real not-found on a known route is still logged");
});

test("W24a: Worker deploys run one at a time (concurrency group, no cancel)", () => {
  const y = wf("worker.yml");
  const dep = y.slice(y.indexOf("\n  deploy:\n"));
  assert.match(dep, /\n    concurrency:\n      group: worker-deploy\n      cancel-in-progress: false\n/);
});

test("W26: wrangler-action pinned to a commit SHA and npx wrangler to an exact version", () => {
  for (const f of ["worker.yml", "admin-page.yml"]) {
    const y = wf(f);
    for (const m of y.matchAll(/uses: cloudflare\/wrangler-action@(\S+)/g)) assert.match(m[1], /^[0-9a-f]{40}$/, f + ": action pinned by SHA");
    for (const m of y.matchAll(/npx --yes wrangler@(\S+)/g)) assert.match(m[1], /^\d+\.\d+\.\d+$/, f + ": exact wrangler version");
    assert.ok(!/wrangler@3\s/.test(y), f + ": no floating wrangler@3");
  }
});
