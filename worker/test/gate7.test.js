// TODO #7: access-code expiry ("expires": "YYYY-MM-DD") + per-person rate limit ("ratePerMin") from the config repo.
// Imported from pin.test.js (worker.yml CI list unchanged). No top-level hooks on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { personGate, expiryEnd } from "../src/main.js";
import { _resetRateLimiter, rateLimited } from "../src/index.js";
import { normalizeConfig, _resetConfigCache } from "../src/config.js";

test("#7 config: expires (YYYY-MM-DD) and ratePerMin (1-1000) kept, junk dropped", () => {
  const c = normalizeConfig({ people: {
    a: { expires: "2026-12-31", ratePerMin: 20 },
    b: { expires: "31-12-2026", ratePerMin: 0 },
    c: { expires: "2026-13-45", ratePerMin: 5000 },
  } });
  assert.equal(c.people.a.expires, "2026-12-31");
  assert.equal(c.people.a.ratePerMin, 20);
  assert.equal("expires" in c.people.b, false);
  assert.equal("ratePerMin" in c.people.b, false);
  assert.equal("expires" in c.people.c, false);
  assert.equal("ratePerMin" in c.people.c, false);
});

test("#7 expiryEnd: end of the day in IST", () => {
  assert.equal(new Date(expiryEnd("2026-12-31")).toISOString(), "2026-12-31T18:29:59.999Z");
  assert.ok(Number.isNaN(expiryEnd(undefined)));
});

test("#7 personGate: expiry, own rate limit, admins exempt", () => {
  _resetRateLimiter();
  const u = { slug: "abhinav", name: "Abhinav", admin: false };
  const end = expiryEnd("2026-12-31");
  assert.equal(personGate({ expires: "2026-12-31" }, u, end, rateLimited), null);
  const g = personGate({ expires: "2026-12-31" }, u, end + 1, rateLimited);
  assert.equal(g.status, 403);
  assert.equal(g.body.error, "code_expired");
  assert.equal(personGate({ expires: "2026-12-31" }, { ...u, admin: true }, end + 1, rateLimited), null);
  assert.equal(personGate(null, u, end, rateLimited), null);
  const e = { ratePerMin: 2 };
  assert.equal(personGate(e, u, 0, rateLimited), null);
  assert.equal(personGate(e, u, 0, rateLimited), null);
  const r = personGate(e, u, 0, rateLimited);
  assert.equal(r.status, 429);
  assert.equal(r.body.limit, 2);
  assert.equal(personGate(e, { ...u, slug: "harshay" }, 0, rateLimited), null); // per person, not shared
});

test("#7 route: an expired code gets 403 code_expired on /token and /agents; the owner code still works", async () => {
  _resetRateLimiter();
  _resetConfigCache();
  const ORIGIN = "https://silicon-valley-mafia.github.io";
  const env = {
    ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "s", ACCESS_CODE: "owner-code", OWNER_NAME: "Deepesh",
    ACCESS_CODES: JSON.stringify({ "old-code": { name: "Abhinav" } }),
    CONFIG_BRANCH: "main", CONFIG_REPO: "o/cfg", AGENT_SYSTEM_PAT: "x",
    RATE_LIMIT_PER_MIN: "100", API_RATE_LIMIT_PER_MIN: "100",
  };
  const people = { abhinav: { expires: "2020-01-01" }, deepesh: { expires: "2020-01-01" } };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/contents/config/people.json")) return new Response(JSON.stringify({ people }), { status: 200 });
    if (u.includes("/v3/directline/tokens/generate")) return Response.json({ token: "t", conversationId: "C1", expires_in: 3600 });
    return new Response("{}", { status: 404 });
  };
  const post = (path, code) => worker.fetch(new Request("https://w.example" + path, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "7.7.7.7", "Content-Type": "application/json" },
    body: "{}",
  }), env, {});
  const r1 = await post("/token", "old-code");
  assert.equal(r1.status, 403);
  const j1 = await r1.json();
  assert.equal(j1.error, "code_expired");
  assert.equal(j1.expires, "2020-01-01");
  assert.equal((await post("/agents", "old-code")).status, 403);
  const r2 = await post("/token", "owner-code");
  assert.equal(r2.status, 200);
  _resetConfigCache();
});
