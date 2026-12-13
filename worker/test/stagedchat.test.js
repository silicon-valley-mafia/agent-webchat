// Agent review 2026-12-13 (data loss): files staged in one chat must not go out with the next message in another
// chat after switching (web/app.js switchStaged / hasStagedFor). Run in node:vm, pattern of draftapp.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SRC = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
function cut(name) {
  const start = SRC.indexOf("  function " + name + "(");
  assert.ok(start > 0, name + " not found in app.js");
  const ends = ["\n  function ", "\n  // ", "\n  var "].map((m) => SRC.indexOf(m, start + 10)).filter((i) => i > 0);
  return SRC.slice(start, Math.min(...ends));
}

function sandbox() {
  const ctx = { codeOf: (s) => (s && s.code) || "", URL: { revokeObjectURL() {} }, paintStaged() {} };
  vm.createContext(ctx);
  vm.runInContext("var current = null, staged = [], stagedBy = {};\n" + ["switchStaged", "hasStagedFor", "takeStaged"].map(cut).join("\n") +
    "\nthis.api = { switchStaged, hasStagedFor, takeStaged, stage: (f) => staged.push({ file: f }), " +
    "show: (from, to) => { switchStaged(from, to); current = to; } };", ctx);
  return ctx.api;
}

test("staged files stay with the chat they were added in", () => {
  const S = sandbox(), A = { conversationId: "A" }, B = { conversationId: "B" };
  S.show(null, A);
  S.stage("a.png");
  S.show(A, B); // switch to chat B
  assert.equal(S.hasStagedFor(B), false, "chat B has no files to send");
  assert.deepEqual(Array.from(S.takeStaged()), []);
  assert.equal(S.hasStagedFor(A), false, "a parked chat never takes files");
  S.stage("b.txt");
  S.show(B, A); // back to A: its file is still there
  assert.equal(S.hasStagedFor(A), true);
  assert.deepEqual(Array.from(S.takeStaged()), ["a.png"]);
  S.show(A, B);
  assert.deepEqual(Array.from(S.takeStaged()), ["b.txt"]);
});

test("re-attaching the same conversation (theme / skin) keeps its staged files", () => {
  const S = sandbox(), A = { conversationId: "A" }, A2 = { conversationId: "A" };
  S.show(null, A);
  S.stage("a.png");
  S.show(A, A2);
  assert.deepEqual(Array.from(S.takeStaged()), ["a.png"]);
});
