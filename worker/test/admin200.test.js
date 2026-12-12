// TODO-6 #200: agent looks (name, initials, colour, description) managed from the admin page (🎨 tab).
// Only SPARK / CONDUCTOR / FYP had them because only they had an agents.<id> entry in config/people.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { _resetConfigCache } from "../src/config.js";
import { applyAdminChange, adminView } from "../src/adminpage.js";
import "../../web/admin.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";

test("#200 pure: setAgent sets / removes look keys, keeps the rest, validates", () => {
  const raw = { agents: { spark: { name: "SPARK", color: "#7c3aed", secretName: "DL_SPARK", num: 2 } } };
  let r = applyAdminChange(raw, { op: "setAgent", id: "spark", look: { color: "#C2410C", initials: " SP " } });
  assert.deepEqual(r.raw.agents.spark, { name: "SPARK", color: "#c2410c", secretName: "DL_SPARK", num: 2, initials: "SP" });
  assert.equal(raw.agents.spark.color, "#7c3aed", "input not modified");
  r = applyAdminChange(raw, { op: "setAgent", id: "spark", look: { color: "", name: null } });
  assert.deepEqual(r.raw.agents.spark, { secretName: "DL_SPARK", num: 2 }, "empty / null remove; secretName + num kept");
  r = applyAdminChange(raw, { op: "setAgent", id: "baab01", look: { name: "Builder", color: "#15803d" } });
  assert.deepEqual(r.raw.agents.baab01, { name: "Builder", color: "#15803d" }, "new entry for an agent without one");
  r = applyAdminChange(raw, { op: "setAgent", id: "baab01", look: { color: "" } });
  assert.equal(r.raw.agents.baab01, undefined, "removing on a missing entry adds nothing");
  r = applyAdminChange({ agents: { x1: { color: "#111111" } } }, { op: "setAgent", id: "x1", look: { color: "" } });
  assert.equal(r.raw.agents.x1, undefined, "an entry left empty is removed");
  for (const look of [{ color: "red" }, { color: "#12345" }, { initials: "ABCD" }, { name: "n".repeat(61) }, { description: "d".repeat(201) }, { secretName: "X" }, { name: 5 }]) {
    assert.equal(applyAdminChange(raw, { op: "setAgent", id: "spark", look }).error, "bad_look", JSON.stringify(look));
  }
  assert.equal(applyAdminChange(raw, { op: "setAgent", id: "spark", look: { secret: "s" } }).key, "secret", "a secret can never be written here");
  assert.equal(applyAdminChange(raw, { op: "setAgent", id: "Bad Id", look: { name: "x" } }).error, "bad_id");
  assert.equal(applyAdminChange(raw, { op: "setAgent", id: "spark" }).error, "bad_look");
});

test("#200 pure: adminView shows the effective look and what the file itself sets", () => {
  const v = adminView({ agents: { spark: { color: "#7c3aed", secretName: "DL" } } }, { ACCESS_CODE: "o" },
    [{ id: "spark", name: "SPARK", initials: "SP", color: "#7c3aed", description: "d" }, { id: "baab01", name: "baAB01", initials: "" }]);
  assert.deepEqual(v.idle.agents[0], { id: "spark", name: "SPARK", initials: "SP", color: "#7c3aed", description: "d", look: { color: "#7c3aed" }, hours: undefined });
  assert.deepEqual(v.idle.agents[1].look, {});
  assert.equal(v.idle.agents[1].color, "");
});

