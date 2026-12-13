// 2026-12-13 (owner): individual colours per agent; repos 1-3 clicks away; more admin features (history + restore,
// download). worker/src/adminpage.js, web/admin.js, web/agents.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { agentRegistry, publicAgent } from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { _resetConfigCache, normalizeConfig } from "../src/config.js";
import { applyAdminChange, adminView, repoChoices, logsWritable, _resetRepoChoices } from "../src/adminpage.js";
import "../../web/admin.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
globalThis.AGENT_WEBCHAT_CONFIG = globalThis.AGENT_WEBCHAT_CONFIG || {};
await import("../../web/agents.js");
const A = globalThis.AgentAgents, P = globalThis.AgentAdmin;

// ---------- colours ----------
test("colours: setAgent takes userColor / bubbleColor / textColor, validated; config + registry + page keep them", () => {
  let r = applyAdminChange({}, { op: "setAgent", id: "spark", look: { userColor: "#FF0000", bubbleColor: "#fef3c7", textColor: "#111111" } });
  assert.deepEqual(r.raw.agents.spark, { userColor: "#ff0000", bubbleColor: "#fef3c7", textColor: "#111111" });
  for (const k of ["userColor", "bubbleColor", "textColor"]) assert.equal(applyAdminChange({}, { op: "setAgent", id: "spark", look: { [k]: "red" } }).error, "bad_look", k);
  r = applyAdminChange(r.raw, { op: "setAgent", id: "spark", look: { userColor: "" } });
  assert.deepEqual(r.raw.agents.spark, { bubbleColor: "#fef3c7", textColor: "#111111" });
  const cfg = normalizeConfig({ agents: { spark: { bubbleColor: "#FEF3C7", textColor: "bad" } } });
  assert.deepEqual([cfg.agents.spark.bubbleColor, cfg.agents.spark.textColor], ["#fef3c7", undefined]);
  const reg = agentRegistry({ AGENTS: JSON.stringify({ spark: { secret: "s", userColor: "#00AA00", bubbleColor: "x" } }) });
  assert.equal(reg[0].userColor, "#00aa00");
  assert.equal(reg[0].bubbleColor, undefined);
  assert.equal(publicAgent(reg[0]).userColor, "#00aa00");
  const v = adminView({}, { ACCESS_CODE: "o" }, [{ id: "spark", name: "S", userColor: "#00aa00" }]);
  assert.equal(v.idle.agents[0].userColor, "#00aa00");
});

test("colours (page): palette, readable text, styleOptions; the accent alone changes nothing new", () => {
  assert.equal(A.palette({ color: "#7c3aed" }), null, "accent alone = old small use only");
  assert.deepEqual(A.palette({ color: "#7C3AED", userColor: "#FFFF00" }), { accent: "#7c3aed", user: "#ffff00" });
  assert.equal(A.readableOn("#ffff00"), "#111827", "dark text on yellow");
  assert.equal(A.readableOn("#1e3a8a"), "#ffffff", "white on navy");
  const o = A.paletteStyle({ user: "#ffff00", bubble: "#1e3a8a", accent: "#c2410c" }, { bubbleFromUserTextColor: "#ffffff" });
  assert.deepEqual([o.bubbleFromUserBackground, o.bubbleFromUserTextColor, o.bubbleBackground, o.bubbleTextColor, o.botAvatarBackgroundColor],
    ["#ffff00", "#111827", "#1e3a8a", "#ffffff", "#c2410c"]);
  assert.equal(A.paletteStyle({ bubble: "#ffffff", text: "#ff0000" }, {}).bubbleTextColor, "#ff0000", "own text colour wins");
  assert.equal(A.paletteStyle({ text: "#ff0000" }, {}).bubbleTextColor, "#ff0000");
  assert.deepEqual(A.paletteStyle(null, { a: 1 }), { a: 1 });
  assert.deepEqual(P.lookChanges({ bubbleColor: "#AABBCC" }, { bubbleColor: "#aabbcc", userColor: "#111111" }), { userColor: "#111111" });
});

