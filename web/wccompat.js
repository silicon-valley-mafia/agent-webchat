/* agent-webchat: Web Chat version compatibility (2026-11-30, owner: "be robust and support all versions of the CDN").
 * The page may get any Web Chat build: the pinned botframework 4.18.0, the CDN's /latest/ (4.18.0 on 2026-12-08), or the
 * unpkg 4.18.1 / jsDelivr 4.18.0 fallbacks; a 4.19+ build may still arrive (cache, a future pin).
 * 2026-12-08: npm 4.19.x bundles FREEZE window.WebChat; page scripts that wrap createStore / createDirectLine /
 * renderWebChat would throw, so this file first swaps in a writable copy (same functions) when needed. Our CSS and scripts select Web Chat's 4.17 / 4.18 class names (webchat__bubble, ...).
 * From 4.19.0 several components use CSS modules instead and put two tokens on each element: a readable local name and
 * a hashed one, e.g. class="bubble w1a2b3_bubble" where 4.18 had class="webchat__bubble".
 * This script watches the page and, on any element that carries such a pair, also adds the old name
 * ("webchat__bubble"), so every existing selector keeps working on 4.17, 4.18, 4.19 and later builds. It only adds a
 * name when the hashed partner proves it came from Web Chat (plain "bubble" alone, e.g. in an agent's HTML, is left
 * alone), never removes anything, and re-adds names React strips on re-render.
 * Loaded in <head> right after Web Chat (index.html and group.html). Off switch: wcCompat: false in config.js.
 * Console: AgentWC.info() -> { version, classes: "prefixed" | "modules" | "unknown", aliased }. */
(function () {
  var cfg = window.AGENT_WEBCHAT_CONFIG || {};
  // local names whose old "webchat__" form our code depends on (blocks; their __elements and --modifiers follow)
  var BLOCKS = ["bubble", "stacked-layout", "text-content", "render-markdown", "activity-status", "activity-status-slot",
    "fileContent"]; // fileContent: #104 (attachment name colour in your own bubble)
  var state = { version: "", classes: "unknown", aliased: 0, on: cfg.wcCompat !== false, writableCopy: false };
  // A frozen / read-only Web Chat namespace (npm 4.19.x) -> a plain, writable copy with the same functions, so every later
  // `W.createStore = function () {...}` wrapper works. Runs even with wcCompat: false (it is about our wrappers, not CSS).
  (function () {
    var W0 = window.WebChat;
    if (!W0 || typeof W0 !== "object") return;
    var d = Object.getOwnPropertyDescriptor(W0, "createStore");
    if (!Object.isFrozen(W0) && Object.isExtensible(W0) && (!d || d.writable || d.set)) return;
    try { window.WebChat = Object.assign({}, W0); state.writableCopy = window.WebChat !== W0; } catch (e) { /* leave as is */ }
  })();

  function wanted(local) {
    for (var i = 0; i < BLOCKS.length; i++) {
      var b = BLOCKS[i];
      if (local === b || local.indexOf(b + "__") === 0 || local.indexOf(b + "--") === 0) return true;
    }
    return false;
  }
  function tokens(el) {
    var c = el && el.getAttribute ? el.getAttribute("class") : null;
    return c ? String(c).split(/\s+/) : [];
  }
  // add "webchat__<local>" for every "<local>" that has a hashed "w<hash>_<local>" partner on the same element
  // (matched from the plain name backwards, so a hash that itself contains "_" still works)
  function partner(t, local) {
    for (var j = 0; j < t.length; j++) {
      var x = t[j];
      if (x !== local && x.charAt(0) === "w" && x.indexOf("webchat__") !== 0 && x.length > local.length + 1 &&
          x.slice(-(local.length + 1)) === "_" + local) return true;
    }
    return false;
  }
  function fix(el) {
    if (!el || el.nodeType !== 1) return 0;
    var t = tokens(el);
    if (t.length < 2) return 0;
    var have = {}, i, add = [];
    for (i = 0; i < t.length; i++) have[t[i]] = true;
    for (i = 0; i < t.length; i++) {
      var local = t[i];
      if (!local || !wanted(local) || have["webchat__" + local] || !partner(t, local)) continue;
      have["webchat__" + local] = true;
      add.push("webchat__" + local);
    }
    if (!add.length) return 0;
    if (el.classList && el.classList.add) { for (i = 0; i < add.length; i++) el.classList.add(add[i]); }
    else el.setAttribute("class", t.concat(add).join(" "));
    state.aliased += add.length;
    state.classes = "modules";
    mark();
    return add.length;
  }
  function scan(root) {
    if (!root) return 0;
    var n = 0;
    if (root.nodeType === 1) n += fix(root);
    if (root.querySelectorAll) {
      // only elements whose class list has a hashed module token (starts with w, contains _)
      var list = root.querySelectorAll('[class^="w"][class*="_"], [class*=" w"][class*="_"]');
      for (var i = 0; i < list.length; i++) n += fix(list[i]);
    }
    return n;
  }
  var lastLook = 0;
  function onMutations(records) {
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.type === "attributes") fix(r.target);
      else if (r.addedNodes) for (var j = 0; j < r.addedNodes.length; j++) scan(r.addedNodes[j]);
    }
    // until the first bubble shows which naming this build uses, look again (at most once a second)
    if (state.classes === "unknown") {
      var now = Date.now();
      if (now - lastLook > 1000) { lastLook = now; detectClasses(); }
    }
  }

  function detectVersion() {
    var W = window.WebChat || {};
    var v = W.version || "";
    var d = window.document;
    if (!v && d && d.querySelector) {
      var m1 = d.querySelector('meta[name="botframework-webchat:version"]');
      if (m1) v = m1.getAttribute("content") || "";
      if (!v) {
        var m2 = d.querySelector('meta[name="botframework-webchat"]');
        var mm = m2 && /version=([\w.-]+)/.exec(m2.getAttribute("content") || "");
        if (mm) v = mm[1];
      }
      if (!v) {
        var m3 = d.querySelector('meta[name="botframework-webchat:bundle:version"]');
        if (m3) v = m3.getAttribute("content") || "";
      }
    }
    state.version = String(v || "");
    return state.version;
  }
  // classes in use: "modules" once an alias was needed; "prefixed" once a native webchat__bubble is seen
  function detectClasses() {
    var d = window.document;
    var b = state.classes === "unknown" && d && d.querySelector ? d.querySelector(".webchat__bubble") : null;
    if (b && !partner(tokens(b), "bubble")) state.classes = "prefixed";
    mark();
    return state.classes;
  }
  function mark() {
    var h = window.document && window.document.documentElement;
    if (!h || !h.setAttribute) return;
    var get = function (k) { return h.getAttribute ? h.getAttribute(k) : null; };
    if (get("data-wc-classes") !== state.classes) h.setAttribute("data-wc-classes", state.classes);
    if (state.version && get("data-wc-version") !== state.version) h.setAttribute("data-wc-version", state.version);
  }

  function info() { detectVersion(); detectClasses(); return { version: state.version, classes: state.classes, aliased: state.aliased, on: state.on, writable_copy: state.writableCopy }; }

  window.AgentWC = { info: info, scan: scan, fix: fix, wanted: wanted, onMutations: onMutations };
  if (!state.on) return;
  detectVersion();
  mark();
  var root = window.document && window.document.documentElement;
  if (root && typeof window.MutationObserver === "function") {
    var mo = new window.MutationObserver(onMutations);
    mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    scan(root);
  }
  // one look once the first messages are on screen, for the console / data-wc-* attributes
  if (typeof window.setTimeout === "function") window.setTimeout(info, 4000);
})();
