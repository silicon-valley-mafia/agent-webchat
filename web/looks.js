/* agent-webchat TODO #26 (2026-11-29): the 🎨 button opens a menu of every skin and layout instead of cycling through
 * them one click at a time. Loaded after skins.js and before app.js. It catches the click on #skinbtn first (capture
 * phase on the document), so app.js's own "next skin" handler doesn't run; picking an entry saves it under the same
 * localStorage key app.js reads ("agentSkin"), sets <html data-skin> and asks app.js to re-render Web Chat in place
 * (window.__agentWebchat.applyTheme: same connection, nothing replayed). Off switch: skinMenu: false in config.js
 * (back to cycling). Console: AgentLooks.list(), AgentLooks.set("paper"), AgentLooks.current(). */
(function () {
  var cfg = window.AGENT_WEBCHAT_CONFIG || {};
  var KEY = "agentSkin";
  var menu = null;

  function enabled() { return cfg.skinMenu !== false; }
  function skins() { return window.AgentSkins || { classic: { label: "Classic" } }; }
  function order() {
    var s = skins();
    return (window.AgentSkinOrder || Object.keys(s)).filter(function (k) { return !!s[k]; });
  }
  function store() { try { return window.localStorage; } catch (e) { return null; } }
  function current() {
    var s = skins(), ls = store(), m = null;
    try { m = ls && ls.getItem(KEY); } catch (e) {}
    m = m || cfg.skin || "classic";
    return s[m] ? m : "classic";
  }
  function list() {
    var s = skins();
    var item = function (k) { return { key: k, label: s[k].label || k, layout: !!s[k].layout, current: k === current() }; };
    return {
      skins: order().filter(function (k) { return !s[k].layout; }).map(item),
      layouts: order().filter(function (k) { return !!s[k].layout; }).map(item)
    };
  }
  // small colour sample for the menu: page background + accent, taken from the skin's light styleOptions
  function swatch(k) {
    var sk = skins()[k] || {}, l = sk.light || {}, a = sk.all || {};
    var bg = l.backgroundColor && l.backgroundColor !== "transparent" ? l.backgroundColor : (l.bubbleBackground || a.bubbleBackground || "#ffffff");
    if (bg === "transparent") bg = "#f4f2fb";
    var ac = l.accent || a.accent || cfg.accentColor || "#2563eb";
    return "linear-gradient(135deg, " + bg + " 0 55%, " + ac + " 55% 100%)";
  }

  function doc() { return window.document; }
  function isSkinBtn(t) {
    for (var n = t, i = 0; n && i < 6; n = n.parentNode, i++) if (n.id === "skinbtn") return true;
    return false;
  }
  function inMenu(t) {
    for (var n = t, i = 0; n && i < 8; n = n.parentNode, i++) if (n === menu) return true;
    return false;
  }

  function set(k) {
    var s = skins();
    if (!s[k]) return false;
    var ls = store();
    try { if (ls) ls.setItem(KEY, k); } catch (e) {}
    var d = doc();
    if (d && d.documentElement) d.documentElement.setAttribute("data-skin", k);
    var b = d && d.getElementById && d.getElementById("skinbtn");
    if (b) b.title = "Skin: " + s[k].label + " (click to choose)";
    var aw = window.__agentWebchat;
    if (aw && typeof aw.applyTheme === "function") { try { aw.applyTheme(); } catch (e) {} }
    close();
    return true;
  }

  function build() {
    var d = doc();
    var m = d.createElement("div");
    m.id = "awlooks";
    m.setAttribute("role", "menu");
    m.setAttribute("aria-label", "Skins and layouts");
    var groups = list();
    var add = function (title, items) {
      var h = d.createElement("h3");
      h.textContent = title;
      m.appendChild(h);
      items.forEach(function (it) {
        var b = d.createElement("button");
        b.type = "button";
        b.setAttribute("role", "menuitemradio");
        b.setAttribute("aria-checked", it.current ? "true" : "false");
        b.setAttribute("data-skin-key", it.key);
        var sw = d.createElement("span");
        sw.className = "sw";
        if (sw.style) sw.style.background = swatch(it.key);
        var tx = d.createElement("span");
        tx.textContent = it.label;
        b.appendChild(sw);
        b.appendChild(tx);
        if (it.current) { var t = d.createElement("span"); t.className = "tick"; t.textContent = "\u2713"; b.appendChild(t); }
        b.addEventListener("click", function (e) { if (e && e.stopPropagation) e.stopPropagation(); set(it.key); });
        m.appendChild(b);
      });
    };
    add("Skins", groups.skins);
    add("Layouts (full redesigns)", groups.layouts);
    var f = d.createElement("div");
    f.className = "foot";
    f.textContent = "Saved in this browser. \uD83C\uDF13 still switches light / dark for every skin and layout.";
    m.appendChild(f);
    return m;
  }

  function place(m) {
    var d = doc(), b = d.getElementById && d.getElementById("skinbtn");
    if (!m.style) return;
    var r = b && b.getBoundingClientRect ? b.getBoundingClientRect() : null;
    var vw = window.innerWidth || 1024;
    if (r) {
      m.style.top = Math.round(r.bottom + 6) + "px";
      m.style.right = Math.max(8, Math.round(vw - r.right)) + "px";
      m.style.left = "auto";
    } else { m.style.top = "48px"; m.style.right = "8px"; }
  }

  function open() {
    if (!enabled()) return false;
    close();
    var d = doc();
    if (!d || !d.body) return false;
    menu = build();
    d.body.appendChild(menu);
    place(menu);
    if (d.documentElement && d.documentElement.classList) d.documentElement.classList.add("aw-looks-open");
    var b = d.getElementById && d.getElementById("skinbtn");
    if (b) b.setAttribute("aria-expanded", "true");
    var first = menu.querySelector ? menu.querySelector('button[aria-checked="true"]') || menu.querySelector("button") : null;
    if (first && first.focus) first.focus();
    return true;
  }
  function close() {
    var d = doc();
    if (menu && menu.parentNode) menu.parentNode.removeChild(menu);
    menu = null;
    if (d && d.documentElement && d.documentElement.classList) d.documentElement.classList.remove("aw-looks-open");
    var b = d && d.getElementById && d.getElementById("skinbtn");
    if (b) b.setAttribute("aria-expanded", "false");
  }
  function isOpen() { return !!menu; }
  function toggle() { return isOpen() ? (close(), false) : open(); }

  // capture phase: runs before the button's own listener in app.js, so the old "cycle to the next skin" never fires
  function onClick(e) {
    if (!enabled()) return;
    var t = e && e.target;
    if (isSkinBtn(t)) {
      if (e.preventDefault) e.preventDefault();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (e.stopPropagation) e.stopPropagation();
      toggle();
      return;
    }
    if (menu && !inMenu(t)) close();
  }
  function onKey(e) {
    if (!menu || !e) return;
    if (e.key === "Escape") {
      close();
      var b = doc().getElementById && doc().getElementById("skinbtn");
      if (b && b.focus) b.focus();
    }
  }

  var d0 = doc();
  if (d0 && d0.addEventListener) {
    d0.addEventListener("click", onClick, true);
    d0.addEventListener("keydown", onKey, true);
  }
  if (window.addEventListener) window.addEventListener("resize", function () { if (menu) place(menu); });

  window.AgentLooks = { enabled: enabled, list: list, current: current, set: set, open: open, close: close, toggle: toggle, isOpen: isOpen, onClick: onClick };
})();
