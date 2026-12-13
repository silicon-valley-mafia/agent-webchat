/* agent-webchat: TODO #69 - 💬 Feedback.
 *
 * A 💬 button (header of the main chat and of the 🧪 group page) opens a small form: kind (bug / idea / question /
 * other), text (max 8000 characters) and "include the agent and conversation id". Send -> POST /feedback; the Worker
 * writes ONE new file (= one commit) per feedback into the logs repo, sorted by person:
 *   feedback/<person>/<YYYY-MM-DD>/<HHMMSS>-<kind>-<4 hex>.md
 * The person comes from the access code (the Worker decides; the page never sends a name).
 * The conversation offered is the chat opened last in this tab (remembered from /token and /resume answers).
 * Off switch: feedback: false in web/config.js (the Worker also has FEEDBACK = "off"). Console: AgentFeedback.
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var MAX = 8000;
  var KINDS = [["bug", "🐞 Bug"], ["idea", "💡 Idea"], ["question", "❓ Question"], ["other", "📝 Other"]];
  var api = { last: { agent: "", conversationId: "" }, KINDS: KINDS.map(function (k) { return k[0]; }), MAX: MAX };
  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";

  function code() { try { return root.localStorage.getItem("agentAccessCode") || ""; } catch (e) { return ""; } }
  /** Pure: the request body for a form state. */
  api.body = function (kind, text, withChat, page) {
    var b = { kind: api.KINDS.indexOf(kind) >= 0 ? kind : "other", text: String(text || "").trim().slice(0, MAX), page: page || "main" };
    if (withChat && api.last.conversationId) { b.conversationId = api.last.conversationId; if (api.last.agent) b.agent = api.last.agent; }
    return b;
  };
  /** Pure: what to tell the person about a /feedback answer. */
  api.message = function (status, j) {
    j = j || {};
    if (j.saved) return "✓ Thanks - saved.";
    var e = j.error || ("HTTP " + status);
    if (e === "empty") return "Write something first.";
    if (e === "too_long") return "Too long: max " + (j.max || MAX) + " characters.";
    if (e === "rate_limited") return "Too many in a minute - try again shortly.";
    if (e === "feedback_disabled") return "Feedback is switched off on the server.";
    if (e === "bad_access_code") return "Your access code was not accepted.";
    return "Not saved (" + e + "). Try again.";
  };
  api.send = function (body) {
    if (!base) return Promise.resolve({ status: 0, j: { error: "not_configured" } });
    return root.fetch(base + "/feedback", {
      method: "POST",
      headers: { "X-Access-Code": code(), "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, j: j }; }); },
      function () { return { status: 0, j: { error: "network" } }; });
  };
  root.AgentFeedback = api;
  /** agent review W17 (2026-12-13): offer the chat on screen, not the chat opened last. */
  api.follow = function (conv) {
    if (!conv || conv === api.last.conversationId) return api.last;
    var map = {};
    try { map = JSON.parse(root.localStorage.getItem("agentConvAgent") || "{}") || {}; } catch (x) {}
    api.last = { agent: map[conv] || "", conversationId: conv };
    return api.last;
  };
  if (root.addEventListener) root.addEventListener("agentwebchat:chat", function (e) { api.follow(e && e.detail && e.detail.conversationId); });

  // remember the chat opened last (same idea as header.js / role.js)
  var origFetch = root.fetch;
  if (base && typeof origFetch === "function") {
    root.fetch = function (input, init) {
      var url = typeof input === "string" ? input : (input && input.url) || "";
      var p = origFetch.apply(this, arguments);
      if (url !== base + "/token" && url !== base + "/resume") return p;
      return p.then(function (r) {
        if (!r || !r.ok || !r.clone) return r;
        return r.clone().json().then(function (j) {
          if (j && j.conversationId) api.last = { agent: (j.agent && j.agent.id) || "", conversationId: j.conversationId };
          return r;
        }, function () { return r; });
      });
    };
  }

  var doc = root.document;
  if (!doc || cfg.feedback === false) return;
  var panel = null, btn = null;
  function el(tag, attrs, text) {
    var e = doc.createElement(tag);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    return e;
  }
  function style() {
    if (doc.getElementById("aw-fb-css")) return;
    var s = el("style", { id: "aw-fb-css" });
    s.textContent =
      "#fbpanel{position:fixed;top:56px;right:12px;z-index:50;width:min(460px,calc(100vw - 24px));padding:12px;border-radius:10px;" +
      "background:Canvas;color:CanvasText;border:1px solid rgba(128,128,128,.45);box-shadow:0 6px 24px rgba(0,0,0,.25);font:14px system-ui,sans-serif}" +
      "#fbpanel textarea{width:100%;box-sizing:border-box;min-height:140px;margin:6px 0;font:14px system-ui,sans-serif;background:Field;color:FieldText}" +
      "#fbpanel .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px}#fbpanel small{opacity:.75}";
    doc.head.appendChild(s);
  }
  function openPanel() {
    if (panel) { panel.remove(); panel = null; return; }
    var page = doc.getElementById("grp") ? "group" : "main";
    panel = el("div", { id: "fbpanel", role: "dialog", "aria-label": "Feedback" });
    panel.appendChild(el("strong", null, "💬 Feedback"));
    panel.appendChild(el("div", null)).appendChild(el("small", null, "Saved for the owner in the private logs repo under your name. No secrets, please."));
    var row = el("div", { class: "row" });
    var kind = el("select", { "aria-label": "Kind" });
    KINDS.forEach(function (k) { kind.appendChild(el("option", { value: k[0] }, k[1])); });
    row.appendChild(kind);
    panel.appendChild(row);
    var ta = el("textarea", { maxlength: String(MAX), "aria-label": "Feedback text", placeholder: "What happened / what would help?" });
    panel.appendChild(ta);
    var row2 = el("div", { class: "row" });
    var lab = el("label", null);
    var chat = el("input", { type: "checkbox" });
    chat.checked = !!api.last.conversationId;
    chat.disabled = !api.last.conversationId;
    lab.appendChild(chat);
    lab.appendChild(doc.createTextNode(" Include the agent and conversation id" + (api.last.agent ? " (" + api.last.agent + ")" : "")));
    var count = el("small", null, "0 / " + MAX);
    ta.addEventListener("input", function () { count.textContent = ta.value.length + " / " + MAX; });
    row2.appendChild(lab);
    row2.appendChild(count);
    panel.appendChild(row2);
    var row3 = el("div", { class: "row" });
    var send = el("button", { type: "button" }, "Send");
    var close = el("button", { type: "button" }, "Close");
    var status = el("small", { role: "status" }, "");
    send.addEventListener("click", function () {
      var b = api.body(kind.value, ta.value, chat.checked, page);
      if (!b.text) { status.textContent = api.message(400, { error: "empty" }); return; }
      send.disabled = true;
      status.textContent = "Sending…";
      api.send(b).then(function (r) {
        status.textContent = api.message(r.status, r.j);
        send.disabled = false;
        if (r.j && r.j.saved) { ta.value = ""; count.textContent = "0 / " + MAX; setTimeout(function () { if (panel) { panel.remove(); panel = null; } }, 1500); }
      });
    });
    close.addEventListener("click", function () { panel.remove(); panel = null; });
    row3.appendChild(send);
    row3.appendChild(close);
    row3.appendChild(status);
    panel.appendChild(row3);
    doc.body.appendChild(panel);
    ta.focus();
  }
  function paint() { if (btn) btn.hidden = !code(); }
  function init() {
    style();
    var theme = doc.getElementById("theme");
    var nav = doc.querySelector && doc.querySelector("#grp header nav");
    var anchor = theme || (nav && nav.lastElementChild);
    if (!anchor || !anchor.parentNode) return;
    btn = el("button", { id: "fbbtn", type: "button", title: "Send feedback to the owner", "aria-label": "Feedback" }, "💬");
    btn.addEventListener("click", openPanel);
    anchor.parentNode.insertBefore(btn, anchor);
    paint();
    setInterval(paint, 2000); // appears once an access code is saved
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof window !== "undefined" ? window : globalThis);
