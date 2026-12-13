// agent-webchat TODO-6 #192 (owner 2026-12-09 16:16 IST: "make sure you get a testing environment/worker for phone and
// different layouts"): the chat page in real browsers at phone, tablet and PC sizes, in every skin and layout, with a
// FAKE back end (no secrets, no real agent, no access code):
//   - web/ is served from this checkout on 127.0.0.1;
//   - the Worker (tokenEndpoint in web/config.js) is answered by Playwright: /agents, /token (owner role), ok for the rest;
//   - Direct Line is a small in-page fake: it echoes what you send and replies with long code, a long path, a table and
//     a long word - the things that broke the phone layout (#190);
//   - the page signs in by itself (a saved code), exactly like a returning user.
// Checks per (device, look): no page errors; message bubbles rendered; nothing wider than the screen (page scroll, or
// any element sticking out that is not inside a sideways-scrolling box); the send box fully on screen; a text box. On
// phones (warnings): top bar height, the chat's share of the screen, the ⋮ menu fitting. A screenshot for every run.
//
// node tests/layouts/run.mjs [--mode quick|full|phones] [--out dir] [--only "Pixel 7"] [--skin classic]
// env: PLAYWRIGHT_MODULE (path of the playwright package, default "playwright"), BROWSERS ("chromium,webkit").
// Exit 0 = all hard checks pass, 1 = a hard check failed, 2 = the harness itself broke (no bubbles anywhere, ...).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(here, "../../web");
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : d; };
const MODE = opt("mode", "quick");
const OUT = path.resolve(opt("out", "layout-report"));
const ONLY = opt("only", "");
const ONLY_SKIN = opt("skin", "");
const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const WANT = (process.env.BROWSERS || "chromium,webkit").split(",").map((s) => s.trim()).filter(Boolean);

// ---------- devices ----------
const D = pw.devices;
const DEVICES = [
  { name: "Pixel 7", ...D["Pixel 7"], kind: "phone" },
  { name: "Galaxy S9+ (320 px)", ...D["Galaxy S9+"], kind: "phone" },
  { name: "iPhone SE", ...D["iPhone SE"], kind: "phone" },
  { name: "iPhone 14 Pro Max", ...D["iPhone 14 Pro Max"], kind: "phone" },
  { name: "Pixel 7 landscape", ...D["Pixel 7 landscape"], kind: "phone" },
  { name: "iPad Mini", ...D["iPad Mini"], kind: "tablet" },
  { name: "Narrow window 900", viewport: { width: 900, height: 800 }, kind: "pc" },
  { name: "Laptop 1366", viewport: { width: 1366, height: 768 }, kind: "pc" },
  { name: "Desktop 1920", viewport: { width: 1920, height: 1080 }, kind: "pc" },
].filter((d) => d.viewport);

// ---------- static server for web/ ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
function serve() {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const f = path.resolve(WEB, "." + p);
    if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-store" });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok(srv)));
}
const cfgText = fs.readFileSync(path.join(WEB, "config.js"), "utf8");
const TOKEN_EP = (cfgText.match(/tokenEndpoint:\s*"([^"]+)"/) || [])[1] || "";
const WORKER = TOKEN_EP.replace(/\/token\/?$/, "");
if (!WORKER) { console.error("tokenEndpoint not found in web/config.js"); process.exit(2); }

