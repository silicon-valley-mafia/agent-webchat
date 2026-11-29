// TODO #26 / #18 round 4 (2026-11-30): 10 more skins + 7 more layouts (web/skins4.js, web/skins4.css).
// Imported from pin.test.js (the CI list in worker.yml stays unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

const SKINS4 = ["aurora", "dune", "matcha", "cobalt", "rosegold", "olive", "berry", "graphite", "peach", "lagoon"];
const LAYOUTS4 = ["widget", "letter", "thread", "spotlight", "ledger", "postit", "theater"];
const ALL = [...SKINS4, ...LAYOUTS4];

function load(files, pre) {
  const window = {};
  const ctx = vm.createContext({ window, Object });
  if (pre) vm.runInContext(pre, ctx);
  for (const f of files) vm.runInContext(web(f), ctx, { filename: f });
  return window;
}

const lum = (h) => {
  const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const hex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

test("#26 round 4 skins4.js: 10 skins + 7 layouts appended after rounds 1-3, all valid", () => {
  const w = load(["skins.js", "skins2.js", "skins3.js", "skins4.js"]);
  const S = w.AgentSkins, O = [...w.AgentSkinOrder];
  assert.equal(O.length, 68, "17 x 4");
  assert.deepEqual(O.slice(51), ALL, "round 4 appended in order");
  assert.deepEqual(O.slice(0, 51), [...load(["skins.js", "skins2.js", "skins3.js"]).AgentSkinOrder], "earlier order unchanged");
  assert.equal(new Set(O).size, O.length, "no duplicates");
  assert.deepEqual([...w.AgentSkins4], ALL);
  for (const k of SKINS4) assert.ok(S[k] && !S[k].layout, k + " is a skin");
  for (const k of LAYOUTS4) assert.equal(S[k].layout, true, k + " is a layout");
  for (const k of ALL) {
    assert.ok(typeof S[k].label === "string" && S[k].label.length > 3);
    for (const part of ["all", "light", "dark"]) {
      for (const [name, v] of Object.entries(S[k][part] || {})) {
        assert.ok(v === undefined || ["string", "number"].includes(typeof v), k + "." + part + "." + name);
        if (typeof v === "string" && v.startsWith("#")) assert.match(v, /^#[0-9a-f]{6}$/i, k + "." + part + "." + name);
      }
    }
  }
  const text = web("skins4.js") + web("skins4.css");
  for (const bad of ["Copilot", "ChatGPT", "Claude", "Gemini", "Perplexity", "WhatsApp", "iMessage", "GitHub", "Reddit", "Post-it", "Discord", "Slack", "Intercom", "Zendesk", "Netflix"]) {
    assert.ok(!text.includes(bad), "no product name: " + bad);
  }
});

test("#26 round 4 skins4.js: safe alone, never overwrites an existing entry", () => {
  const alone = load(["skins4.js"]);
  assert.equal(alone.AgentSkinOrder[0], "classic");
  const w = load(["skins4.js"], 'window.AgentSkins = { classic: { label: "Classic" }, dune: { label: "Mine" } }; window.AgentSkinOrder = ["classic", "dune"];');
  assert.equal(w.AgentSkins.dune.label, "Mine");
  assert.equal(w.AgentSkinOrder.filter((k) => k === "dune").length, 1);
});

test("#26 round 4 skins4.css: light + dark + prompt tint for every entry, braces balance, no external loads", () => {
  const css = web("skins4.css");
  for (const k of ALL) {
    assert.ok(css.includes('[data-skin="' + k + '"] {'), k + " has page rules");
    assert.ok(css.includes('[data-skin="' + k + '"][data-theme="dark"] {'), k + " has dark rules");
    assert.ok(css.includes('html.aw-gfm[data-skin="' + k + '"] {'), k + " tints the prompt bubble");
  }
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  for (const ch of noComments) { if (ch === "{") depth++; if (ch === "}") depth--; assert.ok(depth >= 0, "no stray }"); }
  assert.equal(depth, 0, "braces balance");
  assert.ok(!/@import|url\(/i.test(noComments), "no external fonts / images");
  assert.ok(!/--panel:\s*transparent/.test(noComments), "solid panels (pop-ups stay readable)");
  assert.ok(/@media \(min-width: \d+px\) \{\s*\[data-skin="widget"\]/.test(css), "widget docking only on wide screens");
});

test("#26 round 4: every page colour pair passes WCAG AA 4.5:1 (light and dark)", () => {
  const css = web("skins4.css");
  const vars = (sel) => {
    const i = css.indexOf(sel + " {");
    if (i < 0) return {};
    const body = css.slice(i, css.indexOf("}", i));
    return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  };
  const S = load(["skins4.js"]).AgentSkins;
  const fails = [];
  let checked = 0;
  const chk = (tag, a, b) => { if (!hex(a) || !hex(b)) return; checked++; const r = ratio(a, b); if (r < 4.5) fails.push(`${tag} ${a} on ${b} = ${r.toFixed(2)}`); };
  for (const k of ALL) {
    const L = vars('[data-skin="' + k + '"]');
    const D = { ...L, ...vars('[data-skin="' + k + '"][data-theme="dark"]') };
    const gl = vars('html.aw-gfm[data-skin="' + k + '"]');
    const gd = { ...gl, ...vars('html.aw-gfm[data-skin="' + k + '"][data-theme="dark"]') };
    for (const [mode, V, G] of [["light", L, gl], ["dark", D, gd]]) {
      const o = { ...(S[k].all || {}), ...(S[k][mode] || {}) };
      for (const fg of ["--text", "--muted", "--link"]) for (const bg of ["--panel", "--bg"]) chk(`${k}.${mode} ${fg}/${bg}`, V[fg], V[bg]);
      chk(`${k}.${mode} header`, V["--header-text"], V["--header"]);
      chk(`${k}.${mode} prompt`, G["--aw-u-text"], hex(G["--aw-u-bg"]) ? G["--aw-u-bg"] : (G["--aw-u-bg"] === "transparent" ? o.backgroundColor : null));
      const bb = hex(o.bubbleBackground) ? o.bubbleBackground : o.backgroundColor;
      const ub = hex(o.bubbleFromUserBackground) ? o.bubbleFromUserBackground : o.backgroundColor;
      chk(`${k}.${mode} bubble`, o.bubbleTextColor, bb);
      chk(`${k}.${mode} user bubble`, o.bubbleFromUserTextColor, ub);
      chk(`${k}.${mode} timestamp`, o.timestampColor, o.backgroundColor);
    }
  }
  assert.ok(checked > 300, "coverage: " + checked + " pairs checked");
  assert.deepEqual(fails, []);
});

test("#26 round 4 🎨 menu lists all 68 and the page loads the new files in order", () => {
  const w = {
    AGENT_WEBCHAT_CONFIG: {}, localStorage: { getItem: () => "theater", setItem() {} },
    document: { documentElement: { setAttribute() {} }, addEventListener() {}, getElementById: () => null }, addEventListener() {},
  };
  const ctx = vm.createContext({ window: w, Object });
  for (const f of ["skins.js", "skins2.js", "skins3.js", "skins4.js", "looks.js"]) vm.runInContext(web(f), ctx, { filename: f });
  const l = w.AgentLooks.list();
  assert.equal(l.skins.length, 41);
  assert.equal(l.layouts.length, 27);
  assert.ok(l.layouts.find((x) => x.key === "theater").current, "a saved round-4 choice is remembered");
  const idx = web("index.html");
  const at = (s) => idx.indexOf(s);
  assert.ok(at('href="skins3.css"') > 0 && at('href="skins3.css"') < at('href="skins4.css"'));
  assert.ok(at('src="skins3.js"') > 0 && at('src="skins3.js"') < at('src="skins4.js"') && at('src="skins4.js"') < at('src="looks.js"') && at('src="looks.js"') < at('src="app.js"'));
});
