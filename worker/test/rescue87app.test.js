// TODO-6 #87 part 3 / #89 follow-up: the app.js glue (showLogNotes, rescueAgentFiles) run for real in node:vm with fakes.
// app.js itself needs a full Web Chat page, so the two functions are cut out of its source and evaluated alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SRC = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
const RECEIVED = fs.readFileSync(new URL("../../web/received.js", import.meta.url), "utf8");

function cut(name) {
  const start = SRC.indexOf("  function " + name + "(");
  assert.ok(start > 0, name + " not found in app.js");
  const next = SRC.indexOf("\n  function ", start + 10);
  return SRC.slice(start, next);
}

/** A sandbox with received.js loaded and fakes for everything the two functions touch. */
function sandbox({ fetchImpl, begin, cfg = {}, activities = [] } = {}) {
  const log = { notices: [], queued: [], begun: [], fetched: [], rescued: [] };
  const ctx = {
    codeOf: (s) => (s && s.code) || "", // W11: app.js reads the code through codeOf()
    window: {},
    cfg,
    base: "https://worker.example",
    File: class { constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts && opts.type; this.size = 1; } },
    fetch: (url) => { log.fetched.push(url); return fetchImpl ? fetchImpl(url) : Promise.reject(new TypeError("Failed to fetch")); },
    F: { beginArtifact: (c, f) => { log.begun.push({ c, f }); return begin ? begin(f) : Promise.resolve({ repo: "o/agent-webchat-artifcats-1", folder: "webchat-uploads/x", uploadId: "u" }); } },
    notice: (text, opts) => log.notices.push({ text, opts }),
    queueArtifact: (s, f, a, sent) => log.queued.push({ f, a, sent }),
    el: { notice: { insertBefore: () => {} }, noticeClose: null },
    document: { createElement: () => ({ style: {} }) },
    log,
  };
  ctx.window.window = ctx.window;
  vm.createContext(ctx);
  vm.runInContext(RECEIVED, ctx);
  vm.runInContext("var current; " + cut("showLogNotes") + "\n" + cut("rescueAgentFiles") + "\nthis.showLogNotes = showLogNotes; this.rescueAgentFiles = rescueAgentFiles;", ctx);
  const s = { conversationId: "Conv-1", code: "c", store: { getState: () => ({ activities }) } };
  vm.runInContext("current = this.__s", Object.assign(ctx, { __s: s }));
  return { ctx, s, log };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const big = { message: 2, name: "big.zip", reason: "file is 3 MB, over the 2 MB limit", tooBig: true, id: "c|2", k: 0 };
const ACT = [{ id: "c|2", attachments: [{ contentUrl: "https://directline.botframework.com/attachments/c/0?t=TOKEN" }] }];

test("over-the-cap file: page downloads it and hands it to the /artifact pipeline marked as an agent file", async () => {
  const { ctx, s, log } = sandbox({ activities: ACT, fetchImpl: () => Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve({ type: "application/zip" }) }) });
  ctx.showLogNotes(s, { agentFiles: { saved: 0, notSaved: [big] } });
  assert.match(log.notices[0].text, /saving from this page instead/);
  assert.equal(log.notices[0].opts, null, "stays up while saving");
  await tick(); await tick(); await tick();
  assert.deepEqual(log.fetched, [ACT[0].attachments[0].contentUrl]);
  assert.equal(log.begun.length, 1);
  assert.equal(log.begun[0].c.conversationId, "Conv-1");
  assert.equal(log.queued.length, 1);
  assert.equal(log.queued[0].f.name, "big.zip");
  assert.equal(log.queued[0].a.source, "agent");
  assert.equal(log.queued[0].a.fromAgent, true);
});

test("browser blocks the download (CORS) → clear advice, nothing queued", async () => {
  const { ctx, s, log } = sandbox({ activities: ACT });
  ctx.showLogNotes(s, { agentFiles: { saved: 0, notSaved: [big] } });
  await tick(); await tick();
  assert.equal(log.queued.length, 0);
  assert.match(log.notices.at(-1).text, /^⚠ Agent file big\.zip not saved: the browser blocked downloading it from the chat link\. Download it from the chat now/);
});

test("expired link (HTTP 403) and missing activity → reason in the warning", async () => {
  const a = sandbox({ activities: ACT, fetchImpl: () => Promise.resolve({ ok: false, status: 403 }) });
  a.ctx.rescueAgentFiles(a.s, [big]);
  await tick(); await tick();
  assert.match(a.log.notices.at(-1).text, /not saved: download failed \(HTTP 403\)/);
  const b = sandbox({ activities: [] });
  b.ctx.rescueAgentFiles(b.s, [big]);
  assert.match(b.log.notices.at(-1).text, /not saved: it is no longer in this chat/);
  assert.equal(b.log.fetched.length, 0);
});

test("switches: agentFileRescue false or saveAttachments false → no download, normal warning", async () => {
  for (const cfg of [{ agentFileRescue: false }, { saveAttachments: false }]) {
    const { ctx, s, log } = sandbox({ cfg, activities: ACT });
    ctx.showLogNotes(s, { agentFiles: { saved: 0, notSaved: [big] } });
    await tick();
    assert.equal(log.fetched.length, 0, JSON.stringify(cfg));
    assert.match(log.notices[0].text, /^⚠ Agent file not saved: big\.zip/);
  }
});

test("route check + files in one /log answer → one combined banner; other chat on screen → nothing", () => {
  const { ctx, s, log } = sandbox({ activities: ACT });
  ctx.showLogNotes(s, { agentFiles: { saved: 1, savedFiles: [{ message: 1, name: "r.docx", repo: "o/r", path: "p/r.docx", bytes: 2048 }], notSaved: [] }, routeCheck: { unconfirmed: [{ message: 3, route: "coach", replies: 1 }] } });
  assert.equal(log.notices.length, 1);
  assert.match(log.notices[0].text, /^📎 Agent file saved: r\.docx \(2 KB\)\. ⚠ This reply to \[route: coach\]/);
  assert.equal(log.notices[0].opts, null, "a warning stays up");
  const other = sandbox({ activities: ACT });
  vm.runInContext("current = null", other.ctx);
  other.ctx.showLogNotes(other.s, { routeCheck: { unconfirmed: [{ message: 3, route: "coach", replies: 1 }] } });
  assert.equal(other.log.notices.length, 0);
});

test("routeCheckBanner false hides only the route part", () => {
  const { ctx, s, log } = sandbox({ cfg: { routeCheckBanner: false } });
  ctx.showLogNotes(s, { routeCheck: { unconfirmed: [{ message: 3, route: "coach", replies: 1 }] } });
  assert.equal(log.notices.length, 0);
});
import "./savelogapp.test.js"; // chat-log glue (saveLog/setLogged) run in node:vm
