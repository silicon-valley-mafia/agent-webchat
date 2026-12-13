// Agent review W6 (Deepesh 2026-12-14: yes, "number to be configurable"): every wrong access code counts; after
// wrongCodePerMin wrong codes in a minute from one client, every code check from there is refused (429 wrong_codes);
// IPv6 clients grouped per prefix (default /64). Settings: admin page (people.json) > Worker vars > 10 and /64.
// Imported from pin.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../src/main.js";
import { _resetRateLimiter, ipv6Group, clientKey, wrongCodePerMin, ipv6Prefix, envWrongCodePerMin } from "../src/index.js";
import { _resetConfigCache, normalizeConfig } from "../src/config.js";
import { applyAdminChange } from "../src/adminpage.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";

test("W6 pure: IPv6 grouping per prefix, IPv4 unchanged", () => {
  assert.equal(ipv6Group("2001:db8:1:2:aaaa:bbbb:cccc:dddd", 64), "2001:db8:1:2:0:0:0:0/64");
  assert.equal(ipv6Group("2001:db8:1:2::1", 64), ipv6Group("2001:DB8:1:2:ffff::9", 64), "same /64 = same key");
  assert.notEqual(ipv6Group("2001:db8:1:2::1", 64), ipv6Group("2001:db8:1:3::1", 64));
  assert.equal(ipv6Group("2001:db8:1:2::1", 128), "2001:db8:1:2:0:0:0:1/128", "128 = per address");
  assert.equal(ipv6Group("2001:db8:1:2:aaaa::", 56), "2001:db8:1:0:0:0:0:0/56");
  assert.equal(ipv6Group("2001:db8:ffff::", 36), "2001:db8:f000:0:0:0:0:0/36", "bits inside a group are masked");
  assert.equal(ipv6Group("::ffff:1.2.3.4", 128), "0:0:0:0:0:ffff:102:304/128");
  for (const bad of ["1.2.3.4", "unknown", "", "1::2::3", "2001:db8:zz::1", "1:2:3:4:5:6:7:8:9"]) assert.equal(ipv6Group(bad, 64), null, bad);
  const rq = (ip) => new Request("https://w", { headers: { "CF-Connecting-IP": ip } });
  assert.equal(clientKey(rq("6.6.6.6"), {}, {}), "6.6.6.6");
  assert.equal(clientKey(rq("2001:db8::5"), {}, {}), "2001:db8:0:0:0:0:0:0/64");
  assert.equal(clientKey(rq("2001:db8::5"), { IPV6_PREFIX: "128" }, {}), "2001:db8:0:0:0:0:0:5/128");
  assert.equal(clientKey(rq("2001:db8::5"), { IPV6_PREFIX: "128" }, { ipv6Prefix: 48 }), "2001:db8:0:0:0:0:0:0/48", "settings win");
});

