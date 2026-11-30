/* agent-webchat: TODO #75 - owner-only "💭 Show thinking" switch (owner 2026-11-29 19:00 IST: "lets follow this default
 * setting for other users. additionally just give me a toggle thats it").
 * 2026-11-30 08:13 IST (owner: "the thinking box, by default it should be enabled for me also"): default is now ON for
 * the owner too. The choice is kept under a new key ("agentThinkingShow2"), so a browser that had it off from the old
 * default starts with the box shown; clicking 💭 Off still hides it in that browser.
 *
 * Everyone else: unchanged (#3) - the 💭 box is shown, every reply's reasoning is logged and is in History / Download /
 * Save. Owner (the code whose role is "owner", from /token or /resume via web/role.js): a 💭 button in the header,
 * saved in THIS browser (localStorage "agentThinkingShow2"), default ON = the box is shown. Hiding is display only:
 * the reasoning is still captured and logged exactly as before.
 * Off switch: thinkingToggle: false in web/config.js (owner sees the box, no button). showThinking: false still wins.
 * Console: AgentThinkPref.state().
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var KEY = "agentThinkingShow2";
  var api = {};
  var btn = null, style = null, tries = 0, timer = null, gaveUp = false;

  function ls(k, v) {
    try {
      var s = root.localStorage;
      if (!s) return null;
      if (v === undefined) return s.getItem(k);
      s.setItem(k, v);
    } catch (e) {}
    return null;
  }
  function role() { var R = root.AgentRole; return (R && R.last) || ""; }

  /** Pure-ish: is the switch offered to this page? */
  api.enabled = function () { return cfg.thinkingToggle !== false && cfg.showThinking !== false && role() === "owner"; };
  /** The owner's choice in this browser (default on: only an explicit "0" hides). */
  api.on = function () { return ls(KEY) !== "0"; };
  /** Should the 💭 box be hidden right now? Only for the owner who switched it off in this browser. */
  api.hidden = function () {
    if (cfg.thinkingToggle === false || cfg.showThinking === false || api.on()) return false;
    var r = role();
    if (r === "") return cfg.sendRole !== false && !gaveUp; // chose off: hidden from the first paint, until the role is known
    return r === "owner";
  };
  api.set = function (on) { ls(KEY, on ? "1" : "0"); apply(); return api.on(); };
  api.state = function () { return { enabled: api.enabled(), on: api.on(), hidden: api.hidden(), role: role() }; };

  function apply() {
    var doc = root.document;
    if (!doc) return;
    if (!style && doc.head) {
      style = doc.createElement("style");
      style.id = "thinkprefcss";
      doc.head.appendChild(style);
    }
    if (style) style.textContent = api.hidden() ? "#thinkbox{display:none !important}" : "";
    if (btn) {
      btn.hidden = !api.enabled();
      btn.textContent = api.on() ? "💭 On" : "💭 Off";
      btn.setAttribute("aria-pressed", api.on() ? "true" : "false");
      btn.title = (api.on() ? "Thinking box shown" : "Thinking box hidden") +
        " (only you have this switch; the reasoning is still logged). Click to " + (api.on() ? "hide" : "show") + ".";
    }
  }
  api.apply = apply;

  function ensure() {
    var doc = root.document;
    if (!doc) return true;
    if (!api.enabled()) { apply(); return role() !== ""; } // role known and not owner -> done
    if (!btn) {
      var right = doc.querySelector && doc.querySelector("header .right");
      if (!right) return false;
      btn = doc.createElement("button");
      btn.id = "thinkbtn";
      btn.type = "button";
      btn.addEventListener("click", function () { api.set(!api.on()); });
      var before = doc.getElementById("widthbtn");
      if (before && before.parentNode === right) right.insertBefore(btn, before); else right.appendChild(btn);
    }
    apply();
    return true;
  }
  api.ensure = ensure;
  root.AgentThinkPref = api;

  if (cfg.thinkingToggle === false || !root.document) return;
  // If this browser chose off, it holds from the first paint (hidden until the role is known, see api.hidden).
  // A non-owner's role arrives with /token before any reply, so their box is never affected.
  function tick() {
    tries++;
    var done = false;
    try { done = ensure(); } catch (e) {}
    if (done && role() !== "") { if (timer) root.clearInterval(timer); timer = null; }
    else if (tries > 600 && timer) { root.clearInterval(timer); timer = null; gaveUp = true; apply(); }
  }
  if (typeof root.setInterval === "function") timer = root.setInterval(tick, 500);
  tick();
})(typeof window !== "undefined" ? window : globalThis);
