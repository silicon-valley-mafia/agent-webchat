/* agent-webchat: keyboard + screen-reader behaviour for every panel with role="dialog" (agent review gaAA01 2.4,
 * 2026-12-14). The panels (Manage agents, Insert file, 📌 Pinned text, Feedback, Verify identity, ...) are built by
 * their own modules; this file gives all of them, and any new one, the same three things:
 *   - aria-modal="true", so screen readers stay inside the open panel;
 *   - Tab / Shift+Tab stay inside the top open panel (focus trap); focus moves into a panel that opens without it;
 *   - when the panel closes (hidden or removed), focus goes back to where it was before it opened.
 * Off: dialogFocus: false in config.js.
 * Console: AgentDialogs.open() lists the panels it is looking after.
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var doc = root.document;
  if (cfg.dialogFocus === false || !doc || !doc.addEventListener) return;
  var FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), select:not([disabled]), " +
    "textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1']), [contenteditable='true']";
  var open = [];           // [{ el, back }] in the order they opened; the last one is on top
  var lastOutside = null;  // the last element focused outside every panel
  var api = {};

  function shown(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden || (el.closest && el.closest("[hidden]"))) return false;
    if (el.tagName === "DIALOG" && !el.open) return false;
    return true;
  }
  function panelOf(node) { return node && node.closest ? node.closest("[role='dialog'], dialog[open]") : null; }
  /** Pure-ish: the elements Tab can reach inside a panel, in page order. */
  api.focusables = function (el) {
    var out = [];
    var list = el.querySelectorAll(FOCUSABLE);
    for (var i = 0; i < list.length; i++) {
      var n = list[i];
      if (n.closest("[hidden]") || n.tabIndex < 0) continue;
      out.push(n);
    }
    return out;
  };
  function focus(n) { if (!n) return; try { n.focus({ preventScroll: true }); } catch (e) { try { n.focus(); } catch (e2) {} } }
  function top() { for (var i = open.length - 1; i >= 0; i--) if (shown(open[i].el)) return open[i].el; return null; }

  api.sync = function () {
    // panels that closed: give focus back
    for (var i = open.length - 1; i >= 0; i--) {
      var o = open[i];
      if (shown(o.el)) continue;
      open.splice(i, 1);
      var a = doc.activeElement;
      var lost = !a || a === doc.body || !a.isConnected || o.el.contains(a);
      if (lost) {
        var back = o.back && o.back.isConnected && !o.back.closest("[hidden]") ? o.back : lastOutside && lastOutside.isConnected ? lastOutside : null;
        focus(back);
      }
    }
    // panels that opened
    var all = doc.querySelectorAll("[role='dialog'], dialog[open]");
    for (var k = 0; k < all.length; k++) {
      var el = all[k];
      if (!shown(el) || open.some(function (x) { return x.el === el; })) continue;
      if (el.getAttribute("aria-modal") !== "true") el.setAttribute("aria-modal", "true");
      var act = doc.activeElement;
      open.push({ el: el, back: act && act !== doc.body && !el.contains(act) ? act : lastOutside });
      if (!el.contains(doc.activeElement)) {
        var f = api.focusables(el)[0];
        if (!f) { if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1"); f = el; }
        focus(f);
      }
    }
    return open.length;
  };
  api.open = function () { return open.map(function (o) { return o.el.id || o.el.getAttribute("aria-label") || o.el.tagName; }); };

  /** Tab / Shift+Tab: wrap inside the top panel. */
  api.onKey = function (e) {
    if (e.key !== "Tab" || e.defaultPrevented) return;
    api.sync();
    var el = top();
    if (!el) return;
    var f = api.focusables(el);
    var a = doc.activeElement;
    if (!f.length) { e.preventDefault(); if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1"); focus(el); return; }
    var first = f[0], last = f[f.length - 1];
    if (!el.contains(a)) { e.preventDefault(); focus(e.shiftKey ? last : first); return; }
    if (e.shiftKey && (a === first || a === el)) { e.preventDefault(); focus(last); }
    else if (!e.shiftKey && a === last) { e.preventDefault(); focus(first); }
  };
  doc.addEventListener("keydown", api.onKey, true);
  doc.addEventListener("focusin", function (e) { if (!panelOf(e.target)) lastOutside = e.target; }, true);

  var queued = false;
  function later() {
    if (queued) return;
    queued = true;
    var run = function () { queued = false; api.sync(); };
    if (typeof root.queueMicrotask === "function") root.queueMicrotask(run); else setTimeout(run, 0);
  }
  if (root.AgentDom && root.AgentDom.watch) root.AgentDom.watch(later, { attrs: true }); // domwatch.js: hidden / open changes too
  else if (typeof root.MutationObserver === "function") {
    var start = function () { new root.MutationObserver(later).observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "open"] }); };
    if (doc.body) start(); else doc.addEventListener("DOMContentLoaded", start);
  }
  root.AgentDialogs = api;
})(typeof window !== "undefined" ? window : globalThis);
