// TODO #70: artifacts repo pool (src/pool.js), the size watch for admins, step D refusals, web/storage.js.
// Imported from pin.test.js (worker.yml CI list unchanged). No top-level hooks on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker, { configEnv } from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { normalizeConfig } from "../src/config.js";
import { artifactPool, poolOn, resolvePoolRepo, pickArtifactRepo, poolStatus, logsStatus, pickLogsRepo, _resetPoolCache } from "../src/pool.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const R1 = "o/art-1", R2 = "o/art-2", R3 = "o/art-3";
const MB = 1024; // KB per MB (GitHub sizes are KB)
let sizes, puts, sizeReads;
function setup(s) {
  _resetRateLimiter();
  _resetPoolCache();
  sizes = s;
  puts = [];
  sizeReads = 0;
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    const m = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)$/.exec(url);
    if (m && (!init.method || init.method === "GET")) {
      sizeReads++;
      return m[1] in sizes && sizes[m[1]] !== null ? Response.json({ size: sizes[m[1]] }) : new Response("{}", { status: 404 });
    }
    if (url.startsWith("https://api.github.com/repos/") && init.method === "PUT") {
      puts.push(url);
      return new Response("{}", { status: 201 });
    }
    if (url.includes("/v3/directline/tokens/generate")) return Response.json({ token: "tok", conversationId: "Conv-1", expires_in: 3600 });
    if (url.startsWith("https://api.github.com/")) return new Response("{}", { status: 404 }); // existence checks etc.
    throw new Error("unexpected fetch " + url);
  };
}
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "s",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi" } }),
  LOG_REPO: "o/logs",
  LOG_REPO_TOKEN: "t",
  ARTIFACT_REPO: R1,
  ARTIFACT_POOL: [R1, R2, R3].join(","),
  ARTIFACT_POOL_MAX_MB: "4500",
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
};
const post = (path, body, code = "owner-code", extra = {}) =>
  worker.fetch(new Request("https://w.example" + path, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "5.5.5.5", "Content-Type": "application/json", ...extra },
    body: JSON.stringify(body),
  }), env, {});

test("#70 config: artifacts as a list = a pool (first = ARTIFACT_REPO); a string stays one repo", async () => {
  const c = normalizeConfig({ repos: { artifacts: [R1, "bad name", R2, R1, R3], artifactsMaxMB: 4500, artifactsWarnMB: 10 } });
  assert.deepEqual(c.repos, { artifacts: R1, artifactsPool: [R1, R2, R3], artifactsMaxMB: 4500 }, "dedup, invalid dropped, warn < 50 dropped");
  const e = await configEnv({ OWNER_PEPPER: "" }, { data: c }, "");
  assert.equal(e.ARTIFACT_REPO, R1);
  assert.equal(e.ARTIFACT_POOL, [R1, R2, R3].join(","));
  assert.equal(e.ARTIFACT_POOL_MAX_MB, "4500");
  const one = await configEnv({}, { data: normalizeConfig({ repos: { artifacts: R2 } }) }, "");
  assert.equal(one.ARTIFACT_REPO, R2);
  assert.equal(one.ARTIFACT_POOL, undefined);
  assert.deepEqual(artifactPool({ ARTIFACT_REPO: R2 }), [R2]);
  assert.equal(poolOn({ ARTIFACT_REPO: R2 }), false);
  assert.equal(resolvePoolRepo(env, ""), R1, "old pages (no repo) -> the first");
  assert.equal(resolvePoolRepo(env, R3), R3);
  assert.equal(resolvePoolRepo(env, "o/elsewhere"), "", "never a repo outside the pool");
});

