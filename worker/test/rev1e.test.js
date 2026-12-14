// Agent review 2026-12-13 (TODO-6 REV1b), batch E - items the first fix rounds missed:
// (a) a background chat's reply moved the "last chat" pointer, (b) Stop before the echo was undone by the echo,
// (c) an agent message with files over the per-call encode allowance was deferred forever, (d) partial GraphQL
// errors made a History day look empty, + prefs lost after a logs-repo switch, queue cancel overwrote a newer
// draft, Resend took the staged files, the retry note claimed the agent got a file it never got.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import worker, { _resetRateLimiter } from "../src/index.js";
import { _resetPoolCache } from "../src/pool.js";
import { pagedHistory } from "../src/historypage.js";
import { readPrefs } from "../src/prefs.js";
import "../../web/stop.js";

const src = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");

// ---------- (b) Stop pressed after Send, before the echo ----------
test("(b) Stop before the echo binds to the echoed message; the echo no longer undoes it", () => {
  const S = globalThis.AgentStop;
  const st = S.createState();
  const user = (id) => ({ type: "message", id, from: { role: "user" }, text: "q" });
  const bot = (id, replyToId) => ({ type: "message", id, replyToId, from: { role: "bot" }, text: "a" });
  S.onIncoming(st, user("u1"));
  S.onUserSend(st); // the user sends u2 ...
  S.stop(st); // ... and presses Stop before Direct Line echoes it
  S.onIncoming(st, user("u2")); // the echo
  assert.ok(st.stopped, "still stopped after the echo");
  S.onIncoming(st, bot("b1", "u2"));
  S.onIncoming(st, bot("b2"));
  assert.equal(S.shouldHide(st, { id: "b1" }), true, "reply to the stopped message hidden");
  assert.equal(S.shouldHide(st, { id: "b2" }), true, "anything until the next send hidden");
  assert.equal(st.stoppedIds.u1, undefined, "the earlier message is not the stopped one");
  S.onUserSend(st);
  S.onIncoming(st, user("u3"));
  S.onIncoming(st, bot("b3", "u3"));
  S.onIncoming(st, bot("b4", "u2"));
  assert.equal(S.shouldHide(st, { id: "b3" }), false, "next turn shown");
  assert.equal(S.shouldHide(st, { id: "b4" }), true, "late reply to the stopped turn stays hidden");
});

test("(b) a normal echo (no Stop) still clears; Stop after the echo works as before", () => {
  const S = globalThis.AgentStop;
  const st = S.createState();
  S.onUserSend(st);
  S.onIncoming(st, { type: "message", id: "u1", from: { role: "user" } });
  assert.equal(st.stopped, null);
  assert.equal(st.awaitingEcho, false);
  S.stop(st);
  assert.equal(st.stopped.userId, "u1");
  assert.equal(st.stoppedIds.u1, true);
});

// ---------- queue cancel keeps a newer draft ----------
test("queue cancel puts the text back WITHOUT overwriting what was typed since", () => {
  const window = {};
  vm.runInContext(src("queue.js"), vm.createContext({ window, Object, String, Date, setTimeout, clearTimeout }), { filename: "queue.js" });
  let box = "new draft";
  const D = { cfg: {}, el: {}, current: () => null, notice() {}, restage() {}, dispatch() {}, button() {},
    setSendBox: (s, t) => { box = t; }, sendBoxText: () => box };
  const Q = window.AgentQueue(D);
  const s = { outbox: [{ id: 7, action: { payload: { activity: { text: "queued one" } } } }] };
  Q.cancel(s, 7);
  assert.equal(box, "queued one\nnew draft");
  box = "";
  s.outbox = [{ id: 8, action: { payload: { activity: { text: "again" } } } }];
  Q.cancel(s, 8);
  assert.equal(box, "again", "empty box: just the cancelled text");
  box = "same";
  s.outbox = [{ id: 9, action: { payload: { activity: { text: "same" } } } }];
  Q.cancel(s, 9);
  assert.equal(box, "same", "no doubling");
});