// ---------- repos ----------
test("repos: switchLogs moves the old repo to oldLogs (newest first), pools keep their repos, checks", () => {
  let r = applyAdminChange({ repos: { logs: "o/l1", oldLogs: ["o/l0"] } }, { op: "switchLogs", repo: "o/l2" });
  assert.deepEqual(r.raw.repos, { logs: "o/l2", oldLogs: ["o/l1", "o/l0"] });
  r = applyAdminChange({}, { op: "switchLogs", repo: "o/l2", envLogs: "o/env" });
  assert.deepEqual(r.raw.repos, { logs: "o/l2", oldLogs: ["o/env"] }, "the Worker's LOG_REPO counts as the old one");
  r = applyAdminChange({ repos: { logs: "o/l1", oldLogs: ["o/l2"] } }, { op: "switchLogs", repo: "o/l2" });
  assert.deepEqual(r.raw.repos, { logs: "o/l2", oldLogs: ["o/l1"] }, "switching back to an old repo takes it off the read list");
  r = applyAdminChange({ repos: { logs: ["o/p1", "o/p2"] } }, { op: "switchLogs", repo: "o/p3" });
  assert.deepEqual(r.raw.repos, { logs: ["o/p3", "o/p1", "o/p2"] }, "pool: new one first");
  assert.equal(applyAdminChange({ repos: { logs: "o/l1" } }, { op: "switchLogs", repo: "o/l1" }).error, "already_used");
  assert.equal(applyAdminChange({}, { op: "switchLogs", repo: "nope" }).error, "bad_repo");
  assert.equal(applyAdminChange({ repos: { logs: "o/a", oldLogs: ["o/b", "o/c", "o/d", "o/e", "o/f"] } }, { op: "switchLogs", repo: "o/z" }).error, "too_many_old");
  r = applyAdminChange({ repos: { oldLogs: ["o/a", "o/b"] } }, { op: "setOldLogs", oldLogs: ["o/b"] });
  assert.deepEqual(r.raw.repos, { oldLogs: ["o/b"] });
  r = applyAdminChange({ repos: { oldLogs: ["o/a"] } }, { op: "setOldLogs", oldLogs: [] });
  assert.equal(r.raw.repos, undefined);
});

test("repos: choices from both tokens (App = installation list, PAT = user list), cached; writable check", async () => {
  _resetRepoChoices();
  const calls = [];
  const f = async (url, init) => {
    calls.push(String(url));
    const auth = init.headers.Authorization;
    if (String(url).includes("/installation/repositories")) {
      assert.equal(auth, "Bearer ghs_logs");
      return new Response(JSON.stringify({ repositories: [{ full_name: "o/logs2", private: true }, { full_name: "o/logs1", private: true }] }), { status: 200 });
    }
    assert.equal(auth, "Bearer pat_art");
    return new Response(JSON.stringify([{ full_name: "o/art", private: true, permissions: { push: true } }, { full_name: "x/ro", permissions: { push: false } }]), { status: 200 });
  };
  const env = { LOG_REPO_TOKEN: "ghs_logs", ARTIFACT_REPO_TOKEN: "pat_art" };
  const v = await repoChoices(env, f, 1000);
  assert.deepEqual(v.repos, [
    { repo: "o/art", private: true, logs: false, artifacts: true },
    { repo: "o/logs1", private: true, logs: true, artifacts: false },
    { repo: "o/logs2", private: true, logs: true, artifacts: false },
    { repo: "x/ro", private: false, logs: false, artifacts: false }]);
  await repoChoices(env, f, 2000);
  assert.equal(calls.length, 2, "cached");
  assert.deepEqual(P.choicesFor(v.repos, "logs", ["o/logs1"]), ["o/logs2"]);
  assert.deepEqual(P.moveFirst(["a/1", "a/2", "a/3"], "a/3"), ["a/3", "a/1", "a/2"]);
  assert.deepEqual(P.moveFirst(["a/1"], "a/9"), ["a/1"]);
  assert.equal(P.backupName(Date.parse("2026-12-13T05:00:00Z")), "people-2026-12-13.json");
  const w = (status, body) => async () => new Response(JSON.stringify(body || {}), { status });
  assert.equal(await logsWritable({ LOG_REPO_TOKEN: "t" }, "o/r", w(200, { permissions: { push: true } })), "");
  assert.equal(await logsWritable({ LOG_REPO_TOKEN: "t" }, "o/r", w(200, { permissions: { push: false } })), "repo_not_writable");
  assert.equal(await logsWritable({ LOG_REPO_TOKEN: "t" }, "o/r", w(200, { archived: true })), "repo_archived");
  assert.equal(await logsWritable({ LOG_REPO_TOKEN: "t" }, "o/r", w(404)), "repo_not_reachable");
});

