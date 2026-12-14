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
 * Pressing it does not take the focus from the text box, so a phone keyboard stays open. Its colour is the skin's icon
 * colour (read from the microphone / paperclip SVG fill) and follows a skin change.
 * Proven in a real browser 2026-12-09 (interactive-runner irun/send150-1, Pixel 7 emulation, Web Chat 4.18.0): with
 * speech on Web Chat renders NO send button (mic only); this adds one; Enter = new line; tap = sends both lines.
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
    return b;
  }

  /** Is this a usable CSS colour (not none / transparent / a url())? */
  api.usable = function (c) {
    c = String(c || "").trim();
    return !!c && c !== "none" && c !== "transparent" && !/^url\(/.test(c) && !/rgba\([^)]*,\s*0\)$/.test(c);
  };
  /**
   * The skin's icon colour (styleOptions.sendBoxButtonColor). Web Chat paints its icons through the SVG FILL, not the
   * button's text colour (real-browser check 2026-12-09: button colour was black while the icons were green).
   * The microphone is found by attribute: 4.19 renamed its class (CSS modules), the title / label stayed.
   */
  api.iconColor = function (box) {
    if (!root.getComputedStyle) return "";
    var srcs = ["button[class*='icrophone'] svg", "button[title*='icrophone'] svg", "button[aria-label*='icrophone'] svg",
      "button[class*='pload'] svg", "button[title*='pload'] svg", "button[title*='ttach'] svg", "button[aria-label*='ttach'] svg"];
    for (var i = 0; i < srcs.length; i++) {
      var svg = box.querySelector(srcs[i]);
      if (!svg) continue;
      var path = svg.querySelector ? svg.querySelector("path") : null;
      // fill only: the SVG text colour is black in real browsers whatever the skin
      var cands = [path && root.getComputedStyle(path).fill, root.getComputedStyle(svg).fill];
      for (var j = 0; j < cands.length; j++) if (api.usable(cands[j])) return cands[j];
    }
    return "";
  };
  /** Re-colour our button (a skin change re-renders Web Chat's icons with a new colour). */
  function paint(box) {
    var ours = box.querySelector(".aw-send");
    if (!ours) return;
    try { var c = api.iconColor(box); if (c && ours.style.color !== c) ours.style.color = c; } catch (e) { /* keep */ }
  }

  /** Adds the button to every send box that lacks one. Returns how many were added. */
  api.ensure = function () {
    if (!api.enabled() || !doc || typeof doc.querySelectorAll !== "function") return 0;
    var boxes = doc.querySelectorAll(".webchat__send-box"), n = 0;
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i];
      if (api.needsButton(box)) {
        var row = box.querySelector(".webchat__send-box__main") || box;
        row.appendChild(makeButton(box));
        n++; added++;
      }
      paint(box);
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
  var queued = false;
  var later = function () {
    if (queued) return;
    queued = true;
    (root.requestAnimationFrame || setTimeout)(function () { queued = false; api.ensure(); });
  };
  if (root.AgentDom && root.AgentDom.watch) { root.AgentDom.watch(later); if (doc.body) api.ensure(); else doc.addEventListener("DOMContentLoaded", function () { api.ensure(); }); } // one shared observer (domwatch.js)
  else if (typeof root.MutationObserver === "function") {
    var mo = new root.MutationObserver(later);
    var start = function () { if (doc.body) { mo.observe(doc.body, { childList: true, subtree: true }); api.ensure(); } };
    if (doc.body) start(); else doc.addEventListener("DOMContentLoaded", start);
  }
})(window);
