// TODO-6 #197 (bridge decision 2026-12-13): chat groups in the Chats list, kept by the Worker (/prefs) per access code.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cleanGroup, cleanPrefs, patchInput, mergePrefs, PREFS_GROUPS_MAX, PREFS_GROUP_MAX } from "../src/prefs.js";
import "../../web/prefs.js";
import "../../web/rail.js";

const J = (x) => JSON.parse(JSON.stringify(x));

test("#197 Worker: group names, limits, patch rules, merge", () => {
  assert.equal(cleanGroup("  Work\n stuff "), "Work stuff");
  assert.equal(cleanGroup("x".repeat(99)).length, PREFS_GROUP_MAX);
  const many = {};
  for (let i = 0; i < PREFS_GROUPS_MAX + 3; i++) many["conv-" + i] = "G" + i;
  const c = cleanPrefs({ groups: many });
  assert.equal(new Set(Object.values(c.groups)).size, PREFS_GROUPS_MAX, "at most 50 different groups");
  assert.equal(c.groups["conv-0"], "G0");
  assert.equal(c.groups["conv-52"], undefined, "group 51+ is dropped");
  const c2 = cleanPrefs({ groups: { "conv-1": "A", "bad key!": "B", "conv-2": " " }, collapsed: ["A", "A", " ", 5, "B"] });
  assert.deepEqual(c2.groups, { "conv-1": "A" });
  assert.deepEqual(c2.collapsed, ["A", "B"]);
  assert.deepEqual(patchInput({ patch: { groups: { "conv-1": " Work ", "conv-2": null } } }), { patch: { groups: { "conv-1": "Work", "conv-2": "" } } });
  assert.deepEqual(patchInput({ patch: { groups: ["x"] } }), { error: "bad_value", setting: "groups" });
  assert.deepEqual(patchInput({ patch: { groups: { "conv-1": 4 } } }), { error: "bad_value", setting: "groups" });
  assert.deepEqual(patchInput({ patch: { collapsed: "A" } }), { error: "bad_value", setting: "collapsed" });
  assert.deepEqual(patchInput({ patch: { collapsed: ["A", 3] } }), { error: "bad_value", setting: "collapsed" });
  assert.deepEqual(patchInput({ patch: { collapsed: [" A "] } }), { patch: { collapsed: ["A"] } });
  const m = mergePrefs({ groups: { "conv-1": "A", "conv-2": "B" }, collapsed: ["A"] }, { groups: { "conv-1": "", "conv-3": "C" }, collapsed: ["B", "C"] });
  assert.deepEqual(m.groups, { "conv-2": "B", "conv-3": "C" });
  assert.deepEqual(m.collapsed, ["B", "C"], "collapsed is replaced as a whole");
  assert.deepEqual(mergePrefs({ collapsed: ["A"] }, { titles: {} }).collapsed, ["A"], "a patch without collapsed keeps it");
});

test("#197 web/prefs.js: groups in patches, names sorted, isEmpty", () => {
  const P = globalThis.AgentPrefs;
  const a = P.applyPatch({ titles: {}, groups: { c1: "Work", c2: "Home" }, collapsed: ["Home"] }, { groups: { c1: "", c3: " Lab " }, collapsed: ["Lab"] });
  assert.deepEqual(J(a.groups), { c2: "Home", c3: "Lab" });
  assert.deepEqual(J(a.collapsed), ["Lab"]);
  const ap = P.addPatch({ groups: { c1: "A" }, collapsed: ["A"] }, { groups: { c1: null, c2: "B" } });
  assert.deepEqual(J(ap), { groups: { c1: "", c2: "B" }, collapsed: ["A"] });
  assert.deepEqual(J(P.groupNames({ groups: { a: "beta", b: "Alpha", c: "beta", d: "gamma" } })), ["Alpha", "beta", "gamma"]);
  assert.equal(P.isEmpty({ groups: { c1: "" } }), false, "removing a group is a change to send");
  assert.equal(P.isEmpty({ collapsed: [] }), false, "opening the last closed group is a change too");
  assert.equal(P.isEmpty({ titles: {}, groups: {} }), true);
  assert.equal(P.cleanGroup("x".repeat(60)).length, P.GROUP_MAX);
});

test("#197 rail.js byGroup: plain rows, groups in the given order, empty groups skipped", () => {
  const R = globalThis.AgentRail;
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const g = { a: "Work", c: "Home", d: "Work" };
  const out = R.byGroup(rows, (r) => g[r.id] || "", ["Home", "Empty", "Work"]);
  assert.deepEqual(out.plain.map((r) => r.id), ["b"]);
  assert.deepEqual(out.groups.map((x) => x.name), ["Home", "Work"]);
  assert.deepEqual(out.groups[1].rows.map((r) => r.id), ["a", "d"]);
  const out2 = R.byGroup(rows, (r) => g[r.id] || "", []);
  assert.deepEqual(out2.groups.map((x) => x.name), ["Work", "Home"], "no order given: first seen first");
  const src = fs.readFileSync(new URL("../../web/rail.js", import.meta.url), "utf8");
  assert.ok(src.includes("cfg.chatGroups === false"), "off switch");
  assert.ok(src.includes("P().toggleGroup(n)"), "headers open/close the group (synced)");
  assert.ok(src.includes("groupButton(b, mid, id);") && src.includes("if (oid) groupButton(b, mid, oid);"), "📁 on recent/open and other-device rows");
});

test("#197 bug hunt 2026-12-13: groups named like Object built-ins work (no crash of the Chats list)", () => {
  const R = globalThis.AgentRail, P = globalThis.AgentPrefs;
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
    const out = R.byGroup([{ id: 1 }, { id: 2 }, { id: 3 }], (r) => (r.id === 2 ? "" : name), [name]);
    assert.deepEqual(J(out.groups.map((g) => [g.name, g.rows.length])), [[name, 2]], name);
    assert.equal(out.plain.length, 1, name);
    const noOrder = R.byGroup([{ id: 1 }], () => name, []); // "Other devices" rows are grouped with no order list
    assert.deepEqual(J(noOrder.groups.map((g) => [g.name, g.rows.length])), [[name, 1]], name + " without an order list");
    assert.deepEqual(P.groupNames({ groups: { "conv-1": name, "conv-2": "Work", "conv-3": name } }), name.toLowerCase() < "work" ? [name, "Work"] : ["Work", name], name);
  }
  const rail = fs.readFileSync(new URL("../../web/rail.js", import.meta.url), "utf8");
  assert.match(rail, /var groups = Object\.create\(null\);/, "the paint map keyed by group names has no prototype either");
});
