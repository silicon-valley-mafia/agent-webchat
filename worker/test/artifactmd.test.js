// Bug hunt 10 (2026-12-13): upload names - a long name cut to 120 characters could start with "." again, and "|" or a
// line break in a file name / type broke the MANIFEST.md table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { safeFileName, manifestText, mdCell } from "../src/artifacts.js";

test("artifacts: a cut long name never starts with a dot or space", () => {
  const long = "x".repeat(20) + "." + "y".repeat(115) + ".pdf"; // the cut lands right on the dot
  const s = safeFileName(long);
  assert.equal(/^[.\s]/.test(s), false, s.slice(0, 10));
  assert.ok(s.endsWith(".pdf"));
  assert.ok(s.length <= 120);
  assert.equal(safeFileName(" ".repeat(130) + ".pdf"), "pdf");
});

test("artifacts: MANIFEST cells survive | and line breaks", () => {
  assert.equal(mdCell("a|b\r\nc"), "a\\|b c");
  const t = manifestText({ name: "Ra|vi", slug: "ravi" }, "C", "U", "f",
    { name: "a|b\nc.txt", type: "x|y", size: 1, parts: [{ name: "a", bytes: 1, ok: true }] });
  const lines = t.split("\n");
  assert.equal(lines[0], "# a\\|b c.txt", "heading stays one line");
  const row = lines.find((l) => l.startsWith("| Original name"));
  assert.equal(row, "| Original name | `a\\|b c.txt` |");
  assert.ok(lines.includes("| Type | x\\|y |"));
  assert.ok(lines.includes("| Uploaded by | Ra\\|vi |"));
  // every table row has exactly the cells of its table (no stray | splitting a cell)
  for (const l of lines.filter((x) => x.startsWith("| ") && !x.startsWith("| #") && !/^\| \d/.test(x))) {
    assert.equal(l.replace(/\\\|/g, "").split("|").length, 4, l);
  }
});