// ---------- through main.js ----------
let file, puts, versions;
function setup(raw) {
  _resetRateLimiter();
  _resetConfigCache();
  _resetRepoChoices();
  puts = [];
  file = { text: JSON.stringify(raw || {}), sha: "s1" };
  versions = { ["a".repeat(40)]: JSON.stringify({ people: { old: { name: "Old" } } }) };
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
      const ref = decodeURIComponent((/[?&]ref=([^&]+)/.exec(u) || [])[1] || "");
      if (versions[ref]) return new Response(JSON.stringify({ sha: "old", content: Buffer.from(versions[ref]).toString("base64") }), { status: 200 });
      if (/^[0-9a-f]{40}$/.test(ref)) return new Response("{}", { status: 404 });
      return new Response(JSON.stringify({ sha: file.sha, content: Buffer.from(file.text).toString("base64") }), { status: 200 });
    }
    if (u.includes("/commits?path=")) return new Response(JSON.stringify([
      { sha: "b".repeat(40), commit: { message: "admin: x\n\nbody", committer: { date: "2026-12-13T02:00:00Z" } }, author: { login: "bot" } }]), { status: 200 });
    if (u.endsWith("/repos/o/newlogs")) return new Response(JSON.stringify({ permissions: { push: true } }), { status: 200 });
    if (u.endsWith("/repos/o/readonly")) return new Response(JSON.stringify({ permissions: { push: false } }), { status: 200 });
    if (u.includes("/user/repos")) return new Response(JSON.stringify([{ full_name: "o/newlogs", private: true }]), { status: 200 });
    return new Response("{}", { status: 404 });
  };
}
const env = {
  ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "s", ACCESS_CODE: "owner-code", OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi" } }), ADMIN_PAGE_WHO: "admins",
  RATE_LIMIT_PER_MIN: "100", API_RATE_LIMIT_PER_MIN: "100", CONFIG_REPO: "o/cfg", CONFIG_BRANCH: "main", LOG_REPO: "o/oldlogs",
  LOG_REPO_TOKEN: "pat", AGENT_SYSTEM_PAT: "t", PEOPLE_WRITE_TOKEN: "w", ADMIN_UNTIL: String(Date.now() + 15 * 60000),
};
const post = async (code, body) => {
  const r = await worker.fetch(new Request("https://w.example/admin", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "6.6.6.8", "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  }), env, { waitUntil() {} });
  return { status: r.status, j: await r.json() };
};

test("POST /admin: owner switches logs in one call (old one kept for reading); not writable refused; admins can't", async () => {
  setup({ people: { ravi: { adminPage: true } } });
  let r = await post("owner-code", { op: "repoChoices" });
  assert.deepEqual(r.j.repos.map((x) => x.repo), ["o/newlogs"]);
  r = await post("owner-code", { op: "switchLogs", repo: "o/readonly" });
  assert.deepEqual([r.status, r.j.error], [400, "repo_not_writable"]);
  assert.equal(puts.length, 0);
  r = await post("owner-code", { op: "switchLogs", repo: "o/newlogs" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(JSON.parse(file.text).repos, { logs: "o/newlogs", oldLogs: ["o/oldlogs"] });
  assert.match(puts[0].message, /^admin: new logs go to o\/newlogs \(admin page, by deepesh\)$/);
  r = await post("owner-code", { op: "get" });
  assert.deepEqual([r.j.shared.logs, r.j.shared.oldLogs], [["o/newlogs"], ["o/oldlogs"]]);
  for (const op of [{ op: "repoChoices" }, { op: "switchLogs", repo: "o/newlogs" }, { op: "setOldLogs", oldLogs: [] }, { op: "history" }, { op: "restore", sha: "a".repeat(40) }]) {
    r = await post("ravi-code", op);
    assert.deepEqual([r.status, r.j.error], [403, "owner_only"], op.op);
  }
});

test("POST /admin: history lists changes; restore writes an old version back as a new commit", async () => {
  setup({ people: { now: { name: "Now" } } });
  let r = await post("owner-code", { op: "history" });
  assert.deepEqual(r.j.items, [{ sha: "b".repeat(40), at: "2026-12-13T02:00:00Z", message: "admin: x", by: "bot" }]);
  r = await post("owner-code", { op: "restore", sha: "nope" });
  assert.equal(r.j.error, "bad_sha");
  r = await post("owner-code", { op: "restore", sha: "c".repeat(40) });
  assert.equal(r.status, 404);
  r = await post("owner-code", { op: "restore", sha: "a".repeat(40) });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(JSON.parse(file.text), { people: { old: { name: "Old" } } });
  assert.equal(puts[0].sha, "s1", "written over the current version");
  assert.match(puts[0].message, /restored to aaaaaaaa/);
});