// ---------- the fake back end ----------
const AGENTS = { agents: [{ id: "github", name: "GitHub", initials: "GH" }, { id: "fyp", name: "FYP", initials: "FY", starters: ["Explain the uart block"] }], default: "github", nums: { github: 1, fyp: 4 } };
const TOKEN = { token: "fake-token", conversationId: "conv-test-1", userId: "dl_layouttest", name: "Layout Test", role: "owner", admin: true, expires_in: 3600 };
async function mockWorker(route) {
  const p = new URL(route.request().url()).pathname;
  const body = p === "/agents" ? AGENTS : p === "/token" || p === "/resume" ? TOKEN : { ok: true };
  await route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" }, body: JSON.stringify(body) });
}
const INIT = (skin, theme) => `(() => {
  // W2: record Content-Security-Policy violations (any one = an issue; --mode csp also expects the injected one)
  window.__awCsp = [];
  document.addEventListener("securitypolicyviolation", (e) => window.__awCsp.push((e.effectiveDirective || e.violatedDirective) + " " + String(e.blockedURI || "").slice(0, 80)));
  try {
    localStorage.setItem("agentAccessCode", "layout-test-code");
    localStorage.setItem("agentSkin", ${JSON.stringify(skin)});
    localStorage.setItem("agentTheme", ${JSON.stringify(theme)});
  } catch (e) {}
  const REPLY = "Here is the fix for the transmitter.\\n\\nPath: \`/home/runner/work/agent-webchat/agent-webchat/web/some/really/long/folder/name/uart_transmitter_top.v\`\\n\\n" +
    "\`\`\`verilog\\nmodule uart_tx #(parameter CLKS_PER_BIT = 87) (input wire i_clk, input wire i_tx_dv, input wire [7:0] i_tx_byte, output reg o_tx_active, output reg o_tx_serial, output wire o_tx_done);\\nendmodule\\n\`\`\`\\n\\n" +
    "| signal name | direction | width | description of the signal |\\n|---|---|---|---|\\n| i_tx_byte | input | 8 | byte to send, held stable while i_tx_dv is high |\\n\\n" +
    "Long word: Supercalifragilisticexpialidocious_and_more_text_without_any_spaces_at_all_1234567890_abcdefghijklmnop";
  function subject(has, val) {
    const subs = new Set();
    return {
      subscribe(o) { if (typeof o === "function") o = { next: o }; o = o || {}; subs.add(o); if (has && o.next) o.next(val); return { unsubscribe() { subs.delete(o); }, closed: false }; },
      next(v) { has = true; val = v; [...subs].forEach((s) => s.next && s.next(v)); }
    };
  }
  let n = 0;
  function makeDL() {
    const conv = "conv-test-1";
    const status = subject(true, 0), act = subject(false);
    const stamp = () => new Date().toISOString();
    const nid = () => conv + "|" + String(++n).padStart(7, "0");
    const bot = (text) => act.next({ type: "message", id: nid(), timestamp: stamp(), from: { id: "bot", name: "Agent", role: "bot" }, conversation: { id: conv }, text, textFormat: "markdown", channelData: {} });
    setTimeout(() => status.next(1), 10);
    setTimeout(() => status.next(2), 40);
    setTimeout(() => bot(REPLY), 250);
    window.__awFake = { bot, sent: 0, texts: [] };
    return {
      activity$: act, connectionStatus$: status, conversationId: conv, token: "fake-token",
      postActivity(a) {
        const id = nid();
        return { subscribe(o) {
          if (typeof o === "function") o = { next: o }; o = o || {};
          setTimeout(() => {
            o.next && o.next(id); o.complete && o.complete();
            act.next(Object.assign({}, a, { id, timestamp: stamp(), conversation: { id: conv } }));
            if (a.type === "message") { window.__awFake.sent++; window.__awFake.texts.push(a.text || ""); setTimeout(() => bot(REPLY), 150); }
          }, window.__awEchoDelay || 20);
          return { unsubscribe() {} };
        } };
      },
      end() {},
      getSessionId() { return { subscribe(o) { o.next && o.next(""); o.complete && o.complete(); return { unsubscribe() {} }; } }; }
    };
  }
  window.__awMakeDL = makeDL;
  let wc;
  Object.defineProperty(window, "WebChat", { configurable: true, enumerable: true,
    get() { return wc; },
    set(v) {
      wc = v;
      try { v.createDirectLine = makeDL; } catch (e) {}
      if (wc && wc.createDirectLine !== makeDL) { try { wc = Object.assign({}, v, { createDirectLine: makeDL }); } catch (e) {} }
    } });
})();`;

