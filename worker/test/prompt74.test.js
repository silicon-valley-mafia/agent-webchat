// TODO #74: a multi-line prompt is shown once (web/gfm.js prompt renderer). Web Chat renders a plain-text prompt as
// one .webchat__text-content element per line; every one of them must be hidden, not only the first.
// Imported from pin.test.js (worker.yml CI list unchanged).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

function cls() {
  const set = new Set();
  return { add: (...c) => c.forEach((x) => set.add(x)), remove: (c) => set.delete(c), contains: (c) => set.has(c), has: set };
}
function el(tag, text = "") {
  const e = {
    nodeName: tag.toUpperCase(), className: "", classList: cls(), children: [], parentNode: null, attrs: {}, _html: "",
    textContent: text,
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = v; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k]; },
    insertBefore(c, ref) { c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, c); return c; },
    appendChild(c) { return this.insertBefore(c, null); },
    get nextSibling() { const p = this.parentNode; if (!p) return null; return p.children[p.children.indexOf(this) + 1] || null; },
    querySelectorAll(q) { return q === "p" ? [] : []; },
    querySelector() { return null; },
    closest() { return null; },
  };
  return e;
}
/** One user bubble whose content holds the given text elements (one per line, like Web Chat's plain text). */
function page(lines) {
  const content = el("div");
  content.classList.add("webchat__bubble__content");
  const srcs = lines.map((t) => { const s = el("div", t); s.classList.add("webchat__text-content"); content.appendChild(s); return s; });
  content.querySelectorAll = (q) => (q === ".webchat__text-content" ? content.children.filter((x) => x.classList.contains("webchat__text-content")) : []);
  content.querySelector = (q) => (q === ".aw-prompt" ? content.children.find((x) => /\baw-prompt\b/.test(x.className)) || null : null);
  const documentElement = el("html");
  const document = {
    documentElement, body: el("body"),
    createElement: (t) => el(t),
    addEventListener() {},
    querySelectorAll: (q) => (q === ".webchat__bubble--from-user .webchat__bubble__content" ? [content] : []),
  };
  const window = { AGENT_WEBCHAT_CONFIG: { codeHighlight: false }, document, MutationObserver: class { observe() {} } };
  const ctx = vm.createContext({ window, setTimeout: () => 0, clearTimeout() {}, JSON, Object, String, Array, RegExp });
  vm.runInContext(web("gfm.js"), ctx, { filename: "gfm.js" });
  return { G: window.AgentGfm, content, srcs };
}

test("#74 two-line prompt: every Web Chat line element hidden, one rendered copy with both lines", () => {
  const p = page(["Stop the runner after 15 minutes with no requests?, yes", "Use the no-account Quick Tunnel for the first test? , sorry i dont understand"]);
  p.G.scan();
  assert.ok(p.srcs.every((s) => s.classList.contains("aw-src")), "both original lines hidden");
  const views = p.content.children.filter((x) => /\baw-prompt\b/.test(x.className));
  assert.equal(views.length, 1);
  assert.equal(p.content.children.indexOf(views[0]), 2, "rendered copy placed after the last original line");
  const html = views[0].innerHTML;
  assert.equal(html.split("Use the no-account Quick Tunnel").length - 1, 1, "second line once");
  assert.equal(html.split("Stop the runner").length - 1, 1, "first line once");
  assert.match(html, /yes<br>\s*Use the no-account/, "kept as two lines");
  p.G.scan(); // a re-scan must not add a second copy
  assert.equal(p.content.children.filter((x) => /\baw-prompt\b/.test(x.className)).length, 1);
});

test("#74 three lines and one line", () => {
  const three = page(["a", "b", "c"]);
  three.G.scan();
  assert.ok(three.srcs.every((s) => s.classList.contains("aw-src")));
  assert.match(three.content.children.find((x) => /aw-prompt/.test(x.className)).innerHTML, /^<p>a<br>\s*b<br>\s*c<\/p>$/);
  const one = page(["**hi**"]);
  one.G.scan();
  assert.ok(one.srcs[0].classList.contains("aw-src"));
  assert.equal(one.content.children.find((x) => /aw-prompt/.test(x.className)).innerHTML, "<p><strong>hi</strong></p>");
});
