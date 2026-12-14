// Web Chat version test (Deepesh 2026-12-14 05:09 IST: "add a test access code and test by yourself").
// Opens the LIVE chat page (real origin, real Worker, real agent) in Chromium with a temporary test code and, for each
// version, swaps the pinned 4.18.0 bundle for that version's npm bundle (same URL, so the page's CSP is unchanged).
// Per version: Web Chat loads, the chat starts, a typed message goes out, the agent reply shows on screen, no page errors.
// env: TEST_CODE (masked), VERSIONS (comma list, default all modes below), PLAYWRIGHT_MODULE, OUT (dir).
// Modes: 4.18.0 = control (what the page pins); <x.y.z> = that npm build in the pinned slot; latest = Microsoft's
// /latest/ in the pinned slot; nobf = Microsoft CDN down (fallback must work); lastresort = only unpkg 4.19.2 reachable.
// addons = every Mermaid / KaTeX file on every download site with the expected SRI fingerprint (no browser).
// behaviour = the agent-review fixes on the live page (watcher, dialogs, timer, Esc, sidebar focus, drafts, Mermaid draw).
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const PAGE = "https://silicon-valley-mafia.github.io/agent-webchat/";
const PINNED = "https://cdn.botframework.com/botframework-webchat/4.18.0/webchat.js";
const CODE = process.env.TEST_CODE || "";
const VERSIONS = String(process.env.VERSIONS || "4.18.0,4.19.2,latest,nobf,lastresort,addons,behaviour").split(",").map((s) => s.trim()).filter(Boolean);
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
  // URLs this test blocks on purpose (nobf / lastresort): the browser's own "Failed to load resource" for them is expected
  const blocked = new Set();
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const at = String((m.location() && m.location().url) || "");
    if (/Failed to load resource/i.test(m.text()) && blocked.has(at)) return;
    res.errors.push("console: " + m.text().slice(0, 200) + (at ? " @ " + at.split("?")[0].slice(0, 100) : ""));
  });
  // which URL failed (console only says "status of 503"); query strings dropped so nothing secret is printed
  page.on("response", (r) => { if (r.status() >= 400) res.steps.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().split("?")[0].slice(0, 120)}`); });
  // which Web Chat bundle the page really ran (first webchat.js that answered 200)
  page.on("response", (r) => { if (/webchat\.js$/.test(r.url().split("?")[0]) && r.status() === 200 && !res.loadedFrom) res.loadedFrom = r.url(); });
  const fulfil = (body) => (route) => route.fulfill({ status: 200, contentType: "application/javascript", headers: { "access-control-allow-origin": "*" }, body });
  if (v === "4.18.0") step("control: pinned 4.18.0");
  else if (v === "latest") {
    // what Microsoft serves as /latest/ TODAY, run in the pinned slot (catches a breaking /latest/ before it reaches us)
    const r = await fetch("https://cdn.botframework.com/botframework-webchat/latest/webchat.js");
    if (!r.ok) throw new Error("botframework /latest/: HTTP " + r.status);
    const body = Buffer.from(await r.arrayBuffer());
    await page.route(PINNED, fulfil(body));
    step(`Microsoft /latest/ swapped in (${body.length} bytes)`);
  } else if (v === "nobf") {
    // Microsoft's CDN completely down -> wcfallback.js must bring Web Chat from another CDN
    await page.route("https://cdn.botframework.com/**", (route) => { blocked.add(route.request().url()); return route.abort(); });
    step("cdn.botframework.com blocked");
  } else if (v === "lastresort") {
    // every 4.18 source down -> only the unpkg 4.19.2 last resort may answer
    await page.route(/botframework-webchat.*webchat\.js/, (route) => {
      if (route.request().url().includes("@4.19.2")) return route.continue();
      blocked.add(route.request().url());
      return route.abort();
    });
    step("every Web Chat source blocked except unpkg 4.19.2");
  } else {
    const body = await bundle(v);
    await page.route(PINNED, fulfil(body));
    step(`bundle ${v} swapped in (${body.length} bytes)`);
  }
  try {
    await page.goto(PAGE + "?t=" + Date.now(), { waitUntil: "load", timeout: 60000 });
    const ver = await page.evaluate(() => {
      if (!window.WebChat) return "";
      const m = document.querySelector('meta[name="botframework-webchat:bundle:version"]');
      return (m && m.content) || "loaded";
    });
    if (!ver) throw new Error("window.WebChat not loaded");
    step("Web Chat loaded (" + ver + ") from " + String(res.loadedFrom || "?").replace(/^https:\/\//, ""));
    if (v === "nobf" && /cdn\.botframework\.com/.test(res.loadedFrom || "")) throw new Error("nobf: still loaded from Microsoft CDN");
    if (v === "lastresort" && !/@4\.19\.2/.test(res.loadedFrom || "")) throw new Error("lastresort: did not load unpkg 4.19.2");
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
// "addons" mode (2026-12-14): every Mermaid / KaTeX file the page may load must still be on EVERY download site with
// the exact SRI fingerprint web/gfm.js expects - a site that drops or changes a file fails here, not on your screen.
async function addons() {
  const res = { version: "addons", steps: [], errors: [], ok: false };
  const g = fs.readFileSync(new URL("../../web/gfm.js", import.meta.url), "utf8");
  const hosts = Object.fromEntries([...g.matchAll(/(jsdelivr|unpkg): "(https:\/\/[^"]+)"/g)].map((m) => [m[1], m[2]]));
  const files = [...g.matchAll(/lib\("([^"]+)", "sha256-([^"]+)"\)/g)].map((m) => ({ path: m[1], sri: m[2] }));
  if (!files.length || Object.keys(hosts).length < 2) res.errors.push("could not read the file list / sites from web/gfm.js");
  const { createHash } = await import("node:crypto");
  for (const f of files) for (const [k, base] of Object.entries(hosts)) {
    try {
      const r = await fetch(base + f.path);
      const b = Buffer.from(await r.arrayBuffer());
      const got = createHash("sha256").update(b).digest("base64");
      if (!r.ok) res.errors.push(`${k} ${f.path}: HTTP ${r.status}`);
      else if (got !== f.sri) res.errors.push(`${k} ${f.path}: fingerprint changed`);
      else res.steps.push(`${k} ${f.path.split("/")[0]} ok`);
    } catch (e) { res.errors.push(`${k} ${f.path}: ${String((e && e.message) || e).slice(0, 100)}`); }
  }
  res.ok = res.errors.length === 0;
  return res;
}

// "behaviour" mode (2026-12-14, Deepesh: "verify all the fixes"): the agent-review fixes on the LIVE page in a real
// browser - shared page watcher, dialog focus (aria-modal, Tab trap, focus back), silent working timer + spoken note,
// Esc in an open panel does not Stop the reply, sidebar keeps focus while it repaints, reduced motion, sent text is
// not kept as a draft, and a Mermaid diagram really draws with the pinned version (SRI + render).
async function behaviour(browser) {
  const res = { version: "behaviour", steps: [], errors: [], ok: false };
  const step = (s) => { res.steps.push(s); console.log(`[behaviour] ${s}`); };
  const check = (name, ok, detail) => {
    step(`${ok ? "ok" : "FAIL"} ${name}${detail ? " (" + detail + ")" : ""}`);
    if (!ok) res.errors.push("check failed: " + name + (detail ? " - " + detail : ""));
  };
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => res.errors.push("pageerror: " + String((e && e.message) || e).slice(0, 300)));
  page.on("console", (m) => { if (m.type() === "error") res.errors.push("console: " + m.text().slice(0, 200)); });
  const mm = [];
  page.on("response", (r) => { if (/mermaid@/.test(r.url())) mm.push(r.status() + " " + r.url().split("?")[0].replace(/^https:\/\//, "")); });
  const inPanel = () => { const p = document.getElementById("pinpanel"); return !!(p && p.contains(document.activeElement)); };
  try {
    await page.goto(PAGE + "?t=" + Date.now(), { waitUntil: "load", timeout: 60000 });
    await page.fill("#code", CODE);
    await page.click("#gate button[type=submit]");
    await page.waitForFunction(() => { const a = window.__agentWebchat; const s = a && a.cur && a.cur(); return !!(s && s.store && s.conversationId); }, null, { timeout: 60000 });
    step("chat started");
    const box = page.locator("#chatwrap textarea, #chatwrap input[type=text]").first();
    await box.waitFor({ state: "visible", timeout: 30000 });
    await sleep(3000);

    const w = await page.evaluate(() => {
      const ws = document.getElementById("workstate");
      return { dom: !!window.AgentDom, subs: window.AgentDom ? window.AgentDom.count() : 0, dlg: !!window.AgentDialogs,
        role: ws && ws.getAttribute("role"), live: ws && ws.getAttribute("aria-live") };
    });
    check("one shared page watcher, 8+ modules on it", w.dom && w.subs >= 8, w.subs + " subscribers");
    check("dialog helper loaded", w.dlg);
    check("working counter is a silent timer", w.role === "timer" && w.live === "off", `role=${w.role} aria-live=${w.live}`);

    // dialogs: the pinned-text panel
    await page.click("#pinbtn");
    await page.waitForSelector("#pinpanel", { timeout: 10000 });
    await sleep(400);
    const d = await page.evaluate(() => ({ modal: document.getElementById("pinpanel").getAttribute("aria-modal") }));
    check("panel is aria-modal", d.modal === "true", "aria-modal=" + d.modal);
    check("focus moved into the panel", await page.evaluate(inPanel));
    let out = 0;
    for (let i = 0; i < 12; i++) { await page.keyboard.press("Tab"); if (!(await page.evaluate(inPanel))) out++; }
    for (let i = 0; i < 6; i++) { await page.keyboard.press("Shift+Tab"); if (!(await page.evaluate(inPanel))) out++; }
    check("Tab / Shift+Tab stay inside the panel", out === 0, out + " escapes in 18 presses");
    await page.locator("#pinpanel button", { hasText: "Close" }).first().click();
    await sleep(500);
    const back = await page.evaluate(() => (document.activeElement && document.activeElement.id) || document.activeElement.tagName);
    check("closing gives focus back to the button that opened it", back === "pinbtn", "focus on " + back);

    // a reply while a panel is open + Esc; sidebar focus; reduced motion; spoken note
    const users0 = await page.evaluate(countIn, "user");
    const bots0 = await page.evaluate(countIn, "bot");
    const dom0 = await page.evaluate(() => document.querySelectorAll("#chatwrap .webchat__bubble:not(.webchat__bubble--from-user)").length);
    await box.click();
    await box.fill("Automated behaviour check. Please think for a moment, then reply with one short sentence.");
    await box.press("Enter");
    await page.waitForFunction(moreUsers, users0, { timeout: 15000 });
    step("message sent");
    let working = true;
    try { await page.waitForFunction(() => { const s = window.__agentWebchat.cur(); return !!(s && s.pendingSince); }, null, { timeout: 5000 }); }
    catch (e) { working = false; step("reply came before the working checks could run - those are skipped"); }
    if (working) {
      const note = await page.evaluate(() => (document.getElementById("worknote") || {}).textContent || "");
      check("spoken note says the agent is working, without a seconds count", /Agent is working/.test(note) && !/\d+s\b/.test(note), JSON.stringify(note));
      const anim = await page.evaluate(() => { const r = document.querySelector("#rail .railwork"); return r ? getComputedStyle(r).animationName : "no working row"; });
      if (anim === "no working row") step("no working dot in the sidebar to check (sidebar closed?)");
      else check("pulsing dot is still with reduced motion", anim === "none", "animation-name " + anim);
      const key = await page.evaluate(() => { const r = document.querySelector("#rail .railrow[data-key]"); if (!r || !r.offsetParent) return null; r.focus(); return r.getAttribute("data-key"); });
      if (!key) step("sidebar not visible - focus check skipped");
      else {
        await sleep(4500); // the sidebar repaints every 2 s while a chat works
        const now = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute("data-key"));
        check("sidebar keeps keyboard focus while it repaints", now === key, "focused " + now);
      }
      await page.click("#pinbtn");
      await page.waitForSelector("#pinpanel", { timeout: 10000 });
      await page.keyboard.press("Escape");
      step("Esc pressed with the panel open while the agent works");
      await sleep(500);
      if (await page.$("#pinpanel")) await page.locator("#pinpanel button", { hasText: "Close" }).first().click().catch(() => {});
    }
    await page.waitForFunction(lastBotAfter, bots0, { timeout: 180000, polling: 1000 });
    await page.waitForFunction((n) => document.querySelectorAll("#chatwrap .webchat__bubble:not(.webchat__bubble--from-user)").length > n, dom0, { timeout: 30000 })
      .then(() => check("reply shown (Esc in the panel did not Stop it)", true), () => check("reply shown (Esc in the panel did not Stop it)", false, "no new agent bubble on screen"));
    if (working) {
      const fin = await page.waitForFunction(() => /Agent finished/.test((document.getElementById("worknote") || {}).textContent || ""), null, { timeout: 8000 }).then(() => true, () => false);
      check("spoken note says \"Agent finished\"", fin);
    }
    const dr = await page.evaluate(() => { const c = window.__agentWebchat.cur().conversationId; return { ls: localStorage.getItem("agentDraft:" + c), ss: sessionStorage.getItem("agentDraft:" + c) }; });
    check("sent text is not kept as a draft", !dr.ls && !dr.ss, JSON.stringify(dr));

    // Mermaid: a diagram block in a reply is drawn by the pinned, fingerprinted version
    await page.evaluate(() => {
      const b = [...document.querySelectorAll("#chatwrap .webchat__bubble:not(.webchat__bubble--from-user) .webchat__bubble__content")].pop();
      const pre = document.createElement("pre");
      pre.setAttribute("data-lang", "mermaid");
      pre.id = "aw-behaviour-mmd";
      const code = document.createElement("code");
      code.textContent = "graph TD\n  A[Start] --> B[Done]";
      pre.appendChild(code);
      b.appendChild(pre);
    });
    const drawn = await page.waitForFunction(() => { const p = document.getElementById("aw-behaviour-mmd"); const box = p && p.previousSibling; return !!(box && box.classList && box.classList.contains("aw-mermaid") && box.querySelector("svg")); }, null, { timeout: 60000 }).then(() => true, () => false);
    check("Mermaid diagram drawn (found by the shared watcher, loaded with SRI)", drawn, mm.join(", ") || "no Mermaid request seen");
    check("Mermaid came from the pinned 11.17.2", mm.some((u) => /^200 .*mermaid@11\.17\.2\//.test(u)), mm.join(", "));

    const real = res.errors.filter((e) => !/favicon|ERR_BLOCKED_BY_CLIENT/i.test(e));
    res.errors = real;
    res.ok = real.length === 0;
  } catch (e) {
    res.errors.push("FAIL: " + String((e && e.message) || e).slice(0, 300));
    step("failed: " + String((e && e.message) || e).slice(0, 160));
  }
  await page.screenshot({ path: `${OUT}/behaviour.png` }).catch(() => {});
  await ctx.close();
  return res;
}

for (const v of VERSIONS) {
  if (v === "addons") { results.push(await addons()); continue; }
  if (v === "behaviour") { results.push(await behaviour(browser)); continue; }
  try { results.push(await one(browser, v)); }
  catch (e) { results.push({ version: v, steps: ["setup failed"], errors: ["FAIL: " + String((e && e.message) || e).slice(0, 300)], ok: false }); }
}
await browser.close();
fs.writeFileSync(`${OUT}/result.json`, JSON.stringify(results, null, 2));
const lines = ["### Web Chat version test (live page, real agent)", "", "| Version | Result | Steps | Errors |", "|---|---|---|---|"];
for (const r of results) lines.push(`| ${r.version} | ${r.ok ? "PASS" : "FAIL"} | ${r.steps.join("; ").replace(/\|/g, "/")} | ${r.errors.length ? r.errors.map((e) => e.replace(/\|/g, "/")).join("<br>").slice(0, 900) : "none"} |`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
console.log(lines.join("\n"));
// every error in full on its own line (the table cell is cut)
for (const r of results) for (const e of r.errors) console.log(`ERROR [${r.version}] ${e}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