test("W6 pure: limits configurable - people.json > WRONG_CODE_PER_MIN > RATE_LIMIT_PER_MIN > 10; junk refused", () => {
  assert.equal(wrongCodePerMin({}, {}), 10);
  assert.equal(wrongCodePerMin({ RATE_LIMIT_PER_MIN: "7" }, {}), 7);
  assert.equal(wrongCodePerMin({ RATE_LIMIT_PER_MIN: "7", WRONG_CODE_PER_MIN: "4" }, {}), 4);
  assert.equal(wrongCodePerMin({ WRONG_CODE_PER_MIN: "off" }, {}), 0);
  assert.equal(wrongCodePerMin({ WRONG_CODE_PER_MIN: "4" }, { wrongCodePerMin: 0 }), 0, "settings win (0 = off)");
  assert.equal(envWrongCodePerMin({ WRONG_CODE_PER_MIN: "junk" }), 10);
  assert.equal(ipv6Prefix({}, {}), 64);
  assert.equal(normalizeConfig({ wrongCodePerMin: 5, ipv6Prefix: 56 }).wrongCodePerMin, 5);
  for (const bad of [-1, 1001, 2.5, "5", null]) assert.equal("wrongCodePerMin" in normalizeConfig({ wrongCodePerMin: bad }), false, String(bad));
  for (const bad of [15, 129, "64"]) assert.equal("ipv6Prefix" in normalizeConfig({ ipv6Prefix: bad }), false, String(bad));
  const raw = { people: {} };
  assert.deepEqual(applyAdminChange(raw, { op: "setCodeGuard", wrongCodePerMin: 3, ipv6Prefix: "56" }).raw, { people: {}, wrongCodePerMin: 3, ipv6Prefix: 56 });
  assert.equal("wrongCodePerMin" in applyAdminChange({ wrongCodePerMin: 3 }, { op: "setCodeGuard", wrongCodePerMin: null }).raw, false);
  assert.equal(applyAdminChange(raw, { op: "setCodeGuard", wrongCodePerMin: 1001 }).error, "bad_wrongCodePerMin");
  assert.equal(applyAdminChange(raw, { op: "setCodeGuard", ipv6Prefix: 8 }).error, "bad_ipv6Prefix");
  assert.deepEqual(raw, { people: {} }, "input not modified");
});

// ---------- through main.js ----------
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
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi" } }), ADMIN_PAGE_WHO: "admins",
  RATE_LIMIT_PER_MIN: "1000", API_RATE_LIMIT_PER_MIN: "1000", WRONG_CODE_PER_MIN: "3", CONFIG_REPO: "o/cfg", CONFIG_BRANCH: "main",
  AGENT_SYSTEM_PAT: "t", PEOPLE_WRITE_TOKEN: "w", FILE_READ_TOKEN: "r", ADMIN_UNTIL: String(Date.now() + 15 * 60000),
};
const post = async (path, code, ip, body) => {
  const r = await worker.fetch(new Request("https://w.example" + path, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": ip, "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  }), env, { waitUntil() {} });
  return { status: r.status, j: await r.json().catch(() => ({})) };
};

test("W6 route: wrong codes on an API route (60/min) are capped at WRONG_CODE_PER_MIN; then even a good code waits", async () => {
  setup({});
  for (let i = 0; i < 3; i++) assert.equal((await post("/log", "guess-" + i, "9.9.9.9")).status, 401, "guess " + i);
  const r = await post("/log", "guess-x", "9.9.9.9");
  assert.deepEqual([r.status, r.j.reason], [429, "wrong_codes"], "4th guess refused before the code is looked at");
  assert.equal((await post("/log", "owner-code", "9.9.9.9")).j.reason, "wrong_codes", "same client: no code check at all");
  assert.notEqual((await post("/log", "owner-code", "9.9.9.10")).j.reason, "wrong_codes", "another client is not affected");
  // the other entry points count too (feedback / prefs / admin / agents use the same guard)
  setup({});
  for (const p of ["/feedback", "/prefs", "/admin"]) assert.equal((await post(p, "g", "8.8.8.8")).status, 401, p);
  assert.equal((await post("/agents", "g", "8.8.8.8")).j.reason, "wrong_codes");
});

test("W6 route: IPv6 per /64 by default; admin settings (0 = off, /128) apply via people.json", async () => {
  setup({});
  for (let i = 0; i < 3; i++) await post("/log", "g" + i, "2001:db8:1:2::" + (i + 1));
  assert.equal((await post("/log", "g", "2001:db8:1:2::99")).j.reason, "wrong_codes", "new address, same /64");
  assert.notEqual((await post("/log", "g", "2001:db8:1:3::1")).j.reason, "wrong_codes", "other /64 is free");
  setup({ ipv6Prefix: 128 });
  for (let i = 0; i < 3; i++) await post("/log", "g" + i, "2001:db8:1:2::" + (i + 1));
  assert.notEqual((await post("/log", "g", "2001:db8:1:2::99")).j.reason, "wrong_codes", "per address with /128");
  setup({ wrongCodePerMin: 0 });
  for (let i = 0; i < 8; i++) assert.equal((await post("/log", "g" + i, "7.7.7.7")).status, 401, "guard off: plain 401 every time");
});

