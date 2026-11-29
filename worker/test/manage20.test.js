// TODO #20: "⚙ Manage agents" - each person hides / reorders agents and picks a default, saved in the browser only.
// Imported from pin.test.js (worker.yml CI list unchanged). No top-level hooks on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../../web/agents.js", import.meta.url), "utf8");
function api() {
  const window = { AGENT_WEBCHAT_CONFIG: {} };
  vm.runInContext(src, vm.createContext({ window }), { filename: "agents.js" });
  return window.AgentAgents;
}
const A = [{ id: "github", name: "GitHub" }, { id: "spark", name: "SPARK" }, { id: "conductor", name: "CONDUCTOR" }, { id: "fyp", name: "FYP" }];
const ids = (list) => list.map((a) => a.id).join(",");

test("#20 arrange: no prefs = the Worker's order; order puts listed ids first, unknown ids ignored", () => {
  const G = api();
  assert.equal(ids(G.arrange(A, null, null)), "github,spark,conductor,fyp");
  assert.equal(ids(G.arrange(A, { order: ["fyp", "spark"] }, null)), "fyp,spark,github,conductor");
  assert.equal(ids(G.arrange(A, { order: ["zzz", "fyp"] }, null)), "fyp,github,spark,conductor");
  assert.equal(ids(G.arrange(A, { order: "junk", hidden: 5 }, null)), "github,spark,conductor,fyp");
});

test("#20 arrange: hidden left out, the open agent always shown, all hidden = all shown, never adds agents", () => {
  const G = api();
  assert.equal(ids(G.arrange(A, { hidden: ["spark", "github"] }, null)), "conductor,fyp");
  assert.equal(ids(G.arrange(A, { hidden: ["spark", "github"] }, "spark")), "spark,conductor,fyp");
  assert.equal(ids(G.arrange(A, { hidden: ["github", "spark", "conductor", "fyp"] }, null)), "github,spark,conductor,fyp");
  assert.equal(ids(G.arrange(A.slice(0, 2), { order: ["fyp", "conductor"] }, "fyp")), "github,spark");
  assert.equal(ids(G.arrange([], { order: ["fyp"] }, null)), "");
});

test("#20 defaultOf: only an allowed agent counts; move swaps neighbours", () => {
  const G = api();
  const all = ["github", "spark", "fyp"];
  assert.equal(G.defaultOf({ def: "fyp" }, all), "fyp");
  assert.equal(G.defaultOf({ def: "coach" }, all), "");
  assert.equal(G.defaultOf({ def: 3 }, all), "");
  assert.equal(G.defaultOf(null, all), "");
  assert.equal(G.move(["a", "b", "c"], 1, -1).join(), "b,a,c");
  assert.equal(G.move(["a", "b", "c"], 1, 1).join(), "a,c,b");
  assert.equal(G.move(["a", "b", "c"], 0, -1).join(), "a,b,c");
  assert.equal(G.move(["a", "b", "c"], 2, 1).join(), "a,b,c");
});

test("#20 routing unchanged: old conversations still fall back to the Worker's first agent, not the person's order", () => {
  const G = api();
  assert.equal(G.agentFor("/resume", "C-old", {}, "fyp", ["github", "spark", "fyp"]), "github");
  assert.equal(G.agentFor("/token", "", {}, "fyp", ["github", "spark", "fyp"]), "fyp");
});

test("#20 page wiring: picker entry, off switch, own storage key, default applied on load", () => {
  assert.ok(src.includes('mo.value = "__manage"'));
  assert.ok(src.includes('if (sel.value === "__manage")'));
  assert.ok(src.includes("cfg.manageAgents !== false"));
  assert.ok(src.includes('prefs: "agentPrefs"'));
  assert.ok(src.includes("if (mine) ls(K.sel, mine);"));
  assert.ok(src.includes("var list = manage ? arrange(st.agents, getPrefs(), st.current) : st.agents;"));
});
