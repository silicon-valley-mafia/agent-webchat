// Web Chat version compatibility (2026-11-30): web/wccompat.js adds the 4.17 / 4.18 class names to 4.19+ CSS-module
// elements, and the page has fallbacks for every CDN build. Imported from pin.test.js (CI list in worker.yml unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import "./csp.test.js"; // W2: CSP checks for index.html + group.html
import vm from "node:vm";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

// tiny DOM: elements with a class attribute, classList, children, querySelectorAll on the two selectors we use
function el(cls, kids = []) {
  const e = {
    nodeType: 1, children: kids, attrs: { class: cls },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    querySelectorAll() {
      const out = []; const walk = (n) => { for (const c of n.children) { const t = (c.attrs.class || "").split(/\s+/); if (t.some((x) => /^w.*_/.test(x))) out.push(c); walk(c); } }; walk(this);
      return out;
    },
    querySelector(q) {
      const m = /^\.([\w-]+)$/.exec(q); if (!m) return null;
      let hit = null; const walk = (n) => { for (const c of n.children) { if (!hit && (c.attrs.class || "").split(/\s+/).includes(m[1])) hit = c; walk(c); } }; walk(this);
      return hit;
    },
  };
  e.classList = { add: (c) => { const t = (e.attrs.class || "").split(/\s+/).filter(Boolean); if (!t.includes(c)) t.push(c); e.attrs.class = t.join(" "); } };
  return e;
}
const has = (e, c) => (e.attrs.class || "").split(/\s+/).includes(c);

function boot({ cfg = {}, root, WebChat, metas = {} } = {}) {
  const observers = [];
  const html = el("", root ? [root] : []);
  const document = {
    documentElement: html,
    querySelector: (q) => {
      const m = /meta\[name="([^"]+)"\]/.exec(q);
      if (m) return metas[m[1]] ? { getAttribute: () => metas[m[1]] } : null;
      return html.querySelector(q);
    },
  };
  class MO { constructor(cb) { this.cb = cb; observers.push(this); } observe(t, o) { this.target = t; this.opts = o; } }
  const window = { AGENT_WEBCHAT_CONFIG: cfg, document, MutationObserver: MO, WebChat };
  const ctx = vm.createContext({ window, Object, String, Array, Date });
  vm.runInContext(web("wccompat.js"), ctx, { filename: "wccompat.js" });
  return { window, html, observers, W: window.AgentWC };
}