test("#70 pick: first repo with room; full / unreadable skipped; reservations; step D refusals", async () => {
  setup({ [R1]: 4400 * MB, [R2]: 100 * MB, [R3]: 0 });
  assert.equal((await pickArtifactRepo(env, 50 * 1048576)).repo, R1, "50 MB still fits in -1 (4450 <= 4500)");
  assert.equal((await pickArtifactRepo(env, 80 * 1048576)).repo, R2, "-1 has 4450 reserved+used now: 80 MB doesn't fit");
  assert.equal(sizeReads, 2, "sizes are cached");
  setup({ [R1]: null, [R2]: 4500 * MB, [R3]: 10 * MB });
  assert.equal((await pickArtifactRepo(env, 1048576)).repo, R3, "unreadable -1 is tried only after the readable ones");
  setup({ [R1]: null, [R2]: 4500 * MB, [R3]: 4500 * MB });
  assert.equal((await pickArtifactRepo(env, 1048576)).repo, R1, "all readable ones full -> the unreadable one is tried");
  setup({ [R1]: 4500 * MB, [R2]: 4500 * MB, [R3]: 4500 * MB });
  assert.deepEqual(await pickArtifactRepo(env, 1048576), { error: "pool_full", maxMB: 4500, pool: 3 });
  assert.deepEqual(await pickArtifactRepo(env, 4501 * 1048576), { error: "too_large_for_pool", maxMB: 4500, pool: 3 });
  setup({});
  assert.deepEqual(await pickArtifactRepo({ ARTIFACT_REPO: R1 }, 9e12), { repo: R1 }, "one repo: unchanged, no limit");
  assert.equal(sizeReads, 0, "one repo: no size reads");
});

test("#70 /artifact: begin picks the repo; parts and manifest go to that repo; foreign repo refused", async () => {
  setup({ [R1]: 4499 * MB, [R2]: 1 * MB, [R3]: 0 });
  const b = await post("/artifact", { op: "begin", conversationId: "Conv-1", name: "a.bin", size: 2 * 1048576 });
  const j = await b.json();
  assert.equal(b.status, 200);
  assert.equal(j.repo, R2);
  const put = (repo) => {
    const body = "AAAA"; // W3: raw base64
    const q = "conversationId=Conv-1&uploadId=" + j.uploadId + "&name=a.bin&i=1&n=1&ticket=" + encodeURIComponent(j.ticket) + (repo ? "&repo=" + encodeURIComponent(repo) : "");
    return worker.fetch(new Request("https://w.example/artifact/put?" + q, {
      method: "POST",
      headers: { Origin: ORIGIN, "X-Access-Code": "owner-code", "Content-Type": "text/plain", "Content-Length": String(body.length) },
      body,
    }), env, {});
  };
  const p = await put(R2);
  assert.equal(p.status, 200);
  assert.equal((await p.json()).repo, R2);
  assert.ok(puts[0].startsWith("https://api.github.com/repos/" + R2 + "/contents/webchat-uploads/"));
  assert.equal((await put("o/elsewhere")).status, 403, "W5: the ticket names the repo begin chose");
  const m = await post("/artifact", { op: "manifest", ticket: j.ticket, conversationId: "Conv-1", uploadId: j.uploadId, name: "a.bin", size: 2 * 1048576, parts: [{ bytes: 2 * 1048576, sha256: "", ok: true }], repo: R2 });
  assert.equal((await m.json()).repo, R2);
  assert.ok(puts.at(-1).startsWith("https://api.github.com/repos/" + R2 + "/contents/"));
  assert.ok(puts.at(-1).endsWith("/MANIFEST.md"));
  // step D through the route
  setup({ [R1]: 4500 * MB, [R2]: 4500 * MB, [R3]: 4500 * MB });
  const full = await post("/artifact", { op: "begin", conversationId: "Conv-1", name: "b.bin", size: 1048576 });
  assert.equal(full.status, 413);
  assert.equal((await full.json()).error, "pool_full");
});

