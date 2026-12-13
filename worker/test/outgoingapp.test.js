// app.js outgoing-attachment glue (attachmentFiles / prepareOutgoing) with the REAL web/files.js (zip, parts, batch),
// plus pastedName and the agent-error hint (isAgentError / agentErrorHint). Run in node:vm, pattern of rescue87app.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import crypto from "node:crypto";

const SRC = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
const FILES = fs.readFileSync(new URL("../../web/files.js", import.meta.url), "utf8");

function cut(name) {
  const start = SRC.indexOf("  function " + name + "(");
  assert.ok(start > 0, name + " not found in app.js");
  const ends = ["\n  function ", "\n  // ---"].map((m) => SRC.indexOf(m, start + 10)).filter((i) => i > 0);
  return SRC.slice(start, Math.min(...ends));
}

function sandbox({ cfg = {}, begin } = {}) {
  const blobs = {};
  const log = { notices: [], retries: [], queued: [], states: [], begun: [] };
  let n = 0;
  const ctx = {
    codeOf: (s) => (s && s.code) || "", // W11: app.js reads the code through codeOf()
    cfg, base: "https://worker.example",
    Blob, File, Response, CompressionStream, TextEncoder,
    URL: { createObjectURL: (b) => { const u = "blob:page/" + ++n; blobs[u] = b; return u; } },
    fetch: (u) => blobs[u] ? Promise.resolve({ blob: () => Promise.resolve(blobs[u]) }) : Promise.reject(new TypeError("Failed to fetch")),
    setUpState: (t) => log.states.push(t || ""),
    notice: (text, opts) => log.notices.push({ text, opts }),
    retryButton: (label, fn) => log.retries.push({ label, fn }),
    queueArtifact: (s, f, a, sent) => log.queued.push({ name: f.name, a, sent }),
    uploads: { active: 0 },
    el: { notice: { children: [], appendChild(c) { this.children.push(c); } }, newChat: { click() { log.newChat = true; } } },
    button: (label, fn) => ({ label, fn }),
    log, blobs,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(FILES, ctx);
  vm.runInContext("var F = window.AgentFiles;", ctx);
  ctx.AgentFiles.beginArtifact = (c, f) => {
    log.begun.push({ c, name: f.name });
    return begin ? begin(f) : Promise.resolve({ repo: "o/agent-webchat-artifcats-1", folder: "webchat-uploads/" + f.name, uploadId: "u", parts: 1 });
  };
  vm.runInContext(["attachmentFiles", "prepareOutgoing", "pastedName", "isAgentError", "agentErrorHint", "clockSkew", "isReplay"].map(cut).join("\n") +
    "\nthis.prepareOutgoing = prepareOutgoing; this.pastedName = pastedName; this.isAgentError = isAgentError; this.agentErrorHint = agentErrorHint;", ctx);
  const s = { conversationId: "Conv-1", code: "c", startedAt: Date.now() };
  return { ctx, s, log };
}
const MiB = 1048576;
const att = (ctx, file) => ({ contentType: file.type, contentUrl: ctx.URL.createObjectURL(file), name: file.name });
const random = (n) => new File([crypto.randomBytes(n)], "data.bin", { type: "application/octet-stream" });

test("supported small file goes as-is; original queued for saving; note says 'being saved' (not 'saved')", async () => {
  const { ctx, s, log } = sandbox();
  const f = new File(["%PDF-1.4 hello"], "report.pdf", { type: "application/pdf" });
  const out = await ctx.prepareOutgoing(s, { text: "see this", attachments: [att(ctx, f)] });
  assert.equal(out.length, 1);
  assert.equal(out[0].attachments.length, 1);
  assert.equal(out[0].attachments[0].name, "report.pdf");
  assert.equal(out[0].attachments[0].contentType, "application/pdf");
  assert.deepEqual(log.queued.map((q) => [q.name, q.sent]), [["report.pdf", true]]);
  assert.match(out[0].text, /^see this\n\n📎 Attachment notes \(added by the web page\):\n- report\.pdf \(14 B\): full original being saved to GitHub \*\*o\/agent-webchat-artifcats-1\*\*/);
  assert.doesNotMatch(out[0].text, /original saved to GitHub/);
  assert.equal(log.states.at(-1), "", "status cleared when no upload is running");
});

test("unsupported type → sent as name.zip with the reason in the note", async () => {
  const { ctx, s } = sandbox();
  const f = new File(["MZ binary"], "tool.exe", { type: "application/x-msdownload" });
  const out = await ctx.prepareOutgoing(s, { text: "", attachments: [att(ctx, f)] });
  assert.equal(out[0].attachments[0].name, "tool.exe.zip");
  assert.equal(out[0].attachments[0].contentType, "application/zip");
  assert.match(out[0].text, /^📎 Attachment notes[^\n]*\n- tool\.exe \(9 B\): file type \.exe is not supported by the agent, so it was sent as \*\*tool\.exe\.zip\*\*/);
});

test("too large and incompressible → zip parts, one message per part under the limit, order kept", async () => {
  const { ctx, s } = sandbox({ cfg: { agentMaxFileMB: 0.01 } }); // ~10 KB per message
  const max = Math.floor(0.01 * MiB);
  const f = random(25000);
  const out = await ctx.prepareOutgoing(s, { text: "big one", attachments: [att(ctx, f)] });
  assert.equal(out.length, 3);
  assert.deepEqual(Array.from(out.flatMap((m) => m.attachments.map((a) => a.name))),
    ["data.bin.part01of03.zip", "data.bin.part02of03.zip", "data.bin.part03of03.zip"]);
  assert.equal(out[1].text, "(attachments 2/3)");
  assert.equal(out[2].text, "(attachments 3/3)");
  for (const m of out) {
    const size = m.attachments.reduce((t, a) => t + ctx.blobs[a.contentUrl].size, 0);
    assert.ok(size <= max, "message under the per-message limit: " + size);
  }
  assert.match(out[0].text, /sent as 3 zip parts \(data\.bin\.part01of03\.zip … data\.bin\.part03of03\.zip\)/);
});

test("would need more than agentMaxParts messages → not sent in chat, original still saved (sentToAgent false)", async () => {
  const { ctx, s, log } = sandbox({ cfg: { agentMaxFileMB: 0.01, agentMaxParts: 2 } });
  const out = await ctx.prepareOutgoing(s, { text: "x", attachments: [att(ctx, random(25000))] });
  assert.equal(out.length, 1);
  assert.equal(out[0].attachments.length, 0);
  assert.match(out[0].text, /it would need 3 messages \(limit 2\), so it was NOT sent in chat/);
  assert.equal(log.queued[0].sent, false);
});

test("several files: small ones batched into one message, links that aren't blob:/data: are kept untouched", async () => {
  const { ctx, s } = sandbox();
  const a = new File(["a"], "a.txt", { type: "text/plain" });
  const b = new File(["b"], "b.png", { type: "image/png" });
  const card = { contentType: "application/vnd.microsoft.card.adaptive", contentUrl: "https://example.com/x", name: "card" };
  const out = await ctx.prepareOutgoing(s, { text: "two", attachments: [att(ctx, a), card, att(ctx, b)] });
  assert.equal(out.length, 1);
  assert.deepEqual(Array.from(out[0].attachments.map((x) => x.name)), ["card", "a.txt", "b.png"]);
  assert.equal(out[0].attachments[0], card);
});

test("saving off (switch or no conversation yet) → no /artifact call, files still delivered", async () => {
  for (const [cfg, conv] of [[{ saveAttachments: false }, "Conv-1"], [{}, undefined]]) {
    const { ctx, s, log } = sandbox({ cfg });
    s.conversationId = conv;
    const f = new File(["x"], "a.txt", { type: "text/plain" });
    const out = await ctx.prepareOutgoing(s, { text: "hi", attachments: [att(ctx, f)] });
    assert.equal(log.begun.length, 0);
    assert.equal(log.queued.length, 0);
    assert.equal(out[0].attachments[0].name, "a.txt");
    assert.equal(out[0].text, "hi", "no note: nothing changed, nothing saved");
  }
});

test("save refused: size/pool reasons → plain words and NO retry; other errors → 🔁 Retry save that starts a new upload", async () => {
  const cases = [
    [{ code: "too_large", message: "x" }, /larger than the Worker's ARTIFACT_MAX_BYTES/, 0],
    [{ code: "too_large_for_pool", maxMB: 900, message: "x" }, /larger than one artifacts repo may hold \(900 MB\)/, 0],
    [{ code: "pool_full", message: "x" }, /every artifacts repo is full - the owner needs to add a repo/, 0],
    [{ code: "github_error", message: "GitHub said 502" }, /\(GitHub said 502\)/, 1],
  ];
  for (const [err, re, retries] of cases) {
    let calls = 0;
    const { ctx, s, log } = sandbox({ begin: () => (++calls === 1 ? Promise.reject(Object.assign(new Error(err.message), err)) : Promise.resolve({ repo: "r", folder: "f" })) });
    const f = new File(["x"], "a.txt", { type: "text/plain" });
    const out = await ctx.prepareOutgoing(s, { text: "hi", attachments: [att(ctx, f)] });
    assert.equal(out[0].attachments.length, 1, "the agent still gets the file");
    assert.match(log.notices[0].text, /^Not saved to GitHub: a\.txt /);
    assert.match(log.notices[0].text, re);
    assert.equal(log.retries.length, retries, err.code);
    assert.equal(log.queued.length, 0);
    if (retries) {
      log.retries[0].fn();
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(log.queued.length, 1, "retry queues the new upload");
      assert.equal(log.queued[0].sent, true);
    }
  }
});

test("a blob the page can no longer read → the whole prepare rejects (caller then sends unchanged)", async () => {
  const { ctx, s } = sandbox();
  await assert.rejects(ctx.prepareOutgoing(s, { text: "", attachments: [{ contentUrl: "blob:page/gone", name: "x.txt" }] }));
});

test("pastedName: clipboard 'image.png' and nameless files get a time-stamped name; real names kept", () => {
  const { ctx } = sandbox();
  assert.equal(ctx.pastedName({ name: "photo.jpg", type: "image/jpeg" }, 0), "photo.jpg");
  assert.match(ctx.pastedName({ name: "image.png", type: "image/png" }, 0), /^pasted-\d{8}-\d{6}\.png$/);
  assert.match(ctx.pastedName({ name: "image.png", type: "image/png" }, 2), /^pasted-\d{8}-\d{6}-2\.png$/);
  assert.match(ctx.pastedName({ name: "", type: "image/jpeg" }, 0), /\.jpeg$/);
  assert.match(ctx.pastedName({ name: "", type: "" }, 0), /\.png$/);
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  assert.ok(ctx.pastedName({ name: "", type: "image/png" }, 0).startsWith("pasted-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-"));
});

test("isAgentError: needs an MCS code AND the word error", () => {
  const { ctx } = sandbox();
  assert.equal(ctx.isAgentError("Sorry, something went wrong. Reference code MCS-4041 (Error code: SystemError)."), true);
  assert.equal(ctx.isAgentError("error MCS-123"), true);
  assert.equal(ctx.isAgentError("MCS-4041 is the ticket number"), false);
  assert.equal(ctx.isAgentError("Error: MCS-12"), false, "codes have 3+ digits");
  assert.equal(ctx.isAgentError("XMCS-4041 error"), false);
  assert.equal(ctx.isAgentError(undefined), false);
});

test("agentErrorHint: new error reply → notice with the code + New chat button; replayed old ones stay quiet", () => {
  const { ctx, s, log } = sandbox();
  const text = "Reference code MCS-4041 (Error code: SystemError)";
  ctx.agentErrorHint(s, { text, timestamp: new Date(s.startedAt - 60000).toISOString() });
  assert.equal(log.notices.length, 0, "history from before this page session");
  ctx.agentErrorHint(s, { text: "all fine", timestamp: new Date().toISOString() });
  assert.equal(log.notices.length, 0);
  ctx.agentErrorHint(s, { text, timestamp: new Date().toISOString() });
  assert.match(log.notices[0].text, /^The agent hit an error on its side \(MCS-4041\)\. If it happens again, this conversation is probably stuck - start a New chat/);
  assert.equal(log.notices[0].opts.autoHideMs, 120000);
  assert.equal(ctx.el.notice.children.length, 1);
  ctx.el.notice.children[0].fn();
  assert.equal(log.newChat, true);
});
import "./draftapp.test.js"; // drafts, sign-in errors, Continue this chat
