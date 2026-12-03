// TODO-6 #89: live route test. For each agent: start a chat through the Worker (owner code, X-Agent), send
// "[route: coach]\n<question>" exactly like the page's ➡ Pass on to Coach chip, wait for the replies, judge them with
// the Worker's own rules (worker/src/routecheck.js), then call /log so the transcript + route-check lines are written
// to the logs repo like a normal chat. Prints only verdicts and the trailer line — never tokens, conversation ids or
// the reply body (the run log of this public repo is public).
import { routeNotes } from "../worker/src/routecheck.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastLine = (s) => String(s || "").split("\n").map((l) => l.trim()).filter(Boolean).pop() || "";
const short = (s, n = 160) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/**
 * opts: { base, origin, code, agent, question, route = "coach", waitMs, pollMs, fetch, mask(str) }
 * -> { agent, verdict: "PASS" | "FAIL" | "ERROR", reason, replies, trailer, footer, logged, routeCheck }
 */
export async function testAgent(opts) {
  const f = opts.fetch || fetch;
  const route = opts.route || "coach";
  const pollMs = opts.pollMs ?? 3000;
  const res = { agent: opts.agent, verdict: "ERROR", reason: "", replies: 0, trailer: "", footer: false, logged: false, routeCheck: null, expect: null };
  const worker = (path, body) =>
    f(opts.base + path, {
      method: "POST",
      headers: { Origin: opts.origin, "X-Access-Code": opts.code, "X-Agent": opts.agent, "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });

  let t;
  try {
    const r = await worker("/token");
    t = await r.json();
    if (!r.ok || !t.token) { res.reason = "token: HTTP " + r.status + " " + (t.error || ""); return res; }
  } catch (e) { res.reason = "token: " + e.message; return res; }
  if (opts.mask) opts.mask(t.token);
  // The token from /token only reserves the conversation; Web Chat starts it with POST /conversations before the
  // first message (without this, posting an activity answers 404 — seen in the first live run, 2026-12-03).
  try {
    const st = await f(t.domain + "/conversations", { method: "POST", headers: { Authorization: "Bearer " + t.token, "Content-Type": "application/json" } });
    if (!st.ok) { res.reason = "start: HTTP " + st.status; return res; }
    const sj = await st.json().catch(() => ({}));
    if (sj && sj.token && sj.token !== t.token) { t.token = sj.token; if (opts.mask) opts.mask(t.token); }
  } catch (e) { res.reason = "start: " + e.message; return res; }
  const dl = (path, init) => f(t.domain + "/conversations/" + encodeURIComponent(t.conversationId) + path,
    Object.assign({}, init, { headers: Object.assign({ Authorization: "Bearer " + t.token, "Content-Type": "application/json" }, (init && init.headers) || {}) }));

  const text = "[route: " + route + "]\n" + opts.question;
  try {
    const p = await dl("/activities", { method: "POST", body: JSON.stringify({ type: "message", from: { id: t.userId, name: t.name || "route-test" }, text, channelData: { awRoute: route, awRouteTest: true } }) });
    if (!p.ok) { res.reason = "send: HTTP " + p.status; return res; }
  } catch (e) { res.reason = "send: " + e.message; return res; }

  const isUser = (a) => !!(a && a.from && a.from.id === t.userId);
  const msgs = [];
  let watermark = "", verdict = null;
  const deadline = Date.now() + opts.waitMs;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    let j;
    try {
      const g = await dl("/activities" + (watermark ? "?watermark=" + encodeURIComponent(watermark) : ""), { method: "GET" });
      if (!g.ok) continue;
      j = await g.json();
    } catch (e) { continue; }
    if (j.watermark) watermark = j.watermark;
    for (const a of j.activities || []) if (a.type === "message") msgs.push(a);
    const { notes, turns } = routeNotes(msgs, isUser, opts.agent);
    const turn = turns[0];
    if (!turn) continue;
    res.replies = turn.replies;
    const hit = notes.map((n, i) => ({ n, i })).filter((x) => x.n && (x.n.ok || x.n.failed)).pop();
    if (hit) {
      verdict = hit.n.ok ? "PASS" : "FAIL";
      res.trailer = short(lastLine(msgs[hit.i].text));
      res.footer = !!hit.n.footer;
      res.reason = hit.n.ok ? "answered-by … routed: yes" : "agent reported the hand-off failed";
      // Optional stronger proof that the Coach (not the calling agent) wrote the answer: a pattern only the Coach's
      // reply would contain (asked for by the Coach, 2026-12-03). Checked over all agent replies of the routed turn;
      // only "found / not found" is reported, never reply text.
      if (opts.expect) {
        const bot = msgs.filter((a) => !isUser(a));
        res.expect = bot.some((a) => opts.expect.test(String(a.text || "")));
        if (verdict === "PASS" && !res.expect) { verdict = "FAIL"; res.reason = "routed: yes, but expected text not found"; }
      }
      break;
    }
  }
  if (!verdict) {
    verdict = "FAIL";
    const bot = msgs.filter((a) => !isUser(a));
    res.reason = bot.length
      ? "no answered-by line in " + bot.length + " repl" + (bot.length === 1 ? "y" : "ies") + " within " + Math.round(opts.waitMs / 1000) + " s (agent answered itself?)"
      : "no reply within " + Math.round(opts.waitMs / 1000) + " s";
    if (bot.length) res.trailer = short(lastLine(bot[bot.length - 1].text));
  }
  res.verdict = verdict;

  // Write the transcript like the page does (since = 0, then follow "more").
  try {
    let since = 0;
    for (let i = 0; i < 5; i++) {
      const r = await worker("/log", { conversationId: t.conversationId, userId: t.userId, since });
      const j = await r.json();
      if (!j.logged) break;
      res.logged = true;
      if (j.routeCheck) res.routeCheck = j.routeCheck;
      since = j.total;
      if (!j.more) break;
    }
  } catch (e) { /* logging is a bonus; the verdict stands */ }
  return res;
}

export function summary(results, question, expectSrc) {
  const rows = results.map((r) =>
    "| " + r.agent + " | " + (r.verdict === "PASS" ? "✅ PASS" : r.verdict === "FAIL" ? "❌ FAIL" : "⚠ ERROR") + " | " + r.reason + " | " +
    (r.trailer ? "`" + r.trailer.replace(/[|`]/g, "/") + "`" : "—") + " | " + r.replies + " | " + (r.footer ? "yes" : "no") + " | " + (r.logged ? "yes" : "no") + " |");
  return ["## Live route test (#89)", "", "Question: `[route: coach]` + `" + question.replace(/`/g, "'") + "`", "",
    "| Agent | Result | Why | Last line of the deciding reply | Replies | Coach \"Skipped:\" footer | Logged |", "|---|---|---|---|---|---|---|",
    ...rows, "", "PASS = a reply ends with `answered-by: … | routed: yes` (same rule as the log's route check)" +
    (expectSrc ? " AND some reply matches `" + expectSrc.replace(/`/g, "'") + "` (found: " + results.map((r) => r.agent + " " + (r.expect === true ? "yes" : r.expect === false ? "no" : "—")).join(", ") + ")" : "") +
    ". The full transcript is in the logs repo (owner's chats)."].join("\n");
}

async function main() {
  const fs = await import("node:fs");
  const cfg = fs.readFileSync(new URL("../web/config.js", import.meta.url), "utf8");
  const ep = /tokenEndpoint:\s*"([^"]+)\/token"/.exec(cfg);
  if (!ep) throw new Error("tokenEndpoint not found in web/config.js");
  const code = process.env.ACCESS_CODE || "";
  if (!code) throw new Error("ACCESS_CODE secret missing (run on main, environment agent-webchat-cloudflare-worker)");
  const agents = String(process.env.AGENTS || "spark,conductor").split(",").map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z0-9][a-z0-9_-]{0,31}$/.test(s));
  const question = String(process.env.QUESTION || "what is your name").replace(/[\r\n]+/g, " ").slice(0, 300);
  const expectSrc = String(process.env.EXPECT || "").trim().slice(0, 200);
  let expect = null;
  if (expectSrc) { try { expect = new RegExp(expectSrc, "i"); } catch (e) { throw new Error("expect is not a valid pattern: " + e.message); } }
  const waitMs = Math.min(Math.max(parseInt(process.env.WAIT_SECONDS || "240", 10) || 240, 30), 600) * 1000;
  const mask = (s) => process.stdout.write("::add-mask::" + s + "\n");
  const results = [];
  for (const agent of agents) {
    const r = await testAgent({ base: ep[1], origin: "https://silicon-valley-mafia.github.io", code, agent, question, waitMs, mask, expect });
    console.log(agent + ": " + r.verdict + " — " + r.reason);
    results.push(r);
  }
  const md = summary(results, question, expectSrc);
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
  if (!results.length || results.some((r) => r.verdict !== "PASS")) process.exitCode = 1;
}

if (import.meta.url === "file://" + process.argv[1]) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
