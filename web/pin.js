/* agent-webchat: TODO #38 - 📌 Pinned context.
 *
 * A saved text block (rules, inputs, reminders) that is added on top of your next message - or every message -
 * when switched on. One pinned text per agent, kept in this browser (localStorage "agentPins").
 *   📌 button in the header  -> small editor: text, "next message only" / "every message", on / off
 *   chip above the send box  -> shows when it will be added; ✕ switches it off; click opens the editor
 * The text travels inside the same [session header] ... [end of header] block as #51 / #62 (web/header.js asks
 * AgentPin.take() when you send), so Copy / Reuse, message times and the header fold already handle it, and the
 * transcript shows exactly what was sent. "Next message only" switches itself off after that message.
 * Limit: 4000 characters. Never put secrets in it: it is sent to the agent and written to the logs repo.
 * Off switch: pinContext: false in web/config.js. Console: AgentPin.state().
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var KEY = "agentPins";
  var MAX = 4000;
  var api = {};

  function ls(k, v) {
    try {
      var s = root.localStorage;
      if (!s) return null;
      if (v === undefined) return s.getItem(k);
      s.setItem(k, v);
    } catch (e) {}
    return null;
  }
  api.all = function () { try { var o = JSON.parse(ls(KEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; } };
  api.save = function (o) { ls(KEY, JSON.stringify(o)); };
  /** The agent of an open conversation (agents.js remembers it), else the agent shown now, else "_" (one agent). */
  api.agentOf = function (conv) {
    var map = {};
    try { map = JSON.parse(ls("agentConvAgent") || "{}") || {}; } catch (e) {}
    if (conv && map[conv]) return map[conv];
    var A = root.AgentAgents;
    var cur = A && typeof A.state === "function" ? A.state().current : null;
    return cur || "_";
  };
  /** agent review W14a (2026-12-13): the send that took a one-shot pin failed - switch it back on (unless it was
   * edited or switched on again meanwhile), so Retry / sending again carries it. -> true when given back. */
  api.lastTaken = null;
  api.giveBack = function (conv) {
    var t = api.lastTaken;
    api.lastTaken = null;
    if (!t || t.conv !== (conv || "") || Date.now() - t.at > 600000) return false;
    var p = api.get(t.agent);
    if (p.on || p.text !== t.text) return false;
    p.on = true;
    api.set(t.agent, p);
    return true;
  };
  /** Pure: a clean pin entry. */
  api.norm = function (p) {
    p = p && typeof p === "object" ? p : {};
    return { text: String(p.text || "").slice(0, MAX), mode: p.mode === "every" ? "every" : "once", on: !!p.on };
  };
  api.get = function (agent) { return api.norm(api.all()[agent || "_"]); };
  api.set = function (agent, p) {
    var o = api.all();
    o[agent || "_"] = api.norm(p);
    api.save(o);
    paint();
  };
  /** Called by header.js for every message you send. Returns the text to add ("" = nothing). */
  api.take = function (conv) {
    if (cfg.pinContext === false) return "";
    var a = api.agentOf(conv);
    var p = api.get(a);
    var t = p.text.trim();
    if (!p.on || !t) return "";
    if (p.mode === "once") { p.on = false; api.set(a, p); api.lastTaken = { conv: conv || "", agent: a, text: p.text, at: Date.now() }; }
    return "📌 pinned:\n" + t;
  };
  api.state = function () { var a = api.agentOf(""); return { agent: a, pin: api.get(a), all: api.all() }; };
  root.AgentPin = api;

  var doc = root.document;
  if (!doc || cfg.pinContext === false) return;

  var panel = null, chip = null, btn = null;
  function el(tag, attrs, text) {
    var e = doc.createElement(tag);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    return e;
  }
  function style() {
    if (doc.getElementById("aw-pin-css")) return;
    var s = el("style", { id: "aw-pin-css" });
    s.textContent =
      "#pinpanel{position:fixed;top:56px;right:12px;z-index:50;width:min(460px,calc(100vw - 24px));padding:12px;border-radius:10px;" +
      "background:Canvas;color:CanvasText;border:1px solid rgba(128,128,128,.45);box-shadow:0 6px 24px rgba(0,0,0,.25);font:14px system-ui,sans-serif}" +
      "#pinpanel textarea{width:100%;box-sizing:border-box;min-height:140px;margin:6px 0;font:13px ui-monospace,monospace;background:Field;color:FieldText}" +
      "#pinpanel .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px}#pinpanel small{opacity:.75}" +
      "#pinchip{margin:4px 12px;padding:4px 10px;border-radius:999px;display:inline-flex;gap:8px;align-items:center;font-size:13px;" +
      "border:1px solid rgba(128,128,128,.45);cursor:pointer;align-self:flex-start}#pinchip button{border:0;background:none;cursor:pointer;color:inherit}" +
      "#pinbtn.on{outline:2px solid #2563eb}";
    doc.head.appendChild(s);
  }
  function agentName(id) {
    var A = root.AgentAgents, st = A && typeof A.state === "function" ? A.state() : null;
    var list = (st && st.agents) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i].name;
    return id === "_" ? (cfg.title || "this agent") : id;
  }
  function openPanel() {
    var a = api.agentOf("");
    var p = api.get(a);
    if (panel) panel.remove();
    panel = el("div", { id: "pinpanel", role: "dialog", "aria-label": "Pinned text" });
    panel.appendChild(el("strong", null, "📌 Pinned text for " + agentName(a)));
    panel.appendChild(el("div", null)).appendChild(el("small", null, "Added on top of your message (inside the session header). Sent to the agent and saved in the logs: no secrets."));
    var ta = el("textarea", { maxlength: String(MAX), "aria-label": "Pinned text" });
    ta.value = p.text;
    panel.appendChild(ta);
    var count = el("small", null, "");
    var upd = function () { count.textContent = ta.value.length + " / " + MAX; };
    ta.addEventListener("input", upd);
    upd();
    var row = el("div", { class: "row" });
    var mode = el("select", { "aria-label": "When" });
    [["once", "Next message only"], ["every", "Every message"]].forEach(function (m) {
      var o = el("option", { value: m[0] }, m[1]);
      if (p.mode === m[0]) o.selected = true;
      mode.appendChild(o);
    });
    var onLab = el("label", null);
    var on = el("input", { type: "checkbox" });
    on.checked = p.on;
    onLab.appendChild(on);
    onLab.appendChild(doc.createTextNode(" On"));
    row.appendChild(mode);
    row.appendChild(onLab);
    row.appendChild(count);
    panel.appendChild(row);
    var row2 = el("div", { class: "row" });
    var save = el("button", { type: "button" }, "Save");
    var clear = el("button", { type: "button" }, "Clear");
    var close = el("button", { type: "button" }, "Close");
    save.addEventListener("click", function () {
      api.set(a, { text: ta.value, mode: mode.value, on: on.checked && !!ta.value.trim() });
      panel.remove();
      panel = null;
    });
    clear.addEventListener("click", function () { ta.value = ""; on.checked = false; upd(); });
    close.addEventListener("click", function () { panel.remove(); panel = null; });
    row2.appendChild(save);
    row2.appendChild(clear);
    row2.appendChild(close);
    panel.appendChild(row2);
    doc.body.appendChild(panel);
    ta.focus();
    panel._agent = a; // W17
    panel._clean = function () { return ta.value === p.text && on.checked === p.on && mode.value === p.mode; };
  }
  function paint() {
    if (!btn) return;
    var a = api.agentOf("");
    var p = api.get(a);
    var live = p.on && !!p.text.trim();
    btn.className = live ? "on" : "";
    btn.title = live ? "Pinned text is ON (" + (p.mode === "every" ? "every message" : "next message") + ")" : "Pinned text (off)";
    var chatOpen = !!(doc.getElementById("chatwrap") && !doc.getElementById("chatwrap").hidden);
    if (!live || !chatOpen) { if (chip) chip.hidden = true; return; }
    if (!chip) {
      chip = el("div", { id: "pinchip", role: "status", "data-aw-quiet": "" });
      chip.addEventListener("click", function (e) { if (e.target === chip || e.target.tagName === "SPAN") openPanel(); });
      var anchor = doc.getElementById("queued");
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(chip, anchor);
      else doc.body.appendChild(chip);
    }
    // agent review gaAA01 2.4 (2026-12-14): rebuilt only when the wording changes (it was every 1.5 s, which re-read
    // the role=status chip and dropped focus from its ✕); ✕ reads the current agent and text when clicked.
    var words = "📌 Pinned text goes with " + (p.mode === "every" ? "every message" : "your next message");
    if (chip.getAttribute("data-words") !== words || !chip.querySelector("button")) {
      chip.innerHTML = "";
      chip.appendChild(el("span", null, words));
      var x = el("button", { type: "button", title: "Switch off", "aria-label": "Switch pinned text off" }, "✕");
      x.addEventListener("click", function (e) { e.stopPropagation(); var a2 = api.agentOf(""), q = api.get(a2); q.on = false; api.set(a2, q); });
      chip.appendChild(x);
      chip.setAttribute("data-words", words);
    }
    chip.hidden = false;
  }
  api.paint = paint;

  function init() {
    style();
    var theme = doc.getElementById("theme");
    if (!theme || !theme.parentNode) return;
    btn = el("button", { id: "pinbtn", type: "button", "aria-label": "Pinned text" }, "📌");
    btn.addEventListener("click", openPanel);
    theme.parentNode.insertBefore(btn, theme);
    paint();
    setInterval(paint, 1500); // follows agent switches and New chat without touching app.js
    root.addEventListener && root.addEventListener("storage", function (e) { if (e.key === KEY) paint(); });
    // agent review W17 (2026-12-13): another chat (maybe another agent) is on screen - an untouched editor for the
    // previous agent closes; one with typing stays (its title names the agent it saves to).
    root.addEventListener && root.addEventListener("agentwebchat:chat", function () {
      if (panel && panel._agent !== api.agentOf("") && panel._clean && panel._clean()) { panel.remove(); panel = null; }
      paint();
    });
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof window !== "undefined" ? window : globalThis);
