// TODO #3: POST /thinking writes one reasoning file per reply into the chat's own log folder (thinking/ sub-folder).
// Imported from pin.test.js (worker.yml CI list unchanged). No top-level hooks on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { OWN_ROUTES } from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { thinkingPath, thinkingText, thinkingInput, thinkingOn, THINKING_MAX } from "../src/thinking.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const CONTENTS = "https://api.github.com/repos/silicon-valley-mafia/agent-webchat-logs/contents/";
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "secret-github",
  DEFAULT_AGENT_ID: "github",
  DEFAULT_AGENT_NAME: "GitHub Agent",
  AGENTS: JSON.stringify({ conductor: { name: "CONDUCTOR", secret: "secret-conductor", num: 3 } }),
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi", agents: ["github"] }, "viewer-code": { name: "Viewer", role: "readOnly" } }),
  LOG_REPO: "silicon-valley-mafia/agent-webchat-logs",
  LOG_REPO_TOKEN: "gh-token",
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
};
const FOLDER = "logs/3/2026-11-27/1700-deepesh--Conv-9-in";
const dec = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
let puts, dlAuth, putStatus;
function setup() {
  _resetRateLimiter();
  puts = [];
  dlAuth = [];
  putStatus = 201;
  const acts = [
    { id: "1", type: "message", text: "hi", timestamp: "2026-11-27T11:30:05Z", from: { id: "dl_abc", role: "user" } },
    { id: "2", type: "message", text: "hello", timestamp: "2026-11-27T11:30:09Z", from: { id: "bot", name: "CONDUCTOR", role: "bot" } },
  ];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.includes("/v3/directline/conversations/")) {
      dlAuth.push(init.headers.Authorization);
      return Response.json({ activities: url.includes("watermark=") ? [] : acts, watermark: "9" });
    }
    if (url.startsWith(CONTENTS) && init.method === "PUT") {
      const body = JSON.parse(init.body);
      puts.push({ path: decodeURIComponent(url.slice(CONTENTS.length)), sha: body.sha, message: body.message, text: dec(body.content) });
      return new Response("{}", { status: putStatus });
    }
    throw new Error("unexpected fetch " + url);
  };
}
const req = (body, { code = "owner-code", agent = "conductor", method = "POST", origin = ORIGIN, ip = "1.2.3.4" } = {}) => {
  const headers = { Origin: origin, "X-Access-Code": code, "CF-Connecting-IP": ip, "Content-Type": "application/json" };
  if (agent) headers["X-Agent"] = agent;
  return new Request("https://w.example/thinking", { method, headers, body: method === "POST" ? JSON.stringify(body) : undefined });
};
const send = async (body, opts) => {
  const r = await worker.fetch(req(body, opts), env, {});
  return { status: r.status, j: await r.json().catch(() => ({})) };
};

