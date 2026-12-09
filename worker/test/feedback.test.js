// TODO #69: 💬 feedback -> one new file (= one commit) per feedback in the logs repo, sorted by person.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker from "../src/main.js";
import { _resetRateLimiter } from "../src/index.js";
import { feedbackPath, feedbackText, feedbackInput, feedbackOn, FEEDBACK_MAX } from "../src/feedback.js";

const ORIGIN = "https://silicon-valley-mafia.github.io";
const base = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "s",
  ACCESS_CODE: "owner-code",
  OWNER_NAME: "Deepesh",
  ACCESS_CODES: JSON.stringify({ "ravi-code": { name: "Ravi", role: "readOnly" } }),
  LOG_REPO: "o/logs",
  LOG_REPO_TOKEN: "t",
  RATE_LIMIT_PER_MIN: "100",
  API_RATE_LIMIT_PER_MIN: "100",
};
let puts;
function setup(status = 201) {
  _resetRateLimiter();
  puts = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (init && init.method === "PUT") {
      puts.push({ url: u, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ content: {} }), { status });
    }
    return new Response("{}", { status: 404 });
  };
}
const req = (code, body, method = "POST", ip = "7.7.7.7") =>
  new Request("https://w.example/feedback", {
    method,
    headers: { Origin: ORIGIN, "X-Access-Code": code, "CF-Connecting-IP": ip, "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
const b64 = (s) => Buffer.from(s, "base64").toString("utf8");

test("#69 pure parts: path sorted by person/day, text, input rules", () => {
  assert.equal(feedbackPath("abhinav", "bug", "2026-11-29T01:42:45Z", 330, "a1b2"), "feedback/abhinav/2026-11-29/071245-bug-a1b2.md");
  const t = feedbackText({ name: "Abhinav", slug: "abhinav" }, { kind: "idea", text: "Line 1\nLine 2", agent: "fyp", conversationId: "C-1", page: "main chat" }, "2026-11-29T01:42:45Z", 330);
  assert.match(t, /^# Feedback · idea · 2026-11-29 07:12:45 IST\n/);
  assert.ok(t.includes("| From | Abhinav (`abhinav`) |"));
  assert.ok(t.includes("| Agent | `fyp` |") && t.includes("| Conversation | `C-1` |") && t.includes("| Page | main chat |"));
  assert.ok(t.endsWith("---\n\nLine 1\nLine 2\n"));
  assert.deepEqual(feedbackInput({ text: "  " }), { error: "empty" });
  assert.equal(feedbackInput({ text: "x".repeat(FEEDBACK_MAX + 1) }).error, "too_long");
  const f = feedbackInput({ text: "hi\r\nthere", kind: "nope", agent: "BAD ID", conversationId: "ok-conv", page: "group" });
  assert.deepEqual(f, { text: "hi\nthere", kind: "other", agent: "", conversationId: "ok-conv", page: "group chat" });
  assert.equal(feedbackOn({ LOG_REPO: "o/l", LOG_REPO_TOKEN: "t" }), true);
  assert.equal(feedbackOn({ LOG_REPO: "o/l", LOG_REPO_TOKEN: "t", FEEDBACK: "off" }), false);
  assert.equal(feedbackOn({}), false);
});

test("#69 POST /feedback: one create-only file per feedback, under the person's folder", async () => {
  setup();
  const r = await worker.fetch(req("owner-code", { kind: "bug", text: "Pin chip overlaps", agent: "spark", conversationId: "Conv-9" }), base, {});
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.saved, true);
  assert.match(j.path, /^feedback\/deepesh\/\d{4}-\d\d-\d\d\/\d{6}-bug-[0-9a-f]{4}\.md$/);
  assert.equal(puts.length, 1, "exactly one write = one commit");
  assert.ok(puts[0].url.startsWith("https://api.github.com/repos/o/logs/contents/feedback/deepesh/"));
  assert.equal(puts[0].body.sha, undefined, "create-only: never sends a sha");
  const text = b64(puts[0].body.content);
  assert.ok(text.includes("| From | Deepesh (`deepesh`) |"));
  assert.ok(text.includes("| Agent | `spark` |") && text.includes("Pin chip overlaps"));
  assert.ok(!text.includes("owner-code"), "the access code is never written");
  // a second feedback = a second file
  const r2 = await worker.fetch(req("ravi-code", { kind: "idea", text: "More skins" }), base, {});
  assert.equal((await r2.json()).saved, true, "readOnly codes may send feedback");
  assert.equal(puts.length, 2);
  assert.ok(puts[1].url.includes("/contents/feedback/ravi/"));
});

test("#69 POST /feedback: refusals", async () => {
  setup();
  assert.equal((await worker.fetch(req("wrong", { text: "x" }), base, {})).status, 401);
  assert.equal((await worker.fetch(req("owner-code", { text: "" }), base, {})).status, 400);
  assert.equal((await worker.fetch(req("owner-code", { text: "x".repeat(FEEDBACK_MAX + 1) }), base, {})).status, 413);
  const off = await worker.fetch(req("owner-code", { text: "x" }), { ...base, FEEDBACK: "off" }, {});
  assert.equal(off.status, 400);
  assert.equal((await off.json()).error, "feedback_disabled");
  const bad = new Request("https://w.example/feedback", { method: "POST", headers: { Origin: "https://evil.example", "X-Access-Code": "owner-code" }, body: "{}" });
  assert.equal((await worker.fetch(bad, base, {})).status, 403);
  // the error log (2026-12-09) records the refusals under errors/; no feedback file was written
  assert.equal(puts.filter((p) => !p.url.includes("/contents/errors/")).length, 0, "nothing written");
  const pre = await worker.fetch(new Request("https://w.example/feedback", { method: "OPTIONS", headers: { Origin: ORIGIN } }), base, {});
  assert.equal(pre.status, 204, "own CORS preflight");
  // per-IP feedback limit (default 5 a minute)
  setup();
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await worker.fetch(req("owner-code", { text: "n" + i }, "POST", "8.8.8.8"), base, {})).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429]);
  // GitHub error -> 502, not saved
  setup(500);
  const e = await worker.fetch(req("owner-code", { text: "x" }), base, {});
  assert.equal(e.status, 502);
});