test("#70 A: storage status for owner / admin /token answers only; /health shows readability + sizes, no names", async () => {
  setup({ [R1]: 4200 * MB, [R2]: 4100 * MB, [R3]: null });
  const s = await poolStatus(env);
  assert.deepEqual(s, { pool: [{ repo: R1, mb: 4200 }, { repo: R2, mb: 4100 }, { repo: R3, mb: null }], maxMB: 4500, warnMB: 4000, warn: true });
  setup({ [R1]: null, [R2]: null, [R3]: null });
  assert.equal((await poolStatus(env)).warn, false, "nothing readable = no warning");
  setup({ [R1]: 10 * MB, [R2]: 0, [R3]: 0 });
  const own = await (await post("/token", {})).json();
  assert.equal(own.storage.warn, false);
  assert.equal(own.storage.pool[0].repo, R1);
  const ravi = await (await post("/token", {}, "ravi-code")).json();
  assert.equal(ravi.storage, undefined, "non-admin codes never get repo sizes");
  const h = await (await worker.fetch(new Request("https://w.example/health?repos=1"), env, {})).json();
  assert.deepEqual(h.repos.artifactsPool, [{ readable: true, mb: 10 }, { readable: true, mb: 0 }, { readable: true, mb: 0 }]);
  assert.ok(!JSON.stringify(h).includes("art-1"), "no repo names in /health");
});

