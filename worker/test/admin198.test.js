// TODO-6 #198: web chat admin page - Worker POST /admin (src/adminpage.js), web/admin.js helpers, admin-page.yml.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { _resetConfigCache } from "../src/config.js";
import { adminWindow, adminWho, adminRole, applyAdminChange, adminView } from "../src/adminpage.js";
import "../../web/admin.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const NOW = Date.now();

test("#198 pure: window, who, role", () => {
  assert.deepEqual(adminWindow({}, NOW), { on: false, until: null });
  assert.equal(adminWindow({ ADMIN_UNTIL: String(NOW + 60000) }, NOW).on, true, "epoch ms from the workflow");
  assert.equal(adminWindow({ ADMIN_UNTIL: String(NOW - 1) }, NOW).on, false, "ran out");
  assert.equal(adminWindow({ ADMIN_UNTIL: new Date(NOW + 60000).toISOString() }, NOW).on, true, "ISO also works");
  assert.equal(adminWindow({ ADMIN_UNTIL: "soon" }, NOW).on, false);
  assert.equal(adminWho({}), "owner");
  assert.equal(adminWho({ ADMIN_PAGE_WHO: "Admins" }), "admins");
  assert.equal(adminWho({ ADMIN_PAGE_WHO: "x" }), "owner");
  const env = { ACCESS_CODE: "own" };
  assert.equal(adminRole(env, "own", null), "owner");
  assert.equal(adminRole(env, "other", { adminPage: true }), "", "owner mode: only the owner");
  assert.equal(adminRole({ ...env, ADMIN_PAGE_WHO: "admins" }, "other", { adminPage: true }), "admin");
  assert.equal(adminRole({ ...env, ADMIN_PAGE_WHO: "admins" }, "other", { adminPage: "yes" }), "", "only true counts");
  assert.equal(adminRole({ ...env, ADMIN_PAGE_WHO: "admins" }, "other", null), "", "normal codes are never admin");
  assert.equal(adminRole({ ...env, ADMIN_PAGE_WHO: "off" }, "own", null), "", "off refuses even the owner");
});

test("#198 pure: applyAdminChange for idle levels and the admin flag", () => {
  const raw = { header: { text: "h" }, people: { ravi: { name: "Ravi", codeHash: "a".repeat(64) } }, agents: { coach: { name: "Coach" } } };
  let r = applyAdminChange(raw, { op: "setIdle", scope: "global", hours: 12 });
  assert.equal(r.raw.idleExpireHours, 12);
  assert.equal(raw.idleExpireHours, undefined, "input not modified");
  r = applyAdminChange(r.raw, { op: "setIdle", scope: "global", hours: null });
  assert.equal("idleExpireHours" in r.raw, false, "null removes it");
  r = applyAdminChange(raw, { op: "setIdle", scope: "agent", id: "coach", hours: 2 });
  assert.deepEqual(r.raw.agents.coach, { name: "Coach", idleExpireHours: 2 });
  r = applyAdminChange(raw, { op: "setIdle", scope: "agent", id: "newagent", hours: null });
  assert.equal(r.raw.agents.newagent, undefined, "removing on a missing entry adds nothing");
  r = applyAdminChange(raw, { op: "setIdle", scope: "person", id: "deepesh", hours: 0 });
  assert.deepEqual(r.raw.people.deepesh, { idleExpireHours: 0 }, "owner (secret person) gets an entry with only this");
  r = applyAdminChange(raw, { op: "setIdle", scope: "person", id: "ravi", hours: "1.5" });
  assert.equal(r.raw.people.ravi.idleExpireHours, 1.5);
  assert.equal(r.raw.people.ravi.codeHash, "a".repeat(64), "other keys kept");
  assert.deepEqual(applyAdminChange(raw, { op: "setIdle", scope: "global", hours: -1 }), { error: "bad_hours" });
  assert.deepEqual(applyAdminChange(raw, { op: "setIdle", scope: "agent", id: "Bad Id", hours: 1 }), { error: "bad_id" });
  assert.deepEqual(applyAdminChange(raw, { op: "setIdle", scope: "x", hours: 1 }), { error: "bad_scope" });
  r = applyAdminChange(raw, { op: "setAdminPage", slug: "ravi", on: true });
  assert.equal(r.raw.people.ravi.adminPage, true);
  r = applyAdminChange(r.raw, { op: "setAdminPage", slug: "ravi", on: false });
  assert.equal("adminPage" in r.raw.people.ravi, false);
  assert.deepEqual(applyAdminChange(raw, { op: "setAdminPage", slug: "nobody", on: true }), { error: "not_found" });
  assert.deepEqual(applyAdminChange(raw, { op: "nope" }), { error: "bad_op" });
});

