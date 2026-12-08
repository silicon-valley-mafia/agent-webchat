// TODO #146: on touch-first devices Enter adds a new line in the send box / group box (web/mobileenter.js).
// Imported from pin.test.js (CI list unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

// A textarea / input that "matches" the selector parts it is given (send box textarea, #gtext).
function box({ tag = "TEXTAREA", inSendBox = true, id = "" } = {}) {
  const attrs = {};
  return {
    tagName: tag, id,
    matches(sel) {
      if (sel !== ".webchat__send-box textarea, #gtext") throw new Error("unexpected selector " + sel);
      return (tag === "TEXTAREA" && inSendBox) || id === "gtext";
    },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    setAttribute: (k, v) => { attrs[k] = String(v); },
    attrs,
  };
}
function page({ cfg = {}, coarse = true, hover = false, boxes = [] } = {}) {
  const listeners = [];
  const document = {
    body: {},
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
    querySelectorAll: () => boxes,
  };
  const window = {
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token", ...cfg },
    document,
    matchMedia: (q) => ({ matches: q === "(pointer: coarse)" ? coarse : q === "(hover: hover)" ? hover : false }),
    MutationObserver: function (cb) { this.observe = () => {}; window._mo = cb; },
  };
  const ctx = vm.createContext({ window });
  vm.runInContext(web("mobileenter.js"), ctx, { filename: "mobileenter.js" });
  return { window, M: window.AgentMobileEnter, listeners };
}
function key(target, extra = {}) {
  const ev = { key: "Enter", target, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, keyCode: 13, stops: 0, prevented: 0, ...extra };
  ev.stopPropagation = () => { ev.stops++; };
  ev.preventDefault = () => { ev.prevented++; };
  return ev;
}

test("#146 keepNewline: plain Enter in the send box / group box on; every other case off", () => {
  const { M } = page();
  const t = box();
  assert.equal(M.keepNewline(key(t), true), true);
  assert.equal(M.keepNewline(key(box({ inSendBox: false, id: "gtext" })), true), true, "group chat box");
  assert.equal(M.keepNewline(key(t), false), false, "rule off");
  for (const mod of ["shiftKey", "ctrlKey", "metaKey", "altKey"]) assert.equal(M.keepNewline(key(t, { [mod]: true }), true), false, mod);
  assert.equal(M.keepNewline(key(t, { isComposing: true }), true), false, "IME composing");
  assert.equal(M.keepNewline(key(t, { keyCode: 229 }), true), false, "IME 229");
  assert.equal(M.keepNewline(key(t, { key: "a" }), true), false, "other key");
  assert.equal(M.keepNewline(key(box({ tag: "INPUT" })), true), false, "one-line input");
  assert.equal(M.keepNewline(key(box({ inSendBox: false })), true), false, "textarea elsewhere (feedback, pin...)");
  assert.equal(M.keepNewline(key(null), true), false);
  assert.equal(M.keepNewline(null, true), false);
});

test("#146 enabled only on touch-first devices and only with the config switch on", () => {
  assert.equal(page().M.enabled(), true, "phone: coarse, no hover");
  assert.equal(page({ coarse: false, hover: true }).M.enabled(), false, "desktop");
  assert.equal(page({ coarse: true, hover: true }).M.enabled(), false, "touch laptop / tablet with mouse");
  assert.equal(page({ cfg: { mobileEnterNewline: false } }).M.enabled(), false, "off switch");
  const noMq = page(); delete noMq.window.matchMedia;
  assert.equal(noMq.M.enabled(), false, "no matchMedia: unchanged behaviour");
});

test("#146 capture listeners: stop (never preventDefault) a phone Enter so the browser inserts the line", () => {
  const { listeners, M } = page();
  assert.deepEqual(listeners.filter((l) => l.capture).map((l) => l.type).sort(), ["keydown", "keypress"]);
  const down = listeners.find((l) => l.type === "keydown").fn;
  const ev = key(box());
  down(ev);
  assert.equal(ev.stops, 1);
  assert.equal(ev.prevented, 0, "default action (new line) kept");
  const ctrl = key(box(), { ctrlKey: true });
  down(ctrl);
  assert.equal(ctrl.stops, 0, "Ctrl+Enter still reaches Web Chat and sends");
  assert.equal(M.state().stopped, 1);

  const desk = page({ coarse: false, hover: true });
  const d = key(box());
  desk.listeners.find((l) => l.type === "keydown").fn(d);
  assert.equal(d.stops, 0, "desktop Enter still sends");

  assert.equal(page({ cfg: { mobileEnterNewline: false } }).listeners.length, 0, "off: no listeners at all");
});

test("#146 enterkeyhint=enter on the covered boxes (phones only)", () => {
  const a = box(), g = box({ inSendBox: false, id: "gtext" });
  const p = page({ boxes: [a, g] });
  assert.equal(a.attrs.enterkeyhint, "enter");
  assert.equal(g.attrs.enterkeyhint, "enter");
  assert.equal(p.M.hint(), 0, "idempotent");
  const d = box();
  page({ coarse: false, hover: true, boxes: [d] });
  assert.equal(d.attrs.enterkeyhint, undefined, "desktop untouched");
});

test("#146 page wiring: index.html before app.js, group.html before group.js; config key", () => {
  const at = (html, s) => html.indexOf('src="' + s + '"');
  const idx = web("index.html");
  assert.ok(at(idx, "mobileenter.js") > 0 && at(idx, "mobileenter.js") < at(idx, "app.js"));
  const grp = web("group.html");
  assert.ok(at(grp, "mobileenter.js") > 0 && at(grp, "mobileenter.js") < at(grp, "group.js"));
  assert.ok(web("config.js").includes("mobileEnterNewline: true"));
});