// ---------- measurements inside the page ----------
function measure() {
  const vw = innerWidth, vh = innerHeight;
  const vis = (e) => { if (!e) return false; const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return s.display !== "none" && s.visibility !== "hidden" && r.width > 0 && r.height > 0; };
  const H = document.querySelector("#app header");
  let hh = 0;
  if (vis(H)) { const r = H.getBoundingClientRect(); hh = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0)); }
  const wrap = document.querySelector("#chatwrap");
  const tr = wrap && (wrap.querySelector(".webchat__basic-transcript__scrollable") || wrap.querySelector(".webchat__basic-transcript") || wrap.querySelector("[role=log]"));
  let chat = 0;
  if (vis(tr)) { const r = tr.getBoundingClientRect(); chat = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0)); }
  const sb = wrap && wrap.querySelector(".webchat__send-box");
  let sendOk = false, sendInfo = "missing";
  if (vis(sb)) { const r = sb.getBoundingClientRect(); sendOk = r.top >= -1 && r.bottom <= vh + 1 && r.left >= -1 && r.right <= vw + 1; sendInfo = Math.round(r.top) + "-" + Math.round(r.bottom) + " of " + vh; }
  const input = wrap && wrap.querySelector(".webchat__send-box textarea, .webchat__send-box input[type=text]");
  const sendBtn = [...(wrap ? wrap.querySelectorAll("button") : [])].some((b) => vis(b) && /send/i.test((b.title || "") + " " + (b.getAttribute("aria-label") || "") + " " + b.className + " " + b.id));
  const bubbles = wrap ? [...wrap.querySelectorAll(".webchat__bubble")].filter(vis) : [];
  const railOpen = document.documentElement.getAttribute("data-rail") === "open";
  // anything sticking out of the screen that is not inside a box that scrolls / clips sideways
  // Only a scroll box INSIDE a message bubble (code block, table) may hold wide content. The transcript and the page
  // scroll too, but they must not excuse a bubble that runs off the screen (the self-test caught exactly that).
  const scroller = (e) => {
    const bubble = e.closest && e.closest(".webchat__bubble");
    if (!bubble) return false;
    for (let p = e.parentElement; p && bubble.contains(p); p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if ((ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") && p.getBoundingClientRect().right <= vw + 2) return true;
    }
    return false;
  };
  const offenders = [];
  for (const e of document.querySelectorAll("#app *, #rail *")) {
    if (!vis(e)) continue;
    if (!railOpen && e.closest && e.closest("#rail")) continue; // the closed sidebar is parked off screen on purpose
    if (e.closest && e.closest(".webchat__keyboard-help")) continue; // Web Chat's keyboard help: only appears on keyboard focus
    const r = e.getBoundingClientRect();
    // fully off screen on the left (right < 0) = the usual "visually hidden" trick (Web Chat parks the microphone at -9999)
    if ((r.right > vw + 2 || (r.left < -2 && r.right > 0)) && !scroller(e)) {
      offenders.push((e.id ? "#" + e.id : e.tagName.toLowerCase() + (typeof e.className === "string" && e.className.trim() ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".") : "")) + " right=" + Math.round(r.right));
      if (offenders.length >= 5) break;
    }
  }
  const pageScroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > vw + 1;
  const pre = wrap && wrap.querySelector(".webchat__bubble pre");
  return {
    vw, vh, header: Math.round(hh), headerPct: Math.round((hh / vh) * 100), chatPct: Math.round((chat / vh) * 100),
    sendOk, sendInfo, input: vis(input), sendBtn, bubbles: bubbles.length, pageScroll, offenders,
    preScrolls: pre ? pre.scrollWidth > pre.clientWidth + 1 : null,
    phone: document.documentElement.classList.contains("aw-phone"), rail: document.documentElement.getAttribute("data-rail"),
  };
}

const slug = (s) => String(s).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
let BASE = "";