test("#69 web/feedback.js: body, messages, remembers the chat opened last", async () => {
  const store = new Map([["agentAccessCode", "c0de"]]);
  const sent = [];
  const window = {
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token" },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    fetch: async (url, init) => {
      sent.push({ url, init });
      if (url.endsWith("/token")) return { ok: true, status: 200, clone() { return { json: async () => ({ token: "T", conversationId: "Conv-5", agent: { id: "fyp" } }) }; } };
      return { ok: true, status: 200, json: async () => ({ saved: true, path: "feedback/x.md" }) };
    },
  };
  const ctx = vm.createContext({ window, JSON, Promise, String, Object, Array, setTimeout });
  vm.runInContext(fs.readFileSync(new URL("../../web/feedback.js", import.meta.url), "utf8"), ctx, { filename: "feedback.js" });
  const F = window.AgentFeedback;
  assert.deepEqual({ ...F.body("bug", " hi ", true, "main") }, { kind: "bug", text: "hi", page: "main" }, "no chat known yet");
  await window.fetch("https://w.example/token", {});
  assert.deepEqual({ ...F.last }, { agent: "fyp", conversationId: "Conv-5" });
  assert.deepEqual({ ...F.body("weird", "x", true, "group") }, { kind: "other", text: "x", page: "group", conversationId: "Conv-5", agent: "fyp" });
  assert.deepEqual({ ...F.body("idea", "x", false) }, { kind: "idea", text: "x", page: "main" });
  const r = await F.send(F.body("idea", "x", false));
  assert.equal(r.j.saved, true);
  const last = sent[sent.length - 1];
  assert.equal(last.url, "https://w.example/feedback");
  assert.equal(last.init.headers["X-Access-Code"], "c0de");
  assert.equal(F.message(200, { saved: true }), "✓ Thanks - saved.");
  assert.equal(F.message(429, { error: "rate_limited" }), "Too many in a minute - try again shortly.");
  assert.equal(F.message(413, { error: "too_long", max: 8000 }), "Too long: max 8000 characters.");
});
