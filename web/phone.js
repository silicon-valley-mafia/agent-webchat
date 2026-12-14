/* agent-webchat TODO #190 (owner 2026-12-09 15:50 IST, phone screenshots: "this is practically unusable") and #189
 * ("couldn't paste image from clipboard on phone").
 *
 * #190 PHONE LAYOUT. On a narrow screen the header wrapped into ~7 rows (~22 buttons) and took ~43% of the page.
 * With the phone layout on (html.aw-phone, styles in web/phone.css) the header is ONE slim row: the chats button,
 * the agent picker (or title), the working state + Stop, and a "⋮" button. Every other header button stays where the
 * other scripts put it (header .right) - nothing is moved - and "⋮" shows that group as a drop-down panel. Message
 * buttons (Copy / Reuse / Resend ...) go under the bubble, code and long paths scroll sideways, staged files take
 * one row.
 *   Setting "📱 Phone layout": auto (default: on when the window is at most 700 px wide or 500 px tall), on (always, also on a PC),
 *   off (never). The button cycles auto -> on -> off and is remembered per browser (localStorage aw-phone-layout).
 *   Off switch for everyone: phoneLayout: false in web/config.js ("on" / "off" / "auto" set the default).
 *
 * #189 PASTE IMAGE. Phone keyboards (Gboard clipboard) insert images through Android's rich-content path, which a
 * web page never receives as a paste event ("Brave does not support image pasting here"). "📋 Paste image" reads
 * the clipboard on tap (navigator.clipboard.read, needs the user's tap + permission) and stages any image like a
 * picked file. Shown on touch devices and in the phone layout; pasteImageButton: false in config.js hides it.
 *
 * Console: AgentPhone.state(). */
