// 2026-12-14: the group page also says who is down (web/outage.js), with the same words as the main page banner.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

function load(down = []) {
  const calls = [];
  const window = {
    location: { origin: "https://page.example" },
    fetch: (url, opts) => {
      calls.push({ url: String(url), opts });
      return down.some((d) => String(url).startsWith(d)) ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve({ ok: true });
    },
  };
  vm.runInContext(read("outage.js"), vm.createContext({ window, String, Date, Promise, setTimeout, clearTimeout, TypeError }), { filename: "outage.js" });
  return { O: window.AgentOutage, calls };
}
function extras() {
  const window = { AGENT_WEBCHAT_CONFIG: {} };
  vm.runInContext(read("extras.js"), vm.createContext({ window, Object, JSON, Number, String, Array, WeakMap, Date, Math, setTimeout, clearTimeout }), { filename: "extras.js" });
  return window.AgentExtras;
}

test("outage.js: same decisions and the very same words as the main page banner (extras.js)", () => {
  const { O } = load();
  const E = extras();
  assert.deepEqual({ ...O.text }, { ...E.downText });
  for (const a of [true, false, null]) for (const b of [true, false, null]) for (const c of [true, false, null]) {
    assert.equal(O.whoIsDown(a, b, c), E.whoIsDown(a, b, c), `${a} ${b} ${c}`);
  }
});

test("outage.js check: Microsoft down -> 'microsoft'; probes are no-cors for Worker and Direct Line", async () => {
  const { O, calls } = load(["https://directline"]);
  assert.equal(await O.check("https://w.example", {}), "microsoft");
  assert.ok(calls.some((c) => c.url === "https://w.example/health" && c.opts.mode === "no-cors"));
  assert.ok(calls.some((c) => c.url === "https://directline.botframework.com/" && c.opts.mode === "no-cors"));
  assert.ok(calls.some((c) => c.url.startsWith("https://page.example/?probe=")));
});

test("outage.js check: Worker / own site down; throttled 20 s; off switch; regional domain", async () => {
  let r = load(["https://w.example"]);
  assert.equal(await r.O.check("https://w.example", {}), "worker");
  const n = r.calls.length;
  assert.equal(await r.O.check("https://w.example", {}), "worker");
  assert.equal(r.calls.length, n, "second check within 20 s re-uses the first");
  r = load(["https://page.example", "https://w.example", "https://directline"]);
  assert.equal(await r.O.check("https://w.example", {}), "net");
  r = load(["https://directline"]);
  assert.equal(await r.O.check("https://w.example", { outageCheck: false }), "");
  assert.equal(r.calls.length, 0);
  r = load(["https://europe.directline"]);
  assert.equal(await r.O.check("https://w.example", { directLineDomain: "https://europe.directline.botframework.com/" }), "microsoft");
  r = load();
  assert.equal(await r.O.check("", {}), "", "unknown Worker address = no claim");
});

test("group page: loads outage.js before group.js; a failed column asks who is down; a reconnect clears only our note", () => {
  const html = read("group.html");
  assert.ok(html.indexOf('src="outage.js"') > 0 && html.indexOf('src="outage.js"') < html.indexOf('src="group.js"'));
  const g = read("group.js");
  assert.match(g, /if \(s === 4\) outageNote\(\);/);
  assert.match(g, /O\.check\(base, cfg\)\.then\(function \(who\) \{ if \(!who\) return; saidOutage = O\.text\[who\]; say\(saidOutage\); \}\)/);
  assert.match(g, /if \(s === 2 && saidOutage && \$\("gnotice"\)\.textContent === saidOutage\) \{ saidOutage = ""; say\(""\); \}/);
});