async function runOne(browser, dev, skin, theme, css) {
  const { name, kind, defaultBrowserType, ...ctxOpts } = dev;
  const ctx = await browser.newContext({ ...ctxOpts, serviceWorkers: "block" });
  await ctx.route(WORKER + "/**", mockWorker);
  await ctx.addInitScript(INIT(skin, theme));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String((e && e.message) || e).slice(0, 200)));
  const res = { device: name, kind, skin, theme, browser: browser.__name, issues: [], warns: [] };
  try {
    await page.goto(BASE + "/", { waitUntil: "load", timeout: 45000 });
    if (css) await page.addStyleTag({ content: css }); // --mode selftest: break the page on purpose
    await page.waitForSelector("#chatwrap .webchat__bubble", { timeout: 20000 }).catch(() => {});
    // send one message so a user bubble exists too
    const box = await page.$("#chatwrap .webchat__send-box textarea, #chatwrap .webchat__send-box input[type=text]");
    if (box) {
      await box.fill("Please check uart_tx.v on my phone - the very_long_identifier_that_should_wrap_or_scroll_sideways_12345 too");
      // a PC sends with Enter; on a phone / tablet Enter is a new line (#146), so tap the Send button like a person would
      const how = kind === "pc" ? "Enter" : "the Send button";
      if (kind === "pc") await page.keyboard.press("Enter");
      else {
        // the first VISIBLE button in the send box that says "send" (title / label / class / id) - same rule as measure()
        const h = await page.evaluateHandle(() => [...document.querySelectorAll("#chatwrap .webchat__send-box button")].find((b) => {
          const r = b.getBoundingClientRect(), s = getComputedStyle(b);
          return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden" &&
            /send/i.test((b.title || "") + " " + (b.getAttribute("aria-label") || "") + " " + b.className + " " + b.id);
        }) || null);
        const send = h.asElement();
        if (send) await send.tap({ timeout: 5000 }).catch(() => send.click({ timeout: 5000 }).catch(() => {}));
        else res.issues.push("no Send button to tap");
      }
      await page.waitForFunction(() => window.__awFake && window.__awFake.sent > 0, null, { timeout: 5000 }).catch(() => res.issues.push("message not sent with " + how));
      await page.waitForTimeout(600);
    }
    const m = await page.evaluate(measure);
    Object.assign(res, m);
    const shot = slug(name) + "--" + slug(skin) + (theme === "dark" ? "--dark" : "") + ".png";
    await page.screenshot({ path: path.join(OUT, "shots", shot) });
    res.shot = "shots/" + shot;
    if (kind === "phone" && m.phone) {
      const more = await page.$("#awmore");
      if (more && (await more.isVisible())) {
        await more.click();
        await page.waitForTimeout(200);
        const panel = await page.evaluate(() => { const r = document.querySelector("#app header .right").getBoundingClientRect(); return { bottom: r.bottom, left: r.left, right: r.right, vw: innerWidth, vh: innerHeight }; });
        if (panel.right > panel.vw + 1 || panel.left < -1) res.issues.push("⋮ menu wider than the screen");
        if (panel.bottom > panel.vh + 1) res.warns.push("⋮ menu taller than the screen (scrolls)");
        if (skin === "classic" && theme === "light") {
          const mshot = slug(name) + "--menu.png";
          await page.screenshot({ path: path.join(OUT, "shots", mshot) });
          res.menuShot = "shots/" + mshot;
        }
        await page.keyboard.press("Escape");
      } else res.warns.push("no ⋮ button");
    }
    const csp = await page.evaluate(() => window.__awCsp || []);
    if (csp.length) res.issues.push("CSP blocked: " + csp.slice(0, 2).join(" | "));
    if (errors.length) res.issues.push("page errors: " + errors.slice(0, 2).join(" | "));
    if (!m.bubbles) res.issues.push("no message bubbles rendered");
    if (m.pageScroll) res.issues.push("page scrolls sideways");
    if (m.offenders.length) res.issues.push("sticks out: " + m.offenders.slice(0, 3).join(", "));
    if (!m.sendOk) res.issues.push("send box not fully on screen (" + m.sendInfo + ")");
    if (!m.input) res.issues.push("no text box");
    if (!m.sendBtn) res.warns.push("no visible Send button");
    if (kind === "phone" && m.vh > m.vw) {
      if (m.headerPct > 15) res.warns.push("top bar " + m.headerPct + "% of the screen");
      if (m.chatPct < 50) res.warns.push("chat only " + m.chatPct + "% of the screen");
    }
    if (kind === "phone" && m.vh <= m.vw && m.headerPct > 25) res.warns.push("sideways: top bar " + m.headerPct + "% of the screen");
  } catch (e) {
    res.issues.push("run failed: " + String((e && e.message) || e).split("\n")[0].slice(0, 200));
  } finally {
    await ctx.close();
  }
  res.ok = !res.issues.length;
  return res;
}

