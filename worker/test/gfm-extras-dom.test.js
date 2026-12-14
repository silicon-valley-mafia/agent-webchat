// #24-queue item 6 (2026-12-04): the DOM passes of web/gfm.js for Mermaid diagrams, KaTeX maths and $..$ in agent
// replies, on a small fake DOM (no browser in CI). Imported from gfm-extras.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../../web/gfm.js", import.meta.url), "utf8");
const tick = () => new Promise((r) => setImmediate(r));

function cls(owner) {
  const set = new Set();
  return {
    add: (...c) => c.forEach((x) => set.add(x)), remove: (c) => set.delete(c), contains: (c) => set.has(c),
    toggle(c, force) { const on = force === undefined ? !set.has(c) : !!force; if (on) set.add(c); else set.delete(c); return on; },
    has: set, owner,
  };
}
function text(data) {
  return { nodeType: 3, nodeName: "#text", data, parentNode: null, get textContent() { return this.data; } };
}
function el(tag, kids = []) {
  const e = {
    nodeType: 1, nodeName: tag.toUpperCase(), tagName: tag.toUpperCase(), children: [], parentNode: null, attrs: {}, _html: "",
    get className() { return [...this.classList.has].join(" "); },
    set className(v) { this.classList.has.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList.add(c)); },
    listeners: {},
    get childNodes() { return this.children; },
    get textContent() { return this._text != null ? this._text : this.children.map((c) => c.textContent).join(""); },
    set textContent(v) { this._text = String(v); this.children = []; },
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = v; this.children = []; const b = el("button"); b.parentNode = this; this.children.push(b); },
    get firstChild() { return this.children[0] || null; },
    get previousSibling() { const p = this.parentNode; if (!p) return null; return p.children[p.children.indexOf(this) - 1] || null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; },
    insertBefore(c, ref) {
      if (c.isFrag) { c.children.forEach((k) => this.insertBefore(k, ref)); return c; }
      c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, c); return c;
    },
    appendChild(c) { return this.insertBefore(c, null); },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null; return c; },
    replaceChild(n, old) { this.insertBefore(n, old); return this.removeChild(old); },
    addEventListener(t, f) { this.listeners[t] = f; },
    querySelector(q) { return q === "code" ? this.children.find((c) => c.nodeName === "CODE") || null : null; },
    querySelectorAll() { return []; },
    closest(q) { let p = this; while (p && p.nodeType === 1) { if (q.split(/,\s*/).some((s) => matches(p, s))) return p; p = p.parentNode; } return null; },
  };
  e.classList = cls(e);
  kids.forEach((k) => e.appendChild(k));
  return e;
}
function matches(e, s) {
  if (s.startsWith(".")) return e.classList.contains(s.slice(1));
  return e.nodeName === s.toUpperCase();
}

