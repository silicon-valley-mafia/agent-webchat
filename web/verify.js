/* agent-webchat: TODO #62 follow-up - 🔏 Verify an identity block.
 *
 * The Worker signs an identity block on the first message of chats with "identityHeader" agents (FYP). This adds a
 * 🔏 button for owner / admin codes only (role.js knows the role from the last /token or /resume answer; the Worker's
 * POST /verify refuses everyone else anyway). It opens a small panel:
 *   - pre-filled with the newest identity block seen in this tab (a Web Chat store middleware keeps the raw text of
 *     every activity that carries one - the rendered bubble loses the line breaks the check needs);
 *   - or paste any text that contains a block: a log file from the logs repo, a copied prompt, a transcript.
 * Result: ✓ valid (who, role, agent, conversation, UTC time, new chat / resume) or ✗ and the reason.
 * Off switch: verifyButton: false in web/config.js. Console: AgentVerify.blocks(), AgentVerify.check(text).
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var MARK = "identity: written by the agent-webchat server; editing any line breaks the proof";
  var MAXB = 20;
  var seen = [];
  var api = { MARK: MARK };
  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";

  /** Pure: the 5-line identity block inside a text, or "". */
  api.extract = function (text) {
    var t = String(text || "").replace(/\r\n/g, "\n");
    var i = t.indexOf(MARK);
    return i < 0 ? "" : t.slice(i).split("\n").slice(0, 5).join("\n");
  };
  /** Pure: one line for a /verify answer. */
  api.describe = function (j) {
    j = j || {};
    var why = { no_identity_block: "no identity block in the text", malformed_or_unsigned: "the block is incomplete or unsigned",
      proof_mismatch: "the proof doesn't match: a line was edited, or it was signed with another key", no_key: "the Worker has no signing key",
      admin_only: "only owner / admin codes can verify", bad_access_code: "access code not accepted", network: "network error" };
    if (j.valid) {
      return "✓ Valid: " + j.user.name + " (" + j.user.slug + ", " + j.user.role + ") · agent " + j.agent.name + " (" + j.agent.id +
        ", logs/" + j.agent.num + ") · conversation " + j.conversationId + " · " + j.time + " UTC · " + j.via;
    }
    return "✗ Not valid: " + (why[j.error] || j.error || "unknown error") +
      (j.user ? " (claims " + j.user.name + " / " + (j.agent && j.agent.id) + ")" : "");
  };
  api.remember = function (a) {
    if (!a || typeof a.text !== "string" || a.text.indexOf(MARK) < 0) return;
    var b = api.extract(a.text);
    for (var i = 0; i < seen.length; i++) if (seen[i].block === b) return;
    seen.push({ block: b, conversationId: (a.conversation && a.conversation.id) || "", at: new Date().toISOString() });
    if (seen.length > MAXB) seen.shift();
  };
  api.blocks = function () { return seen.slice(); };
  api.check = function (text) {
    if (!base) return Promise.resolve({ valid: false, error: "not_configured" });
    var c = "";
    try { c = root.localStorage.getItem("agentAccessCode") || ""; } catch (e) {}
    return root.fetch(base + "/verify", {
      method: "POST",
      headers: { "X-Access-Code": c, "Content-Type": "application/json" },
      body: JSON.stringify({ text: String(text || "").slice(0, 20000) })
    }).then(function (r) { return r.json().catch(function () { return { valid: false, error: "HTTP " + r.status }; }); },
      function () { return { valid: false, error: "network" }; });
  };
  api.allowed = function () { var R = root.AgentRole; return !!(R && (R.last === "owner" || R.last === "admin")); };
  function middleware() {
    return function (next) {
      return function (action) {
        if (action && action.type === "DIRECT_LINE/INCOMING_ACTIVITY" && action.payload) { try { api.remember(action.payload.activity); } catch (e) {} }
        return next(action);
      };
    };
  }
  api.middleware = middleware;
  root.AgentVerify = api;
  if (cfg.verifyButton === false) return;
  var W = root.WebChat;
  if (W && typeof W.createStore === "function" && !W.__awVerify) {
    var cs = W.createStore;
    W.createStore = function () {
      var args = Array.prototype.slice.call(arguments);
      if (!args.length) args.push({});
      args.push(middleware);
      return cs.apply(this, args);
    };
    try { W.__awVerify = true; } catch (e) {}
  }

  var doc = root.document;
  if (!doc) return;
  var panel = null, btn = null;
  function el(tag, attrs, text) {
    var e = doc.createElement(tag);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    return e;
  }
  function openPanel() {
    if (panel) { panel.remove(); panel = null; return; }
    panel = el("div", { id: "verifypanel", role: "dialog", "aria-label": "Verify identity" });
    panel.style.cssText = "position:fixed;top:56px;right:12px;z-index:50;width:min(560px,calc(100vw - 24px));padding:12px;border-radius:10px;" +
      "background:Canvas;color:CanvasText;border:1px solid rgba(128,128,128,.45);box-shadow:0 6px 24px rgba(0,0,0,.25);font:14px system-ui,sans-serif";
    panel.appendChild(el("strong", null, "🔏 Verify an identity block (#62)"));
    var help = el("div", null);
    help.appendChild(el("small", null, seen.length ? "The newest block seen in this tab is filled in. Or paste a log file / copied prompt." : "No block seen in this tab yet: paste a log file or a copied prompt that contains one."));
    panel.appendChild(help);
    var ta = el("textarea", { "aria-label": "Text with an identity block" });
    ta.style.cssText = "width:100%;box-sizing:border-box;min-height:130px;margin:6px 0;font:12px ui-monospace,monospace;background:Field;color:FieldText";
    ta.value = seen.length ? seen[seen.length - 1].block : "";
    panel.appendChild(ta);
    var out = el("div", { role: "status" }, "");
    out.style.cssText = "margin:6px 0;white-space:pre-wrap;word-break:break-word";
    var row = el("div", null);
    row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
    var go = el("button", { type: "button" }, "Verify");
    var close = el("button", { type: "button" }, "Close");
    go.addEventListener("click", function () {
      out.textContent = "Checking…";
      go.disabled = true;
      api.check(ta.value).then(function (j) { out.textContent = api.describe(j); go.disabled = false; });
    });
    close.addEventListener("click", function () { panel.remove(); panel = null; });
    row.appendChild(go);
    row.appendChild(close);
    panel.appendChild(row);
    panel.appendChild(out);
    doc.body.appendChild(panel);
  }
  function paint() { if (btn) btn.hidden = !api.allowed(); }
  function init() {
    var theme = doc.getElementById("theme");
    if (!theme || !theme.parentNode) return;
    btn = el("button", { id: "verifybtn", type: "button", title: "Verify an identity block (#62) - owner / admin", "aria-label": "Verify identity" }, "🔏");
    btn.hidden = true;
    btn.addEventListener("click", openPanel);
    theme.parentNode.insertBefore(btn, theme);
    paint();
    setInterval(paint, 2000);
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof window !== "undefined" ? window : globalThis);
