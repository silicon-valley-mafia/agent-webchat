// TODO #26 (2026-11-29): more skins, layouts (full redesigns) and the 🎨 menu (web/skins.js, web/skins.css, web/looks.js).
// Imported from pin.test.js (the CI list in worker.yml stays unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

function loadSkins() {
  const window = {};
  vm.runInContext(web("skins.js"), vm.createContext({ window, Object }), { filename: "skins.js" });
  return window;
}

const NEW_SKINS = ["paper", "terminal", "messenger", "gradient", "nord", "solarized", "rose", "forest"];
const LAYOUTS = ["cards", "workspace", "answer", "studio", "compact", "zen"];

test("#26 skins.js: old skins kept, 8 new skins + 6 layouts, every entry valid", () => {
  const w = loadSkins();
  const S = w.AgentSkins, O = w.AgentSkinOrder;
  for (const k of ["classic", "focus", "contrast", ...NEW_SKINS, ...LAYOUTS]) {
    assert.ok(S[k], k + " defined");
    assert.ok(O.includes(k), k + " in the order");
    assert.equal(typeof S[k].label, "string");
    assert.ok(S[k].label.length > 3);
  }
  assert.equal(O[0], "classic", "Classic stays first (the default)");
  assert.equal(new Set(O).size, O.length, "no duplicates");
  for (const k of O) assert.ok(S[k], "order entry " + k + " exists");
  for (const k of LAYOUTS) assert.equal(S[k].layout, true, k + " is a layout");
  for (const k of ["classic", "focus", "contrast", ...NEW_SKINS]) assert.ok(!S[k].layout, k + " is a skin");
  for (const k of O) for (const part of ["all", "light", "dark"]) {
    const o = S[k][part];
    if (!o) continue;
    for (const [name, v] of Object.entries(o)) {
      assert.ok(v === undefined || ["string", "number"].includes(typeof v), k + "." + part + "." + name);
      if (/Color$|^accent$|Background$/.test(name) && typeof v === "string" && v.startsWith("#")) {
        assert.match(v, /^#[0-9a-f]{6}$/i, k + "." + part + "." + name + " is #rrggbb");
      }
    }
  }
  const text = web("skins.js") + web("skins.css");
  for (const bad of ["Copilot", "ChatGPT", "Claude", "Gemini", "Perplexity", "WhatsApp", "iMessage", "VS Code", "Visual Studio"]) {
    assert.ok(!text.includes(bad), "no product name: " + bad);
  }
});

test("#26 skins.css: every new skin / layout has rules for light and dark; braces balance; no external loads", () => {
  const css = web("skins.css");
  for (const k of [...NEW_SKINS, ...LAYOUTS]) {
    assert.ok(css.includes('[data-skin="' + k + '"]'), k + " has page rules");
    if (k !== "compact") assert.ok(css.includes('[data-skin="' + k + '"][data-theme="dark"]'), k + " has dark rules");
  }
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  for (const ch of noComments) { if (ch === "{") depth++; if (ch === "}") depth--; assert.ok(depth >= 0, "no stray }"); }
  assert.equal(depth, 0, "braces balance");
  assert.ok(!/@import|url\(/i.test(noComments), "no external fonts / images (Pages size + privacy)");
  assert.ok(css.includes("#awlooks"), "menu styles");
  // layouts fall back to one column on small screens
  for (const k of ["workspace", "studio"]) assert.ok(new RegExp("@media \\(min-width: \\d+px\\) \\{\\s*\\[data-skin=\"" + k + "\"\\]").test(css), k + " only on wide screens");
});

// ---------- looks.js with a tiny fake DOM ----------
function el(tag) {
  const e = {
    tagName: tag, id: "", type: "", textContent: "", title: "", className: "", attrs: {}, children: [], parentNode: null, handlers: {}, style: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k]; },
    addEventListener(t, f) { this.handlers[t] = f; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
    querySelector(q) {
      const all = []; const walk = (n) => { for (const c of n.children) { all.push(c); walk(c); } }; walk(this);
      if (q === 'button[aria-checked="true"]') return all.find((c) => c.tagName === "button" && c.attrs["aria-checked"] === "true") || null;
      if (q === "button") return all.find((c) => c.tagName === "button") || null;
      return null;
    },
    focus() { this.focused = true; },
  };
  return e;
}
function page({ cfg = {}, store = new Map() } = {}) {
  const html = el("html");
  const classes = new Set();
  html.classList = { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) };
  const body = el("body");
  const header = el("header");
  const btn = el("button"); btn.id = "skinbtn"; header.appendChild(btn);
  const icon = el("span"); btn.appendChild(icon);
  body.appendChild(header);
  const docHandlers = {};
  const applied = [];
  const document = {
    documentElement: html, body,
    createElement: (t) => el(t),
    getElementById: (id) => (id === "skinbtn" ? btn : null),
    addEventListener: (t, f, cap) => { docHandlers[t] = { f, cap }; },
  };
  const window = {
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token", ...cfg },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    document, innerWidth: 1200,
    addEventListener() {},
    __agentWebchat: { applyTheme: () => applied.push(html.attrs["data-skin"]) },
  };
  const ctx = vm.createContext({ window, Object, JSON, Math, String });
  vm.runInContext(web("skins.js"), ctx, { filename: "skins.js" });
  vm.runInContext(web("looks.js"), ctx, { filename: "looks.js" });
  const click = (target) => {
    const ev = { target, stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
    docHandlers.click.f(ev);
    return ev;
  };
  const menu = () => body.children.find((c) => c.id === "awlooks") || null;
  return { window, L: window.AgentLooks, btn, icon, body, html, store, applied, click, menu, docHandlers, classes };
}

test("#26 🎨 menu: click opens a menu (capture phase, app.js cycling never runs), pick = saved + applied in place", () => {
  const p = page();
  assert.equal(p.docHandlers.click.cap, true, "capture phase on the document");
  const ev = p.click(p.icon); // a click on the emoji inside the button counts too
  assert.equal(ev.stopped, true, "app.js's own handler is not reached");
  const m = p.menu();
  assert.ok(m, "menu open");
  assert.equal(p.btn.attrs["aria-expanded"], "true");
  assert.ok(p.classes.has("aw-looks-open"));
  const buttons = m.children.filter((c) => c.tagName === "button");
  assert.equal(buttons.length, p.window.AgentSkinOrder.length, "one entry per skin / layout");
  const heads = m.children.filter((c) => c.tagName === "h3").map((h) => h.textContent);
  assert.deepEqual([...heads], ["Skins", "Layouts (full redesigns)"]);
  assert.equal(buttons.find((b) => b.attrs["aria-checked"] === "true").attrs["data-skin-key"], "classic", "current marked");
  assert.ok(buttons[0].focused, "focus goes to the current entry");
  const paper = buttons.find((b) => b.attrs["data-skin-key"] === "paper");
  paper.handlers.click({ stopPropagation() {} });
  assert.equal(p.store.get("agentSkin"), "paper", "same key app.js reads");
  assert.equal(p.html.attrs["data-skin"], "paper");
  assert.deepEqual([...p.applied], ["paper"], "Web Chat re-rendered once, in place");
  assert.equal(p.menu(), null, "menu closed after picking");
  assert.equal(p.L.current(), "paper");
  // second click toggles open / outside click closes
  p.click(p.btn);
  assert.ok(p.menu());
  p.click(p.body);
  assert.equal(p.menu(), null, "click outside closes");
  assert.equal(p.btn.attrs["aria-expanded"], "false");
});

test("#26 🎨 menu: layouts listed apart, unknown skin refused, saved choice survives a reload, off switch", () => {
  const p = page({ store: new Map([["agentSkin", "studio"]]) });
  const l = p.L.list();
  assert.deepEqual([...l.layouts.map((x) => x.key)], LAYOUTS);
  assert.ok(l.layouts.find((x) => x.key === "studio").current, "reload keeps the choice");
  assert.ok(!l.skins.some((x) => x.layout));
  assert.equal(p.L.set("nope"), false);
  assert.equal(p.store.get("agentSkin"), "studio", "unchanged");
  const bad = page({ store: new Map([["agentSkin", "deleted-skin"]]) });
  assert.equal(bad.L.current(), "classic", "unknown saved value -> Classic");
  const off = page({ cfg: { skinMenu: false } });
  const ev = off.click(off.btn);
  assert.equal(ev.stopped, false, "skinMenu: false -> app.js cycles as before");
  assert.equal(off.menu(), null);
  assert.equal(off.L.open(), false);
});

test("#26 page wiring: skins.css after gfm.css; looks.js after skins.js and before app.js", () => {
  const idx = web("index.html");
  const at = (s) => idx.indexOf(s);
  assert.ok(at('href="gfm.css"') > 0 && at('href="gfm.css"') < at('href="skins.css"'));
  assert.ok(at('src="skins.js"') > 0 && at('src="skins.js"') < at('src="looks.js"') && at('src="looks.js"') < at('src="app.js"'));
  assert.ok(at('src="extras.js"') < at('src="files.js"'), "extras.js still first");
  assert.ok(idx.includes('aria-haspopup="menu"'));
});
