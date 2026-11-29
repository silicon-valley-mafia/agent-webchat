// TODO #26 / #18 round 2 (2026-11-29): 10 more skins + 7 more layouts (web/skins2.js, web/skins2.css).
// Imported from pin.test.js (the CI list in worker.yml stays unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

const ROUND1 = ["classic", "focus", "contrast", "paper", "terminal", "messenger", "gradient", "nord", "solarized", "rose", "forest",
  "cards", "workspace", "answer", "studio", "compact", "zen"];
const SKINS2 = ["ocean", "sunset", "midnight", "neon", "lavender", "coffee", "mono", "amber", "pastel", "slate"];
const LAYOUTS2 = ["glass", "float", "notebook", "timeline", "magazine", "retro", "wide"];

function load(files) {
  const window = {};
  const ctx = vm.createContext({ window, Object });
  for (const f of files) vm.runInContext(web(f), ctx, { filename: f });
  return window;
}

test("#26 round 2 skins2.js: adds 10 skins + 7 layouts after the first 17, all valid", () => {
  const w = load(["skins.js", "skins2.js"]);
  const S = w.AgentSkins, O = [...w.AgentSkinOrder];
  assert.deepEqual(O, [...ROUND1, ...SKINS2, ...LAYOUTS2], "first 17 unchanged and first; new ones appended");
  assert.equal(new Set(O).size, O.length, "no duplicates");
  assert.deepEqual([...w.AgentSkins2], [...SKINS2, ...LAYOUTS2]);
  for (const k of SKINS2) { assert.ok(S[k] && !S[k].layout, k + " is a skin"); }
  for (const k of LAYOUTS2) assert.equal(S[k].layout, true, k + " is a layout");
  for (const k of [...SKINS2, ...LAYOUTS2]) {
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
  const text = web("skins2.js") + web("skins2.css");
  for (const bad of ["Copilot", "ChatGPT", "Claude", "Gemini", "Perplexity", "WhatsApp", "iMessage", "VS Code", "Visual Studio", "Jupyter", "Windows 95", "Dracula"]) {
    assert.ok(!text.includes(bad), "no product name: " + bad);
  }
});

test("#26 round 2 skins2.js: safe alone, and never overwrites an existing skin", () => {
  const alone = load(["skins2.js"]);
  assert.ok(alone.AgentSkins.classic, "Classic present even without skins.js");
  assert.equal(alone.AgentSkinOrder[0], "classic");
  const w = {};
  const ctx = vm.createContext({ window: w, Object });
  vm.runInContext('window.AgentSkins = { classic: { label: "Classic" }, ocean: { label: "Mine" } }; window.AgentSkinOrder = ["classic", "ocean"];', ctx);
  vm.runInContext(web("skins2.js"), ctx, { filename: "skins2.js" });
  assert.equal(w.AgentSkins.ocean.label, "Mine", "existing entry kept");
  assert.equal(w.AgentSkinOrder.filter((k) => k === "ocean").length, 1);
});

test("#26 round 2 skins2.css: light + dark rules for every entry, braces balance, no external loads", () => {
  const css = web("skins2.css");
  for (const k of [...SKINS2, ...LAYOUTS2]) {
    assert.ok(css.includes('[data-skin="' + k + '"]'), k + " has page rules");
    assert.ok(css.includes('[data-skin="' + k + '"][data-theme="dark"]'), k + " has dark rules");
    if (k !== "wide") assert.ok(css.includes('html.aw-gfm[data-skin="' + k + '"]'), k + " tints the prompt bubble");
  }
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  for (const ch of noComments) { if (ch === "{") depth++; if (ch === "}") depth--; assert.ok(depth >= 0, "no stray }"); }
  assert.equal(depth, 0, "braces balance");
  assert.ok(!/@import|url\(/i.test(noComments), "no external fonts / images");
  assert.ok(/@media \(min-width: \d+px\) \{\s*\[data-skin="float"\]/.test(css), "floating header only on wide screens");
});

test("#26 round 2 🎨 menu lists all 34 (looks.js unchanged) and the page loads the new files in order", () => {
  const w = {
    AGENT_WEBCHAT_CONFIG: {}, localStorage: { getItem: () => "retro", setItem() {} },
    document: { documentElement: { setAttribute() {} }, addEventListener() {}, getElementById: () => null }, addEventListener() {},
  };
  const ctx = vm.createContext({ window: w, Object });
  for (const f of ["skins.js", "skins2.js", "looks.js"]) vm.runInContext(web(f), ctx, { filename: f });
  const l = w.AgentLooks.list();
  assert.equal(l.skins.length + l.layouts.length, 34);
  assert.equal(l.skins.length, 21);
  assert.equal(l.layouts.length, 13);
  assert.ok(l.layouts.find((x) => x.key === "retro").current, "a saved round-2 choice is remembered");
  const idx = web("index.html");
  const at = (s) => idx.indexOf(s);
  assert.ok(at('href="skins.css"') > 0 && at('href="skins.css"') < at('href="skins2.css"'));
  assert.ok(at('src="skins.js"') < at('src="skins2.js"') && at('src="skins2.js"') < at('src="looks.js"') && at('src="looks.js"') < at('src="app.js"'));
});
