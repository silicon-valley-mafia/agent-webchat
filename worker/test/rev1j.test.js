// Agent review W15 (Deepesh 2026-12-14: yes + admin kill switch; never shorten long sessions): a dropped chat
// reconnects by itself through /resume (2, 5, 15 s), unsent messages are put back (never re-sent), every try is a
// normal /resume (code, end date, idle, ownership re-checked). Switch: person > people.json > AUTO_RECONNECT > on.
// Imported from pin.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { _resetConfigCache, normalizeConfig, reconnectFor, reconnectDelays, envAutoReconnect } from "../src/config.js";
import { applyAdminChange, adminView } from "../src/adminpage.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const src = fs.readFileSync(new URL("../../web/reconnect.js", import.meta.url), "utf8");
function load(extra = {}) {
  const g = { ...extra };
  g.window = g; g.globalThis = g;
  vm.runInNewContext(src, g);
  return g;
}

test("W15 pure (page): settings, retry rules, unsent texts", () => {
  const R = load().AgentReconnect;
  const plain = (x) => JSON.parse(JSON.stringify(x)); // other realm
  assert.deepEqual(plain(R.settingsFrom(undefined)), { on: true, delays: [2, 5, 15] }, "older Worker = on, default delays");
  assert.deepEqual(plain(R.settingsFrom({ on: false, delays: [1, 3] })), { on: false, delays: [1, 3] });
  assert.deepEqual(plain(R.settingsFrom({ on: true, delays: [0, "x", 999] }).delays), [2, 5, 15], "junk delays -> default");
  assert.equal(R.retryable(Object.assign(new Error("x"), { code: "bad_access_code", status: 401 })), false);
  assert.equal(R.retryable(Object.assign(new Error("x"), { code: "conversation_idle_expired", status: 410 })), false);
  assert.equal(R.retryable(Object.assign(new Error("x"), { code: "not_owner", status: 403 })), false);
  assert.equal(R.retryable(Object.assign(new Error("x"), { code: "code_expired", status: 403 })), false);
  assert.equal(R.retryable(Object.assign(new Error("x"), { code: "rate_limited", status: 429 })), true);
  assert.equal(R.retryable(Object.assign(new Error("x"), { code: "x", status: 502 })), true);
  assert.equal(R.retryable(new TypeError("Failed to fetch")), true, "network down");
  assert.equal(R.retryable(Object.assign(new Error("x"), { code: "not_current" })), false, "another chat is on screen");
  const acts = [
    { type: "message", from: { role: "user" }, text: "sent ok", channelData: { state: "sent" } },
    { type: "message", from: { role: "user" }, text: "lost one", channelData: { state: "send failed" } },
    { type: "message", from: { id: "u1" }, text: "in flight", channelData: { state: "sending" } },
    { type: "message", from: { role: "bot" }, text: "agent", channelData: { state: "send failed" } },
    { type: "message", from: { role: "user" }, text: "   ", channelData: { state: "send failed" } },
  ];
  assert.deepEqual(plain(R.unsentTexts(acts, "u1")), ["lost one", "in flight"]);
});

