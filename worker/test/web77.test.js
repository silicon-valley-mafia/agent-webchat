// 2026-11-29 batch: #62 🔏 Verify (web/verify.js), #3 💭 thinking measurement (web/thinking.js), #24 Retry save
// (files.js attempt + MANIFEST.retry<N>.md), and the script tags on index.html / group.html.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker from "../src/main.js";
import { _resetRateLimiter, newUploadId, signTicket } from "../src/index.js";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const plain = (o) => JSON.parse(JSON.stringify(o)); // objects from the vm realm -> this realm

function load(file, extra = {}) {
  const store = new Map([["agentAccessCode", "adm1n"]]);
  const middlewares = [];
  const calls = [];
  const window = {
    AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token" },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    fetch: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => extra.answer || {} }; },
    WebChat: { createStore: (...args) => { middlewares.push(...args.slice(1)); return {}; } },
    ...extra.window,
  };
  const ctx = vm.createContext({ window, JSON, Promise, String, Object, Array, Date, setTimeout });
  vm.runInContext(web(file), ctx, { filename: file });
  window.WebChat.createStore({});
  const feed = (activity) => middlewares.forEach((m) => m()((a) => a)({ type: "DIRECT_LINE/INCOMING_ACTIVITY", payload: { activity } }));
  return { window, calls, feed };
}

const MARK = "identity: written by the agent-webchat server; editing any line breaks the proof";
const BLOCK = [MARK, "user: Abhinav (abhinav) · role: user", "agent: FYP (fyp, logs/4) · conversation: C-1", "time: 2026-11-29 05:44:12 IST · via: new chat", "proof: aw1.2026-11-29T00:14:12Z.AAAAAAAAAAAAAAAAAAAAAA"].join("\n");