test("#70 web: storage.js message; files.js sends the chosen repo; app.js names the D refusals", async () => {
  const window = { AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token" }, fetch: async () => ({ ok: true }) };
  vm.runInContext(fs.readFileSync(new URL("../../web/storage.js", import.meta.url), "utf8"), vm.createContext({ window, JSON, String, Array }), { filename: "storage.js" });
  const S = window.AgentStorage;
  assert.equal(S.message({ warn: false, pool: [{ repo: R1, mb: 1 }] }), "");
  assert.equal(S.message({ warn: true, pool: [{ repo: "o/agent-webchat-artifcats-1", mb: 4200 }, { repo: "o/x-2", mb: null }], maxMB: 4500, warnMB: 4000 }),
    "⚠ Artifacts storage: agent-webchat-artifcats-1 4.1 GB, x-2 ? (limit 4.4 GB per repo, warning from 3.9 GB) - add a repo to the pool (agent-webchat-config docs/ARTIFACTS-EXPANSION.md).");
  const files = fs.readFileSync(new URL("../../web/files.js", import.meta.url), "utf8");
  assert.ok(files.includes('"&repo=" + encodeURIComponent(art.repo)') && files.includes("repo: art.repo || \"\""));
  const app = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
  assert.ok(app.includes("every artifacts repo is full") && app.includes('["too_large", "too_large_for_pool", "pool_full"]'));
  const idx = fs.readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
  assert.ok(idx.indexOf('src="storage.js"') > 0 && idx.indexOf('src="storage.js"') < idx.indexOf('src="app.js"'));
});

test("TODO-6 #149 step 1: logs repo fill level - levels, /token storage.logs for admins only, /health without names", async () => {
  const L = "o/logs";
  setup({ [L]: 900 * MB });
  assert.deepEqual(await logsStatus(env), { repo: L, mb: 900, warnMB: 800, fullMB: 1000, level: "warn" });
  setup({ [L]: 799 * MB });
  assert.equal((await logsStatus(env)).level, "ok", "just under warn");
  setup({ [L]: 800 * MB });
  assert.equal((await logsStatus(env)).level, "warn", "warn is inclusive");
  setup({ [L]: 1000 * MB });
  assert.equal((await logsStatus(env)).level, "full", "full is inclusive");
  setup({});
  assert.equal((await logsStatus(env)).level, "unknown", "unreadable = unknown, never a warning");
  assert.equal(await logsStatus({ LOG_REPO: "not a repo" }), null);
  assert.equal(await logsStatus({}), null);
  setup({ [L]: 70 * MB });
  assert.equal((await logsStatus({ ...env, LOG_REPO_WARN_MB: "60", LOG_REPO_FULL_MB: "100" })).level, "warn", "limits from vars");
  // the logs size is read with the LOG token, not the artifacts one
  let auth = "";
  setup({ [L]: 1 * MB });
  const f0 = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { if (String(url).endsWith("/repos/" + L)) auth = init.headers.Authorization; return f0(url, init); };
  await logsStatus({ ...env, LOG_REPO_TOKEN: "logtok", ARTIFACT_REPO_TOKEN: "arttok" });
  assert.equal(auth, "Bearer logtok");
  // /token: no pool + logs at warn -> admins get storage.logs only; ok -> no storage at all; other codes never
  const noPool = { ...env, ARTIFACT_POOL: "" };
  const postE = (e, code) => worker.fetch(new Request("https://w.example/token", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "5.5.5.6", "Content-Type": "application/json" },
    body: "{}",
  }), e, {});
  setup({ [L]: 900 * MB, [R1]: 0 });
  const own = await (await postE(noPool, "owner-code")).json();
  assert.equal(own.storage.logs.level, "warn");
  assert.equal(own.storage.pool, undefined, "no pool -> no pool list");
  assert.equal((await (await postE(noPool, "ravi-code")).json()).storage, undefined, "non-admin codes never get sizes");
  setup({ [L]: 10 * MB, [R1]: 0 });
  assert.equal((await (await postE(noPool, "owner-code")).json()).storage, undefined, "logs ok + no pool = nothing sent");
  setup({ [L]: 10 * MB, [R1]: 0, [R2]: 0, [R3]: 0 });
  const withPool = await (await postE(env, "owner-code")).json();
  assert.equal(withPool.storage.logs.level, "ok", "with a pool, logs ride along");
  assert.equal(withPool.storage.warn, false);
  // /health?repos=1: readable + mb + level, no repo names
  setup({ [L]: 1000 * MB, [R1]: 0, [R2]: 0, [R3]: 0 });
  const h = await (await worker.fetch(new Request("https://w.example/health?repos=1"), env, {})).json();
  assert.deepEqual(h.repos.logsSize, { readable: true, mb: 1000, level: "full" });
  assert.ok(!JSON.stringify(h).includes("o/logs"), "no repo names in /health");
  // web/storage.js wording
  const window = { AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token" }, fetch: async () => ({ ok: true }) };
  vm.runInContext(fs.readFileSync(new URL("../../web/storage.js", import.meta.url), "utf8"), vm.createContext({ window, JSON, String, Array }), { filename: "storage.js" });
  const S = window.AgentStorage;
  const lg = (mb, level) => ({ repo: "o/agent-webchat-logs", mb, warnMB: 800, fullMB: 1000, level });
  assert.equal(S.message({ logs: lg(10, "ok") }), "");
  assert.equal(S.message({ logs: lg(null, "unknown") }), "");
  assert.equal(S.message({ logs: lg(900, "warn") }),
    "⚠ Logs storage: agent-webchat-logs 900 MB (warning from 800 MB, full at 1000 MB) - add a new logs repo (agent-webchat-config docs/TODO-6.md #149).");
  assert.equal(S.message({ logs: lg(1100, "full") }),
    "⚠ Logs storage: agent-webchat-logs 1.1 GB - FULL (warning from 800 MB, full at 1000 MB) - add a new logs repo (agent-webchat-config docs/TODO-6.md #149).");
  const both = S.message({ warn: true, pool: [{ repo: "o/a-1", mb: 4200 }], maxMB: 4500, warnMB: 4000, logs: lg(900, "warn") });
  assert.ok(both.startsWith("⚠ Artifacts storage: a-1 4.1 GB") && both.includes(" ⚠ Logs storage: agent-webchat-logs 900 MB"), both);
});