test("W15 page flow: only the chat on screen; retries a network error, stops on a refusal; unsent put back, never sent", async () => {
  const timers = [];
  const dispatched = [];
  const g = load({
    document: { getElementById: () => null },
    AGENT_WEBCHAT_CONFIG: {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
  });
  const R = g.AgentReconnect;
  const s = { conversationId: "C1", userId: "u1", store: { getState: () => ({ activities: [{ type: "message", from: { role: "user" }, text: "hello?", channelData: { state: "send failed" } }] }) } };
  const ns = { store: { dispatch: (a) => dispatched.push(a), getState: () => ({ sendBoxValue: "half typed" }) } };
  const answers = [() => Promise.reject(new TypeError("Failed to fetch")), () => Promise.resolve(ns)];
  let calls = 0;
  g.__agentWebchat = { cur: () => s, reconnect: (x) => { assert.equal(x, s); return answers[calls++](); } };
  R.status({ conversationId: "OTHER" }, 4); // not on screen
  assert.equal(R.state(), "");
  R.status(s, 2);
  assert.equal(R.state(), "", "online = nothing");
  R.status(s, 4);
  assert.equal(R.state(), "trying");
  assert.deepEqual(timers.map((t) => t.ms), [2000]);
  timers[0].fn(); await new Promise((r) => setImmediate(r));
  assert.deepEqual(timers.map((t) => t.ms), [2000, 5000], "network error -> next try after 5 s");
  timers[1].fn(); await new Promise((r) => setImmediate(r));
  assert.equal(R.state(), "", "reconnected");
  assert.equal(calls, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(dispatched)), [{ type: "WEB_CHAT/SET_SEND_BOX", payload: { text: "half typed\n\nhello?" } }], "put back after what was typed, not posted");
  R.status(s, 4);
  assert.equal(R.state(), "", "one round per connection");
  // review: a new connection of the SAME chat that drops at once continues the budget (no endless loop)
  const sB = { conversationId: "C1", userId: "u1" };
  let nB = 0;
  g.__agentWebchat = { cur: () => sB, reconnect: () => { nB++; return Promise.reject(new TypeError("down")); } };
  R.status(sB, 4);
  assert.equal(R.state(), "trying");
  assert.equal(timers.at(-1).ms, 15000, "continues with the 3rd delay, not from 2 s");
  timers.at(-1).fn(); await new Promise((r) => setImmediate(r));
  assert.equal(nB, 1);
  assert.equal(R.state(), "", "budget used up -> gives up");
  // refusal (idle expired / not yours) stops at once
  const s2 = { conversationId: "C2", userId: "u" };
  let n2 = 0;
  g.__agentWebchat = { cur: () => s2, reconnect: () => { n2++; return Promise.reject(Object.assign(new Error("ended"), { code: "conversation_idle_expired", status: 410 })); } };
  R.status(s2, 3);
  timers.at(-1).fn(); await new Promise((r) => setImmediate(r));
  assert.equal(n2, 1);
  assert.equal(R.state(), "");
  // kill switch from the Worker answer / config.js
  const g3 = load({ document: { getElementById: () => null }, AGENT_WEBCHAT_CONFIG: { autoReconnect: false }, setTimeout: () => 0, clearTimeout() {} });
  const s3 = { conversationId: "C3", userId: "u" };
  g3.__agentWebchat = { cur: () => s3, reconnect: () => assert.fail("must not reconnect") };
  g3.AgentReconnect.status(s3, 4);
  assert.equal(g3.AgentReconnect.state(), "");
});

test("W15 Worker: switch precedence person > people.json > AUTO_RECONNECT > on; delays configurable", () => {
  assert.deepEqual(reconnectFor({}, null, "x"), { on: true, delays: [2, 5, 15] });
  assert.equal(reconnectFor({ AUTO_RECONNECT: "off" }, {}, "x").on, false);
  assert.equal(envAutoReconnect({ AUTO_RECONNECT: "on" }), true);
  const cfg = normalizeConfig({ autoReconnect: false, people: { ravi: { autoReconnect: true }, asha: {} } });
  assert.equal(reconnectFor({}, cfg, "asha").on, false, "global off");
  assert.equal(reconnectFor({}, cfg, "ravi").on, false, "global OFF = kill switch, wins over the person");
  const cfg2 = normalizeConfig({ people: { ravi: { autoReconnect: true }, asha: { autoReconnect: false } } });
  assert.equal(reconnectFor({ AUTO_RECONNECT: "off" }, cfg2, "ravi").on, true, "person wins over the Worker var");
  assert.equal(reconnectFor({}, normalizeConfig({ autoReconnect: true, people: { asha: { autoReconnect: false } } }), "asha").on, false, "person off wins over global on");
  assert.deepEqual(reconnectDelays({ RECONNECT_DELAYS_SEC: "1, 4,9" }), [1, 4, 9]);
  for (const bad of ["0,5", "a", "1,2,3,4,5,6,7", "301"]) assert.deepEqual(reconnectDelays({ RECONNECT_DELAYS_SEC: bad }), [2, 5, 15], bad);
  assert.equal("autoReconnect" in normalizeConfig({ autoReconnect: "no" }), false);
});