(function (root) {
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var KEY = "aw-phone-layout";
  // narrow OR short: a phone held sideways is ~860 x 360 - the full header took 38% of it (layout check #192)
  var NARROW = "(max-width: 700px), (max-height: 500px)";
  var MODES = ["auto", "on", "off"];

  // ---------- pure helpers (worker/test/phone190.test.js) ----------
  function validMode(m) { return MODES.indexOf(m) >= 0; }
  /** The effective mode: the browser's choice, else the config default, else auto. */
  function pickMode(saved, configured) {
    if (validMode(saved)) return saved;
    if (validMode(configured)) return configured;
    return "auto";
  }
  /** Is the phone layout on? cfgPhone === false turns it off for everyone. */
  function decide(mode, narrow, cfgPhone) {
    if (cfgPhone === false) return false;
    return mode === "on" || (mode === "auto" && !!narrow);
  }
  function nextMode(m) { return MODES[(MODES.indexOf(validMode(m) ? m : "auto") + 1) % MODES.length]; }
  /** File name for a pasted image blob of the given MIME type. */
  function pastedName(type, now) {
    var ext = String(type || "image/png").split("/")[1] || "png";
    ext = ext.replace("jpeg", "jpg").replace(/\+.*$/, "").replace(/[^a-z0-9]/gi, "") || "png";
    var d = new Date(now || Date.now());
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return "pasted-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + "." + ext;
  }

  var api = { pickMode: pickMode, decide: decide, nextMode: nextMode, pastedName: pastedName, MODES: MODES.slice(), KEY: KEY, NARROW: NARROW };
  root.AgentPhone = api;

  var doc = root.document;
  if (!doc || !doc.addEventListener || cfg.phoneLayout === false && cfg.pasteImageButton === false) return;

  function ls(k, v) {
    try { if (v === undefined) return root.localStorage.getItem(k); root.localStorage.setItem(k, v); } catch (e) {}
    return null;
  }
  function mq(q) { return !!(root.matchMedia && root.matchMedia(q).matches); }
  function mode() { return pickMode(ls(KEY), cfg.phoneLayout); }
  function active() { return decide(mode(), mq(NARROW), cfg.phoneLayout); }
  function touch() { return mq("(pointer: coarse)") && !mq("(hover: hover)"); }
  function html() { return doc.documentElement; }
  function note(text) {
    var n = doc.getElementById("noticetext");
    if (n && n.parentNode) { n.textContent = text; n.parentNode.hidden = false; } else if (root.alert) root.alert(text);
  }

  var els = {};
  function measure() {
    var h = doc.querySelector("#app header");
    if (h && h.getBoundingClientRect) html().style.setProperty("--aw-hh", Math.round(h.getBoundingClientRect().bottom) + "px");
  }
  function setMenu(on) {
    html().classList.toggle("aw-phone-menu", !!on);
    if (els.more) els.more.setAttribute("aria-expanded", on ? "true" : "false");
    if (on) measure();
  }
  function apply() {
    var on = active();
    html().classList.toggle("aw-phone", on);
    if (!on) setMenu(false);
    if (els.mode) els.mode.textContent = "📱 Phone layout: " + mode();
    if (els.paste) els.paste.hidden = !(on || touch());
    measure();
  }

  function pasteImage() {
    var c = root.navigator && root.navigator.clipboard;
    if (!c || !c.read) { note("This browser can't read images from the clipboard on a web page. Use 📎 to attach the image instead."); return; }
    c.read().then(function (items) {
      var jobs = [];
      (items || []).forEach(function (it) {
        var t = (it.types || []).filter(function (x) { return String(x).indexOf("image/") === 0; })[0];
        if (t) jobs.push(it.getType(t).then(function (b) { return new root.File([b], pastedName(t), { type: t }); }));
      });
      if (!jobs.length) { note("No image on the clipboard - copy an image (or screenshot) first, or use 📎."); return null; }
      return Promise.all(jobs).then(function (files) {
        var w = root.__agentWebchat;
        if (w && w.sendFiles) w.sendFiles(files); else note("Open a chat first, then paste the image.");
      });
    }).catch(function (e) {
      note(e && e.name === "NotAllowedError"
        ? "The browser did not allow reading the clipboard. Allow it for this site (🔒 in the address bar), or use 📎."
        : "Couldn't read the clipboard: " + ((e && e.message) || e) + ". Use 📎 instead.");
    });
  }

  function build() {
    var header = doc.querySelector("#app header"), right = doc.querySelector("#app header .right");
    if (!header || !right) return;
    if (cfg.phoneLayout !== false) {
      els.more = doc.createElement("button");
      els.more.id = "awmore"; els.more.type = "button"; els.more.textContent = "⋮";
      els.more.title = "More - every other button";
      els.more.setAttribute("aria-label", "More options");
      els.more.setAttribute("aria-haspopup", "true");
      els.more.setAttribute("aria-expanded", "false");
      els.more.addEventListener("click", function (e) { e.stopPropagation(); setMenu(!html().classList.contains("aw-phone-menu")); });
      header.appendChild(els.more);

      els.mode = doc.createElement("button");
      els.mode.id = "phonemodebtn"; els.mode.type = "button";
      els.mode.title = "Phone layout: auto = on narrow screens, on = always, off = never (remembered in this browser)";
      els.mode.addEventListener("click", function () { ls(KEY, nextMode(mode())); apply(); });
      right.appendChild(els.mode);

      // close the ⋮ panel: tap outside it, Esc
      doc.addEventListener("click", function (e) {
        if (!html().classList.contains("aw-phone-menu")) return;
        var t = e.target;
        if (t === els.more || right.contains(t)) return;
        setMenu(false);
      }, true);
      doc.addEventListener("keydown", function (e) { if (e.key === "Escape" && html().classList.contains("aw-phone-menu")) { e.preventDefault(); setMenu(false); } }); // (Esc must not also Stop)
    }
    if (cfg.pasteImageButton !== false) {
      els.paste = doc.createElement("button");
      els.paste.id = "pasteimg"; els.paste.type = "button"; els.paste.textContent = "📋 Paste image";
      els.paste.title = "Attach the image on your clipboard (phones: copy a screenshot, then tap here)";
      els.paste.hidden = true;
      els.paste.addEventListener("click", function () { setMenu(false); pasteImage(); });
      right.insertBefore(els.paste, right.firstChild);
    }
    if (root.matchMedia) {
      var m = root.matchMedia(NARROW);
      if (m.addEventListener) m.addEventListener("change", apply); else if (m.addListener) m.addListener(apply);
    }
    root.addEventListener("resize", function () { if (html().classList.contains("aw-phone-menu")) measure(); });
    apply();
  }

  api.state = function () { return { mode: mode(), active: active(), narrow: mq(NARROW), touch: touch(), menuOpen: html().classList.contains("aw-phone-menu") }; };
  api.setMenu = setMenu;
  api.apply = apply;
  api.pasteImage = pasteImage;
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", build); else build();
})(typeof window !== "undefined" ? window : globalThis);