async function main() {
  fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
  const srv = await serve();
  BASE = "http://127.0.0.1:" + srv.address().port;
  const browsers = {};
  for (const b of ["chromium", "webkit"]) {
    if (WANT.indexOf(b) < 0) continue;
    try { browsers[b] = await pw[b].launch(); browsers[b].__name = b; } catch (e) { console.log("(" + b + " not available: " + String(e.message).split("\n")[0] + ")"); }
  }
  if (!Object.keys(browsers).length) { console.error("no browser could start"); process.exit(2); }
  const pick = (dev) => browsers[dev.defaultBrowserType] || browsers.chromium || browsers.webkit;
  // the list of skins + layouts, from the page itself
  const probe = await pick(DEVICES[0]).newContext();
  await probe.route(WORKER + "/**", mockWorker);
  const pp = await probe.newPage();
  await pp.goto(BASE + "/", { waitUntil: "load" });
  const looks = await pp.evaluate(() => (window.AgentLooks && window.AgentLooks.list ? window.AgentLooks.list() : { skins: [{ key: "classic" }], layouts: [] }));
  await probe.close();
  const skins = looks.skins.map((s) => s.key), layouts = looks.layouts.map((s) => s.key);
  const all = skins.concat(layouts);
  if (MODE === "undo") process.exit(await undoCheck(browsers, srv));
  if (MODE === "csp") process.exit(await cspCheck(browsers));
  if (MODE === "selftest") {
    // the checks must FAIL on a page broken on purpose, else a green report means nothing
    const dev = DEVICES[0];
    const cases = [
      { name: "unchanged page", css: "", want: true },
      { name: "code block allowed to run off the screen", css: "#chatwrap .webchat__bubble pre,#chatwrap .webchat__bubble__content,#chatwrap .webchat__bubble{overflow:visible!important;max-width:none!important;white-space:pre!important;width:max-content!important}", want: false, why: /sticks out|scrolls sideways/ },
      { name: "send box pushed below the screen", css: "#chatwrap .webchat__send-box{position:fixed!important;top:120vh!important}", want: false, why: /send box not fully on screen/ },
    ];
    let bad = 0;
    for (const c of cases) {
      const r = await runOne(pick(dev), dev, "classic", "light", c.css);
      const pass = r.ok === c.want && (!c.why || c.why.test(r.issues.join("; ")));
      if (!pass) bad++;
      console.log((pass ? "ok   " : "FAIL ") + "selftest: " + c.name + " -> " + (r.ok ? "passed" : "failed: " + r.issues.join("; ")) + " (wanted " + (c.want ? "pass" : "fail") + ")");
    }
    for (const b of Object.values(browsers)) await b.close();
    srv.close();
    process.exit(bad ? 2 : 0);
  }
  const devs = DEVICES.filter((d) => !ONLY || d.name === ONLY);
  const byName = (n) => devs.find((d) => d.name === n);
  const jobs = [];
  const add = (d, s, t) => { if (d && (!ONLY_SKIN || s === ONLY_SKIN)) jobs.push([d, s, t]); };
  if (MODE === "full") { for (const d of devs) for (const s of all) add(d, s, "light"); add(byName("Pixel 7"), "classic", "dark"); }
  else if (MODE === "phones") { for (const d of devs.filter((x) => x.kind === "phone")) for (const s of all) add(d, s, "light"); }
  else { // quick: every device in the default look, every skin + layout on Pixel 7, every layout on a laptop, dark twice
    for (const d of devs) add(d, "classic", "light");
    for (const s of all) if (s !== "classic") add(byName("Pixel 7"), s, "light");
    for (const s of layouts) add(byName("Laptop 1366"), s, "light");
    add(byName("Pixel 7"), "classic", "dark");
    add(byName("Laptop 1366"), "classic", "dark");
  }
  console.log("skins " + skins.length + ", layouts " + layouts.length + ", runs " + jobs.length + " (" + MODE + "), browsers " + Object.keys(browsers).join("+"));
  const results = [];
  let i = 0;
  const lane = async () => {
    while (i < jobs.length) {
      const [d, s, t] = jobs[i++];
      const r = await runOne(pick(d), d, s, t);
      results.push(r);
      console.log((r.ok ? "ok   " : "FAIL ") + d.name + " / " + s + (t === "dark" ? " (dark)" : "") + (r.issues.length ? " - " + r.issues.join("; ") : "") + (r.warns.length ? " [" + r.warns.join("; ") + "]" : ""));
    }
  };
  await Promise.all([lane(), lane(), lane(), lane()]);
  for (const b of Object.values(browsers)) await b.close();
  srv.close();
  const order = (r) => DEVICES.findIndex((d) => d.name === r.device);
  results.sort((a, b) => order(a) - order(b) || a.skin.localeCompare(b.skin) || a.theme.localeCompare(b.theme));
  const fails = results.filter((r) => !r.ok);
  const lines = [
    "# Phone + layout check (TODO-6 #192)", "",
    "Mode **" + MODE + "** · " + results.length + " runs · **" + (results.length - fails.length) + " ok, " + fails.length + " failed** · browsers: " + Object.keys(browsers).join(", "), "",
    "Hard checks: no page errors, message bubbles rendered, nothing wider than the screen, send box fully on screen, a text box. Warnings (phones held upright): top bar over 15% of the screen, chat under 50%, no Send button, ⋮ menu taller than the screen.", "",
    "| device | look | result | top bar | chat | bubbles | notes | picture |", "|---|---|---|---|---|---|---|---|",
  ];
  for (const r of results) {
    lines.push("| " + r.device + " (" + r.vw + "×" + r.vh + ", " + r.browser + ") | " + r.skin + (r.theme === "dark" ? " (dark)" : "") + " | " + (r.ok ? "✅" : "❌") + " | " +
      (r.headerPct != null ? r.headerPct + "%" : "-") + " | " + (r.chatPct != null ? r.chatPct + "%" : "-") + " | " + (r.bubbles || 0) + " | " +
      r.issues.concat(r.warns.map((w) => "⚠️ " + w)).join("; ").replace(/\|/g, "/") + " | " + (r.shot ? "[png](" + r.shot + ")" : "") + (r.menuShot ? " [⋮](" + r.menuShot + ")" : "") + " |");
  }
  fs.writeFileSync(path.join(OUT, "report.md"), lines.join("\n") + "\n");
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 1));
  console.log("\n" + (results.length - fails.length) + "/" + results.length + " ok; report: " + path.join(OUT, "report.md"));
  if (!results.some((r) => r.bubbles)) { console.error("the fake chat never rendered a bubble - harness problem"); process.exit(2); }
  process.exit(fails.length ? 1 : 0);
}
// W2 (2026-12-13): the Content-Security-Policy in a real browser.
//  1. index.html renders the chat with NO violation, and an injected <img onerror> (what W1 allowed) does NOT run;
//  2. group.html loads Web Chat with no violation;
//  3. with cdn.botframework.com down, wcfallback.js (was inline) still brings Web Chat from the next CDN.
async function cspCheck(browsers) {
  const dev = DEVICES.find((d) => d.name === "Laptop 1366");
  let bad = 0;
  for (const b of Object.values(browsers)) {
    for (const step of ["chat", "group", "fallback"]) {
      const { name, kind, defaultBrowserType, ...ctxOpts } = dev;
      const ctx = await b.newContext({ ...ctxOpts, serviceWorkers: "block" });
      await ctx.route(WORKER + "/**", mockWorker);
      if (step === "fallback") await ctx.route("https://cdn.botframework.com/**", (r) => r.abort());
      await ctx.addInitScript(INIT("classic", "light"));
      const page = await ctx.newPage();
      const errs = [];
      page.on("pageerror", (e) => errs.push(String((e && e.message) || e).slice(0, 160)));
      const r = { browser: b.__name, step, issues: [] };
      try {
        await page.goto(BASE + (step === "group" ? "/group.html" : "/"), { waitUntil: "load", timeout: 45000 });
        const meta = await page.evaluate(() => !!document.querySelector('meta[http-equiv="Content-Security-Policy"]'));
        if (!meta) r.issues.push("no CSP meta tag");
        if (step !== "group") {
          await page.waitForSelector("#chatwrap .webchat__bubble", { timeout: 20000 }).catch(() => r.issues.push("no bubble rendered"));
        } else {
          await page.waitForFunction(() => !!window.WebChat, null, { timeout: 20000 }).catch(() => r.issues.push("Web Chat not loaded"));
        }
        const before = await page.evaluate(() => (window.__awCsp || []).slice());
        if (before.length) r.issues.push("CSP blocked: " + before.slice(0, 3).join(" | "));
        if (step === "fallback") {
          const from = await page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name).filter((u) => /webchat(\.js|@)/.test(u) && !/botframework\.com/.test(u)));
          if (!from.length) r.issues.push("no fallback CDN used");
          r.from = from[0] || "";
        }
        if (step === "chat") {
          await page.evaluate(() => { const d = document.createElement("div"); d.innerHTML = '<img src="data:," onerror="window.__awXss = 1">'; (document.querySelector("#chatwrap .webchat__bubble") || document.body).appendChild(d); });
          await page.waitForTimeout(800);
          const xss = await page.evaluate(() => window.__awXss === 1);
          if (xss) r.issues.push("injected onerror handler RAN - CSP not active");
          const after = await page.evaluate(() => (window.__awCsp || []).slice());
          if (after.length <= before.length) r.issues.push("no violation reported for the injected handler");
        }
      } catch (e) { r.issues.push("run failed: " + String((e && e.message) || e).split("\n")[0].slice(0, 160)); }
      if (errs.length) r.issues.push("page errors: " + errs.slice(0, 2).join(" | "));
      await ctx.close();
      r.ok = !r.issues.length;
      if (!r.ok) bad++;
      console.log((r.ok ? "ok   " : "FAIL ") + "csp (W2) " + JSON.stringify(r));
    }
  }
  return bad ? 1 : 0;
}