test("#198 pure: adminView lists levels, people (owner marked), admin flags", () => {
  const env = { ACCESS_CODE: "own", OWNER_NAME: "Deepesh", IDLE_EXPIRE_HOURS: "24" };
  const raw = { idleExpireHours: 6, agents: { coach: { idleExpireHours: 2 } }, people: { ravi: { name: "Ravi", codeHash: "b".repeat(64), adminPage: true, idleExpireHours: 0 } } };
  const v = adminView(raw, env, [{ id: "github", name: "GitHub Agent" }, { id: "coach", name: "Coach" }]);
  assert.equal(v.idle.global, 6);
  assert.equal(v.idle.envDefault, 24);
  assert.deepEqual(v.idle.agents.map((a) => [a.id, a.name, a.hours]), [["github", "GitHub Agent", undefined], ["coach", "Coach", 2]]); // #200 added look fields
  const ravi = v.idle.people.find((p) => p.slug === "ravi"), dee = v.idle.people.find((p) => p.slug === "deepesh");
  assert.equal(ravi.adminPage, true);
  assert.equal(ravi.hours, 0);
  assert.equal(dee.owner, true);
  assert.equal(dee.secret, true);
  assert.equal(v.who, "owner");
});

// ---------- POST /admin through main.js ----------
let puts, file, conflictOnce = false;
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
        if (conflictOnce) { conflictOnce = false; file = { text: JSON.stringify({ people: { asha: { name: "Asha", codeHash: "c".repeat(64) } }, agents: { coach: { idleExpireHours: 1 } } }), sha: "other" }; return new Response("{}", { status: 409 }); }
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
const base = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "s",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi", admin: true } }),
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
  CONFIG_REPO: "o/cfg",
  CONFIG_BRANCH: "main",
  AGENT_SYSTEM_PAT: "t",
  PEOPLE_WRITE_TOKEN: "w",
  ADMIN_UNTIL: String(NOW + 15 * 60000),
};
const call = async (code, body, env = base) => {
  const r = await worker.fetch(new Request("https://w.example/admin", {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "5.5.5.5", "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  }), env, { waitUntil() {} });
  return { status: r.status, j: await r.json() };
};

test("#198 POST /admin: off unless ADMIN_UNTIL is in the future; owner only by default", async () => {
  setup({});
  let r = await call("owner-code", { op: "status" }, { ...base, ADMIN_UNTIL: "" });
  assert.equal(r.status, 403);
  assert.equal(r.j.error, "admin_page_off");
  r = await call("owner-code", { op: "status" }, { ...base, ADMIN_UNTIL: String(NOW - 1000) });
  assert.equal(r.j.error, "admin_page_off", "ran out");
  r = await call("owner-code", { op: "status" });
  assert.equal(r.status, 200);
  assert.equal(r.j.you.role, "owner");
  r = await call("ravi-code", { op: "status" });
  assert.equal(r.status, 403);
  assert.equal(r.j.error, "not_admin", "even a secret admin code needs ADMIN_PAGE_WHO = admins + adminPage");
  r = await call("wrong", { op: "status" });
  assert.equal(r.status, 401);
});

test("#198 POST /admin: get, setIdle writes people.json (one commit), setAdminPage owner only", async () => {
  setup({ people: { asha: { name: "Asha", codeHash: "c".repeat(64) } } });
  let r = await call("owner-code", { op: "get" });
  assert.equal(r.status, 200);
  assert.equal(r.j.idle.envDefault, 24);
  assert.ok(r.j.idle.people.some((p) => p.slug === "deepesh" && p.owner));
  r = await call("owner-code", { op: "setIdle", scope: "global", hours: 12 });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(puts.length, 1);
  assert.match(puts[0].message, /admin: idle expiry global = 12 h \(admin page, by deepesh\)/);
  assert.equal(JSON.parse(file.text).idleExpireHours, 12);
  r = await call("owner-code", { op: "setIdle", scope: "global", hours: "abc" });
  assert.equal(r.status, 400);
  assert.equal(r.j.error, "bad_hours");
  r = await call("owner-code", { op: "setAdminPage", slug: "asha", on: true });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(file.text).people.asha.adminPage, true);
  // now Asha may use the page once the owner allows admins (her code lives in the config as a hash - here: secret admin Ravi)
  setup({ people: { ravi: { adminPage: true } } });
  const adm = { ...base, ADMIN_PAGE_WHO: "admins" };
  r = await call("ravi-code", { op: "status" }, adm);
  assert.equal(r.status, 200);
  assert.equal(r.j.you.role, "admin");
  r = await call("ravi-code", { op: "setAdminPage", slug: "ravi", on: false }, adm);
  assert.equal(r.status, 403);
  assert.equal(r.j.error, "owner_only");
  r = await call("ravi-code", { op: "setIdle", scope: "agent", id: "github", hours: 3 }, adm);
  assert.equal(r.status, 200, "admins may change the idle levels");
  // bug hunt 2026-12-13: a delegated admin may not touch the owner's own entry (any case of the slug)
  const before = puts.length;
  for (const id of ["deepesh", "DEEPESH"]) {
    r = await call("ravi-code", { op: "setIdle", scope: "person", id, hours: 0.01 }, adm);
    assert.equal(r.status, 403, id);
    assert.equal(r.j.error, "owner_only");
  }
  assert.equal(puts.length, before, "nothing written");
  r = await call("ravi-code", { op: "setIdle", scope: "person", id: "ravi", hours: 5 }, adm);
  assert.equal(r.status, 200, "own / other people's entries stay allowed");
  r = await call("owner-code", { op: "setIdle", scope: "person", id: "deepesh", hours: 48 }, adm);
  assert.equal(r.status, 200, "the owner may set the owner's own entry");
});

test("#198 /health reports the page window; CORS preflight; web/admin.js helpers; workflow", async () => {
  setup({});
  const h = await worker.fetch(new Request("https://w.example/health"), base, { waitUntil() {} });
  const hj = await h.json();
  assert.equal(hj.adminPage.on, true);
  assert.equal(hj.adminPage.who, "owner");
  const pre = await worker.fetch(new Request("https://w.example/admin", { method: "OPTIONS", headers: { Origin: ORIGIN } }), base, { waitUntil() {} });
  assert.equal(pre.status, 204);
  const A = globalThis.AgentAdmin;
  assert.equal(A.left(new Date(1000 + 125000).toISOString(), 1000), "2:05 left");
  assert.equal(A.left(new Date(1000).toISOString(), 5000), "ended");
  assert.equal(A.parseHours(""), null);
  assert.equal(A.parseHours("2.5"), 2.5);
  assert.equal(A.parseHours("-1"), undefined);
  assert.deepEqual(A.applies({ hours: 5 }, { global: 6, envDefault: 24 }, true), { hours: 5, from: "own setting" });
  assert.deepEqual(A.applies({}, { global: 6, envDefault: 24 }, true), { hours: 0, from: "owner (never)" });
  assert.deepEqual(A.applies({}, { global: 6, envDefault: 24 }, false), { hours: 6, from: "everyone" });
  assert.deepEqual(A.applies({}, { envDefault: 24 }, false), { hours: 24, from: "Worker default" });
  assert.equal(A.hoursText(0), "never");
  const wf = fs.readFileSync(new URL("../../.github/workflows/admin-page.yml", import.meta.url), "utf8");
  assert.ok(wf.includes("deploy --var ADMIN_UNTIL:${{ steps.d.outputs.until }}"), "on = deploy with the var");
  assert.ok(wf.includes('default: "15"'), "15 minutes by default");
  assert.ok(wf.includes("environment: agent-webchat-cloudflare-worker"));
  const toml = fs.readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.ok(!/^ADMIN_UNTIL\s*=/m.test(toml), "never in wrangler.toml: a normal deploy must turn the page off");
});

test("#198 POST /admin: a parallel change of people.json is re-read and kept", async () => {
  setup({ people: { asha: { name: "Asha", codeHash: "c".repeat(64) } } });
  conflictOnce = true;
  const r = await call("owner-code", { op: "setIdle", scope: "global", hours: 8 });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(puts.length, 2, "tried again after the 409");
  const f = JSON.parse(file.text);
  assert.equal(f.idleExpireHours, 8);
  assert.equal(f.agents.coach.idleExpireHours, 1, "the other change is kept");
});

test("bug hunt 2026-12-13: retryPause waits 0 / step*i (capped), RETRY_WAIT_MS 0 = never", async () => {
  const { retryPause } = await import("../src/peopleadmin.js");
  let t0 = Date.now();
  await retryPause(0, {});
  assert.ok(Date.now() - t0 < 50, "first try: no wait");
  t0 = Date.now();
  await retryPause(2, { RETRY_WAIT_MS: "30" });
  const d = Date.now() - t0;
  assert.ok(d >= 55 && d < 400, "retry 2 waits ~60 ms, got " + d);
  t0 = Date.now();
  await retryPause(3, { RETRY_WAIT_MS: "0" });
  assert.ok(Date.now() - t0 < 50, "0 = no wait");
});

import "./admin202.test.js"; // TODO-6 #202: Needs attention + keys 1-6