test("W6 POST /admin setCodeGuard: owner only; one click off; defaults back", async () => {
  setup({ people: { ravi: { adminPage: true } } });
  let r = await post("/admin", "ravi-code", "5.5.5.5", { op: "setCodeGuard", wrongCodePerMin: 0 });
  assert.deepEqual([r.status, r.j.error], [403, "owner_only"]);
  r = await post("/admin", "owner-code", "5.5.5.5", { op: "setCodeGuard", wrongCodePerMin: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(JSON.parse(file.text).wrongCodePerMin, 0);
  assert.match(puts.at(-1).message, /^admin: wrong-code guard .* \(admin page, by deepesh\)$/);
  r = await post("/admin", "owner-code", "5.5.5.5", { op: "setCodeGuard", wrongCodePerMin: 20, ipv6Prefix: 56 });
  assert.deepEqual([JSON.parse(file.text).wrongCodePerMin, JSON.parse(file.text).ipv6Prefix], [20, 56]);
  r = await post("/admin", "owner-code", "5.5.5.5", { op: "setCodeGuard", wrongCodePerMin: null, ipv6Prefix: null });
  assert.deepEqual(Object.keys(JSON.parse(file.text)).filter((k) => k !== "people"), [], "both removed");
  assert.equal((await post("/admin", "owner-code", "5.5.5.5", { op: "setCodeGuard", ipv6Prefix: 200 })).j.error, "bad_ipv6Prefix");
});

test("W6 page: Settings tab has the guard card with one-click Guard off / Worker defaults", () => {
  const js = fs.readFileSync(new URL("../../web/admin.js", import.meta.url), "utf8");
  assert.ok(js.includes("function codeGuardCard(") && js.includes("sh.appendChild(codeGuardCard(s, isOwnerCode))"));
  assert.ok(js.includes('q.op = "setCodeGuard"') && js.includes('btn("\\u26d4 Guard off", { wrongCodePerMin: 0 }'));
});

// Agent review W24b (owner yes 2026-12-14, "if you can test it without me"): admin-page.yml runs the worker.yml test
// list before it deploys; a failing test stops the deploy; skip_tests is the emergency override; selftest=fail proves it.
test("W24b workflow: admin-page.yml tests before both deploy steps, reads the list from worker.yml", () => {
  const y = fs.readFileSync(new URL("../../.github/workflows/admin-page.yml", import.meta.url), "utf8");
  const iTest = y.indexOf("name: Test before deploy"), iOn = y.indexOf("name: Turn on"), iOff = y.indexOf("name: Turn off");
  assert.ok(iTest > 0 && iTest < iOn && iTest < iOff, "tests run before Turn on / Turn off (same job: a failure skips them)");
  assert.ok(y.includes("grep -m1 -o 'node --test test/[^#]*' ../.github/workflows/worker.yml"), "same list as worker.yml");
  assert.ok(y.includes("could not read the test list from worker.yml - not deploying"));
  assert.ok(/skip_tests:\n\s+description: "EMERGENCY ONLY/.test(y) && y.includes("inputs.skip_tests != true"));
  assert.ok(y.includes("zz-w24b-selftest.test.js") && /options: \["none", "fail"\]/.test(y));
  assert.ok(!/continue-on-error/.test(y), "a failing test must not be ignored");
  const w = fs.readFileSync(new URL("../../.github/workflows/worker.yml", import.meta.url), "utf8");
  assert.match(w, /node --test test\/[^\n#]*pin\.test\.js/, "worker.yml list still has the test that imports all newer tests");
});
