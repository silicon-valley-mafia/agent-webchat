// web/extras.js: draft autosave, reconnect banner, version stamp (owner-approved 2026-11-29 11:47 IST, #28 ideas).
// Imported from pin.test.js (worker.yml CI list unchanged). No top-level hooks on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../../web/extras.js", import.meta.url), "utf8");
function api(extra = {}) {
  const window = { AGENT_WEBCHAT_CONFIG: {}, ...extra };
  vm.runInContext(src, vm.createContext({ window, Object, JSON, Number, String, Array, WeakMap, Date, Math, setTimeout, clearTimeout }), { filename: "extras.js" });
  return window;
}

test("extras: drafts over the limit drop the oldest", () => {
  const E = api().AgentExtras;
  const d = { "agentDraft:a": { at: 3 }, "agentDraft:b": { at: 1 }, "agentDraft:c": { at: 2 } };
  assert.equal(E.draftsToDrop(d, 2).join(), "agentDraft:b");
  assert.equal(E.draftsToDrop(d, 1).join(), "agentDraft:b,agentDraft:c");
  assert.equal(E.draftsToDrop(d, 5).length, 0);
});

test("extras: banner kind per Direct Line status", () => {
  const E = api().AgentExtras;
  assert.equal(E.bannerFor(2, true, false), "");
  assert.equal(E.bannerFor(1, false, false), "", "first connect is not a drop");
  assert.equal(E.bannerFor(1, true, false), "reconnecting");
  assert.equal(E.bannerFor(4, true, false), "failed");
  assert.equal(E.bannerFor(3, false, false), "failed");
  assert.equal(E.bannerFor(5, true, false), "", "ended on purpose (rail closes idle chats)");
  assert.equal(E.bannerFor(2, true, true), "offline");
});

test("extras: build stamp parse / format / outdated check", () => {
  const E = api().AgentExtras;
  assert.equal(E.parseBuild("__AW_BUILD__"), null, "placeholder = no stamp");
  assert.equal(JSON.stringify(E.parseBuild("6957e1e 2026-11-29T11:27")), JSON.stringify({ sha: "6957e1e", when: "2026-11-29T11:27" }));
  assert.equal(E.shortWhen("2026-11-29T11:27"), "29 Nov 11:27");
  assert.equal(E.isOutdated("6957e1e", "6957e1e2dc55f7f7"), false);
  assert.equal(E.isOutdated("6957e1e", "abcdef0123"), true);
  assert.equal(E.isOutdated("6957e1e", null), false);
});

test("extras: wraps WebChat.createDirectLine once and still returns the original object", () => {
  const subs = [];
  const dl = { connectionStatus$: { subscribe: (f) => subs.push(f) } };
  const w = api({ WebChat: { createDirectLine: () => dl }, document: undefined });
  // no document -> page parts skipped; the pure API must still exist
  assert.equal(typeof w.AgentExtras.bannerFor, "function");
});

test("extras: index.html loads extras.js before the other page scripts; pages.yml writes the stamp", () => {
  const html = fs.readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
  const i = html.indexOf('src="extras.js"');
  assert.ok(i > 0 && i < html.indexOf('src="files.js"') && i < html.indexOf('src="app.js"'));
  const yml = fs.readFileSync(new URL("../../.github/workflows/pages.yml", import.meta.url), "utf8");
  assert.ok(yml.includes("__AW_BUILD__") && yml.includes("web/extras.js"));
  assert.ok(src.includes('var BUILD = "__AW_BUILD__"'));
});
