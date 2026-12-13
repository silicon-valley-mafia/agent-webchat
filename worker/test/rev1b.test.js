// Agent review 2026-12-13 (TODO-6 REV1), batch B (chat page): W12 Forget code, W14 failed send, W16 device clock,
// W18 Stop per chat. Pieces of web/app.js are cut out and run in node:vm (pattern of outgoingapp.test.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker, { _resetRateLimiter } from "../src/index.js";

const APP = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
const STOP = fs.readFileSync(new URL("../../web/stop.js", import.meta.url), "utf8");

function cut(name) {
  const start = APP.indexOf("  function " + name + "(");
  assert.ok(start > 0, name + " not found in app.js");
  const ends = ["\n  function ", "\n  // ---", "\n  el.", "\n  var "].map((m) => APP.indexOf(m, start + 10)).filter((i) => i > 0);
  return APP.slice(start, Math.min(...ends));
}
function run(names, extra = {}, prelude = "") {
  const ctx = { codeOf: (s) => (s && s.code) || "", Date, Math, isFinite, clearTimeout, ...extra };
  vm.createContext(ctx);
  vm.runInContext(prelude + names.map(cut).join("\n") + "\n" + names.map((n) => "this." + n + " = " + n + ";").join(" "), ctx);
  return ctx;
}

test("W16: replay is decided on the server clock (a fast or slow device clock no longer matters)", () => {
  const c = run(["clockSkew", "isReplay"]);
  const server = Date.parse("2026-12-13T16:00:00Z");
  const fast = server + 10 * 60000; // device 10 min ahead
  const t = { serverNow: server };
  const s = { startedAt: fast, clockSkew: c.clockSkew(t, fast) };
  assert.equal(s.clockSkew, -600000);
  const newReply = { timestamp: new Date(server + 2000).toISOString() };
  const history = { timestamp: new Date(server - 3600000).toISOString() };
  assert.equal(c.isReplay(s, newReply), false, "a new reply is NOT history (old code: 9 min 'in the past' -> replay)");
  assert.equal(c.isReplay(s, history), true);
  const slow = server - 10 * 60000;
  const s2 = { startedAt: slow, clockSkew: c.clockSkew(t, slow) };
  assert.equal(c.isReplay(s2, { timestamp: new Date(server - 120000).toISOString() }), true, "history 2 min old is still history on a slow clock");
  assert.equal(c.clockSkew({}, 5), 0, "no serverNow (old Worker) -> device clock, as before");
  assert.equal(c.isReplay({ startedAt: server }, {}), false, "no timestamp -> not history");
});

test("W16: /token answers serverNow", async () => {
  _resetRateLimiter();
  globalThis.fetch = async () => Response.json({ token: "t", conversationId: "C1", expires_in: 1800 });
  const before = Date.now();
  const r = await worker.fetch(new Request("https://w.example/token", { method: "POST", headers: { Origin: "https://o.example", "X-Access-Code": "c", "Content-Type": "application/json" }, body: "{}" }),
    { ALLOWED_ORIGINS: "https://o.example", DIRECTLINE_SECRET: "s", ACCESS_CODE: "c" });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.ok(j.serverNow >= before && j.serverNow <= Date.now());
});

test("W14: a rejected send stops 'Agent is working' (one rejected of two queued keeps it running)", () => {
  const log = { paint: 0, notices: [] };
  const c = run(["sendRejected"], { paintWork: () => log.paint++, notice: (t) => log.notices.push(t) }, "var current = null;\n");
  const s = { pendingSince: 123, queued: 2, replyTimer: null };
  vm.runInContext("current = null;", c);
  c.sendRejected(s);
  assert.equal(s.pendingSince, 123, "still waiting for the other message");
  assert.equal(s.queued, 1);
  c.sendRejected(s);
  assert.equal(s.pendingSince, 0, "nothing left in flight");
  const idle = { pendingSince: 0, queued: 0 };
  c.sendRejected(idle);
  assert.equal(idle.queued, 0, "no-op when nothing is pending");
  assert.match(APP, /if \(type === "DIRECT_LINE\/POST_ACTIVITY_REJECTED" && s\) \{ sendRejected\(s\); return next\(action\); \}/, "wired into the store middleware");
});

test("W12: Forget code removes every agent* key except this device's look", () => {
  const c = run(["forgetLocal"], {}, "var FORGET_KEEP = { agentTheme: 1, agentSkin: 1, agentWidth: 1, agentNotify: 1 };\n");
  const data = new Map(Object.entries({
    agentAccessCode: "x", "agentDraft:Conv1": "hi", agentPins: "{}", agentThinking: "{}", agentRailMeta: "{}", agentPrefs: "{}",
    agentTheme: "dark", agentSkin: "focus", agentWidth: "wide", agentNotify: "on", otherSite: "keep",
  }));
  const store = { get length() { return data.size; }, key: (i) => [...data.keys()][i] ?? null, removeItem: (k) => data.delete(k) };
  assert.equal(c.forgetLocal(store), 6);
  assert.deepEqual([...data.keys()].sort(), ["agentNotify", "agentSkin", "agentTheme", "agentWidth", "otherSite"]);
  const h = APP.slice(APP.indexOf("el.forget.addEventListener"), APP.indexOf("el.forget.addEventListener") + 400);
  assert.match(h, /forgetLocal\(localStorage\)/);
  assert.match(h, /forgetLocal\(sessionStorage\)/);
});

test("W18: Stop in one chat hides only that chat's replies", () => {
  const stores = [];
  const W = {
    createStore: (...args) => { const mws = args.slice(1); const st = { mws, dispatch() {} }; stores.push(st); return st; },
    renderWebChat: (p) => p,
  };
  const ctx = { codeOf: (s) => (s && s.code) || "", WebChat: W, AGENT_WEBCHAT_CONFIG: {}, document: { getElementById: () => null } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(STOP, ctx);
  const A = ctx.AgentStop;
  const s1 = W.createStore({}), s2 = W.createStore({});
  const feed = (store, act) => store.mws.at(-1)()(() => {})({ type: "DIRECT_LINE/INCOMING_ACTIVITY", payload: { activity: act } });
  const user = (id) => ({ type: "message", id, from: { role: "user" } });
  const bot = (id, re) => ({ type: "message", id, replyToId: re, from: { role: "bot" } });
  feed(s1, user("u1")); feed(s2, user("u2"));
  A.stop(A.stateFor(s1));
  feed(s1, bot("b1", "u1")); feed(s2, bot("b2", "u2"));
  const hide1 = W.renderWebChat({ store: s1 }).activityMiddleware()(() => "shown");
  const hide2 = W.renderWebChat({ store: s2 }).activityMiddleware()(() => "shown");
  assert.equal(hide1({ activity: bot("b1", "u1") }), false, "chat 1: stopped reply hidden");
  assert.equal(hide2({ activity: bot("b2", "u2") }), "shown", "chat 2 untouched (old code: one global state)");
  assert.notEqual(A.stateFor(s1), A.stateFor(s2));
});
