/* agent-webchat: TODO #150 - a Send button on every device.
 * Owner 2026-12-09 00:58 IST: "send button does not appear on phone (enter goes to next line on phone), can't send message
 * ... send button to appear on all devices". Cause: with voice: true and a browser that has speech recognition (Chrome /
 * Edge, also on Android), Web Chat shows its MICROPHONE button IN PLACE OF the send button. On a PC Enter still sends, so
 * nobody noticed; on a phone Enter adds a new line (#146), so nothing could send. Probably also #145 ("Send button not
 * enabled").
 *
 * How: a MutationObserver watches the main chat's send box. When the box has no Web Chat send button, one button is
 * added after the microphone. It carries Web Chat's own class (webchat__send-button) plus aw-send, so web/app.js
 * (staged files only -> send them) and web/starters.js (starter prompts press Send) find it like the real one.
 * A click submits through Web Chat's store (WEB_CHAT/SUBMIT_SEND_BOX), the normal path: queue, header, logging all apply.
 * Pressing it does not take the focus from the text box, so a phone keyboard stays open.
 * When Web Chat does show its own send button (voice off, browser without speech), nothing is added.
 * Off switch: alwaysSendButton: false in web/config.js. Console: AgentSendButton.state().
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var doc = root.document;
  var api = {};
  var added = 0, clicks = 0;
  var ICON = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
    '<path fill="currentColor" d="M3.4 20.4 21 12 3.4 3.6 3.4 10.2 15 12 3.4 13.8z"/></svg>';

  api.enabled = function () { return cfg.alwaysSendButton !== false; };

  /** Does this send box lack a send button (Web Chat's own or ours)? */
  api.needsButton = function (box) {
    if (!box || typeof box.querySelector !== "function") return false;
    if (box.querySelector(".webchat__send-button")) return false; // Web Chat's own, or ours (same class)
    return !!box.querySelector("textarea, input[type='text']"); // a real send box (not an empty shell)
  };

  function store() {
    var a = root.__agentWebchat, s = a && typeof a.cur === "function" ? a.cur() : null;
    return s && s.store && typeof s.store.dispatch === "function" ? s.store : null;
  }
  /** Click: the normal Web Chat submit (web/app.js already handled "staged files only" in the capture phase). */
  api.submit = function () {
    var st = store();
    if (!st) return false;
    clicks++;
    st.dispatch({ type: "WEB_CHAT/SUBMIT_SEND_BOX", payload: { method: "button" } });
    return true;
  };

  function makeButton(box) {
    var b = doc.createElement("button");
    b.type = "button";
    b.className = "webchat__send-button aw-send";
    b.setAttribute("aria-label", "Send");
    b.setAttribute("title", "Send");
    b.innerHTML = ICON;
    // Keep the focus (and a phone keyboard) in the text box.
    var keep = function (e) { if (e && e.preventDefault) e.preventDefault(); };
    b.addEventListener("mousedown", keep);
    b.addEventListener("pointerdown", keep);
    b.addEventListener("click", function () { api.submit(); });
    // Same colour as the microphone icon next to it (the skin's sendBoxButtonColor).
    try {
      // by attribute: 4.19 renamed the microphone class (CSS modules), the title / label stayed
      var mic = box.querySelector("button[class*='icrophone'], button[title*='icrophone'], button[aria-label*='icrophone']");
      var c = mic && root.getComputedStyle ? root.getComputedStyle(mic).color : "";
      if (c) b.style.color = c;
    } catch (e) { /* default colour */ }
    return b;
  }

  /** Adds the button to every send box that lacks one. Returns how many were added. */
  api.ensure = function () {
    if (!api.enabled() || !doc || typeof doc.querySelectorAll !== "function") return 0;
    var boxes = doc.querySelectorAll(".webchat__send-box"), n = 0;
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i];
      if (!api.needsButton(box)) continue;
      var row = box.querySelector(".webchat__send-box__main") || box;
      row.appendChild(makeButton(box));
      n++; added++;
    }
    return n;
  };
  api.state = function () { return { enabled: api.enabled(), added: added, clicks: clicks }; };
  root.AgentSendButton = api;

  if (!doc || !api.enabled()) return;
  var css = doc.createElement("style");
  css.textContent =
    ".aw-send{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;min-width:40px;min-height:40px;" +
    "padding:0 8px;margin:0;border:0;background:transparent;color:inherit;cursor:pointer;border-radius:8px}" +
    ".aw-send:hover,.aw-send:focus-visible{background:rgba(127,127,127,.15)}" +
    ".aw-send:focus-visible{outline:2px solid currentColor;outline-offset:-2px}";
  (doc.head || doc.documentElement).appendChild(css);
  if (typeof root.MutationObserver === "function") {
    var queued = false;
    var mo = new root.MutationObserver(function () {
      if (queued) return;
      queued = true;
      (root.requestAnimationFrame || setTimeout)(function () { queued = false; api.ensure(); });
    });
    var start = function () { if (doc.body) { mo.observe(doc.body, { childList: true, subtree: true }); api.ensure(); } };
    if (doc.body) start(); else doc.addEventListener("DOMContentLoaded", start);
  }
})(window);
