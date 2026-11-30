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
  // own keys only: "constructor" / "toString" are not skins
  function has(k) { var s = skins(); return typeof k === "string" && Object.prototype.hasOwnProperty.call(s, k) && !!s[k]; }
  function order() {
    var s = skins();
    return (window.AgentSkinOrder || Object.keys(s)).filter(function (k) { return has(k); });
  }
  function store() { try { return window.localStorage; } catch (e) { return null; } }
  function current() {
    var ls = store(), m = null;
    try { m = ls && ls.getItem(KEY); } catch (e) {}
    m = m || cfg.skin || "classic";
    return has(m) ? m : "classic";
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
    if (!/^#[0-9a-f]{3,8}$/i.test(ac)) ac = "#2563eb"; // a colour only: nothing else reaches style.background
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
    if (!has(k)) return false;
    var ls = store();
    try { if (ls) ls.setItem(KEY, k); } catch (e) {}
    var d = doc();
    if (d && d.documentElement) d.documentElement.setAttribute("data-skin", k);
    var b = d && d.getElementById && d.getElementById("skinbtn");
    if (b) b.title = "Skin: " + s[k].label + " (click to choose)";
    var aw = window.__agentWebchat;
    if (aw && typeof aw.applyTheme === "function") {
      try { aw.applyTheme(); } catch (e) { if (window.console && window.console.warn) window.console.warn("agent-webchat: applyTheme failed", e); }
    }
    var wasOpen = !!menu;
    close();
    if (wasOpen && b && b.focus) b.focus(); // keyboard users land back on the 🎨 button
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
      h.setAttribute("role", "presentation"); // only menu items / separators are valid inside role=menu
      h.textContent = title;
      m.appendChild(h);
      items.forEach(function (it) {
        var b = d.createElement("button");
        b.type = "button";
        b.setAttribute("role", "menuitemradio");
        b.setAttribute("aria-checked", it.current ? "true" : "false");
        b.setAttribute("tabindex", "-1");
        b.setAttribute("data-skin-key", it.key);
        var sw = d.createElement("span");
        sw.className = "sw";
        if (sw.style) sw.style.background = swatch(it.key);
        var tx = d.createElement("span");
        tx.textContent = it.label;
        b.appendChild(sw);
        b.appendChild(tx);
        if (it.current) { var t = d.createElement("span"); t.className = "tick"; t.setAttribute("aria-hidden", "true"); t.textContent = "\u2713"; b.appendChild(t); }
        b.addEventListener("click", function (e) { if (e && e.stopPropagation) e.stopPropagation(); set(it.key); });
        m.appendChild(b);
      });
    };
    add("Skins", groups.skins);
    add("Layouts (full redesigns)", groups.layouts);
    var f = d.createElement("div");
    f.className = "foot";
    f.setAttribute("role", "presentation");
    f.textContent = "Saved in this browser. \uD83C\uDF13 still switches light / dark for every skin and layout.";
    m.appendChild(f);
    return m;
  }

  function place(m) {
    var d = doc(), b = d.getElementById && d.getElementById("skinbtn");
    if (!m.style) return;
    // inline + !important: beats older layout rules that pinned the menu with !important (e.g. Studio's left: 204px)
    var st = function (k, v) {
      if (typeof m.style.setProperty === "function") m.style.setProperty(k.replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }), v, "important");
      else m.style[k] = v;
    };
    var r = b && b.getBoundingClientRect ? b.getBoundingClientRect() : null;
    // clientWidth / clientHeight exclude a visible scrollbar (position: fixed boxes are placed inside it)
    var de = d.documentElement, vw = (de && de.clientWidth) || window.innerWidth || 1024, vh = (de && de.clientHeight) || window.innerHeight || 768, gap = 8;
    st("bottom", "auto");
    if (!r) { st("top", "48px"); st("right", gap + "px"); st("left", "auto"); return; }
    // horizontal: hang from the side of the button nearest the screen edge, never off-screen
    var w = Math.min(360, vw - 2 * gap);
    if (r.left + r.width / 2 < vw / 2) {
      st("left", Math.max(gap, Math.min(Math.round(r.left), vw - w - gap)) + "px"); st("right", "auto");
    } else {
      st("right", Math.max(gap, Math.min(Math.round(vw - r.right), vw - w - gap)) + "px"); st("left", "auto");
    }
    // vertical: below the button if there is room, otherwise above it; height clamped to the space left (cap 640)
    var below = vh - r.bottom - gap - 6, above = r.top - gap - 6, cap = function (h) { return Math.min(640, Math.floor(h)) + "px"; };
    if (below < 160 && above < 160) {
      // very short window (landscape phone): use the whole height and cover the button
      st("top", gap + "px"); st("maxHeight", cap(vh - 2 * gap));
    } else if (below >= 240 || below >= above) {
      st("top", Math.round(r.bottom + 6) + "px"); st("maxHeight", cap(below));
    } else {
      st("top", "auto"); st("bottom", Math.round(vh - r.top + 6) + "px"); st("maxHeight", cap(above));
    }
  }

  function open() {
    if (!enabled()) return false;
    close();
    var d = doc();
    if (!d || !d.body) return false;
    menu = build();
    // class first: layouts such as Zen reveal the header on aw-looks-open, so measure the button afterwards
    if (d.documentElement && d.documentElement.classList) d.documentElement.classList.add("aw-looks-open");
    d.body.appendChild(menu);
    place(menu);
    // a layout may animate the header into view (Zen, 0.2s): measure again once it has settled
    if (typeof window.setTimeout === "function") window.setTimeout(function () { if (menu) place(menu); }, 220);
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
  // touch: iOS does not fire click on plain page background, so close on pointerdown outside as well
  function onPointer(e) {
    if (!menu || !enabled()) return;
    var t = e && e.target;
    if (!inMenu(t) && !isSkinBtn(t)) close();
  }
  function items() {
    var out = [];
    if (menu) for (var i = 0; i < menu.children.length; i++) {
      var c = menu.children[i];
      if (c && c.tagName && String(c.tagName).toLowerCase() === "button") out.push(c);
    }
    return out;
  }
  // menu keyboard model: arrows / Home / End move, Enter / Space pick (native button), Escape closes, Tab leaves
  function onKey(e) {
    if (!menu || !e) return;
    var b = doc().getElementById && doc().getElementById("skinbtn");
    if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape" && e.preventDefault) e.preventDefault();
      close();
      // Escape: back to 🎨. Tab: also back to 🎨 first, so the browser's default Tab moves on from there
      if (b && b.focus) b.focus();
      return;
    }
    var list = items(), n = list.length;
    if (!n || !inMenu(doc().activeElement)) return; // focus elsewhere: leave the page's own arrow keys alone
    var i = list.indexOf(doc().activeElement), j = -1;
    if (e.key === "ArrowDown") j = i < 0 ? 0 : (i + 1) % n;
    else if (e.key === "ArrowUp") j = i < 0 ? n - 1 : (i - 1 + n) % n;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = n - 1;
    if (j >= 0) {
      if (e.preventDefault) e.preventDefault();
      if (list[j].focus) list[j].focus();
    }
  }

  var d0 = doc();
  if (d0 && d0.addEventListener) {
    d0.addEventListener("click", onClick, true);
    d0.addEventListener("keydown", onKey, true);
    d0.addEventListener("pointerdown", onPointer, true);
  }
  if (window.addEventListener) window.addEventListener("resize", function () { if (menu) place(menu); });

  window.AgentLooks = { enabled: enabled, list: list, current: current, set: set, open: open, close: close, toggle: toggle, isOpen: isOpen, onClick: onClick, onKey: onKey, onPointer: onPointer };
})();
