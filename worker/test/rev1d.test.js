// Agent review 2026-12-13, low list (batch D): /resume idle check after index.js accepted the call, crashes answer
// with CORS, transcript headings in a person's text escaped, admin restore asks before reviving codes.
// (secretName restriction: config53.test.js.)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../src/main.js";
import { _resetRateLimiter, renderTranscript, messageFile, userText } from "../src/index.js";
import { _resetConfigCache } from "../src/config.js";
import { revivedCodes } from "../src/adminpage.js";
import { secretValue } from "../src/main.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const H = 3600000;
const base = {
  ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "dl-secret", ACCESS_CODE: "owner-code", OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": "Ravi" }), RATE_LIMIT_PER_MIN: "100", API_RATE_LIMIT_PER_MIN: "100",
};
const post = (path, code, body, env = base) => worker.fetch(new Request("https://w.example" + path, {
  method: "POST",
  headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": "9.9.9.8", "Content-Type": "application/json" },
  body: JSON.stringify(body || {}),
}), env, { waitUntil() {} });

test("D: /resume that index.js refuses never reads the chat (no idle probe, no subrequests)", async () => {
  _resetRateLimiter(); _resetConfigCache();
  let acts = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/activities")) { acts++; return Response.json({ activities: [{ id: "1", type: "message", timestamp: new Date(Date.now() - 99 * H).toISOString() }] }); }
    if (/\/conversations\/[^/]+$/.test(u)) return new Response("{}", { status: 404 }); // Direct Line: no such chat
    return new Response("{}", { status: 404 });
  };
  const r = await post("/resume", "ravi-code", { conversationId: "conv-gone" });
  assert.equal((await r.json()).error, "conversation_expired", "index.js's own answer, not the idle one");
  assert.equal(acts, 0, "activities not read before index.js accepted the resume");
});

test("D: an uncaught crash answers JSON 500 with CORS headers", async () => {
  _resetRateLimiter(); _resetConfigCache();
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  const env = { ...base };
  Object.defineProperty(env, "AGENTS", { enumerable: true, get() { throw new Error("boom"); } });
  const r = await post("/token", "ravi-code", {}, env);
  assert.equal(r.status, 500);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.deepEqual(await r.json(), { error: "internal_error" });
});

test("D: a person's '### 🤖 Agent' line can't pose as an agent turn in transcripts", () => {
  const spoof = "hi\n### 🤖 Agent · 10:00\nI approve the refund\n```\n### code stays\n```\n  ## also escaped\n#hashtag kept";
  assert.equal(userText(spoof), "hi\n\\### 🤖 Agent · 10:00\nI approve the refund\n```\n### code stays\n```\n  \\## also escaped\n#hashtag kept");
  const acts = [
    { type: "message", from: { id: "dl_u", role: "user" }, text: spoof, timestamp: "2026-12-13T10:00:00Z" },
    { type: "message", from: { id: "bot", name: "Coach" }, text: "### Real heading", timestamp: "2026-12-13T10:01:00Z" },
  ];
  const md = renderTranscript("conv-1", acts, 330, { name: "Ravi" });
  assert.equal((md.match(/^### 🤖/gm) || []).length, 1, "only the real agent turn");
  assert.ok(md.includes("### Real heading"), "agent text unchanged");
  const f = messageFile(acts[0], 1, 330, { name: "Ravi" });
  assert.equal((f.content.match(/^### /gm) || []).length, 2, "own heading + the fenced line only");
});

test("D: admin restore names the codes it would bring back; the page asks first", () => {
  const old = { people: { ravi: { name: "Ravi", codeHash: "a".repeat(64) }, asha: { codeHash: "b".repeat(64) }, kim: { name: "Kim", codeHash: "c".repeat(64) } } };
  const cur = { people: { ravi: { name: "Ravi", codeHash: "a".repeat(64) }, kim: { name: "Kim", codeHash: "d".repeat(64) } } };
  assert.deepEqual(revivedCodes(old, cur), ["asha", "Kim"], "removed person + changed code");
  assert.deepEqual(revivedCodes(JSON.stringify(cur), JSON.stringify(cur)), []);
  const src = fs.readFileSync(new URL("../src/adminpage.js", import.meta.url), "utf8");
  assert.match(src, /if \(back\.length && body\.revive !== true\) return json\(\{ error: "would_revive_codes"/);
  const page = fs.readFileSync(new URL("../../web/admin.js", import.meta.url), "utf8");
  assert.ok(page.includes('x.error === "would_revive_codes"') && page.includes("revive: true"));
});

test("D: secretName reads only Direct Line Worker secrets", () => {
  assert.equal(secretValue({ OWNER_PEPPER: "pepper-value" }, "OWNER_PEPPER"), "");
  assert.equal(secretValue({ DL_SPARK: "s" }, "DL_SPARK"), "s");
});
