// TODO #187 / #189 / #190 (owner phone test 2026-12-09 15:47-15:50 IST): phone layout + paste image (web/phone.js,
// web/phone.css) and the chats sidebar starting closed on phones (web/rail.js). Imported from pin.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import "../../web/phone.js";
import "../../web/rail.js";
import { assertBalanced } from "./csscheck.js";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const P = globalThis.AgentPhone;
const R = globalThis.AgentRail;

test("#190 phone layout: auto = narrow only, on = always, off = never, config false = off for everyone", () => {
  assert.equal(P.decide("auto", true), true);
  assert.equal(P.decide("auto", false), false);
  assert.equal(P.decide("on", false), true);
  assert.equal(P.decide("off", true), false);
  assert.equal(P.decide("on", true, false), false, "phoneLayout: false wins");
  assert.equal(P.pickMode(null, undefined), "auto");
  assert.equal(P.pickMode(null, "on"), "on", "config default");
  assert.equal(P.pickMode("off", "on"), "off", "the browser's choice wins");
  assert.equal(P.pickMode("bogus", "bogus"), "auto");
  assert.deepEqual([P.nextMode("auto"), P.nextMode("on"), P.nextMode("off"), P.nextMode("x")], ["on", "off", "auto", "on"]);
  assert.match(P.NARROW, /max-width: 700px/);
  assert.match(P.NARROW, /max-height: 500px/, "#192: a phone held sideways gets the slim bar too");
});

test("#189 pasted image names: dated, safe extension", () => {
  const t = new Date(2026, 11, 9, 15, 7, 3).getTime();
  assert.equal(P.pastedName("image/png", t), "pasted-20261209-150703.png");
  assert.equal(P.pastedName("image/jpeg", t), "pasted-20261209-150703.jpg");
  assert.equal(P.pastedName("image/svg+xml", t), "pasted-20261209-150703.svg");
  assert.match(P.pastedName("", t), /\.png$/);
});

test("#187 chats sidebar: closed on phones whatever was saved; desktop keeps the saved choice", () => {
  assert.equal(R.startOpen("1", true), false, "a saved 'open' no longer reopens it on a phone");
  assert.equal(R.startOpen(null, true), false);
  assert.equal(R.startOpen(null, false), true);
  assert.equal(R.startOpen("0", false), false);
  assert.equal(R.startOpen("1", false), true);
});

test("#187 sidebar has a close button, tap-outside + Esc close it on phones, phone state is not saved", () => {
  const js = web("rail.js");
  assert.match(js, /railclose/);
  assert.match(js, /Escape/);
  assert.match(js, /startOpen\(ls\(K\.open\), narrow\(\)\)/);
  assert.match(js, /if \(!narrow\(\)\) ls\(K\.open/);
  const css = web("rail.css");
  assert.match(css, /html\[data-rail="open"\] #app::after/, "dimmed backdrop on narrow screens");
  assert.doesNotThrow(() => assertBalanced(css, "rail.css"));
});

test("#190 page wiring: phone.css after skins-a11y.css, phone.js before app.js; config keys; CSS braces", () => {
  const idx = web("index.html");
  const at = (s) => idx.indexOf(s);
  assert.ok(at('href="skins-a11y.css"') > 0 && at('href="phone.css"') > at('href="skins-a11y.css"'));
  assert.ok(at('src="phone.js"') > 0 && at('src="phone.js"') < at('src="app.js"'));
  const cfg = web("config.js");
  assert.match(cfg, /phoneLayout:/);
  assert.match(cfg, /pasteImageButton:/);
  const css = web("phone.css");
  assert.match(css, /html\.aw-phone #app header \.right \{ display: none; \}/);
  assert.match(css, /aw-phone-menu #app header \.right \{/);
  assert.match(css, /\.aw-ptools/);
  // #192 finding: the shrink rules must out-rank ".left > * { flex: none }" (same prefix), or Stop falls off a 320 px screen
  assert.match(css, /#app header \.left > #workstate \{ flex: 1 1 0; min-width: 0;/);
  assert.match(css, /#app header \.left > #agentpick \{ flex: 0 1 auto;/);
  assert.match(css, /#app header \.left > #stopbtn \{ flex: none;/);
  assert.doesNotThrow(() => assertBalanced(css, "phone.css"));
});
