// TODO-6 #202 (2026-12-13, owner: "improve the admin page"): Status tab "Needs attention" + keys 1-6 for the tabs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { adminView } from "../src/adminpage.js";
import "../../web/admin.js";

const A = globalThis.AgentAdmin;
const NOW = Date.parse("2026-12-13T04:00:00Z"); // 09:30 IST, IST day 2026-12-13

test("#202 adminView: people carry expires + agents count", () => {
  const v = adminView({ people: { ravi: { name: "Ravi", expires: "2026-12-20", agents: ["a", "b"] }, sam: { name: "Sam", agents: [] }, kim: { name: "Kim" } } },
    { ACCESS_CODE: "o" }, [{ id: "a", name: "A" }]);
  const by = Object.fromEntries(v.idle.people.map((p) => [p.slug, p]));
  assert.equal(by.ravi.expires, "2026-12-20");
  assert.equal(by.ravi.agents, 2);
  assert.equal(by.sam.agents, 0);
  assert.equal(by.kim.agents, null, "no agents list = not limited");
  assert.equal(by.kim.expires, null);
});

test("#202 attention: expiry, no agents, colours, logs size, quota, page window; worst first", () => {
  assert.equal(A.istDay(Date.parse("2026-12-13T19:00:00Z")), "2026-12-14", "IST day turns at 18:30 UTC");
  const d = { idle: {
    people: [{ name: "Old", expires: "2026-12-12" }, { name: "Soon", expires: "2026-12-16" }, { name: "Today", expires: "2026-12-13" },
      { name: "Later", expires: "2027-01-30" }, { name: "None", agents: 0 }, { name: "Free", agents: null }],
    agents: [{ name: "Spark", color: "#111111" }, { name: "Coach", look: { color: "#222222" } }, { name: "Bare" }] } };
  const h = { ok: true, repos: { logsSize: { mb: 850, level: "warn" } }, quota: { logs: { remaining: 300, limit: 8000 }, ops: { remaining: 7000, limit: 8000 } } };
  const until = new Date(NOW + 10 * 60000).toISOString();
  const items = A.attention(d, h, until, NOW);
  const texts = items.map((x) => x.level + " " + x.tab + " " + x.text);
  assert.equal(items[0].level, "bad");
  assert.ok(texts.some((t) => /^bad people Old's code stopped working after 2026-12-12/.test(t)));
  assert.ok(texts.some((t) => /^warn people Soon's code stops working after 2026-12-16 \(in 3 days\)/.test(t)));
  assert.ok(texts.some((t) => /Today's code stops working after 2026-12-13 \(today\)/.test(t)));
  assert.ok(!texts.some((t) => /Later|Free/.test(t)));
  assert.ok(texts.some((t) => /^warn people None may not use any agent/.test(t)));
  assert.ok(texts.some((t) => /^info agents 1 agent has no colour yet: Bare/.test(t)));
  assert.ok(texts.some((t) => /^warn settings The logs repo is getting big \(850 MB\)/.test(t)));
  assert.ok(texts.some((t) => /GitHub requests \(logs\): only 300 of 8000/.test(t)));
  assert.ok(!texts.some((t) => /\(ops\)/.test(t)));
  assert.ok(texts.some((t) => /turns off in 10 min/.test(t)));
  assert.equal(items[items.length - 1].level, "info");
  // full logs repo + Worker problem are "bad"; nothing at all -> []
  const b = A.attention({}, { ok: false, repos: { logsSize: { mb: 990, level: "full" } } }, null, NOW);
  assert.deepEqual(b.map((x) => x.level), ["bad", "bad"]);
  assert.deepEqual(A.attention({ idle: { people: [], agents: [] } }, { ok: true }, new Date(NOW + 3600e3).toISOString(), NOW), []);
});

test("#202 keyTab: 1-6 switch tabs, never while typing or with a modifier", () => {
  assert.equal(A.keyTab("1", "BODY"), "status");
  assert.equal(A.keyTab("2", "A"), "people");
  assert.equal(A.keyTab("6", "BODY"), "access");
  assert.equal(A.keyTab("7", "BODY"), "");
  assert.equal(A.keyTab("x", "BODY"), "");
  assert.equal(A.keyTab("3", "INPUT"), "");
  assert.equal(A.keyTab("3", "textarea"), "");
  assert.equal(A.keyTab("3", "SELECT"), "");
  assert.equal(A.keyTab("3", "DIV", false, true), "", "contenteditable");
  assert.equal(A.keyTab("3", "BODY", true), "", "Ctrl/Alt/Meta held");
});

test("#202 admin.html has the Needs attention card", () => {
  const html = fs.readFileSync(new URL("../../web/admin.html", import.meta.url), "utf8");
  for (const id of ["attn", "attnlist", "attnnone"]) assert.ok(html.includes('id="' + id + '"'), id);
  assert.ok(html.indexOf('id="attn"') < html.indexOf('<h2>Status</h2>'), "card sits at the top of the Status tab");
});

import "./people203.test.js"; // TODO-6 #203: People search + sort
import "./admin204.test.js"; // TODO-6 #204: unsaved-changes warning