test("#3 pure parts: input rules, path, text", () => {
  const now = Date.UTC(2026, 10, 29, 2, 20, 0);
  assert.equal(thinkingInput({ conversationId: "../x", text: "a" }, now).error, "bad_conversation_id");
  assert.equal(thinkingInput({ conversationId: "Conv-1", text: "  " }, now).error, "empty");
  assert.equal(thinkingInput({ conversationId: "Conv-1", text: "x".repeat(THINKING_MAX + 1) }, now).error, "too_long");
  const f = thinkingInput({ conversationId: "Conv-1", text: "a\r\nb", updates: 4, streams: 2, startedAt: "2026-11-29T02:19:50Z", endedAt: "2026-11-29T02:20:00.123Z", complete: false }, now);
  assert.deepEqual(f, { conversationId: "Conv-1", text: "a\nb", updates: 4, streams: 2, startedAt: "2026-11-29T02:19:50Z", endedAt: "2026-11-29T02:20:00Z", complete: false });
  assert.equal(thinkingInput({ conversationId: "Conv-1", text: "a", endedAt: "2020-01-01T00:00:00Z" }, now).endedAt, "2026-11-29T02:20:00Z", "old / odd times -> now");
  assert.equal(thinkingPath("logs/3/2026-11-29/0750-deepesh--C-1", "2026-11-29T02:20:00Z", 330, "ab12"), "logs/3/2026-11-29/0750-deepesh--C-1/thinking/075000-ab12.md");
  const t = thinkingText({ name: "Deepesh", slug: "deepesh" }, { id: "conductor", name: "CONDUCTOR" }, f, 330);
  assert.match(t, /^# 💭 Reasoning · CONDUCTOR · 2026-11-29 07:50:00 IST\n/);
  assert.ok(t.includes("| Agent | CONDUCTOR (`conductor`) |") && t.includes("| Updates / streams | 4 / 2 |"));
  assert.ok(t.includes("(no reply seen: the next prompt was sent first)"));
  assert.ok(t.endsWith("---\n\na\nb\n"));
  assert.equal(thinkingOn({ LOG_REPO: "o/r", LOG_REPO_TOKEN: "t" }), true);
  assert.equal(thinkingOn({ LOG_REPO: "o/r", LOG_REPO_TOKEN: "t", THINKING_LOG: "OFF" }), false);
});

test("#3 POST /thinking: one create-only file in the chat's own folder, read through the chat's agent", async () => {
  setup();
  const { status, j } = await send({ conversationId: "Conv-9-in", text: "Let me look at the repo\n\nFound 3 files", updates: 4, streams: 2 });
  assert.equal(status, 200);
  assert.equal(j.logged, true);
  assert.match(j.path, new RegExp("^" + FOLDER + "/thinking/\\d{6}-[0-9a-f]{4}\\.md$"));
  assert.equal(puts.length, 1, "one file = one commit");
  assert.equal(puts[0].path, j.path);
  assert.equal(puts[0].sha, undefined, "create-only");
  assert.match(puts[0].message, /^thinking\(deepesh\): 3\/2026-11-27\/1700-deepesh--Conv-9-in$/);
  assert.ok(puts[0].text.includes("Let me look at the repo\n\nFound 3 files"));
  assert.equal(dlAuth.at(-1), "Bearer secret-conductor", "the folder comes from the conversation's own agent");
  assert.ok(OWN_ROUTES.has("/thinking"));
  const pre = await worker.fetch(new Request("https://w.example/thinking", { method: "OPTIONS", headers: { Origin: ORIGIN } }), env, {});
  assert.equal(pre.status, 204);
  // readOnly codes are logged like /log
  const ro = await send({ conversationId: "Conv-9-in", text: "x" }, { code: "viewer-code", agent: "github" });
  assert.equal(ro.j.logged, true);
  assert.match(ro.j.path, /^logs\/1\/2026-11-27\/1700-viewer--Conv-9-in\/thinking\//);
});

test("#3 POST /thinking: refusals and limits", async () => {
  setup();
  assert.equal((await send({ conversationId: "Conv-9-in", text: "x" }, { code: "nope" })).status, 401);
  const na = await send({ conversationId: "Conv-9-in", text: "x" }, { code: "ravi-code", agent: "conductor" });
  assert.deepEqual([na.status, na.j.error], [403, "agent_not_allowed"]);
  assert.equal((await send({ conversationId: "Conv-9-in", text: "" })).status, 400);
  assert.equal((await send({ conversationId: "Conv-9-in", text: "x".repeat(THINKING_MAX + 1) })).status, 413);
  assert.equal((await send({ conversationId: "Conv-9-in", text: "x" }, { origin: "https://evil.example" })).status, 403);
  const off = await worker.fetch(req({ conversationId: "Conv-9-in", text: "x" }), { ...env, THINKING_LOG: "off" }, {});
  assert.deepEqual([off.status, (await off.json()).error], [400, "thinking_log_disabled"]);
  // the error log (2026-12-09) records the refusals under errors/; no thinking file was written
  assert.equal(puts.filter((p) => !p.path.startsWith("errors/")).length, 0, "nothing written");
  setup();
  const codes = [];
  for (let i = 0; i < 31; i++) codes.push((await send({ conversationId: "Conv-9-in", text: "n" + i }, { ip: "9.9.9.9" })).status);
  assert.equal(codes.filter((c) => c === 200).length, 30);
  assert.equal(codes.at(-1), 429);
  setup();
  putStatus = 500;
  assert.equal((await send({ conversationId: "Conv-9-in", text: "x" })).status, 502);
});