test("wccompat: 4.19 CSS-module elements get the old webchat__ names; 4.18 and plain names untouched", () => {
  const content = el("bubble__content w9x_bubble__content");
  const bubble = el("bubble w9x_bubble bubble--from-user w9x_bubble--from-user bubble--hide-nub w9x_bubble--hide-nub", [content]);
  const md = el("render-markdown wQ1-z_render-markdown render-markdown--message-activity wQ1-z_render-markdown--message-activity");
  const tc = el("text-content wAb_text-content text-content__markdown wAb_text-content__markdown");
  const st = el("activity-status wS_activity-status");
  const sl = el("stacked-layout wL_stacked-layout stacked-layout--from-user wL_stacked-layout--from-user", [bubble]);
  const old = el("webchat__bubble webchat__bubble--from-user css-1abc");
  const agentHtml = el("bubble"); // an agent's own HTML: no hashed partner -> never touched
  const other = el("carousel-filmstrip wC_carousel-filmstrip"); // not a family we use
  const underscored = el("bubble wA_b-9_bubble"); // a hash that itself contains "_"
  const root = el("webchat", [sl, md, tc, st, old, agentHtml, other, underscored]);
  const { html, observers, W } = boot({ root, WebChat: { version: "4.19.2" } });
  for (const c of ["webchat__bubble", "webchat__bubble--from-user", "webchat__bubble--hide-nub"]) assert.ok(has(bubble, c), c);
  assert.ok(has(content, "webchat__bubble__content"));
  assert.ok(has(sl, "webchat__stacked-layout") && has(sl, "webchat__stacked-layout--from-user"));
  assert.ok(has(md, "webchat__render-markdown") && has(md, "webchat__render-markdown--message-activity"));
  assert.ok(has(tc, "webchat__text-content") && has(tc, "webchat__text-content__markdown"));
  assert.ok(has(st, "webchat__activity-status"));
  assert.equal(old.attrs.class, "webchat__bubble webchat__bubble--from-user css-1abc", "4.17 / 4.18 element unchanged");
  assert.equal(agentHtml.attrs.class, "bubble", "plain name without a hashed partner is left alone");
  assert.equal(other.attrs.class, "carousel-filmstrip wC_carousel-filmstrip", "families we don't use are left alone");
  assert.ok(has(underscored, "webchat__bubble"), "hash with an underscore");
  assert.equal(W.fix({ nodeType: 3 }), 0, "text nodes ignored");
  assert.equal(W.scan({ nodeType: 3 }), 0, "text nodes ignored by scan");
  assert.equal(html.attrs["data-wc-classes"], "modules");
  assert.equal(html.attrs["data-wc-version"], "4.19.2");
  // observer: whole page, class attribute changes too (React rewrites className on re-render)
  assert.equal(observers.length, 1);
  assert.deepEqual([...observers[0].opts.attributeFilter], ["class"]);
  assert.equal(observers[0].opts.subtree, true);
  assert.equal(observers[0].opts.childList, true);
  // React re-render strips our name -> put back; a second pass adds nothing (no loop)
  bubble.attrs.class = "bubble w9x_bubble";
  observers[0].cb([{ type: "attributes", target: bubble }]);
  assert.ok(has(bubble, "webchat__bubble"));
  assert.equal(W.fix(bubble), 0, "idempotent");
  // new message added later
  const later = el("bubble wZ_bubble");
  observers[0].cb([{ type: "childList", addedNodes: [el("x", [later])] }]);
  assert.ok(has(later, "webchat__bubble"));
  assert.equal(W.info().classes, "modules");
});

test("wccompat: version from WebChat.version or the meta tags; prefixed builds reported as such; off switch", () => {
  const a = boot({ metas: { "botframework-webchat": "build-tool=esbuild; version=4.19.1; variant=full" } });
  assert.equal(a.W.info().version, "4.19.1");
  const b = boot({ metas: { "botframework-webchat:version": "4.18.1" }, root: el("webchat", [el("webchat__bubble css-9")]) });
  const i = b.W.info();
  assert.equal(i.version, "4.18.1");
  assert.equal(i.classes, "prefixed");
  assert.equal(b.html.attrs["data-wc-classes"], "prefixed");
  const off = boot({ cfg: { wcCompat: false }, root: el("x", [el("bubble w1_bubble")]) });
  assert.equal(off.observers.length, 0, "wcCompat: false -> no observer");
  assert.equal(off.W.info().on, false);
});

test("wccompat: every webchat__ class our code uses is either aliased for 4.19 or still prefixed in 4.19", () => {
  const W = boot({}).W;
  // still webchat__-prefixed in 4.19.2 (BasicTranscript ActivityRow, SendBox, SendButton, SuggestedActions, drop zone)
  const STILL = ["basic-transcript", "send-box", "send-button", "send-box-text-box", "suggested-action", "suggested-actions", "drop-zone"];
  const files = fs.readdirSync(new URL("../../web/", import.meta.url)).filter((f) => /\.(css|js|html)$/.test(f) && f !== "wccompat.js");
  const bad = new Set();
  let seen = 0;
  for (const f of files) {
    for (const m of web(f).matchAll(/webchat__([a-z][\w-]*)/g)) {
      seen++;
      const local = m[1].replace(/[-_]+$/, "");
      const block = local.split(/__|--/)[0];
      if (!W.wanted(local) && !STILL.includes(block)) bad.add(f + ": webchat__" + local);
    }
  }
  assert.ok(seen > 100, "found the page's Web Chat selectors: " + seen);
  assert.deepEqual([...bad], [], "a class 4.19 renamed but wccompat.js does not alias - add its block to BLOCKS");
});