test("TODO-6 #149 step 2: logs pool - first repo under the full limit gets new logs, full ones are read as old", async () => {
  const A = "o/logs", B = "o/logs-2", C = "o/logs-3";
  const c = normalizeConfig({ repos: { logs: [A, "bad name", B, A, C], oldLogs: ["o/ancient"] } });
  assert.equal(c.repos.logs, A);
  assert.deepEqual(c.repos.logsPool, [A, B, C]);
  const one = normalizeConfig({ repos: { logs: [A] } });
  assert.equal(one.repos.logs, A);
  assert.equal(one.repos.logsPool, undefined, "one repo = no pool, no size reads");
  assert.equal(normalizeConfig({ repos: { logs: A } }).repos.logsPool, undefined);
  const e = { LOG_REPO_TOKEN: "t" };
  setup({ [A]: 10 * MB, [B]: 0, [C]: 0 });
  assert.deepEqual(await pickLogsRepo(e, [A, B, C]), { repo: A, full: [], stuck: false });
  setup({ [A]: 1000 * MB, [B]: 0, [C]: 0 });
  assert.deepEqual(await pickLogsRepo(e, [A, B, C]), { repo: B, full: [A], stuck: false }, "full is inclusive");
  setup({ [A]: 999 * MB, [B]: 0 });
  assert.equal((await pickLogsRepo(e, [A, B])).repo, A, "just under full stays");
  setup({ [A]: 1000 * MB, [B]: 2000 * MB, [C]: 5 * MB });
  assert.deepEqual(await pickLogsRepo(e, [A, B, C]), { repo: C, full: [A, B], stuck: false });
  setup({ [A]: 1000 * MB, [B]: null, [C]: 0 });
  assert.deepEqual(await pickLogsRepo(e, [A, B, C]), { repo: A, full: [], stuck: true }, "next unreadable -> stay, never write blind");
  setup({ [A]: null, [B]: 0 });
  assert.deepEqual(await pickLogsRepo(e, [A, B]), { repo: A, full: [], stuck: false }, "first unreadable = as today");
  setup({ [A]: 1000 * MB, [B]: 1000 * MB });
  assert.deepEqual(await pickLogsRepo(e, [A, B]), { repo: B, full: [A], stuck: true }, "all full -> last one, flagged");
  setup({ [A]: 50 * MB, [B]: 0 });
  assert.equal((await pickLogsRepo({ ...e, LOG_REPO_FULL_MB: "50" }, [A, B])).repo, B, "limit from LOG_REPO_FULL_MB");
  // configEnv wires it: LOG_REPO = chosen, full ones (+ oldLogs) = LOG_REPOS_OLD, pool info in logsStatus
  setup({ [A]: 1000 * MB, [B]: 3 * MB, [C]: 0 });
  const out = await configEnv(env, { data: c }, "");
  assert.equal(out.LOG_REPO, B);
  assert.equal(out.LOG_REPOS_OLD, A + ",o/ancient");
  assert.equal(out.LOG_POOL_STUCK, undefined);
  const st = await logsStatus(out);
  assert.equal(st.repo, B);
  assert.equal(st.level, "ok");
  assert.deepEqual(st.pool, { size: 3, index: 1, stuck: false });
  setup({ [A]: 1000 * MB, [B]: null });
  const stuck = await configEnv(env, { data: c }, "");
  assert.equal(stuck.LOG_REPO, A);
  assert.equal(stuck.LOG_POOL_STUCK, "1");
  assert.equal((await logsStatus(stuck)).pool.stuck, true);
  // no pool -> no size reads in configEnv, and logsStatus has no pool field
  setup({ [A]: 1000 * MB });
  const plain = await configEnv(env, { data: normalizeConfig({ repos: { logs: A } }) }, "");
  assert.equal(sizeReads, 0);
  assert.equal((await logsStatus(plain)).pool, undefined);
});

test("bug hunt 16: warn level at/over the full level falls back to 90% of it, so the notice still comes", async () => {
  const { poolWarnMB: warnOf } = await import("../src/pool.js");
  assert.equal(warnOf({}), 4000);
  assert.equal(warnOf({ ARTIFACT_POOL_MAX_MB: "3000" }), 2700);
  assert.equal(warnOf({ ARTIFACT_POOL_MAX_MB: "3000", ARTIFACT_POOL_WARN_MB: "3000" }), 2700);
  assert.equal(warnOf({ ARTIFACT_POOL_MAX_MB: "3000", ARTIFACT_POOL_WARN_MB: "2000" }), 2000);
  assert.equal(warnOf({ ARTIFACT_POOL_WARN_MB: "4400" }), 4400);
});
