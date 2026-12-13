// Bug hunt 19 (2026-12-13): web/group.js glue, run in a vm with a fake page.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SRC = fs.readFileSync(new URL("../../web/group.js", import.meta.url), "utf8");

function el(tag) {
  return {
    tag, hidden: false, textContent: "", value: "", disabled: false, children: [], handlers: {}, attrs: {},
    style: { setProperty() {} }, classList: { add() {}, toggle() {} },
    set innerHTML(v) { this.children = []; }, get innerHTML() { return ""; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
    appendChild(c) { this.children.push(c); return c; },
    addEventListener(t, f) { (this.handlers[t] = this.handlers[t] || []).push(f); },
    fire(t, ev = {}) { (this.handlers[t] || []).forEach((f) => f({ preventDefault() {}, ...ev })); },
    focus() {}, remove() {}, click() {}, querySelector() { return el("q"); },
  };
}
const tick = () => new Promise((r) => setImmediate(r));

async function page({ failSendFor = "" } = {}) {
  const ids = {};
  const doc = { documentElement: el("html"), body: el("body"), createElement: (t) => el(t), getElementById: (id) => (ids[id] = ids[id] || el(id)) };
  const timers = new Map();
  let tid = 0, nid = 0;
  const logs = [], dls = [];
  const store = { agentAccessCode: "code" };
  const ctx = {
    document: doc, console,
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token" },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    setTimeout: (f) => { timers.set(++tid, f); return tid; },
    clearTimeout: (id) => { timers.delete(id); },
    crypto: { randomUUID: () => "u" + Math.random() },
    fetch: async (url, init) => {
      const path = String(url).replace("https://w.example", "");
      const agent = init.headers["X-Agent"];
      let body = {};
      if (path === "/agents") body = { agents: [{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }] };
      if (path === "/token") body = { token: "t-" + agent, conversationId: "c-" + agent, userId: "me-" + agent };
      if (path === "/log") { logs.push(agent); body = { logged: true, total: 1 }; }
      return { ok: true, status: 200, json: async () => body };
    },
    WebChat: {
      createDirectLine: (o) => {
        const dl = {
          agent: String(o.token).slice(2), subs: [], end() {},
          connectionStatus$: { subscribe() {} },
          activity$: { subscribe: (f) => dl.subs.push(f) },
          postActivity: (a) => ({ subscribe: (h) => { if (a.type === "message" && dl.agent === failSendFor && h && h.error) h.error(new Error("x")); } }),
        };
        dls.push(dl);
        return dl;
      },
      renderWebChat() {},
    },
    Blob,
    URL: { createObjectURL: (b) => { ctx.lastBlob = b; return "blob:x"; }, revokeObjectURL() {} },
  };
  ctx.addEventListener = () => {};
  ctx.window = ctx;
  ids.grp = el("grp");
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  for (let i = 0; i < 5; i++) await tick();
  ids.gagents.children[0].fire("click");
  ids.gagents.children[1].fire("click");
  ids.gstart.fire("click");
  for (let i = 0; i < 10; i++) await tick();
  const emit = (agent, text) => dls.find((d) => d.agent === agent).subs.forEach((f) => f({ type: "message", id: "m" + ++nid, text, from: { id: "bot", role: "bot" } }));
  const send = (text, to) => { ids.gto.value = to; ids.gto.fire("change"); ids.gtext.value = text; ids.gsend.fire("click"); };
  return { ctx, ids, timers, logs, emit, send };
}

test("bug hunt 19: a late reply is filed under the prompt the agent got, not under a later 'Only X' prompt", async () => {
  const p = await page();
  assert.equal(p.ctx.AgentGroup.state().group.members.length, 2);
  p.send("first question", "all");
  p.send("follow-up only for Beta", "b");
  p.emit("a", "Alpha answers question 1");
  p.emit("b", "Beta answers the follow-up");
  p.ids.gdown.fire("click");
  const md = await p.ctx.lastBlob.text();
  const q2 = md.indexOf("## 2.");
  const alpha = md.indexOf("Alpha answers question 1");
  assert.ok(q2 > 0 && alpha > 0 && alpha < q2, "Alpha's reply belongs under prompt 1:\n" + md);
  assert.ok(md.indexOf("Beta answers the follow-up") > q2);
});

test("bug hunt 19: a failed send stops that agent's timer (no later 'replied' + log for a message never sent)", async () => {
  const p = await page({ failSendFor: "a" });
  p.send("hello", "all");
  assert.equal(p.timers.size, 1, "only Beta's timer is still running");
  for (const f of [...p.timers.values()]) f();
  await tick();
  assert.deepEqual(p.logs, ["b"]);
});
