// #104: the file name of an attachment in your own (user) bubble was invisible - Web Chat paints it in the accent
// colour, which is the user bubble colour in the default skin. Fix: web/gfm.css makes every fileContent part inherit
// the bubble text colour (checked >= 4.5:1 per skin in audit26); links in the user bubble inherit too (app.css).
// Imported from pin.test.js (worker.yml CI list unchanged). No top-level hooks on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const rules = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "").split("}").map((r) => r.split("{")).filter((r) => r.length === 2)
  .map(([sel, body]) => ({ sel: sel.trim(), body: body.trim() }));

test("#104 gfm.css: user-bubble attachment parts inherit the bubble text colour (old + module class names)", () => {
  const r = rules(read("gfm.css")).find((x) => x.sel.includes(".webchat__bubble--from-user") && x.sel.includes("fileContent") && /color:\s*inherit/.test(x.body));
  assert.ok(r, "no inherit rule for fileContent in the user bubble");
  for (const part of [".webchat__fileContent,", ".webchat__fileContent *", '[class*="fileContent"]', '[class*="fileContent"] *'])
    assert.ok(r.sel.includes(part), "selector misses " + part);
  // must out-rank Web Chat's own 3-class rules, e.g. .webchat--css-x.webchat__fileContent .webchat__fileContent__fileName
  assert.ok(r.sel.startsWith("html:root body .webchat__bubble.webchat__bubble--from-user :is("), "specificity prefix missing");
});

test("#104 both pages load gfm.css; no stylesheet forces a fixed colour on links or files in the user bubble", () => {
  for (const page of ["index.html", "group.html"]) assert.match(read(page), /href="gfm\.css"/, page);
  const css = fs.readdirSync(new URL("../../web/", import.meta.url)).filter((f) => f.endsWith(".css"));
  const bad = [];
  for (const f of css) for (const r of rules(read(f))) {
    if (!r.sel.includes("from-user")) continue;
    const m = r.body.match(/(?:^|;)\s*color:\s*([^;]+)/);
    if (!m || /inherit|currentcolor|var\(/i.test(m[1])) continue;
    if (/(^|[\s,])a(:visited|:hover)?(\s*,|$)/.test(r.sel) || /fileContent/.test(r.sel)) bad.push(`${f}: ${r.sel} -> ${m[1].trim()}`);
  }
  assert.deepEqual(bad, []);
});

test("#104 wccompat.js aliases fileContent for Web Chat 4.19.3+ (CSS-module class names)", () => {
  const m = read("wccompat.js").match(/var BLOCKS = \[([^\]]*)\]/);
  assert.ok(m && /"fileContent"/.test(m[1]), "fileContent missing from BLOCKS");
});
