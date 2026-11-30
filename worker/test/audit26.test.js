// Audit fixes for TODO #26 (2026-11-30): contrast ratchet, avatar hiding, 🎨 menu keyboard / placement / safety.
// Imported from pin.test.js (the CI list in worker.yml stays unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

function load() {
  const window = {};
  const ctx = vm.createContext({ window, Object });
  for (const f of ["skins.js", "skins2.js", "skins3.js", "skins4.js", "skins-a11y.js"]) vm.runInContext(web(f), ctx, { filename: f });
  return window;
}

const lum = (h) => {
  const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const hex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

test("audit: every skin's bubble text, prompt text and timestamps pass WCAG AA (4.5:1)", () => {
  const S = load().AgentSkins;
  const fails = [];
  for (const [k, sk] of Object.entries(S)) {
    for (const mode of ["light", "dark"]) {
      const o = { ...(sk.all || {}), ...(sk[mode] || {}) };
      const pairs = [
        ["bubbleTextColor", "bubbleBackground"],
        ["bubbleFromUserTextColor", "bubbleFromUserBackground"],
        ["timestampColor", "backgroundColor"],
      ];
      for (const [fg, bg] of pairs) {
        if (!hex(o[fg]) || !hex(o[bg])) continue;
        const r = ratio(o[fg], o[bg]);
        if (r < 4.5) fails.push(`${k}.${mode} ${fg} ${o[fg]} on ${bg} ${o[bg]} = ${r.toFixed(2)}`);
      }
    }
  }
  assert.deepEqual(fails, []);
});

test("audit: avatar-less skins use undefined initials (an empty string still reserves an avatar)", () => {
  const S = load().AgentSkins;
  let hidden = 0;
  for (const [k, sk] of Object.entries(S)) {
    for (const part of ["all", "light", "dark"]) {
      const o = sk[part] || {};
      for (const n of ["botAvatarInitials", "userAvatarInitials"]) {
        assert.notEqual(o[n], "", k + "." + part + "." + n + " is an empty string");
        if (n in o && o[n] === undefined) hidden++;
      }
    }
  }
  assert.ok(hidden >= 36, "no-avatar layouts still hide avatars: " + hidden);
  assert.ok(!/AvatarInitials:\s*""/.test(web("skins4.js")), "new rounds use undefined directly");
});

test("audit: skins-a11y.js only changes values, never leaks a fix into another skin, loads after every skins*.js", () => {
  const w = load();
  const S = w.AgentSkins;
  assert.ok(w.AgentSkinsA11y.length >= 14);
  assert.equal(S.messenger.light.bubbleFromUserBackground, "#0073e9");
  assert.equal(S.slides.all.bubbleFromUserBorderRadius, 24);
  // shared option objects must not leak a fix into another skin: every skin not in the fix list is unchanged
  const plain = (() => { const window = {}; const ctx = vm.createContext({ window, Object }); for (const f of ["skins.js", "skins2.js", "skins3.js", "skins4.js"]) vm.runInContext(web(f), ctx); return window.AgentSkins; })();
  assert.deepEqual(Object.keys(S), Object.keys(plain), "no skins added or removed");
  for (const k of Object.keys(plain)) if (!w.AgentSkinsA11y.includes(k)) assert.equal(JSON.stringify(S[k]), JSON.stringify(plain[k]).replace(/"(bot|user)AvatarInitials":"",?/g, "").replace(/,}/g, "}"), k + " untouched apart from avatars");
  const idx = web("index.html");
  const at = (s) => idx.indexOf(s);
  assert.ok(at('src="skins4.js"') > 0 && at('src="skins4.js"') < at('src="skins-a11y.js"') && at('src="skins-a11y.js"') < at('src="looks.js"'));
});