// ---------- (a), Resend, retry note: wiring in app.js / sessions.js ----------
test("(a) background replies only touch the recent list; Resend skips staged files; retry note uses the real plan", () => {
  const app = src("app.js"), ses = src("sessions.js"), cp = src("copyprompt.js");
  assert.ok(app.includes("rememberSession(s, s !== current);"), "activity handler passes recentOnly for background chats");
  assert.match(ses, /function rememberSession\(s, recentOnly\) \{[\s\S]{0,200}if \(!recentOnly\) \{\s*localStorage\.setItem\(D\.K\.last/);
  assert.ok(cp.includes("channelData: { awResend: true }"));
  assert.ok(app.includes("if (hasStagedFor(s) && !queued && !resent) {"));
  assert.ok(app.includes("queueArtifact(s, f, a2, planBox.sent !== false)"));
  assert.ok(!app.includes("queueArtifact(s, f, a2, true)"), "no hard-coded 'the agent got it'");
  assert.ok(app.includes("sendBoxText: function (s) { return sendBoxText(s); }"), "queue can read the send box");
});

// ---------- (d) partial GraphQL errors ----------
test("(d) GraphQL data + errors = a read error, not an empty day", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ data: { repository: { object: null } }, errors: [{ type: "TIMEOUT", message: "x" }] });
  try {
    const r = await pagedHistory({ LOG_REPO: "o/logs", LOG_REPO_TOKEN: "t" }, { slug: "deepesh", admin: true }, {});
    assert.equal(r.error, "github_read_graphql");
    globalThis.fetch = async () => Response.json({ data: { repository: { object: null } } });
    const ok = await pagedHistory({ LOG_REPO: "o/logs", LOG_REPO_TOKEN: "t" }, { slug: "deepesh", admin: true }, {});
    assert.equal(ok.error, undefined, "no errors + no logs folder = empty, as before");
    assert.deepEqual(ok.items, []);
  } finally {
    globalThis.fetch = real;
  }
});

// ---------- prefs after a logs-repo switch ----------
test("prefs: new logs repo without a file -> the newest copy from LOG_REPOS_OLD (sha null = next save creates)", async () => {
  const real = globalThis.fetch;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
  const seen = [];
  globalThis.fetch = async (url) => {
    url = String(url);
    seen.push(url);
    if (url.includes("/repos/o/new/")) return new Response("{}", { status: 404 });
    if (url.includes("/repos/o/old1/")) return Response.json({ sha: "s1", content: b64({ updatedAt: "2026-12-01T00:00:00Z", otherDevices: false, collapsed: ["Old"] }) });
    if (url.includes("/repos/o/old2/")) return Response.json({ sha: "s2", content: b64({ updatedAt: "2026-12-10T00:00:00Z", otherDevices: true, collapsed: ["Work"] }) });
    if (url.includes("/repos/o/gone/")) return new Response("{}", { status: 404 });
    throw new Error("unexpected " + url);
  };
  try {
    const env = { LOG_REPO: "o/new", LOG_REPO_TOKEN: "t", LOG_REPOS_OLD: "o/gone, o/old1, o/old2" };
    const r = await readPrefs(env, "deepesh");
    assert.equal(r.sha, null);
    assert.equal(r.prefs.otherDevices, true, "newest updatedAt wins");
    assert.deepEqual(r.prefs.collapsed, ["Work"]);
    assert.equal(r.updatedAt, "2026-12-10T00:00:00Z");
    assert.ok(seen.every((u) => u.includes("/contents/prefs/deepesh.json")));
    const none = await readPrefs({ LOG_REPO: "o/new", LOG_REPO_TOKEN: "t" }, "deepesh");
    assert.deepEqual({ sha: none.sha, upd: none.updatedAt, od: none.prefs.otherDevices }, { sha: null, upd: null, od: undefined }, "no old repos = defaults, as before");
  } finally {
    globalThis.fetch = real;
  }
});

