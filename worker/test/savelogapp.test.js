// The app.js chat-log glue (loggedMap / getLogged / setLogged / saveLog / scheduleLog) run for real in node:vm with
// fakes. Pattern from rescue87app.test.js: the functions are cut out of app.js and evaluated alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SRC = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");

function cut(name) {
  const start = SRC.indexOf("  function " + name + "(");
  assert.ok(start > 0, name + " not found in app.js");
  // stop at the next function or "// ---- section ----" header (scheduleLog is the last function of its section)
  const ends = ["\n  function ", "\n  // ---"].map((m) => SRC.indexOf(m, start + 10)).filter((i) => i > 0);
  return SRC.slice(start, Math.min(...ends));
}

/** replies: list of what each /log call answers — an object (JSON body) or an Error (network failure). */
function sandbox(replies = []) {
  const store = {};
  const log = { bodies: [], states: [], timers: [], notes: [], keepalive: [] };
  let pending = [];
  const ctx = {
    codeOf: (s) => (s && s.code) || "", // W11: app.js reads the code through codeOf()
    K: { logged: "agentLogged" },
    LOG_DEBOUNCE_MS: 4000,
    base: "https://worker.example",
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    setLogState: (t) => log.states.push(t || ""),
    showLogNotes: (s, j) => log.notes.push(j),
    clearTimeout: () => {},
    setTimeout: (fn, ms) => { log.timers.push({ fn, ms }); return log.timers.length; },
    fetch: (url, opts) => {
      log.bodies.push(JSON.parse(opts.body));
      log.keepalive.push(opts.keepalive);
      const r = replies.length ? replies.shift() : { logged: true, total: 0 };
      // Replies are released by release() so tests can call saveLog while one is in flight.
      return new Promise((res, rej) => pending.push(() => (r instanceof Error ? rej(r) : res({ json: () => Promise.resolve(r) }))));
    },
    log, store,
  };
  vm.createContext(ctx);
  vm.runInContext(
    "var current; " + ["loggedMap", "getLogged", "setLogged", "saveLog", "scheduleLog"].map(cut).join("\n") +
    "\nthis.saveLog = saveLog; this.scheduleLog = scheduleLog; this.getLogged = getLogged; this.setLogged = setLogged; this.loggedMap = loggedMap;" +
    "\nthis.setCurrent = function (s) { current = s; };", ctx);
  const s = { conversationId: "Conv-1", userId: "dl_u", code: "c" };
  ctx.setCurrent(s);
  const release = async () => { const p = pending; pending = []; p.forEach((f) => f()); for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
  return { ctx, s, log, release, store };
}

test("normal save: sends since = messages already written, stores the new total, says Saved ✓", async () => {
  const { ctx, s, log, release } = sandbox([{ logged: true, total: 3, more: false }]);
  ctx.setLogged("Conv-1", 1);
  const p = ctx.saveLog(s);
  assert.equal(log.states.at(-1), "Saving…");
  await release(); await p;
  assert.equal(log.bodies[0].since, 1);
  assert.equal(log.bodies[0].conversationId, "Conv-1");
  assert.equal(ctx.getLogged("Conv-1"), 3);
  assert.equal(log.states.at(-1), "Saved ✓");
  assert.equal(log.timers.length, 0, "nothing left to do");
  assert.equal(s.saving, null);
});

test("more pages → goes again after 300 ms; the next call sends the new since", async () => {
  const { ctx, s, log, release } = sandbox([{ logged: true, total: 50, more: true }, { logged: true, total: 60, more: false }]);
  ctx.saveLog(s); await release();
  assert.equal(log.timers.length, 1);
  assert.equal(log.timers[0].ms, 300);
  log.timers[0].fn(); await release();
  assert.equal(log.bodies[1].since, 50);
  assert.equal(ctx.getLogged("Conv-1"), 60);
  assert.equal(log.states.at(-1), "Saved ✓");
});

test("a message arriving during a save is not lost: one fetch at a time, then a follow-up save", async () => {
  const { ctx, s, log, release } = sandbox([{ logged: true, total: 2 }, { logged: true, total: 3 }]);
  const p1 = ctx.saveLog(s);
  const p2 = ctx.saveLog(s);
  assert.equal(p1, p2, "second call joins the running save");
  assert.equal(log.bodies.length, 1, "no second fetch while one is running");
  await release();
  assert.equal(log.states.at(-1), "Saving…", "still saving: new messages pending");
  assert.equal(log.timers.length, 1);
  log.timers[0].fn(); await release();
  assert.equal(log.bodies[1].since, 2);
  assert.equal(log.states.at(-1), "Saved ✓");
});

test("BUG B: message arrives while a save answers 'empty' (first message not in Direct Line yet) → follow-up save still runs", async () => {
  const { ctx, s, log, release } = sandbox([{ logged: false, reason: "empty" }, { logged: true, total: 1 }]);
  ctx.saveLog(s);
  ctx.saveLog(s); // the first message lands while the save is in flight
  await release();
  assert.equal(log.timers.length, 1, "a follow-up save must be scheduled");
  log.timers[0].fn(); await release();
  assert.equal(ctx.getLogged("Conv-1"), 1);
});

test("'empty' with nothing new arriving → no follow-up loop", async () => {
  const { ctx, s, log, release } = sandbox([{ logged: false, reason: "empty" }]);
  ctx.saveLog(s); await release();
  assert.equal(log.timers.length, 0);
  assert.equal(log.states.at(-1), "");
});

test("Worker error (502 with total) → keeps what was written, says Not saved, does NOT retry in a loop", async () => {
  const { ctx, s, log, release } = sandbox([{ logged: false, error: "github_error", total: 4 }]);
  ctx.saveLog(s); await release();
  assert.equal(ctx.getLogged("Conv-1"), 4);
  assert.equal(log.states.at(-1), "Not saved");
  assert.equal(s.dirty, true, "next activity retries");
  assert.equal(log.timers.length, 0);
});

test("network failure → Not saved, count unchanged, no loop", async () => {
  const { ctx, s, log, release } = sandbox([new TypeError("Failed to fetch")]);
  ctx.setLogged("Conv-1", 2);
  ctx.saveLog(s); await release();
  assert.equal(ctx.getLogged("Conv-1"), 2);
  assert.equal(log.states.at(-1), "Not saved");
  assert.equal(s.dirty, true, "page close / chat switch / reconnect retry only when dirty");
  assert.equal(log.timers.length, 0);
  assert.equal(s.saving, null);
});

test("logging_disabled → no further requests for this session", async () => {
  const { ctx, s, log, release } = sandbox([{ logged: false, reason: "logging_disabled" }]);
  ctx.saveLog(s); await release();
  ctx.saveLog(s); // not awaited: with the bug its reply never comes
  assert.equal(log.bodies.length, 1);
  await release();
  assert.equal(s.loggingDisabled, true);
});

test("agentFiles / routeCheck in the reply reach showLogNotes", async () => {
  const { ctx, s, log, release } = sandbox([{ logged: true, total: 1, agentFiles: { saved: 1 } }, { logged: true, total: 1 }]);
  ctx.saveLog(s); await release();
  assert.equal(log.notes.length, 1);
  ctx.saveLog(s); await release();
  assert.equal(log.notes.length, 1, "plain reply → no banner call");
});

test("page closing (keepalive) is sent even while a save runs", async () => {
  const { ctx, s, log, release } = sandbox();
  ctx.saveLog(s);
  ctx.saveLog(s, { keepalive: true });
  assert.equal(log.bodies.length, 2);
  assert.deepEqual(log.keepalive, [false, true]);
  await release();
});

test("BUG A: the 100-conversation memory drops the least recently SAVED chat, not the first ever created", () => {
  const { ctx } = sandbox();
  for (let i = 0; i < 100; i++) ctx.setLogged("c" + i, i + 1);
  ctx.setLogged("c0", 500); // the oldest chat is still in use
  ctx.setLogged("c100", 1); // 101st conversation → one must go
  assert.equal(Object.keys(ctx.loggedMap()).length, 100);
  assert.equal(ctx.getLogged("c0"), 500, "active chat kept (else its whole log is re-sent from message 0)");
  assert.equal(ctx.getLogged("c1"), 0, "least recently saved one dropped");
  assert.equal(ctx.getLogged("c100"), 1);
});

test("broken stored value → starts empty instead of throwing", () => {
  const { ctx, store } = sandbox();
  store.agentLogged = "{not json";
  assert.deepEqual({ ...ctx.loggedMap() }, {});
  assert.equal(ctx.getLogged("x"), 0);
  ctx.setLogged("x", 2);
  assert.equal(ctx.getLogged("x"), 2);
});

test("same trim in the 'chat cleared at' markers: clearing an old chat again keeps its marker (else hidden messages return)", () => {
  const store = {};
  const ctx = {
    codeOf: (s) => (s && s.code) || "", // W11: app.js reads the code through codeOf()
    K: { cleared: "agentCleared" },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    jsonGet: (st, k, d) => { try { return JSON.parse(st.getItem(k)) || d; } catch (e) { return d; } },
  };
  vm.createContext(ctx);
  vm.runInContext(cut("clearedAt") + "\n" + cut("setCleared") + "\nthis.clearedAt = clearedAt; this.setCleared = setCleared;", ctx);
  const S = (id) => ({ conversationId: id });
  for (let i = 0; i < 100; i++) ctx.setCleared(S("c" + i), 1000 + i);
  ctx.setCleared(S("c0"), 5000); // cleared again today
  ctx.setCleared(S("c100"), 6000);
  assert.equal(ctx.clearedAt(S("c0")), 5000);
  assert.equal(ctx.clearedAt(S("c1")), 0, "idle one dropped");
  assert.equal(ctx.clearedAt(S("c100")), 6000);
  ctx.setCleared(S("c100"), 0); // "show all again"
  assert.equal(ctx.clearedAt(S("c100")), 0);
  assert.equal(Object.keys(JSON.parse(store.agentCleared)).length, 99);
});
import "./outgoingapp.test.js"; // outgoing attachments (prepareOutgoing + real files.js), pastedName, agent-error hint