test("#62 verify.js: keeps the raw block from the activity, posts it to /verify, describes the answer", async () => {
  const p = load("verify.js", { answer: { valid: true, user: { name: "Abhinav", slug: "abhinav", role: "user" }, agent: { id: "fyp", name: "FYP", num: 4 }, conversationId: "C-1", time: "2026-11-29T00:14:12Z", via: "new chat" } });
  const V = p.window.AgentVerify;
  assert.equal(V.extract("x\r\n[session header]\r\n" + BLOCK.replace(/\n/g, "\r\n") + "\r\n\r\nrules\r\n[end of header]\r\n\r\nhi"), BLOCK);
  assert.equal(V.extract("no block"), "");
  p.feed({ type: "message", text: "[session header]\n" + BLOCK + "\n[end of header]\n\nhello", conversation: { id: "C-1" }, from: { role: "user" } });
  p.feed({ type: "message", text: "[session header]\n" + BLOCK + "\n[end of header]\n\nhello", conversation: { id: "C-1" } }); // echo again: kept once
  p.feed({ type: "message", text: "plain reply" });
  assert.equal(V.blocks().length, 1);
  assert.equal(V.blocks()[0].block, BLOCK);
  assert.equal(V.blocks()[0].conversationId, "C-1");
  const j = await V.check(BLOCK);
  assert.equal(p.calls[0].url, "https://w.example/verify");
  assert.equal(p.calls[0].init.headers["X-Access-Code"], "adm1n");
  assert.deepEqual(JSON.parse(p.calls[0].init.body), { text: BLOCK });
  assert.equal(V.describe(j), "✓ Valid: Abhinav (abhinav, user) · agent FYP (fyp, logs/4) · conversation C-1 · 2026-11-29T00:14:12Z UTC · new chat");
  assert.match(V.describe({ valid: false, error: "proof_mismatch", user: { name: "Abhinav" }, agent: { id: "fyp" } }), /^✗ Not valid: the proof doesn't match.*\(claims Abhinav \/ fyp\)$/);
  assert.equal(V.describe({ error: "admin_only" }), "✗ Not valid: only owner / admin codes can verify");
  assert.equal(V.allowed(), false, "no role known");
  p.window.AgentRole = { last: "admin" };
  assert.equal(V.allowed(), true);
  p.window.AgentRole = { last: "user" };
  assert.equal(V.allowed(), false);
});

test("#3 thinking.js: kept per chat (never cleared), one entry per reply, logged once per reply", async () => {
  const p = load("thinking.js", { answer: { logged: true, path: "logs/3/2026-11-29/0750-deepesh--C-1/thinking/075012-ab12.md" } });
  const T = p.window.AgentThinking;
  const conv = { id: "C-1" };
  assert.match(T.report(), /nothing informative seen yet$/);
  p.feed({ type: "typing", channelData: { streamType: "informative" }, conversation: conv }); // no text
  assert.equal(T.stats().withText, 0);
  assert.match(T.report(), /arrive WITHOUT text$/);
  const think = (text, sid) => T.take({ type: "typing", text, channelData: { streamType: "informative", streamId: sid }, conversation: conv });
  assert.equal(think("Let me look", "s1"), "think");
  assert.equal(think("Let me look at the repo", "s1"), "think");
  assert.equal(think("Searching docs", "s2"), "think");
  assert.equal(think("Found 3 files", "s2"), "think");
  assert.equal(T.current("C-1").text, "Let me look at the repo\n\nSearching docs\n\nFound 3 files", "growing stream replaced, notes joined, streams in order");
  assert.equal(T.take({ type: "message", text: "working on it", inputHint: "ignoringInput", conversation: conv }), "", "a progress note doesn't end the entry");
  assert.equal(T.take({ type: "message", text: "Here is the answer", inputHint: "acceptingInput", conversation: conv }), "final");
  assert.equal(T.current("C-1"), null);
  await new Promise((r) => setTimeout(r, 0));
  const posts = p.calls.filter((c) => c.url === "https://w.example/thinking");
  assert.equal(posts.length, 1, "one log call per reply");
  const body = JSON.parse(posts[0].init.body);
  assert.equal(body.conversationId, "C-1");
  assert.equal(body.text, "Let me look at the repo\n\nSearching docs\n\nFound 3 files");
  assert.deepEqual([body.updates, body.streams, body.complete], [4, 2, true]);
  assert.equal(posts[0].init.headers["X-Access-Code"], "adm1n");
  let list = plain(T.entries("C-1"));
  assert.equal(list.length, 1);
  assert.equal(list[0].logged, "logs/3/2026-11-29/0750-deepesh--C-1/thinking/075012-ab12.md");
  // the next prompt does NOT clear anything; a reply cut short by the next prompt is kept and logged as incomplete
  assert.equal(T.take({ type: "message", text: "next q", from: { role: "user" }, conversation: conv }), "user");
  assert.equal(T.entries("C-1").length, 1, "still there after the next prompt");
  think("Second thoughts", "s3");
  T.take({ type: "message", text: "another q", from: { role: "user" }, conversation: conv });
  await new Promise((r) => setTimeout(r, 0));
  list = plain(T.entries("C-1"));
  assert.equal(list.length, 2);
  assert.equal(list[1].complete, false);
  const posts2 = p.calls.filter((c) => c.url === "https://w.example/thinking");
  assert.equal(posts2.length, 2);
  assert.equal(JSON.parse(posts2[1].init.body).complete, false);
  assert.deepEqual(plain(T.stats()), { informative: 6, streaming: 0, withText: 5, replies: 1, streams: 3, longestText: 54 });
  assert.match(T.report(), /withText=5 streams=3 .*reasoning text DOES reach the page$/);
  think("x".repeat(25000), "big");
  assert.equal(T.current("C-1").text.length, 20000, "capped");
});

test("#3 thinking.js: thinkingLog false keeps the entries but sends nothing", async () => {
  const p = load("thinking.js", { window: { AGENT_WEBCHAT_CONFIG: { tokenEndpoint: "https://w.example/token", thinkingLog: false } } });
  const T = p.window.AgentThinking;
  T.take({ type: "typing", text: "hmm", channelData: { streamType: "informative", streamId: "a" }, conversation: { id: "C-2" } });
  T.take({ type: "message", text: "done", conversation: { id: "C-2" } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(p.calls.length, 0);
  assert.equal(T.entries("C-2").length, 1);
});

test("#24 retry save: files.js sends the attempt; the Worker writes MANIFEST.retry<N>.md", async () => {
  // files.js
  const store = {};
  const sent = [];
  const window = {
    fetch: async (url, init) => { sent.push({ url, body: init.body instanceof Blob ? await init.body.text() : init.body }); return Response.json({ ok: true, exists: true }); },
    crypto: globalThis.crypto,
  };
  const ctx = vm.createContext({ window, fetch: window.fetch, JSON, Promise, String, Object, Array, Math, Blob, Uint8Array, Uint32Array, Response, setTimeout, TextEncoder, FileReader: undefined, btoa, store });
  vm.runInContext(web("files.js"), ctx, { filename: "files.js" });
  const f = new File([new Uint8Array(10)], "a.bin");
  const res = await window.AgentFiles.uploadArtifact({ base: "https://w", code: "c", conversationId: "Conv-1" }, f, { uploadId: "20261129-071200-ab12", parts: 1, partBytes: 100, attempt: 2 }, () => {});
  assert.equal(res.ok, true, "a part that already exists counts as saved");
  assert.equal(JSON.parse(sent[sent.length - 1].body).attempt, 2);

  // Worker
  _resetRateLimiter();
  const puts = [];
  globalThis.fetch = async (url, init) => {
    if (init && init.method === "PUT") { puts.push(String(url)); return new Response("{}", { status: 201 }); }
    return new Response("{}", { status: 404 });
  };
  const env = { ALLOWED_ORIGINS: "https://o.example", DIRECTLINE_SECRET: "s", ACCESS_CODE: "c", OWNER_NAME: "Deepesh", ARTIFACT_REPO: "o/art", LOG_REPO_TOKEN: "t" };
  const uploadId = newUploadId(env);
  const ticket = await signTicket(env, { u: uploadId, c: "Conv-1", s: "deepesh", r: "o/art", f: "a.bin", z: 10, pb: 73400320, n: 1 }); // W5
  const man = (attempt) => worker.fetch(new Request("https://w.example/artifact", {
    method: "POST",
    headers: { Origin: "https://o.example", "X-Access-Code": "c", "Content-Type": "application/json" },
    body: JSON.stringify({ op: "manifest", ticket, conversationId: "Conv-1", uploadId, name: "a.bin", size: 10, parts: [{ bytes: 10, sha256: "", ok: true }], attempt }),
  }), env, {});
  const j0 = await (await man(undefined)).json();
  assert.ok(j0.path.endsWith("/MANIFEST.md"));
  const j2 = await (await man(2)).json();
  assert.ok(j2.path.endsWith("/MANIFEST.retry2.md"));
  assert.ok(puts[1].endsWith("/MANIFEST.retry2.md"));
  const jBad = await (await man(1000)).json();
  assert.ok(jBad.path.endsWith("/MANIFEST.md"), "out of range attempt = first manifest name");
  // app.js has the retry button
  const app = web("app.js");
  assert.ok(app.includes("🔁 Retry save") && app.includes("uploads.failed ? \"⚠ File not saved\""));
});

test("pages: new scripts on index.html (before app.js) and pin/header/feedback on group.html (before group.js)", () => {
  const idx = web("index.html");
  for (const s of ["verify.js", "feedback.js", "thinking.js"]) {
    assert.ok(idx.indexOf('src="' + s + '"') > 0, s);
    assert.ok(idx.indexOf('src="' + s + '"') < idx.indexOf('src="app.js"'), s + " before app.js (store wrappers)");
  }
  const g = web("group.html");
  const at = (s) => g.indexOf('src="' + s + '"');
  assert.ok(at("pin.js") > 0 && at("pin.js") < at("header.js") && at("header.js") < at("group.js") && at("feedback.js") < at("group.js"));
  const cfg = web("config.js");
  for (const k of ["verifyButton: true", "feedback: true", "showThinking: true", "pinContext: true"]) assert.ok(cfg.includes(k), k);
});
