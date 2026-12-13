// Error log (owner ruling 2026-12-09): failed requests -> one small JSON file in the logs repo, no message text.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { errorEntry, writeErrorEntry, errorLogOn, recordError, _resetErrorLog, ERROR_LOG_MAX_PER_MIN, ERROR_LOG_BAD_CODE_PER_MIN, ERROR_LOG_MAX_PER_DAY } from "../src/errorlog.js";
import "./rev1a.test.js"; // agent review batch A (W7, W10, W21, W24a, W26)

const ORIGIN = "https://silicon-valley-mafia.github.io";
const env = { ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "s", ACCESS_CODE: "owner-code", OWNER_NAME: "Deepesh", LOG_REPO: "o/logs", LOG_REPO_TOKEN: "t", RATE_LIMIT_PER_MIN: "100", API_RATE_LIMIT_PER_MIN: "100" };
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const rq = (path, init = {}) => new Request("https://w.example" + path, { method: "POST", ...init });

let puts;
function fakeGitHub(status = 201) {
  puts = [];
  globalThis.fetch = async (url, init) => {
    if (init && init.method === "PUT") { puts.push({ url: String(url), body: JSON.parse(init.body) }); return new Response("{}", { status }); }
    return new Response("{}", { status: 404 });
  };
}
const decoded = (p) => JSON.parse(Buffer.from(p.body.content, "base64").toString("utf8"));

test("errorEntry: route, method, status, the reply's own error word and agent - never text, query or code", async () => {
  const req = rq("/token?code=secret-code", { headers: { "X-Agent": "a2", "X-Access-Code": "owner-code" } });
  const e = await errorEntry(req, jsonRes(502, { error: "directline_error", message: "Your words: hello there" }), Date.UTC(2026, 11, 9, 16, 0, 0));
  assert.deepEqual(e, { at: "2026-12-09T16:00:00.000Z", route: "/token", method: "POST", status: 502, kind: "directline_error", agent: "a2" });
  const s = JSON.stringify(e);
  assert.ok(!s.includes("secret-code") && !s.includes("hello") && !s.includes("owner-code"));
  // a sentence as "error" is not copied
  assert.equal((await errorEntry(rq("/log"), jsonRes(500, { error: "Something with spaces in it" }))).kind, "http_500");
  // plain-text reply
  assert.equal((await errorEntry(rq("/log"), new Response("oops", { status: 503 }))).kind, "http_503");
  // crash
  assert.equal((await errorEntry(rq("/save"), null)).kind, "crash");
});

test("errorEntry: noise and successes are not recorded", async () => {
  assert.equal(await errorEntry(rq("/token"), jsonRes(200, { ok: true })), null);
  assert.equal(await errorEntry(new Request("https://w.example/token", { method: "OPTIONS" }), jsonRes(403, { error: "x" })), null);
  for (const k of ["origin_not_allowed", "method_not_allowed", "rate_limited"]) assert.equal(await errorEntry(rq("/token"), jsonRes(403, { error: k })), null, k);
  assert.equal(await errorEntry(rq("/wp-login.php"), new Response("nope", { status: 404 })), null);
  assert.equal((await errorEntry(rq("/file"), jsonRes(404, { error: "not_found" }))).kind, "not_found");
  assert.equal((await errorEntry(rq("/a b%20c"), jsonRes(500, { error: "x" }))).route, "/(other)");
});

test("writeErrorEntry: one create-only file under errors/<date>/, off switch, per-minute cap", async () => {
  fakeGitHub(); _resetErrorLog();
  const e = { at: "2026-12-09T16:00:05.000Z", route: "/token", method: "POST", status: 502, kind: "directline_error" };
  const r = await writeErrorEntry(env, e, 1000);
  assert.equal(r.written, true);
  assert.match(r.path, /^errors\/2026-12-09\/213005-502-[0-9a-f]{4}\.json$/); // IST by default
  assert.equal(puts.length, 1);
  assert.ok(puts[0].url.includes("/repos/o/logs/contents/errors/2026-12-09/"));
  assert.equal(puts[0].body.sha, undefined, "create-only");
  assert.deepEqual(decoded(puts[0]), e);
  assert.equal(errorLogOn({ ...env, ERROR_LOG: "off" }), false);
  assert.equal(errorLogOn({ ...env, LOG_REPO_TOKEN: "" }), false);
  assert.deepEqual(await writeErrorEntry({ ...env, ERROR_LOG: "OFF" }, e, 1000), { skipped: "off" });
  _resetErrorLog(); puts.length = 0;
  for (let i = 0; i < ERROR_LOG_MAX_PER_MIN + 5; i++) await writeErrorEntry(env, e, 5000);
  assert.equal(puts.length, ERROR_LOG_MAX_PER_MIN);
  assert.deepEqual(await writeErrorEntry(env, e, 5000), { skipped: "cap" });
  assert.equal((await writeErrorEntry(env, e, 70000)).written, true, "next minute writes again");
  fakeGitHub(500); _resetErrorLog();
  assert.deepEqual(await writeErrorEntry(env, e, 1000), { skipped: "github_write_500" });
});

