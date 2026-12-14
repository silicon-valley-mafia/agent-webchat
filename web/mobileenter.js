/* agent-webchat: TODO #146 - on phones and tablets (touch keyboard) Enter adds a new line; the Send button sends.
 * Owner 2026-12-06 22:14 IST: "on mobile browser still unable to go to a second line". Web Chat's send box and the
 * group chat box (web/group.js) send on Enter and only add a line with Shift+Enter, which phone keyboards don't have.
 *
 * How: one capture-phase listener on the document for keydown and keypress (Web Chat versions submit on either).
 * On a touch-first device (primary pointer coarse and no hover: phones, most tablets without a mouse) a plain Enter in
 * the send box / group box is stopped before Web Chat, web/app.js or web/group.js see it. It is NOT preventDefault-ed,
 * so the browser still inserts the new line and Web Chat's input handler keeps its text in sync.
 * Still sends: the Send button, Ctrl+Enter / Cmd+Enter (tablet keyboards). Shift+Enter: new line as before.
 * The boxes also get enterkeyhint="enter", so the keyboard shows a return key instead of "Send".
 * Desktop (mouse / trackpad): unchanged - Enter sends, Shift+Enter adds a line.
 * Off switch: mobileEnterNewline: false in web/config.js (Enter sends on every device, as before).
 * Console: AgentMobileEnter.state().
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var doc = root.document;
  var api = {};
  var BOX = ".webchat__send-box textarea, #gtext";
  var stopped = 0;

  function mq(q) {
    try { return !!(root.matchMedia && root.matchMedia(q).matches); } catch (e) { return false; }
  }
  /** Touch-first device: the primary pointer is coarse and cannot hover. */
  api.touchFirst = function () { return mq("(pointer: coarse)") && !mq("(hover: hover)"); };
  /** Is the new-line rule active on this page right now? */
  api.enabled = function () { return cfg.mobileEnterNewline !== false && api.touchFirst(); };
  /** Pure: should this key event become a new line instead of a send? */
  api.keepNewline = function (e, on) {
    if (!on || !e || e.key !== "Enter") return false;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false; // Ctrl/Cmd+Enter sends; Shift+Enter is a line already
    if (e.isComposing || e.keyCode === 229) return false; // the keyboard is still confirming a word (IME)
    var t = e.target;
    if (!t || t.tagName !== "TEXTAREA" || typeof t.matches !== "function") return false; // a one-line input holds no line
    try { return t.matches(BOX); } catch (x) { return false; }
  };
  function onKey(e) {
    if (api.keepNewline(e, api.enabled())) { e.stopPropagation(); stopped++; }
  }
  /** Keyboard hint: a return key, not "Send", on the boxes this rule covers. */
  api.hint = function () {
    if (!api.enabled() || !doc || !doc.querySelectorAll) return 0;
    var list = doc.querySelectorAll(BOX), n = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].getAttribute("enterkeyhint") !== "enter") { list[i].setAttribute("enterkeyhint", "enter"); n++; }
    }
    return n;
  };
  api.state = function () {
    return { enabled: api.enabled(), touchFirst: api.touchFirst(), off: cfg.mobileEnterNewline === false, stopped: stopped };
  };
  root.AgentMobileEnter = api;

  if (doc && doc.addEventListener && cfg.mobileEnterNewline !== false) {
    doc.addEventListener("keydown", onKey, true);
    doc.addEventListener("keypress", onKey, true);
    if (root.AgentDom && root.AgentDom.watch) { root.AgentDom.watch(function () { api.hint(); }); api.hint(); } // one shared observer (domwatch.js)
    else if (typeof root.MutationObserver === "function") {
      var mo = new root.MutationObserver(function () { api.hint(); });
      var start = function () { if (doc.body) { mo.observe(doc.body, { childList: true, subtree: true }); api.hint(); } };
      if (doc.body) start(); else doc.addEventListener("DOMContentLoaded", start);
    }
  }
})(window);
