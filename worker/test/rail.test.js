// Session sidebar (TODO #23) and exact time on hover (TODO #36): pure helpers in web/rail.js and web/timestamps.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import "../../web/rail.js";
import "../../web/timestamps.js";
import "./prefs194.test.js"; // TODO-6 #194 / #196 (Worker /prefs + web/prefs.js)
import "./idle195.test.js"; // TODO-6 #195 (idle expiry)
import "./groups197.test.js"; // TODO-6 #197 (chat groups)
import "./admin198.test.js"; // TODO-6 #198 (admin page)
import "./admin199.test.js"; // TODO-6 #199 (admin page tabs, People moved in)
import "./admin200.test.js"; // TODO-6 #200 (agent looks on the admin page)
import "./admin201.test.js"; // TODO-6 #201 (⚙️ Settings tab: folders, headers, artifacts, raw people.json)
import "./adminrepos.test.js"; // 2026-12-13: per-agent colours, Repos card, history + restore
import "./closechat.test.js"; // owner 2026-12-13: Close chat also on the last chat
import "./adminlink.test.js";
import "./savepause.test.js";
import "./artifactmd.test.js";
import "./idlewake.test.js"; // bug hunt 11: idle expiry after the tab slept // bug hunt 10: upload names in MANIFEST.md // bug hunt 9: /save retry pause // 2026-12-13: "(admin)" in the chat header links to admin.html

const R = globalThis.AgentRail;
const T = globalThis.AgentTime;

test("rail: snippet makes a one-line title", () => {
  assert.equal(R.snippet("  fix the\n\nlogin   bug  "), "fix the login bug");
  const long = R.snippet("please review the verilog module for the uart transmitter and receiver blocks", 30);
  assert.ok(long.length <= 30 && long.endsWith("…"), long);
  assert.equal(R.snippet(""), "");
});

test("rail: evictions close idle chats first, oldest first, only what doesn't fit", () => {
  const p = [
    { conversationId: "a", working: false, lastAt: 100 },
    { conversationId: "b", working: true, lastAt: 50 },
    { conversationId: "c", working: false, lastAt: 300 },
    { conversationId: "d", working: false, lastAt: 200 },
  ];
  assert.deepEqual(R.evictions(p, 4).map((x) => x.conversationId), ["a"], "4 parked + current = 5 > 4");
  assert.deepEqual(R.evictions(p, 3).map((x) => x.conversationId), ["a", "d"]);
  assert.deepEqual(R.evictions(p, 2).map((x) => x.conversationId), ["a", "d", "c"], "working one survives longest");
  assert.deepEqual(R.evictions(p.slice(0, 2), 4), []);
  assert.ok(R.MAX_LIVE >= 1 && R.MAX_LIVE <= 8);
});

test("rail: sections put the current chat first, then newest; recent excludes live ones", () => {
  const live = [{ conversationId: "x", lastAt: 1 }, { conversationId: "cur", lastAt: 0 }, { conversationId: "y", lastAt: 9 }];
  const recent = [{ conversationId: "y" }, { conversationId: "old1" }, null, { conversationId: "old2" }];
  const s = R.sections(live, recent, "cur");
  assert.deepEqual(s.live.map((x) => x.conversationId), ["cur", "y", "x"]);
  assert.deepEqual(s.recent.map((x) => x.conversationId), ["old1", "old2"]);
});

test("rail: ago and trimMeta", () => {
  const now = 10_000_000;
  assert.equal(R.ago(now - 5000, now), "now");
  assert.equal(R.ago(now - 5 * 60000, now), "5m");
  assert.equal(R.ago(now - 3 * 3600000, now), "3h");
  assert.equal(R.ago(now - 2 * 86400000, now), "2d");
  const m = { a: { at: 3 }, b: { at: 1 }, c: { at: 2 } };
  assert.deepEqual(Object.keys(R.trimMeta(m, 2)).sort(), ["a", "c"], "oldest dropped");
});

test("time: norm ignores Markdown and punctuation", () => {
  assert.equal(T.norm("**Hello**, `world`!"), "helloworld");
  assert.equal(T.norm("run plan <id>"), "runplanid");
});

