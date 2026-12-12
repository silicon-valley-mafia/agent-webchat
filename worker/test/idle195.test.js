// TODO-6 #195: end chats idle longer than the limit (person > agent > global > IDLE_EXPIRE_HOURS > 24; owner off).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { _resetConfigCache, normalizeConfig } from "../src/config.js";
import { normHours, idleLimitHours, lastActivityMs, idleExpired, idleFor } from "../src/idle.js";
import "../../web/idle.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const H = 3600000;

test("#195 pure: hours, precedence, owner off, last activity, expired", () => {
  assert.equal(normHours(24), 24);
  assert.equal(normHours("1.5"), 1.5);
  assert.equal(normHours(0), 0);
  for (const bad of [-1, 9000, "x", "", null, undefined, NaN, true]) assert.equal(normHours(bad), undefined, String(bad));
  assert.equal(idleLimitHours({}), 24, "default 24 h");
  assert.equal(idleLimitHours({ env: "12" }), 12);
  assert.equal(idleLimitHours({ global: 6, env: 12 }), 6);
  assert.equal(idleLimitHours({ agent: 2, global: 6, env: 12 }), 2);
  assert.equal(idleLimitHours({ person: 0, agent: 2, global: 6 }), 0, "person wins, 0 = never");
  assert.equal(idleLimitHours({ person: "bad", agent: 2 }), 2, "invalid person value falls through");
  assert.equal(idleLimitHours({ owner: true, agent: 2, global: 6, env: 12 }), 0, "owner off unless own entry");
  assert.equal(idleLimitHours({ owner: true, person: 48 }), 48);
  assert.equal(lastActivityMs([{ timestamp: "2026-12-12T10:00:00Z" }, {}, { timestamp: "2026-12-12T12:00:00Z" }, null]), Date.parse("2026-12-12T12:00:00Z"));
  assert.equal(lastActivityMs(null), 0);
  assert.equal(idleExpired(1000, 1, 1000 + H + 1), true);
  assert.equal(idleExpired(1000, 1, 1000 + H), false, "exactly the limit is not over it");
  assert.equal(idleExpired(1000, 0, 1e15), false, "0 = never");
  assert.equal(idleExpired(0, 1, 1e15), false, "unknown last activity = not expired");
  const cfg = { data: normalizeConfig({ idleExpireHours: 6, agents: { coach: { idleExpireHours: 2 } }, people: { ravi: { idleExpireHours: 0 }, asha: {} } }) };
  assert.equal(cfg.data.idleExpireHours, 6);
  assert.equal(cfg.data.agents.coach.idleExpireHours, 2);
  assert.equal(cfg.data.people.ravi.idleExpireHours, 0);
  assert.equal(normalizeConfig({ idleExpireHours: -3 }).idleExpireHours, undefined);
  assert.equal(idleFor({}, cfg, { slug: "ravi" }, "coach", false), 0);
  assert.equal(idleFor({}, cfg, { slug: "asha" }, "coach", false), 2);
  assert.equal(idleFor({}, cfg, { slug: "asha" }, "github", false), 6);
  assert.equal(idleFor({ IDLE_EXPIRE_HOURS: "3" }, null, { slug: "asha" }, "github", false), 3);
  assert.equal(idleFor({}, cfg, { slug: "deepesh" }, "coach", true), 0);
});

