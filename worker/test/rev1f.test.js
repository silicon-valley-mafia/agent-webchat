// W11 (owner choice b, 2026-12-14): the session object handed out by window.__agentWebchat.cur() carries no access
// code; the admin page and its People tab never reuse the chat page's remembered code and ask once per browser session.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

test("W11 app.js: the session object has no code field; the code is kept in a private WeakMap", () => {
  const a = read("app.js");
  const obj = a.slice(a.indexOf("var s = {\n      directLine:"), a.indexOf("holder.s = s;"));
  assert.ok(obj.length > 100, "session object found");
  assert.doesNotMatch(obj, /\bcode:\s*code\b/, "no code: field");
  assert.match(a, /CODES\.set\(s, code\); \/\/ W11/);
  assert.doesNotMatch(a.replace(/function codeOf\(s\)[^\n]*/, ""), /\bs\.code\b|\bcurrent\.code\b/, "every use reads it through codeOf()");
  assert.match(a, /cur: function \(\) \{ return current; \}/);
});

// Run admin.js / people.js code() in a tiny fake browser and see where the code comes from.
function adminSandbox({ local = "chat-code", session = null } = {}) {
  const store = (init) => { const m = new Map(init ? [["agentAdminCode", init]] : []); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
  const ss = store(session);
  const root = { localStorage: { getItem: (k) => (k === "agentAccessCode" ? local : null) }, sessionStorage: ss, AgentConfig: {}, location: { hash: "" } };
  root.window = root;
  vm.runInNewContext(read("admin.js"), { window: root, self: root, globalThis: root, document: undefined, console });
  return { root, ss };
}

test("W11 admin.js: never takes the chat page's remembered code; a code typed here lasts for this browser session", () => {
  const a = adminSandbox();
  assert.equal(a.root.AgentAdmin.code(), "", "localStorage code ignored -> the sign-in box shows");
  const b = adminSandbox({ session: "typed-before" });
  assert.equal(b.root.AgentAdmin.code(), "typed-before", "same browser session: no new question");
  const src = read("admin.js");
  assert.doesNotMatch(src, /localStorage\.getItem\("agentAccessCode"\)/);
  assert.match(src, /keepCode\(code\(\)\); \/\/ W11/, "kept after the Worker accepted it");
  assert.match(src, /st\.code = ""; keepCode\(""\); \/\/ W11/, "forgotten when the Worker refuses it");
});

test("W11 people.js: falls back to the admin session code, never to the chat code", () => {
  const p = read("people.js");
  const fn = p.slice(p.indexOf("function code() {"), p.indexOf("function call(body)"));
  assert.doesNotMatch(fn, /localStorage/);
  assert.match(fn, /sessionStorage\.getItem\("agentAdminCode"\)/);
});
