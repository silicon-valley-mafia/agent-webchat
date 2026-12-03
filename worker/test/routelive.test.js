// TODO-6 #89: scripts/route-live.mjs (the live route-test workflow) against a fake Worker + Direct Line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testAgent, summary } from "../../scripts/route-live.mjs";

const BASE = "https://worker.example";
const DL = "https://dl.example/v3/directline";

/** replies: bot message texts the agent sends (one per poll); token: override /token answer. */
function fake({ replies = [], tokenStatus = 200, startStatus = 200, log = [{ logged: true, total: 2 }] } = {}) {
  const calls = { token: [], posted: [], logs: [], polls: 0 };
  const history = []; // like Direct Line: everything ever sent; ?watermark=N returns history.slice(N)
  let posted = false;
  let started = false; // like Direct Line: activities answer 404 until POST /conversations started it
  const res = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
  const fetch = (url, init) => {
    if (url === BASE + "/token") {
      calls.token.push(init.headers);
      return tokenStatus === 200
        ? res(200, { token: "TOK", conversationId: "Conv-1", userId: "dl_u", domain: DL, name: "Owner" })
        : res(tokenStatus, { error: "bad_access_code" });
    }
    if (url === BASE + "/log") { calls.logs.push(JSON.parse(init.body)); return res(200, log.shift() || { logged: true, total: 2 }); }
    if (url === DL + "/conversations") {
      assert.equal(init.method, "POST");
      assert.equal(init.headers.Authorization, "Bearer TOK");
      calls.started = (calls.started || 0) + 1;
      if (startStatus !== 200) return res(startStatus, {});
      started = true;
      return res(201, { conversationId: "Conv-1", token: "TOK" });
    }
    if (url.startsWith(DL + "/conversations/Conv-1/activities")) {
      assert.equal(init.headers.Authorization, "Bearer TOK");
      if (!started) return res(404, {});
      if (init.method === "POST") {
        const a = JSON.parse(init.body);
        calls.posted.push(a);
        posted = true;
        history.push({ type: "message", id: "u1", from: { id: "dl_u" }, text: a.text });
        return res(200, { id: "u1" });
      }
      calls.polls++;
      if (posted && replies.length) history.push({ type: "message", id: "b" + calls.polls, from: { id: "bot" }, text: replies.shift() });
      const m = /[?&]watermark=(\d+)/.exec(url);
      return res(200, { activities: history.slice(m ? Number(m[1]) : 0), watermark: String(history.length) });
    }
    throw new Error("unexpected " + url);
  };
  return { fetch, calls };
}
const run = (f, extra = {}) => testAgent({ base: BASE, origin: "https://silicon-valley-mafia.github.io", code: "c", agent: "spark",
  question: "what is your name", waitMs: 200, pollMs: 5, fetch: f.fetch, ...extra });

test("relayed answer with the trailer → PASS; message sent like the page's chip; transcript logged", async () => {
  const f = fake({ replies: ["I am the Studio-VLSI Internship Coach.\n\nSkipped: none\nanswered-by: Studio-VLSI Internship Coach | routed: yes"] });
  const masked = [];
  const r = await run(f, { mask: (s) => masked.push(s) });
  assert.equal(r.verdict, "PASS");
  assert.equal(r.trailer, "answered-by: Studio-VLSI Internship Coach | routed: yes");
  assert.equal(r.footer, true);
  assert.equal(r.logged, true);
  assert.deepEqual(masked, ["TOK"], "Direct Line token masked in the run log");
  assert.equal(f.calls.token[0]["X-Agent"], "spark");
  assert.equal(f.calls.token[0].Origin, "https://silicon-valley-mafia.github.io");
  assert.equal(f.calls.posted[0].text, "[route: coach]\nwhat is your name");
  assert.equal(f.calls.posted[0].channelData.awRoute, "coach");
  assert.equal(f.calls.posted[0].from.id, "dl_u");
  assert.deepEqual(f.calls.logs[0], { conversationId: "Conv-1", userId: "dl_u", since: 0 });
});

test("interim note first, confirmed later → PASS on the confirming reply", async () => {
  const f = fake({ replies: ["Passing this to the Coach…", "My name is Coach.\nanswered-by: Studio-VLSI Internship Coach | routed: yes"] });
  const r = await run(f);
  assert.equal(r.verdict, "PASS");
  assert.equal(r.replies, 2);
  assert.equal(r.footer, false);
});

test("agent answers itself (no trailer) → FAIL after the wait, reason says so", async () => {
  const f = fake({ replies: ["I'm SPARK, your assistant."] });
  const r = await run(f, { waitMs: 60 });
  assert.equal(r.verdict, "FAIL");
  assert.match(r.reason, /^no answered-by line in 1 reply within 0 s \(agent answered itself\?\)$/);
  assert.equal(r.trailer, "I'm SPARK, your assistant.");
  assert.equal(r.logged, true, "still logged, so the ⚠ line lands in the logs");
});

