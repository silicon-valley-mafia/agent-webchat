/* agent-webchat: one shared page watcher (agent review gaAA01 2.4, 2026-12-14).
 *
 * Seven modules each ran their own body-wide MutationObserver (copy buttons, code colours, plan board, starters,
 * timestamps, draft autosave, phone Enter hint, Send button), so every streamed word was reported seven times. They
 * now subscribe here: ONE observer on <body>, each subscriber called once per batch it cares about.
 *   AgentDom.watch(fn, { text: true })   - also called for text changes (streaming); default = added/removed nodes
 *   AgentDom.watch(fn, { attrs: true })  - also called when a "hidden" / "open" attribute changes
 * Busy status widgets that repaint often (the "Agent is working… 12s" line, the sidebar list, the 📌 chip, the 💭
 * box) carry data-aw-quiet: their own changes don't wake anyone.
 * Off: domWatch: false in config.js (each module falls back to its own observer, as before).
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var doc = root.document;
  if (cfg.domWatch === false || !doc || typeof root.MutationObserver !== "function") return;
  var subs = [];
  var api = { calls: 0, batches: 0, quietSkipped: 0 };

  function quiet(node) {
    var e = node && node.nodeType === 1 ? node : node && node.parentNode;
    return !!(e && e.closest && e.closest("[data-aw-quiet]"));
  }
  /** Pure: what a batch of mutation records contains, ignoring the quiet widgets. */
  api.classify = function (records) {
    var r = { child: false, text: false, attrs: false };
    for (var i = 0; i < records.length; i++) {
      var m = records[i];
      var kind = m.type === "childList" ? "child" : m.type === "characterData" ? "text" : m.type === "attributes" ? "attrs" : "";
      if (!kind || r[kind]) continue;
      if (quiet(m.target)) { api.quietSkipped++; continue; }
      r[kind] = true;
      if (r.child && r.text && r.attrs) break;
    }
    return r;
  };
  api.dispatch = function (records) {
    var r = api.classify(records);
    if (!r.child && !r.text && !r.attrs) return 0;
    api.batches++;
    var n = 0;
    subs.slice().forEach(function (s) {
      if (!(r.child || (s.text && r.text) || (s.attrs && r.attrs))) return;
      n++;
      api.calls++;
      try { s.fn(); } catch (e) { if (root.console) root.console.error("AgentDom subscriber failed", e); }
    });
    return n;
  };
  api.watch = function (fn, opts) {
    if (typeof fn !== "function") return;
    opts = opts || {};
    subs.push({ fn: fn, text: !!opts.text, attrs: !!opts.attrs });
  };
  api.count = function () { return subs.length; };

  var mo = new root.MutationObserver(api.dispatch);
  function start() {
    mo.observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "open"] });
  }
  if (doc.body) start(); else doc.addEventListener("DOMContentLoaded", start);
  root.AgentDom = api;
})(typeof window !== "undefined" ? window : globalThis);