const base = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "dl-secret",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": "Ravi" }),
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
};
let lastTs, actCalls;
function setup(ts, opts = {}) {
  _resetRateLimiter();
  _resetConfigCache();
  lastTs = ts;
  actCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/activities")) {
      actCalls++;
      if (opts.actFail) return new Response("{}", { status: 500 });
      if (opts.endless) return new Response(JSON.stringify({ activities: [{ id: "a" + actCalls, type: "message", timestamp: lastTs }], watermark: "w" + actCalls }), { status: 200 });
      return new Response(JSON.stringify({ activities: [{ id: "1", type: "message", timestamp: lastTs }], watermark: "1" }), { status: 200 });
    }
    if (u.includes("/tokens/generate")) return new Response(JSON.stringify({ token: "tk", conversationId: "conv-new", expires_in: 3600 }), { status: 200 });
    if (/\/conversations\/[^/]+$/.test(u)) return new Response(JSON.stringify({ token: "tk2", conversationId: "conv-1", expires_in: 3600 }), { status: 200 });
    return new Response("{}", { status: 404 });
  };
}
const call = async (path, code, body, env = base) => {
  const r = await worker.fetch(new Request("https://w.example" + path, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "9.9.9.9", "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  }), env, { waitUntil() {} });
  return { status: r.status, j: await r.json() };
};

test("#195 /token and /resume carry idleExpireMin; owner 0, others 24 h", async () => {
  setup(new Date().toISOString());
  let r = await call("/token", "ravi-code");
  assert.equal(r.status, 200);
  assert.equal(r.j.idleExpireMin, 1440);
  r = await call("/token", "owner-code");
  assert.equal(r.j.idleExpireMin, 0, "owner never expires by default");
  r = await call("/token", "ravi-code", {}, { ...base, IDLE_EXPIRE_HOURS: "2" });
  assert.equal(r.j.idleExpireMin, 120);
});

test("#195 /resume refuses a chat idle longer than the limit; recent / owner / unreadable allowed", async () => {
  setup(new Date(Date.now() - 25 * H).toISOString());
  let r = await call("/resume", "ravi-code", { conversationId: "conv-1" });
  assert.equal(r.status, 410);
  assert.equal(r.j.error, "conversation_idle_expired");
  assert.equal(r.j.idleHours, 24);
  r = await call("/resume", "owner-code", { conversationId: "conv-1" });
  assert.equal(r.status, 200, "owner: off");
  assert.equal(actCalls, 2, "only Ravi's resume read the activities (2 pages); the owner's read none");
  setup(new Date(Date.now() - 2 * H).toISOString());
  r = await call("/resume", "ravi-code", { conversationId: "conv-1" });
  assert.equal(r.status, 200);
  assert.equal(r.j.idleExpireMin, 1440);
  setup(new Date(Date.now() - 99 * H).toISOString(), { actFail: true });
  r = await call("/resume", "ravi-code", { conversationId: "conv-1" });
  assert.equal(r.status, 200, "can't read activities -> fail open");
  setup(new Date(Date.now() - 99 * H).toISOString());
  r = await call("/resume", "ravi-code", { conversationId: "conv-1" }, { ...base, IDLE_EXPIRE_HOURS: "0" });
  assert.equal(r.status, 200, "0 = never");
});

test("#195 web/idle.js shouldEnd + wiring", () => {
  const I = globalThis.AgentIdle;
  const now = 10 * H;
  assert.equal(I.shouldEnd({ idleMin: 60, lastAt: now - H - 1 }, now), true);
  assert.equal(I.shouldEnd({ idleMin: 60, lastAt: now - H }, now), false);
  assert.equal(I.shouldEnd({ idleMin: 60, lastAt: now - 5 * H, working: true }, now), false, "agent still working");
  assert.equal(I.shouldEnd({ idleMin: 60, lastAt: now - 5 * H, ended: true }, now), false);
  assert.equal(I.shouldEnd({ idleMin: 0, lastAt: 1 }, now), false, "0 = off");
  assert.equal(I.shouldEnd({ idleMin: 60, lastAt: 0 }, now), false);
  assert.equal(I.limitText(1440), "24 h");
  assert.equal(I.limitText(90), "90 min");
  const rail = fs.readFileSync(new URL("../../web/rail.js", import.meta.url), "utf8");
  assert.ok(rail.includes("|| s.__idleEnded) return false;"), "an ended chat is never parked");
  assert.ok(rail.includes("api.live = function") && rail.includes("api.markEnded") && rail.includes("api.closeEnded"));
  const app = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
  assert.ok(app.includes('idleMin: typeof t.idleExpireMin === "number" ? t.idleExpireMin : 0'));
  assert.ok(app.includes("conversation_idle_expired:"));
  const idle = fs.readFileSync(new URL("../../web/idle.js", import.meta.url), "utf8");
  assert.ok(idle.includes('type: "endOfConversation"'), "the agent is told the conversation is over");
  const html = fs.readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf('src="idle.js"') > html.indexOf('src="rail.js"') && html.indexOf('src="idle.js"') < html.indexOf('src="app.js"'));
});

test("bug hunt 2026-12-13: a chat with more pages than are read is not judged idle; tiny limits never read as 0", async () => {
  setup(new Date(Date.now() - 99 * H).toISOString(), { endless: true });
  let r = await call("/resume", "ravi-code", { conversationId: "conv-1" });
  assert.equal(r.status, 200, "incomplete read -> fail open");
  assert.equal(actCalls, 10, "stopped at DL_MAX_PAGES");
  setup(new Date().toISOString());
  r = await call("/token", "ravi-code", {}, { ...base, IDLE_EXPIRE_HOURS: "0.005" });
  assert.equal(r.j.idleExpireMin, 1, "18 s limit -> 1 min, not 0 (= never)");
  r = await call("/token", "ravi-code", {}, { ...base, IDLE_EXPIRE_HOURS: "0" });
  assert.equal(r.j.idleExpireMin, 0);
});

// Bug hunt 2026-12-13: the server and this device can disagree on the time. lastAt / parkedAt are device time,
// message timestamps server time; mixing them ended chats in use (device ahead) and hid unread replies.
test("#195 clock skew: activity uses the device clock, unread compares server times", async () => {
  await import("../../web/rail.js");
  await import("../../web/idle.js");
  const R = globalThis.AgentRail, I = globalThis.AgentIdle;
  const H = 3600000, dev = 1800000000000, server = dev - 48 * H; // device clock 2 days ahead
  const r = { lastAt: dev, unread: 0 };
  R.noteMessage(r, server + 23 * H, dev + 23 * H); // a reply 23 h after opening
  assert.equal(r.lastAt, dev + 23 * H, "the reply counts as activity");
  assert.equal(I.shouldEnd({ idleMin: 1440, lastAt: r.lastAt }, dev + 25 * H), false, "not ended 25 h after opening");
  r.parkedAt = dev + 23 * H; r.parkedServerT = r.serverT;
  assert.equal(R.countsUnread(r, server + 24 * H), true, "a reply after parking is unread even with the device ahead");
  assert.equal(R.countsUnread(r, server + 22 * H), false, "an older message is not");
  assert.equal(R.countsUnread({ lastAt: dev, parkedAt: dev }, dev + 1), true, "no message seen yet: device time, as before");
  R.noteMessage(r, server, dev); // a replayed old message never moves lastAt back
  assert.equal(r.lastAt, dev + 23 * H);
});
