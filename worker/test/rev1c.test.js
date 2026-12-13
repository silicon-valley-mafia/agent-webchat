// Agent review 2026-12-13, batch C (TODO-6 REV1): W17 chat switch, W19 queue on New chat, W14a failed send gives
// back the one-shot pin + header count, W20 admin keeps other rows' edits, W23 export says when it was cut,
// W13d letterKey linear. Imported by pin.test.js (CI list in worker.yml).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker, { _resetRateLimiter, DL_MAX_PAGES, PARTIAL_NOTE } from "../src/index.js";
import { saveExport } from "../src/save.js";
import "../../web/admin.js";
import "../../web/ui.js";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

/** A tiny browser-like global: localStorage, events, an optional fake document + fetch. */
function browser({ store = {}, cfg = {}, doc = null, fetch = null, extra = {} } = {}) {
  const et = new EventTarget();
  const data = { ...store };
  const win = {
    AGENT_WEBCHAT_CONFIG: cfg,
    localStorage: {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); },
      removeItem: (k) => { delete data[k]; },
    },
    addEventListener: et.addEventListener.bind(et),
    removeEventListener: et.removeEventListener.bind(et),
    dispatchEvent: et.dispatchEvent.bind(et),
    CustomEvent, EventTarget, Headers, Promise, JSON, Date, setTimeout, clearTimeout, setInterval: () => 0, console,
    ...extra,
  };
  if (doc) win.document = doc;
  if (fetch) win.fetch = fetch;
  win.window = win;
  vm.createContext(win);
  win.__data = data;
  win.run = (f) => vm.runInContext(web(f), win, { filename: f });
  win.chat = (conversationId) => win.dispatchEvent(new CustomEvent("agentwebchat:chat", { detail: { conversationId } }));
  return win;
}

function fakeDoc() {
  const props = {};
  const classes = new Set();
  return {
    readyState: "complete",
    title: "",
    getElementById: () => null,
    createElement: () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {} }),
    addEventListener() {},
    documentElement: {
      style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } },
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
    },
    _props: props,
  };
}

