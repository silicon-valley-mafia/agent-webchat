// TODO #75: owner-only "💭 Show thinking" switch (web/thinkpref.js). Imported from pin.test.js (CI list unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

function el(tag) {
  const e = {
    tagName: tag, id: "", type: "", hidden: false, textContent: "", title: "", attrs: {}, children: [], parentNode: null, handlers: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener(t, f) { this.handlers[t] = f; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    insertBefore(c, ref) { c.parentNode = this; const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, c); return c; },
    click() { this.handlers.click && this.handlers.click(); },
  };
  return e;
}
function page({ cfg = {}, store = new Map(), withDoc = true } = {}) {
  const head = el("head");
  const right = el("div");
  const width = el("button"); width.id = "widthbtn"; right.appendChild(width);
  const byId = { widthbtn: width };
  const document = withDoc ? {
    head,
    createElement: (t) => el(t),
    getElementById: (id) => byId[id] || null,
    querySelector: (q) => (q === "header .right" ? right : null),
  } : undefined;
  const window = {
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token", showThinking: true, ...cfg },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    document,
  };
  const ctx = vm.createContext({ window, JSON, Object, String });
  vm.runInContext(web("thinkpref.js"), ctx, { filename: "thinkpref.js" });
  const css = () => (head.children.find((c) => c.id === "thinkprefcss") || {}).textContent || "";
  return { window, P: window.AgentThinkPref, right, head, css, store };
}

test("#75 owner: switch in the header, default off (box hidden), choice kept per browser, logging untouched", () => {
  const p = page();
  assert.equal(p.css(), "#thinkbox{display:none !important}", "hidden until the role is known (default off)");
  p.window.AgentRole = { last: "owner" };
  p.P.ensure();
  const btn = p.right.children.find((c) => c.id === "thinkbtn");
  assert.ok(btn, "button added");
  assert.equal(p.right.children.indexOf(btn), 0, "placed before the ↔ button");
  assert.equal(btn.hidden, false);
  assert.equal(btn.textContent, "💭 Off");
  assert.deepEqual(JSON.parse(JSON.stringify(p.P.state())), { enabled: true, on: false, hidden: true, role: "owner" });
  btn.click();
  assert.equal(p.store.get("agentThinkingShow"), "1");
  assert.equal(btn.textContent, "💭 On");
  assert.equal(p.css(), "", "box shown");
  btn.click();
  assert.equal(p.css(), "#thinkbox{display:none !important}");
  // a reload in the same browser keeps "on"
  const again = page({ store: new Map([["agentThinkingShow", "1"]]) });
  assert.equal(again.css(), "", "no pre-hide when this browser chose on");
  again.window.AgentRole = { last: "owner" };
  again.P.ensure();
  assert.equal(again.P.hidden(), false);
  assert.ok(!web("thinkpref.js").includes("/thinking\""), "never touches logging");
});

test("#75 everyone else: unchanged (box shown, no switch)", () => {
  for (const r of ["admin", "user", "readOnly"]) {
    const p = page();
    p.window.AgentRole = { last: r };
    p.P.ensure();
    assert.equal(p.css(), "", r + ": box shown");
    assert.equal(p.right.children.some((c) => c.id === "thinkbtn"), false, r + ": no switch");
    assert.equal(p.P.hidden(), false);
  }
});

test("#75 off switches: thinkingToggle false / showThinking false / sendRole false / no document", () => {
  const off = page({ cfg: { thinkingToggle: false } });
  off.window.AgentRole = { last: "owner" };
  assert.equal(off.P.enabled(), false);
  assert.equal(off.css(), "", "owner sees the box as before");
  const noShow = page({ cfg: { showThinking: false } });
  noShow.window.AgentRole = { last: "owner" };
  assert.equal(noShow.P.enabled(), false);
  const noRole = page({ cfg: { sendRole: false } });
  assert.equal(noRole.css(), "", "role never known -> nothing hidden");
  const bare = page({ withDoc: false });
  bare.window.AgentRole = { last: "owner" };
  assert.equal(bare.P.hidden(), true);
  assert.equal(bare.P.ensure(), true);
});

test("#75 page wiring: thinkpref.js after thinking.js, before app.js; config key", () => {
  const idx = web("index.html");
  const at = (s) => idx.indexOf('src="' + s + '"');
  assert.ok(at("thinking.js") > 0 && at("thinking.js") < at("thinkpref.js") && at("thinkpref.js") < at("app.js"));
  assert.ok(web("config.js").includes("thinkingToggle: true"));
});