test("audit: skins-a11y.css loads last, braces balance, overrides the fixed colours, has mobile / motion / forced-colors rules", () => {
  const raw = web("skins-a11y.css");
  const css = raw.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  for (const ch of css) { if (ch === "{") depth++; if (ch === "}") depth--; assert.ok(depth >= 0); }
  assert.equal(depth, 0);
  assert.ok(!/@import|url\(/i.test(css), "no external loads");
  for (const q of ["@media (max-width: 600px)", "@media (pointer: coarse)", "@media (prefers-reduced-motion: reduce)", "@media (forced-colors: active)"]) assert.ok(css.includes(q), q);
  assert.ok(/#awlooks button:focus-visible \{[^}]*outline: 2px solid/.test(css), "focus ring restored");
  // the fixed values (old value failed 4.5:1) - spot checks, one per round
  for (const v of ["--aw-u-bg: #0073e9", "--muted: #59696f", "--muted: #766053", "--muted: #59687d", "--aw-u-text: #052e1f", "--aw-u-text: #2d1e3a", "--muted: #745f47"]) assert.ok(css.includes(v), v);
  const idx = web("index.html");
  const at = (s) => idx.indexOf(s);
  assert.ok(at('href="skins4.css"') > 0 && at('href="skins4.css"') < at('href="skins-a11y.css"'), "after every skin file");
  assert.equal(idx.split('href="skins-a11y.css"').length, 2, "linked once");
});

test("audit: the 🎨 menu position is set inline with !important (beats Studio's old left: 204px !important)", () => {
  const set = [];
  const p = page({ left: 950, right: 980, top: 8, bottom: 40, width: 30 });
  const make = doc.createElement;
  doc.createElement = (t) => {
    const e = make(t);
    if (t === "div") e.style = { setProperty: (k, v, pr) => set.push([k, v, pr]) }; // a real CSSStyleDeclaration
    return e;
  };
  p.L.open();
  const right = set.find((x) => x[0] === "right");
  assert.ok(right && right[1] === "20px" && right[2] === "important", JSON.stringify(set));
  assert.ok(set.some((x) => x[0] === "max-height" && x[2] === "important"), "max-height uses the CSS property name");
});

// ---------- looks.js keyboard / placement ----------
function el(tag) {
  return {
    tagName: tag, id: "", textContent: "", className: "", attrs: {}, children: [], parentNode: null, handlers: {}, style: {},
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
    addEventListener(t, f) { this.handlers[t] = f; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
    querySelector(q) {
      const all = []; const walk = (n) => { for (const c of n.children) { all.push(c); walk(c); } }; walk(this);
      if (q === 'button[aria-checked="true"]') return all.find((c) => c.tagName === "button" && c.attrs["aria-checked"] === "true") || null;
      if (q === "button") return all.find((c) => c.tagName === "button") || null;
      return null;
    },
    focus() { doc.activeElement = this; },
  };
}
let doc;
function page(rect, store = new Map(), size = {}) {
  const html = el("html"); html.classList = { add() {}, remove() {} };
  const body = el("body"); const btn = el("button"); btn.id = "skinbtn"; body.appendChild(btn);
  if (rect) btn.getBoundingClientRect = () => rect;
  const h = {};
  doc = { documentElement: html, body, activeElement: null, createElement: (t) => el(t), getElementById: (id) => (id === "skinbtn" ? btn : null), addEventListener: (t, f) => { h[t] = f; } };
  const window = {
    AGENT_WEBCHAT_CONFIG: {}, document: doc, innerWidth: 1000, innerHeight: 700, ...size, addEventListener() {},
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
  };
  const ctx = vm.createContext({ window, Object, JSON, Math, String });
  for (const f of ["skins.js", "skins2.js", "skins3.js", "skins4.js", "skins-a11y.js", "looks.js"]) vm.runInContext(web(f), ctx, { filename: f });
  const menu = () => body.children.find((c) => c.id === "awlooks") || null;
  const key = (k) => h.keydown({ key: k, preventDefault() {} });
  return { L: window.AgentLooks, btn, body, menu, key, h, store };
}

test("audit: 🎨 menu keyboard (arrows / Home / End / Tab / Escape), ARIA, focus back after a pick", () => {
  const p = page();
  p.L.open();
  const m = p.menu();
  const buttons = m.children.filter((c) => c.tagName === "button");
  assert.equal(doc.activeElement, buttons[0], "current entry focused");
  p.key("ArrowDown"); assert.equal(doc.activeElement, buttons[1]);
  p.key("ArrowUp"); p.key("ArrowUp"); assert.equal(doc.activeElement, buttons[buttons.length - 1], "wraps");
  p.key("Home"); assert.equal(doc.activeElement, buttons[0]);
  p.key("End"); assert.equal(doc.activeElement, buttons[buttons.length - 1]);
  for (const c of m.children) if (c.tagName !== "button") assert.equal(c.attrs.role, "presentation", "only menu items are exposed inside role=menu");
  const tick = buttons[0].children.find((c) => c.className === "tick");
  assert.equal(tick.attrs["aria-hidden"], "true");
  p.key("Tab"); assert.equal(p.menu(), null, "Tab closes");
  p.L.open(); p.key("Escape"); assert.equal(p.menu(), null); assert.equal(doc.activeElement, p.btn, "Escape returns focus");
  p.L.open(); p.L.set("paper"); assert.equal(doc.activeElement, p.btn, "pick returns focus");
  p.L.open(); p.h.pointerdown({ target: p.body }); assert.equal(p.menu(), null, "tap outside closes (touch)");
});

test("audit: 🎨 menu never opens off-screen and refuses prototype keys", () => {
  const left = page({ left: 10, right: 40, top: 8, bottom: 40, width: 30 });
  left.L.open();
  assert.equal(left.menu().style.left, "10px", "button on the left -> menu hangs to the right");
  assert.equal(left.menu().style.right, "auto");
  const right = page({ left: 950, right: 980, top: 8, bottom: 40, width: 30 });
  right.L.open();
  assert.equal(right.menu().style.right, "20px");
  const bottom = page({ left: 950, right: 980, top: 660, bottom: 690, width: 30 });
  bottom.L.open();
  assert.equal(bottom.menu().style.top, "auto", "no room below -> opens upwards");
  assert.equal(bottom.menu().style.bottom, "46px");
  assert.equal(right.menu().style.maxHeight, "640px" /* min(640, 700 - 40 - 14) */, "height clamped to the room below");
  const narrow = page({ left: 180, right: 212, top: 8, bottom: 40, width: 32 }, new Map(), { innerWidth: 375, innerHeight: 667 });
  narrow.L.open(); // just right of centre on a phone: right-anchored, clamped so the left edge stays on screen
  assert.equal(narrow.menu().style.right, "8px", "375 - 359 - 8");
  const flat = page({ left: 600, right: 632, top: 130, bottom: 162, width: 32 }, new Map(), { innerWidth: 1280, innerHeight: 300 });
  flat.L.open(); // landscape phone: neither side has 160px -> whole height
  assert.equal(flat.menu().style.top, "8px");
  assert.equal(flat.menu().style.maxHeight, "284px");
  for (const k of ["constructor", "toString", "__proto__"]) assert.equal(left.L.set(k), false, k);
  const bad = page(null, new Map([["agentSkin", "constructor"]]));
  assert.equal(bad.L.current(), "classic");
});
