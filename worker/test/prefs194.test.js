// TODO-6 #194 (settings follow the access code) + #196 (chat names follow it too): Worker POST /prefs + web/prefs.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { prefsOn, prefsPath, cleanTitle, cleanPrefs, patchInput, mergePrefs, PREFS_TITLES_MAX, PREFS_TITLE_MAX } from "../src/prefs.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const base = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "s",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi", role: "readOnly" } }),
  LOG_REPO: "o/logs",
  LOG_REPO_TOKEN: "t",
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
};

/** A tiny fake GitHub contents API: files {path: {text, sha}}; conflicts = how many PUTs answer 409 first. */
let files, puts, conflicts, n;
function setup(opts = {}) {
  _resetRateLimiter();
  files = {};
  puts = [];
  n = 0;
  conflicts = opts.conflicts || 0;
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    const m = /^\/repos\/o\/logs\/contents\/(.+)$/.exec(u.pathname);
    if (!m) return new Response("{}", { status: 404 });
    const path = decodeURIComponent(m[1]);
    if (!init || !init.method || init.method === "GET") {
      const f = files[path];
      if (!f) return new Response("{}", { status: 404 });
      return new Response(JSON.stringify({ sha: f.sha, content: Buffer.from(f.text).toString("base64").replace(/(.{60})/g, "$1\n") }), { status: 200 });
    }
    const b = JSON.parse(init.body);
    puts.push({ path, body: b });
    if (conflicts > 0) {
      conflicts--;
      // someone else saved in between: the file changes under us
      files[path] = { text: JSON.stringify({ titles: { "other-conv": "From the phone" }, otherDevices: false }), sha: "x" + ++n };
      return new Response("{}", { status: 409 });
    }
    const cur = files[path];
    if (cur && b.sha !== cur.sha) return new Response("{}", { status: 409 });
    if (!cur && b.sha) return new Response("{}", { status: 422 });
    files[path] = { text: Buffer.from(b.content, "base64").toString("utf8"), sha: "s" + ++n };
    return new Response(JSON.stringify({ content: { sha: files[path].sha } }), { status: cur ? 200 : 201 });
  };
}
const req = (code, body, method = "POST") =>
  new Request("https://w.example/prefs", {
    method,
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "8.8.8.8", "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
const call = async (code, body, env = base) => {
  const r = await worker.fetch(req(code, body), env, { waitUntil() {} });
  return { status: r.status, j: await r.json() };
};

test("#194 pure: path, title cleaning, prefs cleaning, patch rules, merge", () => {
  assert.equal(prefsPath("deepesh"), "prefs/deepesh.json");
  assert.equal(cleanTitle("  my\n\tchat  "), "my chat");
  assert.equal(cleanTitle(5), "");
  assert.equal(cleanTitle("x".repeat(200)).length, PREFS_TITLE_MAX);
  assert.deepEqual(cleanPrefs({ otherDevices: "yes", titles: { "conv-1": "A", "bad key!": "B", "conv-2": "  " }, junk: 1 }), { titles: { "conv-1": "A" }, groups: {}, collapsed: [] });
  assert.deepEqual(cleanPrefs(null), { titles: {}, groups: {}, collapsed: [] });
  const many = {};
  for (let i = 0; i < PREFS_TITLES_MAX + 5; i++) many["conv-" + i] = "t" + i;
  const kept = Object.keys(cleanPrefs({ titles: many }).titles);
  assert.equal(kept.length, PREFS_TITLES_MAX);
  assert.equal(kept[0], "conv-5", "oldest names dropped first");
  assert.deepEqual(patchInput({}), { error: "no_patch" });
  assert.deepEqual(patchInput({ patch: { theme: "x" } }), { error: "unknown_setting", setting: "theme" });
  assert.deepEqual(patchInput({ patch: { otherDevices: "1" } }), { error: "bad_value", setting: "otherDevices" });
  assert.deepEqual(patchInput({ patch: { titles: { "bad key!": "x" } } }), { error: "bad_value", setting: "titles" });
  assert.deepEqual(patchInput({ patch: { titles: { "conv-1": 3 } } }), { error: "bad_value", setting: "titles" });
  assert.deepEqual(patchInput({ patch: { otherDevices: true, titles: { "conv-1": " Name ", "conv-2": null } } }), { patch: { otherDevices: true, titles: { "conv-1": "Name", "conv-2": "" } } });
  const m = mergePrefs({ titles: { a1b2: "Old", keep: "K" } }, { otherDevices: false, titles: { a1b2: "", newc: "N" } });
  assert.deepEqual(m, { otherDevices: false, titles: { keep: "K", newc: "N" }, groups: {}, collapsed: [] });
  const moved = mergePrefs({ titles: { aaaa: "1", bbbb: "2" } }, { titles: { aaaa: "1b" } });
  assert.deepEqual(Object.keys(moved.titles), ["bbbb", "aaaa"], "a renamed chat moves to the end (kept longest)");
  assert.equal(prefsOn(base), true);
  assert.equal(prefsOn({ ...base, PREFS: "off" }), false);
  assert.equal(prefsOn({ ...base, LOG_REPO_TOKEN: "" }), false);
});

test("#194 POST /prefs: nothing saved yet = off by default; set then get from another device", async () => {
  setup();
  let r = await call("owner-code", { op: "get" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.j.prefs, { titles: {}, groups: {}, collapsed: [] }, "no otherDevices value = off (owner decision #194 b)");
  r = await call("owner-code", { op: "set", patch: { otherDevices: true, titles: { "conv-1": "UART review" } } });
  assert.equal(r.status, 200);
  assert.equal(r.j.saved, true);
  assert.deepEqual(r.j.prefs, { otherDevices: true, titles: { "conv-1": "UART review" }, groups: {}, collapsed: [] });
  assert.equal(puts.length, 1);
  assert.equal(puts[0].path, "prefs/deepesh.json");
  assert.equal(puts[0].body.sha, undefined, "first save creates the file");
  const file = JSON.parse(files["prefs/deepesh.json"].text);
  assert.equal(file.person, "deepesh");
  assert.ok(!files["prefs/deepesh.json"].text.includes("owner-code"), "the access code is never stored");
  // "another device" = just another request with the same code
  r = await call("owner-code", { op: "get" });
  assert.deepEqual(r.j.prefs, { otherDevices: true, titles: { "conv-1": "UART review" }, groups: {}, collapsed: [] });
  assert.ok(r.j.updatedAt);
  // a second save sends the sha (update, not create)
  r = await call("owner-code", { op: "set", patch: { titles: { "conv-1": null } } });
  assert.deepEqual(r.j.prefs, { otherDevices: true, titles: {}, groups: {}, collapsed: [] });
  assert.ok(puts[1].body.sha, "update sends the sha");
  // other people have their own file
  r = await call("ravi-code", { op: "get" });
  assert.deepEqual(r.j.prefs, { titles: {}, groups: {}, collapsed: [] }, "readOnly code works and sees only its own settings");
});

test("#194 POST /prefs: a parallel save from another device is merged, not overwritten", async () => {
  setup({ conflicts: 1 });
  const r = await call("owner-code", { op: "set", patch: { titles: { "conv-9": "Mine" } } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.j.prefs, { otherDevices: false, titles: { "other-conv": "From the phone", "conv-9": "Mine" }, groups: {}, collapsed: [] });
  assert.equal(puts.length, 2, "retried once after the 409");
  setup({ conflicts: 5 });
  const r2 = await call("owner-code", { op: "set", patch: { otherDevices: true } });
  assert.equal(r2.status, 409);
  assert.equal(r2.j.error, "github_conflict");
});

test("#194 POST /prefs: errors, off switch, CORS preflight", async () => {
  setup();
  let r = await call("wrong", { op: "get" });
  assert.equal(r.status, 401);
  r = await call("owner-code", { op: "set", patch: { colour: "red" } });
  assert.equal(r.status, 400);
  assert.equal(r.j.error, "unknown_setting");
  r = await call("owner-code", { op: "nope" });
  assert.equal(r.status, 400);
  r = await call("owner-code", { op: "get" }, { ...base, PREFS: "off" });
  assert.deepEqual(r.j, { off: true });
  const bad = await worker.fetch(new Request("https://w.example/prefs", { method: "POST", headers: { Origin: "https://evil.example", "X-Access-Code": "owner-code" }, body: "{}" }), base, { waitUntil() {} });
  assert.equal(bad.status, 403);
  const pre = await worker.fetch(new Request("https://w.example/prefs", { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST" } }), base, { waitUntil() {} });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("Access-Control-Allow-Headers") || "", /X-Access-Code/);
});

/* ---------- web/prefs.js ---------- */
const SRC = fs.readFileSync(new URL("../../web/prefs.js", import.meta.url), "utf8");
function page(opts = {}) {
  const store = Object.assign({}, opts.local || {});
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
  const sent = [];
  let server = opts.server || { titles: {} };
  const timers = [];
  const ctx = {
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token", ...(opts.cfg || {}) },
    localStorage,
    fetch: async (url, init) => {
      const b = JSON.parse(init.body);
      sent.push({ url, code: init.headers["X-Access-Code"], body: b });
      if (opts.fail) throw new Error("offline");
      if (opts.old) return { ok: false, status: 404, json: async () => ({ error: "not_found" }) };
      if (b.op === "set" && opts.refuse && opts.refuse(b.patch)) return { ok: false, status: 400, json: async () => ({ error: "bad_value" }) };
      if (b.op === "set" && Object.keys(b.patch.titles || {}).length > 50) return { ok: false, status: 400, json: async () => ({ error: "too_many", max: 50 }) };
      if (b.op === "set") {
        const t = { ...(server.titles || {}) };
        for (const k in b.patch.titles || {}) { delete t[k]; if (b.patch.titles[k]) t[k] = b.patch.titles[k]; }
        server = { ...server, ...(typeof b.patch.otherDevices === "boolean" ? { otherDevices: b.patch.otherDevices } : {}), titles: t };
        return { ok: true, status: 200, json: async () => ({ saved: true, prefs: server }) };
      }
      return { ok: true, status: 200, json: async () => ({ prefs: server }) };
    },
    setTimeout: (f, ms) => { timers.push(f); return timers.length; },
    clearTimeout: () => {},
    setInterval: () => 0,
    addEventListener: () => {},
    document: { readyState: "complete", visibilityState: "visible", addEventListener: () => {} },
    Date,
    JSON,
    Promise,
    Error,
    Object,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const runTimers = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setImmediate(r));
      const t = timers.splice(0);
      t.forEach((f) => f());
      await new Promise((r) => setImmediate(r));
    }
  };
  return { P: ctx.AgentPrefs, store, sent, runTimers, server: () => server };
}

test("#194 web/prefs.js pure helpers", () => {
  const { P } = page({ cfg: { syncPrefs: false } });
  assert.equal(P.fp(""), "");
  assert.notEqual(P.fp("a-code"), P.fp("b-code"));
  assert.ok(!P.fp("secret-code").includes("secret"), "fingerprint never holds the code");
  assert.equal(P.otherValue({ otherDevices: true }, "0"), "1", "synced choice wins");
  assert.equal(P.otherValue({ otherDevices: false }, "1"), "0");
  assert.equal(P.otherValue({ titles: {} }, null), null, "no choice anywhere = leave it (off)");
  assert.deepEqual(JSON.parse(JSON.stringify(P.adoptLocal({ titles: {} }, "1"))), { otherDevices: true }, "first device's tick is sent up once");
  assert.equal(P.adoptLocal({ otherDevices: false }, "1"), null);
  assert.equal(P.adoptLocal({ titles: {} }, null), null);
  const a = P.applyPatch({ otherDevices: false, titles: { c1: "A", c2: "B" } }, { otherDevices: true, titles: { c1: "", c3: " C " } });
  assert.deepEqual(JSON.parse(JSON.stringify(a)), { otherDevices: true, titles: { c2: "B", c3: "C" }, groups: {}, collapsed: [] });
  const ap = P.addPatch({ titles: { c1: "x" } }, { otherDevices: false, titles: { c1: null } });
  assert.deepEqual(JSON.parse(JSON.stringify(ap)), { otherDevices: false, titles: { c1: "" } });
  assert.equal(P.isEmpty({ titles: {} }), true);
  assert.equal(P.isEmpty({ otherDevices: false }), false);
});

test("#194 web/prefs.js: a new device takes the person's synced settings (other devices + names)", async () => {
  const pg = page({ local: { agentAccessCode: "owner-code" }, server: { otherDevices: true, titles: { "conv-1": "UART review" } } });
  await pg.runTimers();
  assert.equal(pg.sent[0].body.op, "get");
  assert.equal(pg.sent[0].code, "owner-code");
  assert.equal(pg.store.agentOtherDevices, "1", "ticked on another device -> on here too");
  assert.equal(pg.P.title("conv-1"), "UART review");
  assert.equal(pg.P.state().status, "on");
});

test("#194 web/prefs.js: nothing synced and never ticked stays OFF; a tick on this browser is adopted once", async () => {
  let pg = page({ local: { agentAccessCode: "c" } });
  await pg.runTimers();
  assert.equal(pg.store.agentOtherDevices, undefined, "off by default for everyone");
  assert.equal(pg.sent.length, 1, "no write when there is nothing to send");
  pg = page({ local: { agentAccessCode: "c", agentOtherDevices: "1" } });
  await pg.runTimers();
  assert.equal(pg.sent[1].body.op, "set");
  assert.equal(pg.sent[1].body.patch.otherDevices, true);
  assert.equal(pg.server().otherDevices, true);
});

test("#196 web/prefs.js: rename is shown at once, sent, and an empty name removes it", async () => {
  const pg = page({ local: { agentAccessCode: "c" } });
  await pg.runTimers();
  pg.P.rename("conv-7", "  Timing   closure ");
  assert.equal(pg.P.title("conv-7"), "Timing closure", "shown before the Worker answers");
  await pg.runTimers();
  const set = pg.sent.find((s) => s.body.op === "set");
  assert.deepEqual(set.body.patch, { titles: { "conv-7": "Timing closure" } });
  assert.equal(pg.server().titles["conv-7"], "Timing closure");
  assert.equal(pg.P.state().pending, null, "nothing left to send");
  pg.P.rename("conv-7", "");
  await pg.runTimers();
  assert.equal(pg.P.title("conv-7"), "");
  assert.equal(pg.server().titles["conv-7"], undefined);
});

test("#194 web/prefs.js: offline changes are kept; old Worker / syncPrefs false = per browser", async () => {
  let pg = page({ local: { agentAccessCode: "c" }, fail: true });
  await pg.runTimers();
  pg.P.set({ otherDevices: true });
  await pg.runTimers();
  assert.equal(pg.store.agentOtherDevices, "1", "the page shows the change anyway");
  assert.equal(JSON.parse(JSON.stringify(pg.P.state().pending)).otherDevices, true, "kept to send later");
  pg = page({ local: { agentAccessCode: "c" }, old: true });
  await pg.runTimers();
  assert.equal(pg.P.state().status, "off", "Worker without /prefs");
  pg.P.rename("conv-1", "Local name");
  assert.equal(pg.P.title("conv-1"), "Local name", "still works on this browser");
  pg = page({ local: { agentAccessCode: "c" }, cfg: { syncPrefs: false } });
  await pg.runTimers();
  assert.equal(pg.sent.length, 0, "syncPrefs: false never calls the Worker");
});

test("#194 web/prefs.js: another access code never sees the previous code's cache", async () => {
  const pg = page({ local: { agentAccessCode: "a-code" }, server: { titles: { "conv-1": "A's chat" } } });
  await pg.runTimers();
  assert.equal(pg.P.title("conv-1"), "A's chat");
  pg.store.agentAccessCode = "b-code";
  assert.equal(pg.P.title("conv-1"), "", "cache belongs to the old code");
});

test("#196 rail.js titleOf: given name > first message > fallback", async () => {
  await import("../../web/rail.js");
  const R = globalThis.AgentRail;
  assert.equal(R.titleOf("Named", "first msg", "Chat 1"), "Named");
  assert.equal(R.titleOf("", "first msg", "Chat 1"), "first msg");
  assert.equal(R.titleOf("", "", "Chat 1"), "Chat 1");
  const src = fs.readFileSync(new URL("../../web/rail.js", import.meta.url), "utf8");
  assert.ok(src.includes("P().set({ otherDevices: els.other.checked })"), "sidebar tick-box is synced");
  assert.ok(src.includes("cfg.renameChats === false"), "rename has an off switch");
  const s2 = fs.readFileSync(new URL("../../web/sessions.js", import.meta.url), "utf8");
  assert.ok(s2.includes("window.AgentPrefs.set({ otherDevices: cb.checked })"), "History tick-box is synced");
  const html = fs.readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf('src="prefs.js"') > 0 && html.indexOf('src="prefs.js"') < html.indexOf('src="rail.js"'), "prefs.js loads before rail.js");
});

test("bug hunt 2026-12-13 web/prefs.js: 120 queued renames go out in chunks of 50, nothing stuck", async () => {
  const pg = page({ local: { agentAccessCode: "c" } });
  await pg.runTimers();
  const t = {};
  for (let i = 0; i < 120; i++) t["conv-" + i] = "Chat " + i;
  pg.P.set({ titles: t });
  for (let i = 0; i < 6; i++) await pg.runTimers();
  const sets = pg.sent.filter((s) => s.body.op === "set");
  assert.ok(sets.length >= 3, "3 requests, got " + sets.length);
  for (const s of sets) assert.ok(Object.keys(s.body.patch.titles || {}).length <= 50);
  assert.equal(Object.keys(pg.server().titles).length, 120, "all saved");
  assert.equal(pg.P.state().pending, null);
});

test("bug hunt 2026-12-13 web/prefs.js: a change the Worker refuses (400) is dropped, later changes still sync", async () => {
  const pg = page({ local: { agentAccessCode: "c" }, refuse: (p) => p.titles && "conv-bad" in p.titles });
  await pg.runTimers();
  pg.P.rename("conv-bad", "x");
  await pg.runTimers();
  assert.equal(pg.P.state().pending, null, "not retried forever");
  pg.P.rename("conv-ok1", "Fine");
  await pg.runTimers();
  assert.equal(pg.server().titles["conv-ok1"], "Fine", "sync keeps working");
  const P = pg.P;
  assert.deepEqual(JSON.parse(JSON.stringify(P.rest({ titles: { a: "1", b: "2" }, otherDevices: true }, { titles: { a: "1" }, otherDevices: true }))), { titles: { b: "2" } });
  assert.equal(Object.keys(P.chunk({ titles: Object.fromEntries([...Array(70)].map((_, i) => ["k" + i, "v"])) }).titles).length, 50);
});