/** A page with: one reply <pre> of Mermaid code, two maths placeholders, one reply paragraph with $..$ text. */
function page(cfg = {}, libs = {}) {
  const head = el("head"), body = el("body"), html = el("html");
  const pre = el("pre", [el("code", [text("graph TD; A-->B\n")])]);
  pre.setAttribute("data-lang", "mermaid");
  const bubble = el("div", [pre]);
  const mInline = el("span"); mInline.classList.add("aw-math"); mInline.setAttribute("data-tex", "x^2");
  const mBlock = el("div"); mBlock.classList.add("aw-math"); mBlock.classList.add("aw-math-d"); mBlock.setAttribute("data-tex", "E=mc^2");
  const code = el("code", [text("keep $a$ here")]);
  const para = el("p", [text("so $y_1$ and $5 or $10."), code]);
  const md = el("div", [para]); md.classList.add("webchat__render-markdown");
  const all = () => [pre, mInline, mBlock];
  const document = {
    documentElement: html, head, body,
    createElement: (t) => el(t),
    createTextNode: (d) => text(d),
    createDocumentFragment: () => { const f = el("frag"); f.isFrag = true; return f; },
    createTreeWalker(root) {
      const out = []; (function walk(n) { n.children.forEach((c) => (c.nodeType === 3 ? out.push(c) : walk(c))); })(root);
      let i = 0; return { nextNode: () => out[i++] || null };
    },
    getElementById: () => null,
    addEventListener() {},
    querySelectorAll(q) {
      if (q === "pre[data-lang='mermaid'], pre > code.language-mermaid") return [pre];
      if (q === ".aw-math:not(.aw-math-done)") return md.children.concat([mInline, mBlock]).flatMap(function f(n) {
        return (n.classList && n.classList.contains("aw-math") && !n.classList.contains("aw-math-done") ? [n] : []).concat(n.nodeType === 1 && n !== mInline && n !== mBlock ? n.children.flatMap(f) : []);
      });
      if (q === ".webchat__bubble:not(.webchat__bubble--from-user) .webchat__render-markdown") return [md];
      return [];
    },
  };
  const calls = { mermaid: [], katex: [], init: [] };
  const window = {
    AGENT_WEBCHAT_CONFIG: { userMarkdown: false, codeCopyButtons: false, codeHighlight: false, ...cfg },
    document, MutationObserver: class { observe() {} },
  };
  if (libs.mermaid) window.mermaid = {
    initialize: (o) => calls.init.push(o),
    render: (id, t) => { calls.mermaid.push([id, t]); return libs.mermaid === "bad" || window.mmdBad ? Promise.reject(new Error("parse")) : Promise.resolve({ svg: "<svg id=\"" + id + "\"></svg>" }); },
  };
  if (libs.katex) window.katex = { render: (tex, node, o) => { calls.katex.push([tex, o]); node._text = "K(" + tex + ")"; } };
  vm.runInContext(src, vm.createContext({ window, setTimeout: () => 0, clearTimeout() {}, JSON, Object, String, Array, RegExp, Promise, Error }), { filename: "gfm.js" });
  return { G: window.AgentGfm, pre, bubble, head, md, para, code, mInline, mBlock, calls, window };
}

test("mermaid: diagram drawn before the code, code hidden, Code/Diagram button flips, re-scan draws once", async () => {
  const p = page({}, { mermaid: "ok" });
  p.G.scan(); await tick();
  assert.equal(p.calls.mermaid.length, 1);
  assert.equal(p.calls.mermaid[0][1], "graph TD; A-->B", "the code text, trailing newline trimmed");
  assert.equal(p.calls.init[0].securityLevel, "strict", "strict: no scripts / click handlers from diagram text");
  assert.equal(p.calls.init[0].startOnLoad, false);
  const box = p.bubble.children[0];
  assert.ok(box.classList.contains("aw-mermaid"), "diagram box placed before the <pre>");
  assert.match(box.innerHTML, /<svg /);
  assert.ok(p.pre.classList.contains("aw-mmd-src"), "code hidden while the diagram shows");
  const btn = box.firstChild, ev = { preventDefault() {}, stopPropagation() {} };
  btn.listeners.click.call(btn, ev);
  assert.ok(!p.pre.classList.contains("aw-mmd-src"), "Code shows the code");
  assert.ok(box.classList.contains("aw-mmd-off"));
  assert.equal(btn.textContent, "Diagram");
  btn.listeners.click.call(btn, ev);
  assert.ok(p.pre.classList.contains("aw-mmd-src"));
  assert.equal(btn.textContent, "Code");
  p.G.scan(); await tick();
  assert.equal(p.calls.mermaid.length, 1, "same text is not drawn again");
  p.pre.children[0].children[0].data = "graph TD; A-->C\n"; // streamed reply grew
  p.G.scan(); await tick();
  assert.equal(p.calls.mermaid.length, 2);
  assert.equal(p.bubble.children.filter((c) => c.classList.contains("aw-mermaid")).length, 1, "the same box is reused");
});

test("mermaid: text that does not parse stays as visible code, old diagram removed", async () => {
  const p = page({}, { mermaid: "bad" });
  p.G.scan(); await tick();
  assert.equal(p.calls.mermaid.length, 1);
  assert.ok(!p.pre.classList.contains("aw-mmd-src"), "code stays visible");
  assert.ok(p.pre.classList.contains("aw-mmd-err"));
  assert.equal(p.bubble.children.length, 1, "no diagram box");
});