test("pages: Web Chat fallbacks for every CDN build, then wccompat.js, on index.html and group.html", () => {
  // 2026-12-08 (real browser): botframework 4.19.2 + 4.18.1 = 404, jsDelivr 4.18.1 = 403, npm 4.19.2 freezes window.WebChat.
  // Pin = botframework 4.18.0 (what /latest/ serves and the live page always ran) -> /latest/ -> unpkg 4.18.1 -> jsDelivr 4.18.0.
  for (const page of ["index.html", "group.html"]) {
    const h = web(page);
    const at = (s) => h.indexOf(s);
    const pinned = at('<script crossorigin="anonymous" src="https://cdn.botframework.com/botframework-webchat/4.18.0/webchat.js"></script>');
    const fb = web("wcfallback.js");
    const fat = (s) => fb.indexOf(s);
    const latest = fat("cdn.botframework.com/botframework-webchat/latest/webchat.js");
    const unp = fat("unpkg.com/botframework-webchat@4.18.1/dist/webchat.js");
    const jsd = fat("cdn.jsdelivr.net/npm/botframework-webchat@4.18.0/dist/webchat.js");
    const fall = at('<script src="wcfallback.js"></script>');
    const compat = at('src="wccompat.js"');
    assert.ok(pinned > 0 && pinned < fall && fall < compat, page + ": 4.18.0 -> wcfallback.js -> wccompat");
    assert.ok(latest > 0 && latest < unp && unp < jsd, "wcfallback.js: latest -> unpkg 4.18.1 -> jsDelivr 4.18.0");
    assert.ok(compat < at("</head>"), page + ": wccompat.js in <head>, before any page script");
    const last = fat("unpkg.com/botframework-webchat@4.19.2/dist/webchat.js");
    assert.ok(jsd < last, "wcfallback.js: unpkg 4.19.2 is the LAST resort, after every 4.18 build (2026-12-14)");
    assert.equal(fb.split("window.WebChat || document.write(").length - 1, 4, "four fallbacks, each only if the previous failed");
    assert.equal(at("document.write("), -1, page + ": no inline fallback left (CSP blocks inline scripts)");
    // dead or unsafe URLs must not come back (in a src)
    for (const bad of ['src="https://cdn.botframework.com/botframework-webchat/4.19.2/', 'src="https://cdn.botframework.com/botframework-webchat/4.18.1/',
      'src="https://cdn.jsdelivr.net/npm/botframework-webchat@4.18.1', 'botframework-webchat@4.19']) { assert.equal(at(bad), -1, page + ": " + bad); }
    // the only 4.19 build allowed anywhere is the tested unpkg 4.19.2 last resort
    assert.deepEqual(fb.match(/[^"' ]*botframework-webchat@4\.19[^"' ]*/g), ["https://unpkg.com/botframework-webchat@4.19.2/dist/webchat.js"], "wcfallback.js: only unpkg 4.19.2");
    for (const bad of ['cdn.botframework.com/botframework-webchat/4.19', 'cdn.jsdelivr.net/npm/botframework-webchat@4.18.1']) assert.equal(fb.indexOf(bad), -1, "wcfallback.js: " + bad);
  }
});

test("wccompat: a frozen Web Chat namespace (npm 4.19.x) is replaced by a writable copy; a normal one is left alone", () => {
  const createStore = function () { return "store"; };
  const frozen = Object.freeze({ createStore, createDirectLine() {}, renderWebChat() {}, version: "4.19.2" });
  const a = boot({ WebChat: frozen });
  assert.notEqual(a.window.WebChat, frozen, "copy made");
  assert.equal(a.window.WebChat.createStore, createStore, "same functions");
  a.window.WebChat.createStore = function () { return "wrapped"; }; // what verify.js / turns.js / ... do
  assert.equal(a.window.WebChat.createStore(), "wrapped");
  assert.equal(a.W.info().writable_copy, true);
  const off = boot({ cfg: { wcCompat: false }, WebChat: Object.freeze({ createStore }) });
  assert.equal(Object.isFrozen(off.window.WebChat), false, "also with wcCompat: false");
  const plain = { createStore };
  const b = boot({ WebChat: plain });
  assert.equal(b.window.WebChat, plain, "writable namespace untouched (4.17 / 4.18)");
  assert.equal(b.W.info().writable_copy, false);
});