// TODO-6 #193 (PC): send a prompt, Ctrl+Z brings it back, add text, send again -> the NEW text must be sent AND shown.
async function undoCheck(browsers, srv) {
  const dev = DEVICES.find((d) => d.name === "Laptop 1366");
  let bad = 0;
  for (const b of Object.values(browsers)) {
    const { name, kind, defaultBrowserType, ...ctxOpts } = dev;
    const ctx = await b.newContext({ ...ctxOpts, serviceWorkers: "block" });
    await ctx.route(WORKER + "/**", mockWorker);
    await ctx.addInitScript(INIT("classic", "light"));
    await ctx.addInitScript("window.__awEchoDelay = 1500;");
    const page = await ctx.newPage();
    const log = [];
    page.on("dialog", (d) => { log.push("dialog: " + d.message()); d.accept(); });
    page.on("pageerror", (e) => log.push("pageerror: " + String(e && e.message || e).slice(0, 200)));
    const SEL = "#chatwrap .webchat__send-box textarea, #chatwrap .webchat__send-box input[type=text]";
    // what the person SEES: the rendered prompt (.aw-prompt) when gfm.js drew one, else the bubble text
    const userBubbles = () => page.evaluate(() => [...document.querySelectorAll("#chatwrap .webchat__bubble--from-user")].map((e) => { const v = e.querySelector(".aw-prompt"); return (v ? v.innerText : e.innerText).trim(); }));
    let r = { browser: b.__name };
    try {
      await page.goto(BASE + "/", { waitUntil: "load", timeout: 45000 });
      await page.waitForSelector("#chatwrap .webchat__bubble", { timeout: 20000 });
      await page.click(SEL);
      // longer than 24 letters: the old prefix match (#193) paired the new bubble with this prompt
      await page.keyboard.type("please explain the uart transmitter state machine");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.__awFake.sent >= 1, null, { timeout: 8000 });
      await page.waitForTimeout(900);
      await page.click(SEL);
      await page.keyboard.press("Control+z");
      await page.waitForTimeout(200);
      r.afterUndo = await page.inputValue(SEL);
      await page.keyboard.press("End");
      await page.keyboard.type(" plus beta");
      await page.waitForTimeout(200);
      r.typed = await page.inputValue(SEL);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.__awFake.sent >= 2, null, { timeout: 8000 }).catch(() => log.push("second message not sent"));
      await page.waitForTimeout(2500);
      r.sent = await page.evaluate(() => window.__awFake.texts);
      r.bubbles = await userBubbles();
      r.boxAfter = await page.inputValue(SEL);
      await page.screenshot({ path: path.join(OUT, "undo-" + b.__name + ".png") });
    } catch (e) { log.push("run failed: " + String(e && e.message || e).split("\n")[0]); }
    await ctx.close();
    r.log = log;
    const last = (r.bubbles || []).slice(-1)[0] || "";
    const sent2 = (r.sent || [])[1] || "";
    r.ok = /beta/.test(sent2) && /beta/.test(last) && !log.some((l) => /pageerror|failed|not sent/.test(l));
    if (!r.ok) bad++;
    console.log((r.ok ? "ok   " : "FAIL ") + "undo (#193) " + JSON.stringify(r));
  }
  for (const b of Object.values(browsers)) await b.close();
  srv.close();
  return bad ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exit(2); });
