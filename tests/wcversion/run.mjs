// Web Chat version test (Deepesh 2026-12-14 05:09 IST: "add a test access code and test by yourself").
// Opens the LIVE chat page (real origin, real Worker, real agent) in Chromium with a temporary test code and, for each
// version, swaps the pinned 4.18.0 bundle for that version's npm bundle (same URL, so the page's CSP is unchanged).
// Per version: Web Chat loads, the chat starts, a typed message goes out, the agent reply shows on screen, no page errors.
// env: TEST_CODE (masked), VERSIONS ("4.18.0,4.19.2"; 4.18.0 = control, not swapped), PLAYWRIGHT_MODULE, OUT (dir).
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const PAGE = "https://silicon-valley-mafia.github.io/agent-webchat/";
const PINNED = "https://cdn.botframework.com/botframework-webchat/4.18.0/webchat.js";
const CODE = process.env.TEST_CODE || "";
const VERSIONS = String(process.env.VERSIONS || "4.18.0,4.19.2").split(",").map((s) => s.trim()).filter(Boolean);
const OUT = process.env.OUT || "wcversion-report";
fs.mkdirSync(OUT, { recursive: true });
if (!CODE) { console.error("TEST_CODE missing"); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function bundle(v) {
  const r = await fetch(`https://unpkg.com/botframework-webchat@${v}/dist/webchat.js`);
  if (!r.ok) throw new Error(`unpkg ${v}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
// Page-side checks are FUNCTIONS: the page CSP has no unsafe-eval, so string predicates throw EvalError (run 49180848049)
const countIn = (role) => (window.__agentWebchat.cur().store.getState().activities || []).filter((a) => a.type === "message" && a.from && a.from.role === role).length;
const moreUsers = (n) => (window.__agentWebchat.cur().store.getState().activities || []).filter((a) => a.type === "message" && a.from && a.from.role === "user").length > n;
const lastBotAfter = (n) => {
  const b = (window.__agentWebchat.cur().store.getState().activities || []).filter((a) => a.type === "message" && a.from && a.from.role === "bot" && (a.text || (a.attachments || []).length));
  return b.length > n ? String(b[b.length - 1].text || "[attachment]").slice(0, 80) : false;
};

async function one(browser, v) {
  const res = { version: v, steps: [], errors: [], ok: false };
  const step = (s) => { res.steps.push(s); console.log(`[${v}] ${s}`); };
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => res.errors.push("pageerror: " + String((e && e.message) || e).slice(0, 300)));
  page.on("console", (m) => { if (m.type() === "error") res.errors.push("console: " + m.text().slice(0, 300)); });
  // which URL failed (console only says "status of 503"); query strings dropped so nothing secret is printed
  page.on("response", (r) => { if (r.status() >= 400) res.steps.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().split("?")[0].slice(0, 120)}`); });
  if (v !== "4.18.0") {
    const body = await bundle(v);
    await page.route(PINNED, (route) => route.fulfill({ status: 200, contentType: "application/javascript", headers: { "access-control-allow-origin": "*" }, body }));
    step(`bundle ${v} swapped in (${body.length} bytes)`);
  } else step("control: pinned 4.18.0");
  try {
    await page.goto(PAGE + "?t=" + Date.now(), { waitUntil: "load", timeout: 60000 });
    const ver = await page.evaluate(() => {
      if (!window.WebChat) return "";
      const m = document.querySelector('meta[name="botframework-webchat:bundle:version"]');
      return (m && m.content) || "loaded";
    });
    if (!ver) throw new Error("window.WebChat not loaded");
    step("Web Chat loaded (" + ver + ")");
    await page.fill("#code", CODE);
    await page.click("#gate button[type=submit]");
    await page.waitForFunction(() => { const a = window.__agentWebchat; const s = a && a.cur && a.cur(); return !!(s && s.store && s.conversationId); }, null, { timeout: 60000 });
    step("chat started");
    const box = page.locator("#chatwrap textarea, #chatwrap input[type=text]").first();
    await box.waitFor({ state: "visible", timeout: 30000 });
    await sleep(3000);
    const bots0 = await page.evaluate(countIn, "bot");
    const users0 = await page.evaluate(countIn, "user");
    const domBots0 = await page.evaluate(() => document.querySelectorAll("#chatwrap .webchat__bubble:not(.webchat__bubble--from-user)").length);
    await box.click();
    await box.fill("Automated Web Chat version test (" + v + "). Please reply with one short sentence.");
    await box.press("Enter");
    try {
      await page.waitForFunction(moreUsers, users0, { timeout: 15000 });
      step("message sent by typing + Enter");
    } catch (e) {
      throw new Error("typed message did not go out (send box broken in this version)");
    }
    const h = await page.waitForFunction(lastBotAfter, bots0, { timeout: 180000, polling: 1000 });
    const reply = await h.jsonValue();
    step("agent replied");
    // on screen = one more rendered agent bubble than before sending (text matching was fragile: markdown, links)
    await page.waitForFunction((n) => document.querySelectorAll("#chatwrap .webchat__bubble:not(.webchat__bubble--from-user)").length > n, domBots0, { timeout: 30000 });
    step("reply visible on screen");
    const n = await page.evaluate(() => document.querySelectorAll("#chatwrap .webchat__bubble").length);
    step(`bubbles with 4.18 class names: ${n} (wccompat)`);
    if (!n) res.errors.push("no .webchat__bubble elements - wccompat class mapping missing");
    const real = res.errors.filter((e) => !/favicon|ERR_BLOCKED_BY_CLIENT/i.test(e));
    res.ok = real.length === 0;
    if (!res.ok) step("page errors seen - see list");
  } catch (e) {
    res.errors.push("FAIL: " + String((e && e.message) || e).slice(0, 300));
    step("failed: " + String((e && e.message) || e).slice(0, 160));
  }
  await page.screenshot({ path: `${OUT}/${v}.png` }).catch(() => {});
  await ctx.close();
  return res;
}

const browser = await pw.chromium.launch();
const results = [];
for (const v of VERSIONS) results.push(await one(browser, v));
await browser.close();
fs.writeFileSync(`${OUT}/result.json`, JSON.stringify(results, null, 2));
const lines = ["### Web Chat version test (live page, real agent)", "", "| Version | Result | Steps | Errors |", "|---|---|---|---|"];
for (const r of results) lines.push(`| ${r.version} | ${r.ok ? "PASS" : "FAIL"} | ${r.steps.join("; ").replace(/\|/g, "/")} | ${r.errors.length ? r.errors.map((e) => e.replace(/\|/g, "/")).join("<br>").slice(0, 900) : "none"} |`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
console.log(lines.join("\n"));
process.exit(results.every((r) => r.ok) ? 0 : 1);