test("caps: wrong access codes at most 3 a minute, every kind at most 300 a day", async () => {
  fakeGitHub(); _resetErrorLog(); puts.length = 0;
  const bad = { at: "2026-12-09T16:00:05.000Z", route: "/token", method: "POST", status: 401, kind: "bad_access_code" };
  const other = { ...bad, status: 502, kind: "directline_error" };
  for (let i = 0; i < 10; i++) await writeErrorEntry(env, bad, 5000);
  assert.equal(puts.length, ERROR_LOG_BAD_CODE_PER_MIN, "bad codes capped");
  assert.deepEqual(await writeErrorEntry(env, bad, 5000), { skipped: "bad_code_cap" });
  assert.equal((await writeErrorEntry(env, other, 5000)).written, true, "other kinds still recorded");
  assert.equal((await writeErrorEntry(env, bad, 66000)).written, true, "next minute: bad codes again");
  _resetErrorLog(); puts.length = 0;
  for (let i = 0; i < ERROR_LOG_MAX_PER_DAY + 10; i++) { await writeErrorEntry(env, other, Date.UTC(2026, 11, 9) + (i % 1000) * 60 + Math.floor(i / 15) * 61000); }
  assert.equal(puts.length, ERROR_LOG_MAX_PER_DAY, "day cap");
  assert.deepEqual(await writeErrorEntry(env, other, Date.UTC(2026, 11, 9, 23, 59)), { skipped: "day_cap" });
  assert.equal((await writeErrorEntry(env, other, Date.UTC(2026, 11, 10, 0, 1))).written, true, "a new UTC day starts over");
});

test("recordError runs in ctx.waitUntil and never throws", async () => {
  globalThis.fetch = async () => { throw new Error("network down"); };
  _resetErrorLog();
  const waits = [];
  const p = recordError(env, { waitUntil: (x) => waits.push(x) }, rq("/save"), null);
  assert.equal(waits.length, 1);
  const r = await p;
  assert.ok(r.skipped, JSON.stringify(r));
});

test("worker: a failed request is logged in the background and the reply is unchanged", async () => {
  fakeGitHub(); _resetErrorLog(); _resetRateLimiter();
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  const req = new Request("https://w.example/token", { method: "POST", headers: { Origin: ORIGIN, "X-Access-Code": "wrong-code", "CF-Connecting-IP": "9.9.9.9" } });
  const res = await worker.fetch(req, env, ctx);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, "bad_access_code", "caller still gets the normal reply");
  await Promise.all(waits);
  const logged = puts.filter((p) => p.url.includes("/contents/errors/"));
  assert.equal(logged.length, 1);
  const e = decoded(logged[0]);
  assert.equal(e.route, "/token"); assert.equal(e.status, 401); assert.equal(e.kind, "bad_access_code");
  assert.ok(!JSON.stringify(e).includes("wrong-code"));
});

test("worker: successful requests and preflights write nothing; /health says errorLog on/off", async () => {
  fakeGitHub(); _resetErrorLog(); _resetRateLimiter();
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  await worker.fetch(new Request("https://w.example/token", { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST" } }), env, ctx);
  const h = await worker.fetch(new Request("https://w.example/health"), env, ctx);
  await Promise.all(waits);
  assert.equal(puts.filter((p) => p.url.includes("/contents/errors/")).length, 0);
  assert.equal((await h.json()).errorLog, "on");
  const h2 = await worker.fetch(new Request("https://w.example/health"), { ...env, ERROR_LOG: "off" }, ctx);
  assert.equal((await h2.json()).errorLog, "off");
});
