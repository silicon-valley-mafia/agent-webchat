// TODO #24 queue item 4 (2026-12-04): the shared CSS brace check (csscheck.js) and every stylesheet in web/.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cssBraces, stripCss, assertBalanced } from "./csscheck.js";

test("balanced CSS passes; nested @media too", () => {
  assert.deepEqual(cssBraces("a { b: c; }\n@media (x) { d { e: f } }"), { ok: true });
  assert.deepEqual(cssBraces(""), { ok: true });
});

test("braces inside strings and comments do not count", () => {
  assert.deepEqual(cssBraces('a::before { content: "}"; }'), { ok: true });
  assert.deepEqual(cssBraces("a::before { content: '{'; }"), { ok: true });
  assert.deepEqual(cssBraces('a::before { content: "\\"}"; }'), { ok: true }, "escaped quote inside the string");
  assert.deepEqual(cssBraces("/* } */ a { } /* { */"), { ok: true });
  assert.deepEqual(cssBraces('a { content: "/*"; } b { }'), { ok: true }, "comment opener inside a string is text");
  assert.deepEqual(cssBraces("a\\{ { }"), { ok: true }, "escaped brace in a selector");
});

test("stray } and unclosed { are found with line and column", () => {
  assert.deepEqual(cssBraces("a { }\n}"), { ok: false, error: "stray }", line: 2, col: 1 });
  assert.deepEqual(cssBraces("a { }\nb {\n  c: d;\n"), { ok: false, error: "unclosed {", line: 2, col: 3 });
  assert.deepEqual(cssBraces("a { b { }"), { ok: false, error: "unclosed {", line: 1, col: 3 }, "the outer one is reported");
  assert.deepEqual(cssBraces("a {\n b {"), { ok: false, error: "unclosed {", line: 1, col: 3 }, "two unclosed: the first one");
  assert.equal(cssBraces('a { content: "x" } }').error, "stray }");
  assert.equal(cssBraces("/* unclosed comment { ").ok, true);
  assert.throws(() => assertBalanced("x {", "skin.css"), /skin\.css: unclosed \{ at line 1, column 3/);
  assert.doesNotThrow(() => assertBalanced("x { }"));
});

test("stripCss keeps length and line breaks (positions stay right)", () => {
  const src = 'a { content: "{\\"}" } /* {\n} */ b { }';
  const out = stripCss(src);
  assert.equal(out.length, src.length);
  assert.equal(out.split("\n").length, src.split("\n").length);
  assert.ok(!/[{}]/.test(out.replace(/a \{|\} *$|b \{ \}|" \}/g, "")));
});

test("every stylesheet in web/ has matching braces", () => {
  const dir = new URL("../../web/", import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".css"));
  assert.ok(files.length >= 3, "found the stylesheets");
  for (const f of files) assertBalanced(fs.readFileSync(new URL(f, dir), "utf8"), "web/" + f);
});
