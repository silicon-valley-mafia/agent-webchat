// TODO #26 / #18 round 3 (2026-11-29): 10 more skins + 7 more layouts (web/skins3.js, web/skins3.css).
// Imported from pin.test.js (the CI list in worker.yml stays unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

const SKINS3 = ["sakura", "mint", "ember", "arctic", "sepia", "grape", "citrus", "steel", "ink", "candy"];
const LAYOUTS3 = ["split", "outline", "slides", "receipt", "blueprint", "kiosk", "bubbles"];
const ALL = [...SKINS3, ...LAYOUTS3];

function load(files, pre) {
  const window = {};
  const ctx = vm.createContext({ window, Object });
  if (pre) vm.runInContext(pre, ctx);
  for (const f of files) vm.runInContext(web(f), ctx, { filename: f });
  return window;
}

test("#26 round 3 skins3.js: 10 skins + 7 layouts appended after rounds 1 and 2, all valid", () => {
  const w = load(["skins.js", "skins2.js", "skins3.js"]);
  const S = w.AgentSkins, O = [...w.AgentSkinOrder];
  assert.equal(O.length, 51, "17 + 17 + 17");
  assert.deepEqual(O.slice(34), ALL, "round 3 appended in order");
  assert.deepEqual(O.slice(0, 34), [...load(["skins.js", "skins2.js"]).AgentSkinOrder], "earlier order unchanged");
  assert.equal(O[0], "classic");
  assert.equal(new Set(O).size, O.length, "no duplicates");
  assert.deepEqual([...w.AgentSkins3], ALL);
  for (const k of SKINS3) assert.ok(S[k] && !S[k].layout, k + " is a skin");
  for (const k of LAYOUTS3) assert.equal(S[k].layout, true, k + " is a layout");
  for (const k of ALL) {
    assert.equal(typeof S[k].label, "string");
    assert.ok(S[k].label.length > 3);
    for (const part of ["all", "light", "dark"]) {
      const o = S[k][part];
      if (!o) continue;
      for (const [name, v] of Object.entries(o)) {
        assert.ok(v === undefined || ["string", "number"].includes(typeof v), k + "." + part + "." + name);
        if (typeof v === "string" && v.startsWith("#")) assert.match(v, /^#[0-9a-f]{6}$/i, k + "." + part + "." + name + " is #rrggbb");
      }
    }
  }
  const text = web("skins3.js") + web("skins3.css");
  for (const bad of ["Copilot", "ChatGPT", "Claude", "Gemini", "Perplexity", "WhatsApp", "iMessage", "VS Code", "Visual Studio", "Jupyter", "Windows 95", "Dracula", "PowerPoint", "Keynote"]) {
    assert.ok(!text.includes(bad), "no product name: " + bad);
  }
});

test("#26 round 3 skins3.js: safe alone, never overwrites an existing entry", () => {
  const alone = load(["skins3.js"]);
  assert.ok(alone.AgentSkins.classic);
  assert.equal(alone.AgentSkinOrder[0], "classic");
  const w = load(["skins3.js"], 'window.AgentSkins = { classic: { label: "Classic" }, mint: { label: "Mine" } }; window.AgentSkinOrder = ["classic", "mint"];');
  assert.equal(w.AgentSkins.mint.label, "Mine");
  assert.equal(w.AgentSkinOrder.filter((k) => k === "mint").length, 1);
});

test("#26 round 3 skins3.css: light + dark + prompt tint for every entry, braces balance, no external loads", () => {
  const css = web("skins3.css");
  for (const k of ALL) {
    assert.ok(css.includes('[data-skin="' + k + '"]'), k + " has page rules");
    assert.ok(css.includes('[data-skin="' + k + '"][data-theme="dark"]'), k + " has dark rules");
    assert.ok(css.includes('html.aw-gfm[data-skin="' + k + '"]'), k + " tints the prompt bubble");
  }
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  for (const ch of noComments) { if (ch === "{") depth++; if (ch === "}") depth--; assert.ok(depth >= 0, "no stray }"); }
  assert.equal(depth, 0, "braces balance");
  assert.ok(!/@import|url\(/i.test(noComments), "no external fonts / images");
  for (const k of ["split", "receipt"]) assert.ok(new RegExp("@media \\(min-width: \\d+px\\) \\{\\s*\\[data-skin=\"" + k + "\"\\]").test(css), k + " structure only on wide screens");
});

test("#26 round 3 🎨 menu lists all 51 and the page loads the new files in order", () => {
  const w = {
    AGENT_WEBCHAT_CONFIG: {}, localStorage: { getItem: () => "blueprint", setItem() {} },
    document: { documentElement: { setAttribute() {} }, addEventListener() {}, getElementById: () => null }, addEventListener() {},
  };
  const ctx = vm.createContext({ window: w, Object });
  for (const f of ["skins.js", "skins2.js", "skins3.js", "looks.js"]) vm.runInContext(web(f), ctx, { filename: f });
  const l = w.AgentLooks.list();
  assert.equal(l.skins.length, 31);
  assert.equal(l.layouts.length, 20);
  assert.ok(l.layouts.find((x) => x.key === "blueprint").current, "a saved round-3 choice is remembered");
  const idx = web("index.html");
  const at = (s) => idx.indexOf(s);
  assert.ok(at('href="skins2.css"') > 0 && at('href="skins2.css"') < at('href="skins3.css"'));
  assert.ok(at('src="skins2.js"') < at('src="skins3.js"') && at('src="skins3.js"') < at('src="looks.js"') && at('src="looks.js"') < at('src="app.js"'));
});