test("W17 agents.js: switching chats shows THAT chat's agent (title colour), unknown chat leaves it", async () => {
  const doc = fakeDoc();
  const agents = [{ id: "a1", name: "One", color: "#111111" }, { id: "a2", name: "Two", color: "#222222" }];
  const w = browser({
    store: { agentAccessCode: "c", agentConvAgent: JSON.stringify({ conv1: "a1", conv2: "a2" }) },
    cfg: { tokenEndpoint: "https://w.example/token" },
    doc,
    fetch: async () => new Response(JSON.stringify({ agents, default: "a1" }), { status: 200 }),
  });
  w.run("agents.js");
  for (let i = 0; i < 20 && !w.AgentAgents.state().enabled; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(w.AgentAgents.state().enabled, true);
  w.chat("conv2");
  assert.equal(w.AgentAgents.state().current, "a2");
  assert.equal(doc._props["--aw-agent"], "#222222");
  w.chat("conv1");
  assert.equal(w.AgentAgents.state().current, "a1");
  assert.equal(doc._props["--aw-agent"], "#111111");
  w.chat("unknown-conv");
  assert.equal(w.AgentAgents.state().current, "a1", "no remembered agent -> unchanged");
});

test("W17 feedback.js: the feedback form offers the chat on screen", () => {
  const w = browser({ store: { agentConvAgent: JSON.stringify({ conv2: "a2" }) } });
  w.run("feedback.js");
  w.chat("conv2");
  assert.equal(w.AgentFeedback.last.conversationId, "conv2");
  assert.equal(w.AgentFeedback.last.agent, "a2");
  w.chat("conv9");
  assert.deepEqual({ ...w.AgentFeedback.last }, { agent: "", conversationId: "conv9" });
});

test("W17 thinking.js: the 💭 box follows the chat on screen", () => {
  const w = browser();
  w.run("thinking.js");
  const seen = [];
  w.AgentThinking.show = (c) => seen.push(c);
  w.chat("conv2");
  w.chat("");
  assert.deepEqual(seen, ["conv2", ""]);
  assert.match(web("thinking.js"), /if \(!shown\) \{ if \(box\) box\.hidden = true; return; \}/, "an empty chat hides the old box");
});

test("W17/W19 app.js: start + swap announce the chat; start repaints the queue", () => {
  const src = web("app.js");
  const start = src.slice(src.indexOf("switchStaged(previous, s);"), src.indexOf("paintWho(s);"));
  assert.match(start, /if \(Q\) Q\.paint\(s\);/, "W19: New chat / resume repaints the queue chips");
  assert.match(start, /chatShown\(s\);/);
  const swap = src.slice(src.indexOf("function swap(s)"), src.indexOf("function chatShown"));
  assert.match(swap, /chatShown\(s\);/);
  assert.match(src, /dispatchEvent\(new CustomEvent\("agentwebchat:chat"/);
  assert.match(web("pin.js"), /addEventListener\("agentwebchat:chat"/, "pin editor follows too");
});

function pinAndHeader() {
  const w = browser({
    cfg: {},
    extra: { WebChat: { createDirectLine: () => ({ postActivity: (a) => a }) } },
  });
  w.run("pin.js");
  w.run("header.js");
  w.AgentHeader.remember("tok", "c1", {});
  w.AgentPin.set("_", { text: "RULES", mode: "once", on: true });
  const dl = w.WebChat.createDirectLine({ token: "tok" });
  return { w, dl };
}

test("W14a: a rejected send gives back the one-shot pin and the header count (once)", () => {
  const { w, dl } = pinAndHeader();
  const sent = dl.postActivity({ type: "message", text: "hi" });
  assert.match(JSON.stringify(sent), /RULES/, "the pin went with the message");
  assert.equal(w.AgentPin.get("_").on, false, "one-shot pin consumed");
  assert.equal(w.AgentHeader.count("c1"), 1);
  assert.equal(w.AgentHeader.undoLast("c1"), true);
  assert.equal(w.AgentPin.get("_").on, true, "pin given back for the retry");
  assert.equal(w.AgentHeader.count("c1"), 0, "header count given back");
  assert.equal(w.AgentHeader.undoLast("c1"), false, "only once per send");
  assert.equal(w.AgentHeader.count("c1"), 0);
  // the retry carries the pin again
  assert.match(JSON.stringify(dl.postActivity({ type: "message", text: "hi" })), /RULES/);
});

test("W14a: an edited pin is not switched back on; another conversation is not touched", () => {
  const { w, dl } = pinAndHeader();
  dl.postActivity({ type: "message", text: "hi" });
  w.AgentPin.set("_", { text: "NEW TEXT", mode: "once", on: false });
  assert.equal(w.AgentHeader.undoLast("c1"), true);
  assert.equal(w.AgentPin.get("_").on, false, "edited meanwhile -> left off");
  dl.postActivity({ type: "message", text: "again" });
  assert.equal(w.AgentHeader.undoLast("c2"), false, "other conversation");
  assert.match(web("app.js"), /function sendRejected\(s\) \{[\s\S]{0,300}H\.undoLast\(s\.conversationId\)/);
});

test("W20 admin keptEdits: other rows' edits survive, the saved row and untouched fields do not", () => {
  const A = globalThis.AgentAdmin;
  const painted = { "lookrows|a1|0": "One", "lookrows|a1|1": "#111111", "lookrows|a2|0": "Two", "lookrows|a2|1": "#000000", "idlerows|g|0": "4" };
  const now = { "lookrows|a1|0": "One!", "lookrows|a1|1": "#111111", "lookrows|a2|0": "Two", "lookrows|a2|1": "#ff0000", "idlerows|g|0": "4", "lookrows|a3|0": "new" };
  assert.deepEqual(A.keptEdits(painted, now, "lookrows|a1"), { "lookrows|a2|1": "#ff0000" });
  assert.deepEqual(A.keptEdits(painted, now, ""), { "lookrows|a1|0": "One!", "lookrows|a2|1": "#ff0000" });
  assert.deepEqual(A.keptEdits({}, now, ""), {}, "nothing painted yet -> nothing kept");
  const src = web("admin.js");
  assert.match(src, /var keep = api\.keptEdits\(painted, snapshot\(\), savedRow\);[\s\S]{0,80}paint\(\);[\s\S]{0,120}painted = snapshot\(\);\s*if \(putBack\(keep\)\)/);
});

test("W13d letterKey: link-target strip is linear and still drops targets", () => {
  const U = globalThis.AgentUI;
  assert.equal(U.letterKey("see [the docs](https://x.example/a_b) now"), "seethedocsnow");
  const big = "](".repeat(15000);
  const t0 = Date.now();
  U.letterKey(big);
  U.letterKey("a" + big + "b");
  assert.ok(Date.now() - t0 < 60, "took " + (Date.now() - t0) + " ms");
});

const ORIGIN = "https://silicon-valley-mafia.github.io";
const env = { ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "s", ACCESS_CODE: "open-sesame", OWNER_NAME: "Deepesh" };
function msg(i) {
  return { id: "m" + i, type: "message", text: "msg " + i, timestamp: new Date(Date.UTC(2026, 10, 26, 20, 0, i)).toISOString(), from: { id: i % 2 ? "bot" : "dl_abc", role: i % 2 ? "bot" : "user" } };
}
function exportReq() {
  return new Request("https://w.example/export", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": "open-sesame", "CF-Connecting-IP": "9.9.9.8", "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId: "Conv-123-in" }),
  });
}
function dl(endless) {
  globalThis.fetch = async (url) => {
    const m = /watermark=(\d+)/.exec(url);
    const n = m ? Number(m[1]) : 0;
    if (!endless && n >= 2) return Response.json({ activities: [], watermark: String(n) });
    return Response.json({ activities: [msg(n)], watermark: String(n + 1) });
  };
}
beforeEach(() => _resetRateLimiter());

test("W23 /export: cut at DL_MAX_PAGES -> partial: true + a warning on top of the file", async () => {
  dl(true);
  const j = await (await worker.fetch(exportReq(), env)).json();
  assert.equal(j.partial, true);
  assert.ok(j.markdown.startsWith(PARTIAL_NOTE), j.markdown.slice(0, 80));
  assert.match(PARTIAL_NOTE, new RegExp(DL_MAX_PAGES + " Direct Line pages"));
  dl(false);
  const k = await (await worker.fetch(exportReq(), env)).json();
  assert.equal(k.partial, undefined);
  assert.ok(!k.markdown.includes("Incomplete"));
});

test("W23 /save passes partial on; the page says so", async () => {
  globalThis.fetch = async (url, init = {}) => (init.method === "PUT" ? Response.json({ content: { sha: "s" }, commit: { sha: "c" } }, { status: 201 }) : new Response("", { status: 404 }));
  const e = { LOG_REPO: "o/logs", LOG_REPO_TOKEN: "t" };
  const exp = { markdown: "x", filename: "a.md", folder: "logs/2026-11-27/1700-deepesh--Conv-9-in", partial: true };
  const r = await saveExport(e, exp, { slug: "deepesh" });
  assert.equal(r.saved, true);
  assert.equal(r.partial, true);
  const r2 = await saveExport(e, { ...exp, partial: undefined }, { slug: "deepesh" });
  assert.equal(r2.partial, undefined);
  const w = browser();
  w.run("save.js");
  assert.match(w.AgentSave.message({ saved: true, status: "created", path: "p", partial: true }, 200), /newest messages may be missing/);
  assert.doesNotMatch(w.AgentSave.message({ saved: true, status: "created", path: "p" }, 200), /missing/);
  assert.match(web("app.js"), /if \(j\.partial\) notice\(PARTIAL_TEXT/);
});
