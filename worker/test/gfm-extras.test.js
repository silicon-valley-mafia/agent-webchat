// #24-queue item 6 (2026-12-04): maths, footnotes and Mermaid in web/gfm.js (renderer for prompts + History, pure helpers).
import "./gfm-extras-dom.test.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function load(cfg = {}) {
  const window = { AGENT_WEBCHAT_CONFIG: cfg };
  vm.runInContext(fs.readFileSync(new URL("../../web/gfm.js", import.meta.url), "utf8"),
    vm.createContext({ window, String, Array, RegExp, parseInt, Promise, setTimeout: () => 0 }), { filename: "gfm.js" });
  return window.AgentGfm;
}
const G = load();
const r = (md) => G.render(md);
const span = (tex) => '<span class="aw-math" data-tex="' + tex + '">$' + tex + "$</span>";

test("inline maths: \\(..\\), $$..$$ and $..$ become KaTeX placeholders (TeX kept as text)", () => {
  assert.equal(r("area \\(\\pi r^2\\) here"), "<p>area " + span("\\pi r^2") + " here</p>");
  assert.equal(r("inline $$a+b$$ too"), "<p>inline " + span("a+b") + " too</p>");
  assert.equal(r("so $x_1 + y_1$ ok"), "<p>so " + span("x_1 + y_1") + " ok</p>", "underscores inside maths are not emphasis");
  assert.equal(r("$a<b$"), "<p>" + span("a&lt;b").replace("$a&lt;b$", "$a&lt;b$") + "</p>", "TeX is HTML-escaped");
});

test("$ that is money stays text (GitHub's rules)", () => {
  assert.equal(r("costs $5 and $10 today"), "<p>costs $5 and $10 today</p>");
  assert.equal(r("from $5 to $10"), "<p>from $5 to $10</p>");
  assert.equal(r("$ x$ and $x $"), "<p>$ x$ and $x $</p>", "no space just inside the dollars");
  assert.equal(r("$x$5"), "<p>$x$5</p>", "digit right after the closing $");
  assert.equal(r("`$x$` in code"), "<p><code>$x$</code> in code</p>");
  assert.equal(r("escaped \\$x\\$ stays"), "<p>escaped $x$ stays</p>");
});

test("display maths: $$ / \\[ blocks, one line or many; unclosed stays text", () => {
  assert.equal(r("$$\nE = mc^2\n$$"), '<div class="aw-math aw-math-d" data-tex="E = mc^2">$$E = mc^2$$</div>');
  assert.equal(r("\\[\na \\over b\n\\]"), '<div class="aw-math aw-math-d" data-tex="a \\over b">$$a \\over b$$</div>');
  assert.equal(r("$$x^2$$"), '<div class="aw-math aw-math-d" data-tex="x^2">$$x^2$$</div>');
  assert.equal(r("text\n$$\ny\n$$"), '<p>text</p>\n<div class="aw-math aw-math-d" data-tex="y">$$y$$</div>', "starts a block after a paragraph line");
  assert.ok(!r("$$\nnever closed").includes("aw-math-d"));
  assert.equal(r("```\n$$\nx\n$$\n```"), "<pre><code>$$\nx\n$$\n</code></pre>", "nothing inside a code fence is maths");
});

test("math: false and mathDollar: false switch maths off", () => {
  const off = load({ math: false });
  assert.equal(off.render("$x$ and \\(y\\)"), "<p>$x$ and (y)</p>");
  assert.equal(off.render("$$\nx\n$$"), "<p>$$<br>\nx<br>\n$$</p>");
  const noDollar = load({ mathDollar: false });
  assert.equal(noDollar.render("$x$ and \\(y\\)"), "<p>$x$ and " + span("y") + "</p>");
});