// ---------- through main.js: write + the chat sees it ----------
let file, puts;
function setup(raw) {
  _resetRateLimiter();
  _resetConfigCache();
  puts = [];
  file = { text: JSON.stringify(raw || {}), sha: "s1" };
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/contents/config/people.json")) {
      if (init && init.method === "PUT") {
        const b = JSON.parse(init.body);
        puts.push(b);
        if (b.sha !== file.sha) return new Response("{}", { status: 409 });
        file = { text: Buffer.from(b.content, "base64").toString("utf8"), sha: "s" + (puts.length + 1) };
        return new Response(JSON.stringify({ commit: { sha: "c" + puts.length } }), { status: 200 });
      }
      const accept = (init && init.headers && (init.headers.Accept || init.headers.accept)) || "";
      if (/raw/.test(accept)) return new Response(file.text, { status: 200 });
      return new Response(JSON.stringify({ sha: file.sha, content: Buffer.from(file.text).toString("base64") }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };
}
const env = {
  ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "s", ACCESS_CODE: "owner-code", OWNER_NAME: "Deepesh",
  AGENTS: JSON.stringify({ baab01: { secret: "s2" } }),
  RATE_LIMIT_PER_MIN: "100", API_RATE_LIMIT_PER_MIN: "100", CONFIG_REPO: "o/cfg", CONFIG_BRANCH: "main",
  AGENT_SYSTEM_PAT: "t", PEOPLE_WRITE_TOKEN: "w", ADMIN_UNTIL: String(Date.now() + 15 * 60000),
};
const post = async (path, code, body) => {
  const r = await worker.fetch(new Request("https://w.example" + path, {
    method: path === "/agents" ? "GET" : "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "6.6.6.6", "Content-Type": "application/json" },
    ...(path === "/agents" ? {} : { body: JSON.stringify(body || {}) }),
  }), env, { waitUntil() {} });
  return { status: r.status, j: await r.json() };
};

test("#200 POST /admin setAgent: one commit, unknown agents refused, the registry picks it up", async () => {
  setup({ people: {} });
  let r = await post("/admin", "owner-code", { op: "setAgent", id: "baab01", look: { name: "Builder", color: "#15803D", initials: "BU" } });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(puts.length, 1);
  assert.match(puts[0].message, /^admin: agent baab01 look \(name, color, initials\) \(admin page, by deepesh\)$/);
  assert.deepEqual(JSON.parse(file.text).agents.baab01, { name: "Builder", color: "#15803d", initials: "BU" });
  r = await post("/admin", "owner-code", { op: "setAgent", id: "nosuch", look: { name: "X" } });
  assert.equal(r.status, 400);
  assert.equal(r.j.error, "unknown_agent");
  r = await post("/admin", "owner-code", { op: "setAgent", id: "baab01", look: { color: "blue" } });
  assert.equal(r.status, 400);
  assert.deepEqual([r.j.error, r.j.key], ["bad_look", "color"]);
  assert.equal(puts.length, 1, "refusals write nothing");
  _resetConfigCache();
  r = await post("/admin", "owner-code", { op: "get" });
  const b = r.j.idle.agents.find((a) => a.id === "baab01");
  assert.deepEqual([b.name, b.initials, b.color], ["Builder", "BU", "#15803d"], "config overlays the AGENTS secret");
});

test("#200 page helpers: initials, colour picks, only changed keys", () => {
  const A = globalThis.AgentAdmin;
  assert.equal(A.tab("#agents"), "agents", "the 🎨 tab is a real tab");
  assert.equal(A.initialsFor("baAB01"), "AB1");
  assert.equal(A.initialsFor("gaAB03"), "AB3");
  assert.equal(A.initialsFor("Code Coach"), "CC");
  assert.equal(A.initialsFor("", "fyp"), "FY");
  assert.equal(A.initialsFor("SPARK"), "SP");
  assert.deepEqual(A.pickColors(["#7C3AED"], 2), ["#c2410c", "#15803d"], "used colours (any case) skipped, palette order");
  assert.equal(new Set(A.pickColors([], 16)).size, 16, "16 different colours");
  assert.equal(A.pickColors(A.PALETTE, 2).length, 2, "more agents than colours still get one");
  for (const c of A.PALETTE) assert.match(c, /^#[0-9a-f]{6}$/);
  assert.deepEqual(A.lookChanges({ name: "SPARK", color: "#7c3aed" }, { name: "SPARK", initials: "", color: "#7C3AED", description: " " }), {});
  assert.deepEqual(A.lookChanges({ name: "SPARK", color: "#7c3aed" }, { name: "Spark", initials: "SP", color: "", description: "" }),
    { name: "Spark", initials: "SP", color: "" });
});