test("time: match finds the newest unused message from the same side", () => {
  const acts = [
    { id: "1", type: "message", text: "ok", timestamp: "2026-11-27T11:00:00Z", from: { role: "user" } },
    { id: "2", type: "message", text: "**Done** - see [PR](https://x)", timestamp: "2026-11-27T11:00:05Z", from: { role: "bot" } },
    { id: "3", type: "message", text: "ok", timestamp: "2026-11-27T11:01:00Z", from: { role: "user" } },
    { id: "4", type: "typing", timestamp: "2026-11-27T11:01:01Z", from: { role: "bot" } },
    { id: "5", type: "message", text: "pending", from: { role: "user" } },
  ];
  assert.equal(T.match(acts, "Done - see PR", false).id, "2");
  assert.equal(T.match(acts, "ok", true).id, "3", "newest first");
  assert.equal(T.match(acts, "ok", true, { 3: true }).id, "1", "used ones skipped");
  assert.equal(T.match(acts, "ok", false), null, "wrong side");
  assert.equal(T.match(acts, "pending", true), null, "no server timestamp yet");
  assert.equal(T.match(acts, "", true), null);
});

test("time: #193 left-over - an edited / Ctrl+Z prompt never borrows the older prompt's time", () => {
  const old = "please explain the setup and hold time checks in detail";
  const acts = [
    { id: "a", type: "message", text: old, timestamp: "2026-12-12T00:00:00Z", from: { role: "user" } },
    { id: "r", type: "message", text: "Sure - setup time is the minimum time before the **clock edge**", timestamp: "2026-12-12T00:00:09Z", from: { role: "bot" } },
    { id: "b", type: "message", text: old + " with an example", from: { role: "user" } }, // pending: no timestamp yet
  ];
  // both share the first 24 letters; the old matcher returned "a" for the NEW bubble
  assert.equal(T.match(acts, old + " with an example", true), null, "pending exact match waits, no wrong time");
  assert.equal(T.match(acts, old, true).id, "a", "the old bubble keeps its own message");
  acts[2].timestamp = "2026-12-12T00:01:00Z"; // the server echo arrived
  assert.equal(T.match(acts, old + " with an example", true).id, "b");
  assert.equal(T.match(acts, old + " with an example", true, { b: true }), null, "never falls back to the shorter prompt");
  // replies keep the 24-letter fallback (rendered Markdown can differ further in)
  assert.equal(T.match(acts, "Sure - setup time is the minimum time before the clock edge [1]", false).id, "r");
});

test("time: format gives date, time with seconds and zone", () => {
  const s = T.format("2026-11-27T11:38:08Z", { timeZone: "Asia/Kolkata", locale: "en-GB" });
  assert.match(s, /27 Nov 2026/);
  assert.match(s, /17:08:08/);
  assert.match(s, /GMT\+5:30|IST/);
  assert.equal(T.format("not a date"), "");
});

// TODO #56 / #57 / #58 tests live in gfm.test.js; imported here so the CI test list stays unchanged.
import "./gfm.test.js";

test("rail #147: other devices are off by default and only on when ticked", () => {
  assert.equal(R.otherOn(null, true), false, "never ticked = off");
  assert.equal(R.otherOn(undefined, undefined), false);
  assert.equal(R.otherOn("0", true), false);
  assert.equal(R.otherOn("1", true), true);
  assert.equal(R.otherOn("1", undefined), true);
  assert.equal(R.otherOn("1", false), false, "config.js otherDevices: false hides it even when ticked");
});

test("rail #147: other devices list is fetched at most once a minute", () => {
  assert.equal(R.otherStale(0, 1000), true, "never fetched");
  assert.equal(R.otherStale(1000, 1000 + 59999), false);
  assert.equal(R.otherStale(1000, 1000 + 60000), true);
  assert.equal(R.otherStale(1000, 1500, 400), true, "custom ttl");
});

test("rail #147: label for a History item", () => {
  assert.equal(R.otherLabel({ date: "2026-12-12", time: "18:40" }), "2026-12-12 18:40");
  assert.equal(R.otherLabel({ date: "2026-12-12" }), "2026-12-12");
  assert.equal(R.otherLabel(null), "");
});