test("mermaid: a drawn diagram whose text then stops parsing goes back to visible code", async () => {
  const p = page({}, { mermaid: "ok" });
  p.G.scan(); await tick();
  assert.ok(p.bubble.children[0].classList.contains("aw-mermaid"));
  p.window.mmdBad = true;
  p.pre.children[0].children[0].data = "graph TD; A--\n"; // streamed reply, half a line
  p.G.scan(); await tick();
  assert.equal(p.calls.mermaid.length, 2);
  assert.ok(!p.bubble.children.some((c) => c.classList.contains("aw-mermaid")), "old diagram removed");
  assert.ok(!p.pre.classList.contains("aw-mmd-src"), "code visible again");
  assert.ok(p.pre.classList.contains("aw-mmd-err"));
});

test("mermaid: library loaded on first use from the pinned CDN with SRI; mermaid: false never loads it", () => {
  const p = page({}, {});
  p.G.scan();
  const s = p.head.children.find((c) => c.nodeName === "SCRIPT" && /mermaid/.test(c.src));
  assert.ok(s, "script added");
  assert.equal(s.src, p.G.CDN.mermaid.src);
  assert.equal(s.integrity, p.G.CDN.mermaid.sri);
  assert.equal(s.crossOrigin, "anonymous");
  p.G.scan();
  assert.equal(p.head.children.filter((c) => /mermaid/.test(c.src || "")).length, 1, "loaded once");
  const off = page({ mermaid: false }, {});
  off.G.scan();
  assert.ok(!off.head.children.some((c) => /mermaid/.test(c.src || "")));
});

test("maths: placeholders rendered by KaTeX (safe options), display flag, once", () => {
  const p = page({ mermaid: false }, { katex: true });
  p.G.scan();
  const texs = p.calls.katex.map((c) => c[0]);
  assert.deepEqual(texs.slice().sort(), ["E=mc^2", "x^2", "y_1"].sort(), "the two placeholders and the $y_1$ from the reply");
  const opt = (t) => p.calls.katex.find((c) => c[0] === t)[1];
  assert.equal(opt("E=mc^2").displayMode, true);
  assert.equal(opt("x^2").displayMode, false);
  assert.equal(opt("x^2").trust, false, "no \\href / \\url / html from TeX");
  assert.equal(opt("x^2").throwOnError, false);
  assert.ok(p.mInline.classList.contains("aw-math-done"));
  p.G.scan();
  assert.equal(p.calls.katex.length, 3, "rendered once");
});

test("maths: reply $..$ split out of text; money and code untouched; KaTeX + CSS loaded with SRI", () => {
  const p = page({ mermaid: false }, {});
  p.G.scan();
  const kids = p.para.children;
  assert.equal(kids[0].data, "so ");
  assert.ok(kids[1].classList.contains("aw-math"));
  assert.equal(kids[1].getAttribute("data-tex"), "y_1");
  assert.equal(kids[2].data, " and $5 or $10.", "money stays text");
  assert.equal(p.code.children[0].data, "keep $a$ here", "code is never maths");
  const s = p.head.children.find((c) => c.nodeName === "SCRIPT"), l = p.head.children.find((c) => c.nodeName === "LINK");
  assert.equal(s.integrity, p.G.CDN.katex.sri);
  assert.equal(l.href, p.G.CDN.katexCss.src);
  assert.equal(l.integrity, p.G.CDN.katexCss.sri);
  assert.equal(l.crossOrigin, "anonymous");
});

test("maths: math: false / mathDollar: false", () => {
  const off = page({ mermaid: false, math: false }, { katex: true });
  off.G.scan();
  assert.equal(off.calls.katex.length, 0);
  assert.equal(off.para.children[0].data, "so $y_1$ and $5 or $10.");
  const nd = page({ mermaid: false, mathDollar: false }, { katex: true });
  nd.G.scan();
  assert.equal(nd.para.children[0].data, "so $y_1$ and $5 or $10.", "reply text left alone");
  assert.equal(nd.calls.katex.length, 2, "explicit placeholders still render");
});

// 2026-12-14: shared with rev1k.test.js (add-on download-site fallback)
export { page, tick };