// ---------- (c) agent files over the per-call allowance ----------
test("(c) two 1.5 MB agent files (2 MB per call): the next /log call skips the saved one and finishes", async () => {
  _resetRateLimiter();
  _resetPoolCache();
  const real = globalThis.fetch;
  const ORIGIN = "https://silicon-valley-mafia.github.io";
  const ART = "silicon-valley-mafia/agent-webchat-artifcats-1";
  const env = { ALLOWED_ORIGINS: ORIGIN, DIRECTLINE_SECRET: "s", ACCESS_CODE: "open-sesame", LOG_REPO: "silicon-valley-mafia/agent-webchat-logs",
    LOG_REPO_TOKEN: "gh", ARTIFACT_REPO: ART, OWNER_NAME: "Deepesh" };
  const big = (seed) => new Uint8Array(1.5 * 1048576).map((_, i) => (i * seed + 3) & 255);
  const files = { a: big(7), b: big(13) };
  const dl = (id) => "https://directline.botframework.com/attachments/Conv-E/" + id + "/0?t=TOKEN";
  const A = [
    { id: "c|1", type: "message", text: "two files please", timestamp: "2026-12-14T10:00:00Z", from: { id: "dl_u", role: "user" } },
    { id: "c|2", type: "message", text: "here", timestamp: "2026-12-14T10:00:05Z", from: { id: "bot", role: "bot" },
      attachments: [{ contentType: "application/octet-stream", name: "a.bin", contentUrl: dl("a") }, { contentType: "application/octet-stream", name: "b.bin", contentUrl: dl("b") }] },
  ];
  const stored = new Set();
  let puts = [], heads = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.includes("/v3/directline/conversations/") && url.includes("/activities")) return Response.json({ activities: url.includes("watermark=") ? [] : A, watermark: "2" });
    if (url.startsWith("https://directline.botframework.com/attachments/")) {
      const body = files[url.split("/")[5]];
      return new Response(body, { status: 200, headers: { "Content-Length": String(body.length) } });
    }
    const m = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/.exec(url);
    if (m) {
      const key = m[1] + ":" + decodeURIComponent(m[2]);
      if (init.method === "HEAD") { heads.push(key); return new Response(null, { status: stored.has(key) ? 200 : 404 }); }
      assert.equal(init.method, "PUT");
      puts.push(key);
      if (stored.has(key)) return new Response('{"message":"Invalid request.\\n\\n\\"sha\\" wasn\'t supplied."}', { status: 422 });
      stored.add(key);
      return new Response("{}", { status: 201 });
    }
    throw new Error("unexpected fetch " + url);
  };
  const call = async (since) => (await worker.fetch(new Request("https://worker.example/log", { method: "POST",
    headers: { Origin: ORIGIN, "X-Access-Code": "open-sesame", "CF-Connecting-IP": "1.2.3.4", "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId: "Conv-E", since }) }), env)).json();
  try {
    const j1 = await call(0);
    assert.equal(j1.logged, true);
    assert.equal(j1.total, 1, "call 1: file a saved, file b did not fit -> agent message waits");
    assert.equal(j1.more, true);
    const savedA = puts.filter((k) => k.endsWith("-1-a.bin"));
    assert.equal(savedA.length, 1);
    puts = [];
    const j2 = await call(j1.total);
    assert.equal(j2.total, 2, "call 2 finishes the message (it looped forever before)");
    assert.equal(j2.more, false);
    assert.equal(j2.agentFiles.saved, 2);
    assert.ok(heads.some((k) => k.endsWith("-1-a.bin")), "file a checked with HEAD");
    assert.equal(puts.filter((k) => k.endsWith("-1-a.bin")).length, 0, "file a not encoded / PUT again");
    assert.equal(puts.filter((k) => k.endsWith("-2-b.bin")).length, 1, "file b saved");
    const msg = puts.find((k) => k.includes("agent.md"));
    assert.ok(msg, "the agent message file is written");
  } finally {
    globalThis.fetch = real;
  }
});
