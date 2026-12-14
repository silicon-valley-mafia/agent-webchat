// 2026-12-14 (Deepesh: "regardless of whatever Microsoft throws at us we must be able to run"): when the chat
// connection fails, the banner says in plain words WHO is down (your internet / the Worker / Microsoft).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../../web/extras.js", import.meta.url), "utf8");
const appSrc = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");

function el(tag) {
  const e = {
    tagName: tag, children: [], dataset: {}, style: {}, textContent: "", parentNode: null,
    get firstChild() { return e.children[0] || null; },
    appendChild(c) { c.parentNode = e; e.children.push(c); return c; },
    insertBefore(c, ref) { c.parentNode = e; const i = ref ? e.children.indexOf(ref) : -1; if (i < 0) e.children.push(c); else e.children.splice(i, 0, c); return c; },
    remove() { if (e.parentNode) e.parentNode.children.splice(e.parentNode.children.indexOf(e), 1); e.parentNode = null; },
    querySelector(sel) { const cls = sel.replace(/^\./, ""); const walk = (n) => { for (const c of n.children) { if (c.className === cls) return c; const f = walk(c); if (f) return f; } return null; }; return walk(e); },
    setAttribute() {}, addEventListener() {},
    set innerHTML(v) { e.children = []; }, get innerHTML() { return ""; },
  };
  return e;
}

function page({ down = [], cfg = {} } = {}) {
  const calls = [];
  const body = el("body");
  const document = { body, readyState: "complete", createElement: el, getElementById: () => null, addEventListener() {}, querySelector: () => null };
  const fetch = (url, opts) => {
    calls.push({ url: String(url), opts });
    if (down.some((d) => String(url).startsWith(d))) return Promise.reject(new TypeError("Failed to fetch"));
    return Promise.resolve({ ok: true, status: 200, json: async () => ({}), clone() { return this; } });
  };
  const window = {
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token", draftAutosave: false, versionStamp: false, versionCheck: false, ...cfg },
    document, fetch, location: { origin: "https://page.example", href: "https://page.example/" },
    navigator: { onLine: true }, addEventListener() {},
  };
  window.window = window;
  vm.runInContext(src, vm.createContext({ window, document, Object, JSON, Number, String, Array, WeakMap, Date, Math, Promise, setTimeout, clearTimeout, TypeError }), { filename: "extras.js" });
  return { window, body, calls };
}
const tick = () => new Promise((r) => setTimeout(r, 20));
const line = (p) => { const b = p.body.children[0]; return b && b.querySelector("awdown"); };

test("whoIsDown: page first, then Worker, then Microsoft; unknown never blames anyone", () => {
  const E = page().window.AgentExtras;
  assert.equal(E.whoIsDown(false, false, false), "net");
  assert.equal(E.whoIsDown(true, false, false), "worker");
  assert.equal(E.whoIsDown(true, true, false), "microsoft");
  assert.equal(E.whoIsDown(true, true, true), "");
  assert.equal(E.whoIsDown(null, null, null), "");
  assert.match(E.downText.microsoft, /Microsoft's side, not your internet/);
});

test("failed banner: Microsoft unreachable -> plain 'Microsoft's side' line; probes page, Worker /health, Direct Line", async () => {
  const p = page({ down: ["https://directline.botframework.com"] });
  p.window.AgentExtras.showBanner("failed");
  await tick();
  const l = line(p);
  assert.ok(l, "who-is-down line shown");
  assert.equal(l.dataset.who, "microsoft");
  const urls = p.calls.map((c) => c.url);
  assert.ok(urls.some((u) => u.startsWith("https://page.example/?probe=")));
  assert.ok(urls.includes("https://w.example/health"));
  assert.ok(urls.includes("https://directline.botframework.com/"));
  assert.equal(p.calls.find((c) => c.url.startsWith("https://directline")).opts.mode, "no-cors");
  assert.equal(p.calls.find((c) => c.url === "https://w.example/health").opts.mode, "no-cors", "missing CORS headers must never blame the Worker");
});

test("Worker down -> 'worker'; own site down -> 'net'; all fine -> no extra line", async () => {
  const w = page({ down: ["https://w.example"] });
  w.window.AgentExtras.showBanner("reconnecting"); await tick();
  assert.equal(line(w).dataset.who, "worker");
  const n = page({ down: ["https://page.example", "https://w.example", "https://directline"] });
  n.window.AgentExtras.showBanner("failed"); await tick();
  assert.equal(line(n).dataset.who, "net");
  const ok = page();
  ok.window.AgentExtras.showBanner("failed"); await tick();
  assert.equal(line(ok), null);
});

test("the line survives a banner redraw inside the 20 s probe pause; offline banner never probes", async () => {
  const p = page({ down: ["https://directline"] });
  p.window.AgentExtras.showBanner("failed"); await tick();
  const n = p.calls.length;
  p.window.AgentExtras.showBanner("failed"); await tick();
  assert.equal(p.calls.length, n, "throttled: no new probes");
  assert.equal(line(p).dataset.who, "microsoft", "redrawn from the last result");
  const o = page({ down: ["https://directline"] });
  o.window.AgentExtras.showBanner("offline"); await tick();
  assert.equal(o.calls.length, 0);
});

test("outageCheck: false turns it off; directLineDomain is used when set", async () => {
  const off = page({ down: ["https://directline"], cfg: { outageCheck: false } });
  off.window.AgentExtras.showBanner("failed"); await tick();
  assert.equal(off.calls.length, 0);
  const eu = page({ down: ["https://europe.directline"], cfg: { directLineDomain: "https://europe.directline.botframework.com/" } });
  eu.window.AgentExtras.showBanner("failed"); await tick();
  assert.equal(line(eu).dataset.who, "microsoft");
});

test("app.js: Microsoft 5xx / 429 / unreachable are worded as Microsoft's outage, not a wrong secret", () => {
  assert.match(appSrc, /directline_down: "Microsoft's chat service/);
  assert.match(appSrc, /directline_unreachable: "Microsoft's chat service/);
  assert.match(appSrc, /j\.error === "directline_error" && \(j\.status >= 500 \|\| j\.status === 429\) \? "directline_down" : j\.error/);
});
