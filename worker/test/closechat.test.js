// Owner 2026-12-13 08:40 IST: "I can't close my last chat" - Close chat works on the last open chat too
// (web/app.js closeCurrent / showNoChat, web/rail.js closeCurrent / nextAfterClose).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => fs.readFileSync(new URL("../../web/" + p, import.meta.url), "utf8");
globalThis.AGENT_WEBCHAT_CONFIG = globalThis.AGENT_WEBCHAT_CONFIG || {};
await import("../../web/rail.js");
const R = globalThis.AgentRail;

test("close: the newest other open chat is shown next; none = empty screen", () => {
  assert.equal(R.nextAfterClose([]), null);
  assert.equal(R.nextAfterClose(null), null);
  const a = { id: "a", lastAt: 5 }, b = { id: "b", lastAt: 9 }, c = { id: "c" };
  assert.equal(R.nextAfterClose([a, b, c]), b);
});

test("close: header button, empty screen that survives a reload, rail ✕ on the current chat", () => {
  const html = read("index.html"), app = read("app.js"), rail = read("rail.js");
  assert.match(html, /<button id="closechat" type="button" hidden/);
  assert.match(app, /el\.closeChat\.addEventListener\("click", closeCurrent\)/);
  // the closed state is remembered and checked BEFORE the auto-resume / new chat on page open
  const start = app.indexOf("if (code0 && configured && wasClosed())");
  assert.ok(start > 0 && start < app.indexOf("var last = lastSession();", start), "closed check comes first");
  assert.match(app.slice(start, start + 300), /showNoChat\(\)/);
  // opening or switching to any chat clears it again
  assert.equal((app.match(/markClosed\(false\)/g) || []).length, 2);
  // closing: rail first (another open chat), else stop it and show the empty screen
  const cc = app.slice(app.indexOf("function closeCurrent()"), app.indexOf("function closeCurrent()") + 600);
  assert.match(cc, /R\.closeCurrent\(s\)\) return;/);
  assert.match(cc, /current = null;\s*stopSession\(s, true\)/);
  assert.match(cc, /markClosed\(true\)/);
  assert.match(app, /close: closeCurrent/);
  assert.match(rail, /if \(o\.live && \(!o\.current \|\| cfg\.closeChat !== false\)\)/);
  assert.match(rail, /if \(o\.current\) \{ if \(a && a\.close\) a\.close\(\); \}/);
});