test("W15 admin pure: setReconnect global / person / default; bad values refused; view shows it", () => {
  const raw = { people: { ravi: { name: "Ravi" } } };
  assert.equal(applyAdminChange(raw, { op: "setReconnect", scope: "global", on: false }).raw.autoReconnect, false);
  assert.equal(applyAdminChange(raw, { op: "setReconnect", scope: "person", id: "Ravi", on: false }).raw.people.ravi.autoReconnect, false);
  assert.equal("autoReconnect" in applyAdminChange({ autoReconnect: false }, { op: "setReconnect", scope: "global", on: null }).raw, false);
  assert.equal("autoReconnect" in applyAdminChange({ people: { ravi: { autoReconnect: true } } }, { op: "setReconnect", scope: "person", id: "ravi", on: null }).raw.people.ravi, false);
  assert.equal(applyAdminChange(raw, { op: "setReconnect", scope: "global", on: "yes" }).error, "bad_on");
  assert.equal(applyAdminChange(raw, { op: "setReconnect", scope: "agent", on: true }).error, "bad_scope");
  assert.deepEqual(raw, { people: { ravi: { name: "Ravi" } } }, "input not modified");
  const v = adminView({ autoReconnect: false, people: { ravi: { autoReconnect: true } } }, { ACCESS_CODE: "o" }, []);
  assert.equal(v.shared.autoReconnect, false);
  assert.equal(v.idle.people.find((p) => p.slug === "ravi").reconnect, true);
});