test("footnotes: numbered by first use, back links, unknown labels stay text, defs removed", () => {
  const html = r("Claim[^b] and more[^a].\nAgain[^b].\n\n[^a]: First note.\n[^b]: Second note\n    continued.\n\nUnknown[^zz].");
  const id = /id="(aw-fn\d+-)1"/.exec(html)[1];
  assert.ok(html.startsWith('<p>Claim<sup class="aw-fnref"><a href="#' + id + '1" id="' + id + '1-r1" data-footnote-ref>1</a></sup> and more' +
    '<sup class="aw-fnref"><a href="#' + id + '2" id="' + id + '2-r1" data-footnote-ref>2</a></sup>.'), html);
  assert.ok(html.includes('id="' + id + '1-r2"'), "second reference to [^b] has its own anchor");
  assert.ok(html.includes("Unknown[^zz].</p>"), "label without a definition stays as typed");
  assert.ok(!html.includes("[^a]:"), "definition lines are not shown in the text");
  const sec = html.slice(html.indexOf('<section class="footnotes"'));
  assert.ok(sec.indexOf('<li id="' + id + '1">') < sec.indexOf('<li id="' + id + '2">'));
  assert.ok(sec.includes("Second note<br>\ncontinued."), "indented continuation line belongs to the note");
  assert.ok(sec.includes('<a href="#' + id + '1-r2" class="data-footnote-backref"'), "a back link per reference");
  assert.ok(sec.includes("First note."));
});

test("footnotes: each render gets its own ids; fences untouched; switch off", () => {
  const a = r("x[^1]\n\n[^1]: n"), b = r("x[^1]\n\n[^1]: n");
  assert.notEqual(/id="(aw-fn\d+-)/.exec(a)[1], /id="(aw-fn\d+-)/.exec(b)[1]);
  assert.ok(!r("```\n[^1]: in code\n```\n").includes("footnotes"));
  assert.ok(r("```\n[^1]: in code\n```\n").includes("[^1]: in code"));
  assert.ok(!r("plain [^1] text").includes("<sup"), "no definitions: nothing changes");
  const off = load({ footnotes: false });
  assert.ok(!off.render("x[^1]\n\n[^1]: n").includes("<sup"));
  assert.ok(r("x[^1]\n\n[^1]: has $y$ maths").includes('data-tex="y"'), "notes are full Markdown");
  assert.ok(r("x[^1]\n\n[^1]: <b>raw</b>").includes("&lt;b&gt;raw&lt;/b&gt;"), "notes are escaped like the rest");
});

test("dollarMath splits reply text at $..$; CDN libraries are pinned with SRI", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(G.dollarMath("so $x^2$ and $y$."))), [{ text: "so " }, { tex: "x^2" }, { text: " and " }, { tex: "y" }, { text: "." }]);
  assert.equal(G.dollarMath("costs $5 and $10"), null);
  assert.equal(G.dollarMath("no maths"), null);
  for (const k of ["mermaid", "katex", "katexCss"]) {
    assert.match(G.CDN[k].src, /^https:\/\/cdn\.jsdelivr\.net\/npm\/[a-z]+@\d+\.\d+\.\d+\//, k + " is a pinned version");
    assert.match(G.CDN[k].sri, /^sha(256|384|512)-[A-Za-z0-9+/]{43,}=*$/, k + " has an SRI hash");
  }
});

test("mermaid fences keep their language for the diagram pass", () => {
  assert.equal(r("```mermaid\ngraph TD; A-->B\n```"), '<pre data-lang="mermaid"><code class="language-mermaid">graph TD; A--&gt;B\n</code></pre>');
});

// Bug hunt 2026-12-13: ">" a few thousand deep (or "- - - …") overflowed the stack and nothing rendered.
test("deep nesting: quotes / lists past 50 levels become plain text instead of a stack overflow", () => {
  for (const md of [">".repeat(20000) + " deep", "> ".repeat(10000) + "deep", "- ".repeat(10000) + "deep", "> - ".repeat(5000) + "deep"]) {
    const html = r(md);
    assert.ok(html.includes("deep"), "the text is still shown");
    assert.ok((html.match(/<blockquote>|<li>/g) || []).length <= 51, "at most 50 nested levels + the plain-text rest");
  }
  assert.ok(G.renderPrompt(">".repeat(20000)).length > 0);
  // ordinary nesting is unchanged
  assert.equal(r("> > a"), "<blockquote><blockquote><p>a</p></blockquote></blockquote>");
});
