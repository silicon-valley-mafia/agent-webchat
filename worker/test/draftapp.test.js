// app.js drafts (saveDraft / loadDraft), sign-in errors (handleAuthError) and "Continue this chat" (continueFrom),
// run in node:vm. Pattern of rescue87app.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SRC = fs.readFileSync(new URL("../../web/app.js", import.meta.url), "utf8");
function cut(name) {
  const start = SRC.indexOf("  function " + name + "(");
  assert.ok(start > 0, name + " not found in app.js");
  const ends = ["\n  function ", "\n  // ---"].map((m) => SRC.indexOf(m, start + 10)).filter((i) => i > 0);
  return SRC.slice(start, Math.min(...ends));
}
function storage(throwing) {
  const m = {};
  const no = () => { throw new Error("SecurityError"); };
  return throwing ? { getItem: no, setItem: no, removeItem: no } : { m,
    getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } };
}
function sandbox({ throwing = false, resume } = {}) {
  const log = { notices: [], resumed: [], closed: 0 };
  const ctx = {
    codeOf: (s) => (s && s.code) || "", // W11: app.js reads the code through codeOf()
    K: { draft: "agentDraft:", code: "agentAccessCode" },
    sessionStorage: storage(throwing), localStorage: storage(false),
    el: { chatWrap: {}, gate: {}, status: {}, panelBody: { html: [], insertAdjacentHTML(p, h) { this.html.push(h); } } },
    notice: (t) => log.notices.push(t),
    parseIds: (md) => ({ conversationId: (/Conversation ID: `([^`]+)`/.exec(md) || [])[1], userId: (/User ID: `([^`]+)`/.exec(md) || [])[1] }),
    resumeConversation: (code, id, user) => { log.resumed.push({ code, id, user }); return resume ? resume() : Promise.resolve({}); },
    closePanel: () => { log.closed++; },
    esc: (s) => String(s).replace(/</g, "&lt;"),
    log,
  };
  vm.createContext(ctx);
  vm.runInContext("var current = null;\n" + ["savedCode", "saveDraft", "loadDraft", "showGate", "handleAuthError", "continueFrom"].map(cut).join("\n") +
    "\nthis.saveDraft = saveDraft; this.loadDraft = loadDraft; this.handleAuthError = handleAuthError; this.continueFrom = continueFrom;" +
    "\nthis.setCurrent = function (s) { current = s; };", ctx);
  return { ctx, log };
}

test("drafts: kept per conversation, blank text removes the entry, no conversation → nothing stored", () => {
  const { ctx } = sandbox();
  ctx.saveDraft({ conversationId: "A" }, "half-written question");
  ctx.saveDraft({ conversationId: "B" }, "other chat");
  assert.equal(ctx.loadDraft("A"), "half-written question");
  assert.equal(ctx.loadDraft("B"), "other chat");
  ctx.saveDraft({ conversationId: "A" }, "   \n ");
  assert.equal(ctx.loadDraft("A"), "");
  assert.deepEqual(Object.keys(ctx.sessionStorage.m), ["agentDraft:B"]);
  ctx.saveDraft({}, "x"); ctx.saveDraft(null, "x");
  assert.equal(Object.keys(ctx.sessionStorage.m).length, 1);
  assert.equal(ctx.loadDraft(undefined), "");
});

test("drafts: storage blocked (private mode / policy) → never throws, loads empty", () => {
  const { ctx } = sandbox({ throwing: true });
  ctx.saveDraft({ conversationId: "A" }, "text");
  ctx.saveDraft({ conversationId: "A" }, "");
  assert.equal(ctx.loadDraft("A"), "");
});

test("sign-in errors: a WRONG code is forgotten; an EXPIRED code is kept (owner may extend it) — both show the gate with the message", () => {
  const { ctx } = sandbox();
  ctx.localStorage.setItem("agentAccessCode", "c1");
  ctx.handleAuthError({ code: "code_expired", message: "This access code expired on 2026-12-01. Ask the owner for a new one." });
  assert.equal(ctx.localStorage.getItem("agentAccessCode"), "c1");
  assert.equal(ctx.el.gate.hidden, false);
  assert.equal(ctx.el.chatWrap.hidden, true);
  assert.match(ctx.el.status.textContent, /expired on 2026-12-01/);
  ctx.handleAuthError({ code: "bad_access_code", message: "Wrong access code." });
  assert.equal(ctx.localStorage.getItem("agentAccessCode"), null);
  assert.equal(ctx.el.status.textContent, "Wrong access code.");
  ctx.handleAuthError(null);
  assert.equal(ctx.el.status.textContent, "");
});

const MD = "# Chat\n\n- Conversation ID: `Conv-9`\n- User ID: `dl_u9`\n";

test("Continue this chat: resumes the transcript's conversation with the saved code, then closes the panel", async () => {
  const { ctx, log } = sandbox();
  ctx.localStorage.setItem("agentAccessCode", "saved");
  ctx.setCurrent({ code: "other" });
  await ctx.continueFrom(MD);
  assert.deepEqual({ ...log.resumed[0] }, { code: "saved", id: "Conv-9", user: "dl_u9" });
  assert.equal(log.closed, 1);
});

test("Continue this chat: no saved code → uses the open chat's code; no conversation ID → says so, no request", async () => {
  const { ctx, log } = sandbox();
  ctx.setCurrent({ code: "live" });
  await ctx.continueFrom(MD);
  assert.equal(log.resumed[0].code, "live");
  await ctx.continueFrom("# no ids here");
  assert.equal(log.resumed.length, 1);
  assert.deepEqual([...log.notices], ["This transcript has no conversation ID."]);
});

test("Continue this chat fails (e.g. conversation expired) → error shown escaped in the panel, panel stays open", async () => {
  const { ctx, log } = sandbox({ resume: () => Promise.reject(new Error("Conversation <expired>")) });
  await ctx.continueFrom(MD);
  assert.equal(log.closed, 0);
  assert.deepEqual([...ctx.el.panelBody.html], ["<p class='error'>Conversation &lt;expired></p>"]);
});
import "./routelive.test.js"; // #89 live route-test script (scripts/route-live.mjs) against fakes