// ---------- through main.js ----------
let file, puts;
function setup(raw) {
  _resetRateLimiter();
  _resetConfigCache();
  puts = [];
  file = { text: JSON.stringify(raw || {}), sha: "s1" };
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/contents/config/people.json")) {
      if (init && init.method === "PUT") {
        const b = JSON.parse(init.body);
        puts.push(b);
        file = { text: Buffer.from(b.content, "base64").toString("utf8"), sha: "s" + (puts.length + 1) };
        return new Response(JSON.stringify({ commit: { sha: "c" + puts.length } }), { status: 200 });
      }
      const accept = (init && init.headers && (init.headers.Accept || init.headers.accept)) || "";
      if (/raw/.test(accept)) return new Response(file.text, { status: 200 });
      return new Response(JSON.stringify({ sha: file.sha, content: Buffer.from(file.text).toString("base64") }), { status: 200 });
    }
    if (u.includes("/tokens/generate")) return Response.json({ token: "dl-token", conversationId: "Conv-9", expires_in: 3600 });
    return new Response("{}", { status: 404 });
  };
}
const env = {
  ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "s", ACCESS_CODE: "owner-code", OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi" } }), ADMIN_PAGE_WHO: "admins",
  RATE_LIMIT_PER_MIN: "1000", API_RATE_LIMIT_PER_MIN: "1000", CONFIG_REPO: "o/cfg", CONFIG_BRANCH: "main",
  AGENT_SYSTEM_PAT: "t", PEOPLE_WRITE_TOKEN: "w", FILE_READ_TOKEN: "r", ADMIN_UNTIL: String(Date.now() + 15 * 60000),
};
const post = async (path, code, body) => {
  const r = await worker.fetch(new Request("https://w.example" + path, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "4.4.4.4", "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  }), env, { waitUntil() {} });
  return { status: r.status, j: await r.json().catch(() => ({})) };
};

test("W15 route: /token answer carries reconnect; owner kill switch in one click; delegated admin can't touch global/owner", async () => {
  setup({ people: { ravi: { adminPage: true } } });
  let t = await post("/token", "ravi-code");
  assert.equal(t.status, 200, JSON.stringify(t.j));
  assert.deepEqual(t.j.reconnect, { on: true, delays: [2, 5, 15] });
  assert.equal((await post("/admin", "ravi-code", { op: "setReconnect", scope: "global", on: false })).j.error, "owner_only");
  assert.equal((await post("/admin", "ravi-code", { op: "setReconnect", scope: "person", id: "deepesh", on: false })).j.error, "owner_only");
  const r = await post("/admin", "owner-code", { op: "setReconnect", scope: "global", on: false });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.match(puts.at(-1).message, /^admin: auto-reconnect global = off \(admin page, by deepesh\)$/);
  _resetConfigCache();
  t = await post("/token", "ravi-code");
  assert.equal(t.j.reconnect.on, false, "kill switch reaches the page");
  await post("/admin", "owner-code", { op: "setReconnect", scope: "person", id: "ravi", on: true });
  _resetConfigCache();
  assert.equal((await post("/token", "ravi-code")).j.reconnect.on, false, "global OFF still wins (kill switch)");
  await post("/admin", "owner-code", { op: "setReconnect", scope: "global", on: null });
  _resetConfigCache();
  assert.equal((await post("/token", "ravi-code")).j.reconnect.on, true, "per-person on once the kill switch is lifted");
});

test("W15 page wiring: app.js hook + reconnect entry keep the code private; index.html loads reconnect.js; admin card", () => {
  const app = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
  assert.ok(app.includes("window.AgentReconnect.status(s, st); // W15"));
  assert.ok(/reconnect: function \(s\) \{\n\s+if \(!s \|\| s !== current/.test(app), "only the chat on screen");
  assert.ok(app.includes("if (status) e.status = status;"));
  const html = fs.readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf('src="reconnect.js"') > html.indexOf('src="app.js"'));
  const adm = fs.readFileSync(new URL("../../web/admin.js", import.meta.url), "utf8");
  assert.ok(adm.includes("function reconnectCard(") && adm.includes('btn("\\u26d4 Off for everyone", false'));
  assert.ok(!/postActivity/.test(src), "reconnect.js never sends a message itself");
});

// Agent review W9 (owner yes 2026-12-14): /health says whether the ownership check is on; the admin page warns.
test("W9: /health ownerCheck on/off (never which secret); admin attention warns when off", async () => {
  const { default: idx, _resetRateLimiter: rr } = await import("../src/index.js");
  rr();
  const h = async (e) => (await (await idx.fetch(new Request("https://w.example/health"), e, { waitUntil() {} })).json());
  const base = { DIRECTLINE_SECRET: "s", ACCESS_CODE: "o", ALLOWED_ORIGINS: ORIGIN };
  assert.equal((await h(base)).ownerCheck, "off");
  const on = { ...base, OWNER_PEPPER: "p", LOG_REPO: "o/l", LOG_REPO_TOKEN: "t" };
  assert.equal((await h(on)).ownerCheck, "on");
  assert.equal((await h({ ...on, OWNERSHIP_CHECK: "off" })).ownerCheck, "off");
  assert.ok(!JSON.stringify(await h(base)).includes("PEPPER"), "no secret names in /health");
  const js = fs.readFileSync(new URL("../../web/admin.js", import.meta.url), "utf8");
  const g = { location: { hash: "" } };
  g.window = g;
  vm.runInNewContext(js, g);
  const A = g.AgentAdmin || g.AdminPage || Object.values(g).find((v) => v && typeof v.attention === "function");
  assert.ok(A, "admin api found");
  const items = JSON.parse(JSON.stringify(A.attention({}, { ok: true, ownerCheck: "off" }, null, Date.now())));
  assert.equal(items[0].level, "bad");
  assert.match(items[0].text, /ownership check is OFF/);
  assert.equal(JSON.parse(JSON.stringify(A.attention({}, { ok: true, ownerCheck: "on" }, null, Date.now()))).length, 0);
});

// Agent review W8 (owner yes 2026-12-14, "if you can do it on your own"): ids are stable on rename and never reused.
test("W8: removed id retired; same name again gets -2; rename keeps the id; duplicates refused", async () => {
  const { applyChange } = await import("../src/peopleadmin.js");
  const ctx = { taken: new Set(["deepesh"]), agentIds: ["github"] };
  const P = (name) => ({ name, agents: ["github"] });
  let r = applyChange({ people: {} }, { op: "save", person: P("Ravi Kumar"), codeHash: "a".repeat(64) }, ctx);
  assert.equal(r.slug, "ravi-kumar");
  assert.equal(applyChange(r.raw, { op: "save", person: P("ravi  kumar"), codeHash: "b".repeat(64) }, ctx).error, "exists", "same name refused");
  // rename keeps the id
  const ren = applyChange(r.raw, { op: "save", slug: "ravi-kumar", person: P("Ravi K") }, ctx);
  assert.equal(ren.slug, "ravi-kumar");
  assert.equal(ren.raw.people["ravi-kumar"].name, "Ravi K");
  assert.equal("ravi-k" in ren.raw.people, false);
  // someone new called "Ravi Kumar" while the renamed one (id ravi-kumar, name Ravi K) exists -> own id
  const other = applyChange(ren.raw, { op: "save", person: P("Ravi Kumar"), codeHash: "c".repeat(64) }, ctx);
  assert.equal(other.slug, "ravi-kumar-2");
  // and nobody may take the renamed person's new name
  assert.equal(applyChange(ren.raw, { op: "save", person: P("Ravi K"), codeHash: "d".repeat(64) }, ctx).error, "exists");
  // remove -> retired; same name later = new id, never the old one
  const rm = applyChange(r.raw, { op: "remove", slug: "ravi-kumar" }, ctx);
  assert.match(rm.raw.retired["ravi-kumar"], /^\d{4}-\d{2}-\d{2}$/);
  const again = applyChange(rm.raw, { op: "save", person: P("Ravi Kumar"), codeHash: "e".repeat(64) }, ctx);
  assert.equal(again.slug, "ravi-kumar-2");
  assert.equal(applyChange(again.raw, { op: "remove", slug: "ravi-kumar-2" }, ctx).raw.retired["ravi-kumar"] !== undefined, true, "old retirements kept");
  // a long name keeps 24 chars with the suffix
  const long = applyChange({ people: {}, retired: { "abcdefghijklmnopqrstuvwx": "2026-01-01" } }, { op: "save", person: P("abcdefghijklmnopqrstuvwxyz"), codeHash: "f".repeat(64) }, ctx);
  assert.equal(long.slug, "abcdefghijklmnopqrstuv-2");
  assert.equal(applyChange({ people: {} }, { op: "save", person: P("Deepesh"), codeHash: "a".repeat(64) }, ctx).error, "name_in_secret");
});

test("W8: a file person signs in with their id, shown with their name (rename-safe)", async () => {
  const { people } = await import("../src/index.js");
  const list = people({ ACCESS_CODE: "o", OWNER_NAME: "Deepesh", ACCESS_CODES: JSON.stringify({ c1: { name: "Ravi K", slug: "ravi-kumar" }, c2: { name: "Asha" }, c3: { name: "X", slug: "../bad" } }) });
  assert.deepEqual(list.map((p) => [p.name, p.slug]), [["Deepesh", "deepesh"], ["Ravi K", "ravi-kumar"], ["Asha", "asha"], ["X", "x"]]);
  assert.equal(list.some((p) => "id" in p), false);
  const main = fs.readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.ok(main.includes("codes[code] = { name, slug, agents:"));
});