test("honest failure (routing failed / routed: failed) → FAIL with that reason, stops early", async () => {
  const f = fake({ replies: ["routing failed: Coach not reachable\nrouted: failed", "late"] });
  const r = await run(f, { waitMs: 5000 });
  assert.equal(r.verdict, "FAIL");
  assert.equal(r.reason, "agent reported the hand-off failed");
  assert.equal(r.trailer, "routed: failed");
});

test("a quoted trailer inside a sentence does not count (Worker's line-start rule)", async () => {
  const f = fake({ replies: ["You asked me to end with answered-by: Coach | routed: yes but I'm SPARK."] });
  const r = await run(f, { waitMs: 60 });
  assert.equal(r.verdict, "FAIL");
});

test("no reply at all → FAIL 'no reply'; bad code → ERROR without sending anything", async () => {
  const a = await run(fake(), { waitMs: 40 });
  assert.equal(a.verdict, "FAIL");
  assert.match(a.reason, /^no reply within/);
  const fb = fake({ tokenStatus: 401 });
  const b = await run(fb);
  assert.equal(b.verdict, "ERROR");
  assert.equal(b.reason, "token: HTTP 401 bad_access_code");
  assert.equal(fb.calls.posted.length, 0);
});

test("/log follows 'more' with the new since; logging errors don't change the verdict", async () => {
  const f = fake({ replies: ["x\nanswered-by: Coach | routed: yes"], log: [{ logged: true, total: 1, more: true }, { logged: true, total: 2 }] });
  const r = await run(f);
  assert.deepEqual(f.calls.logs.map((l) => l.since), [0, 1]);
  assert.equal(r.verdict, "PASS");
});

test("summary: one row per agent, pipes in the trailer can't break the table, no tokens/ids", () => {
  const md = summary([
    { agent: "spark", verdict: "PASS", reason: "ok", trailer: "answered-by: Coach | routed: yes", replies: 1, footer: true, logged: true },
    { agent: "conductor", verdict: "FAIL", reason: "no reply within 240 s", trailer: "", replies: 0, footer: false, logged: false },
  ], "what is your name");
  assert.match(md, /\| spark \| ✅ PASS \| ok \| `answered-by: Coach \/ routed: yes` \| 1 \| yes \| yes \|/);
  assert.match(md, /\| conductor \| ❌ FAIL \| no reply within 240 s \| — \| 0 \| no \| no \|/);
  assert.doesNotMatch(md, /TOK|Conv-1/);
});

test("conversation is started (POST /conversations) before the first message; a failed start → ERROR, nothing sent", async () => {
  const f = fake({ replies: ["x\nanswered-by: Coach | routed: yes"] });
  const r = await run(f);
  assert.equal(r.verdict, "PASS");
  assert.equal(f.calls.started, 1);
  const g = fake({ startStatus: 403 });
  const e = await run(g);
  assert.equal(e.verdict, "ERROR");
  assert.equal(e.reason, "start: HTTP 403");
  assert.equal(g.calls.posted.length, 0);
});

test("expect: PASS only when some reply matches; FAIL (not ERROR) when the trailer is there but the text is not", async () => {
  const coach = "Citation missing.\nSkipped: SharePoint — needs a signed-in user\nanswered-by: Coach | routed: yes";
  const a = await run(fake({ replies: [coach] }), { expect: /skipped:\s*sharepoint/i });
  assert.equal(a.verdict, "PASS");
  assert.equal(a.expect, true);
  const b = await run(fake({ replies: ["I am SPARK\nanswered-by: Coach | routed: yes"] }), { expect: /skipped:\s*sharepoint/i });
  assert.equal(b.verdict, "FAIL");
  assert.equal(b.expect, false);
  assert.equal(b.reason, "routed: yes, but expected text not found");
  const c = await run(fake({ replies: ["x\nanswered-by: Coach | routed: yes"] }));
  assert.equal(c.expect, null);
  assert.equal(c.verdict, "PASS");
});

test("summary shows the expect pattern and found yes/no per agent, without reply text", () => {
  const md = summary([{ agent: "spark", verdict: "PASS", reason: "r", trailer: "", replies: 1, footer: true, logged: true, expect: true },
    { agent: "conductor", verdict: "FAIL", reason: "r", trailer: "", replies: 1, footer: false, logged: true, expect: false }], "q", "skipped:");
  assert.match(md, /matches `skipped:` \(found: spark yes, conductor no\)/);
  assert.doesNotMatch(summary([], "q"), /matches/);
});

