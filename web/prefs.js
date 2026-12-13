/* agent-webchat: TODO-6 #194 - settings follow the ACCESS CODE to every device (owner 2026-12-12 22:54 IST),
 *                + #196 - chat names (✎ Rename in the ☰ Chats list) follow the code too,
 *                + #197 - chat groups (📁 in the Chats list) and which groups are collapsed, too.
 * Loaded before sessions.js / rail.js. The Worker keeps one small file per person (POST /prefs, worker/src/prefs.js).
 * - On start, when the tab comes back into view (at most once a minute) and every 5 minutes: read the person's
 *   settings and apply them here. "Other devices" (#147) is OFF unless the person ticked it on some device (#194 b).
 * - A change (tick-box, rename) is shown at once, then sent; if sending fails it is kept and sent again later.
 * - Worker setting off / old Worker: everything stays per browser, as before.
 * Off switch: syncPrefs: false in config.js. Debug: AgentPrefs.state(). */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var K = { cache: "agentPrefs", pending: "agentPrefsPending", code: "agentAccessCode", other: "agentOtherDevices" };
  var STALE_MS = 5 * 60000, VISIBLE_MS = 60000, TITLE_MAX = 80, GROUP_MAX = 40, GROUPS_MAX = 50; // GROUPS_MAX = the Worker's PREFS_GROUPS_MAX

  /* ---------- pure helpers (tested in worker/test/prefs194.test.js) ---------- */
  /** Short fingerprint of an access code: only to notice that the code changed (the code itself is never sent here). */
  function fp(code) {
    var h = 5381, s = String(code || "");
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return s ? "c" + h.toString(36) + s.length : "";
  }
  /** First n UTF-16 units without cutting an emoji in half (bug hunt 14; same rule as the Worker's cutText). */
  function cutText(s, n) {
    var out = String(s).slice(0, n);
    if (/[\ud800-\udbff]$/.test(out)) out = out.slice(0, -1);
    return out;
  }
  function cleanTitle(v) {
    return typeof v === "string" ? cutText(v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim(), TITLE_MAX).trim() : "";
  }
  function cleanGroup(v) { return cutText(cleanTitle(v), GROUP_MAX).trim(); }
  /** Merge two patches (later wins; a removed name / group stays removed; collapsed = the later list). */
  function addPatch(a, b) {
    var out = { titles: {}, groups: {} }, k;
    [a || {}, b || {}].forEach(function (p) {
      if (typeof p.otherDevices === "boolean") out.otherDevices = p.otherDevices;
      for (k in p.titles || {}) out.titles[k] = p.titles[k] == null ? "" : String(p.titles[k]);
      for (k in p.groups || {}) out.groups[k] = p.groups[k] == null ? "" : String(p.groups[k]);
      if (Array.isArray(p.collapsed)) out.collapsed = p.collapsed.slice();
    });
    if (!Object.keys(out.titles).length) delete out.titles;
    if (!Object.keys(out.groups).length) delete out.groups;
    return out;
  }
  /** Apply a patch to prefs (what the page shows while the Worker is being told). */
  function applyPatch(prefs, patch) {
    var out = { titles: {}, groups: {}, collapsed: [] }, k;
    var p = prefs || {};
    if (typeof p.otherDevices === "boolean") out.otherDevices = p.otherDevices;
    for (k in p.titles || {}) out.titles[k] = p.titles[k];
    for (k in p.groups || {}) out.groups[k] = p.groups[k];
    if (Array.isArray(p.collapsed)) out.collapsed = p.collapsed.slice();
    for (k in (patch && patch.groups) || {}) {
      delete out.groups[k];
      var g = cleanGroup(patch.groups[k]);
      if (g) out.groups[k] = g;
    }
    if (patch && Array.isArray(patch.collapsed)) out.collapsed = patch.collapsed.map(cleanGroup).filter(Boolean);
    if (patch && typeof patch.otherDevices === "boolean") out.otherDevices = patch.otherDevices;
    for (k in (patch && patch.titles) || {}) {
      delete out.titles[k];
      var v = cleanTitle(patch.titles[k]);
      if (v) out.titles[k] = v;
    }
    return out;
  }
  /** Which "other devices" value to keep in localStorage: the person's synced choice wins; none yet = this browser's. */
  function otherValue(prefs, localSaved) {
    if (prefs && typeof prefs.otherDevices === "boolean") return prefs.otherDevices ? "1" : "0";
    return localSaved === "1" ? "1" : localSaved === "0" ? "0" : null;
  }
  /** First load for a code: this browser's tick (if any) is sent up when the person has no synced choice yet. */
  function adoptLocal(prefs, localSaved) {
    if (prefs && typeof prefs.otherDevices === "boolean") return null;
    return localSaved === "1" ? { otherDevices: true } : null;
  }
  function isEmpty(p) { return !p || (typeof p.otherDevices !== "boolean" && !Object.keys(p.titles || {}).length && !Object.keys(p.groups || {}).length && !Array.isArray(p.collapsed)); }
  /** #197: the different group names in use, sorted (case-insensitive). */
  function groupNames(prefs) {
    var seen = Object.create(null), out = []; // bug hunt 2026-12-13: a group named "constructor" was never listed
    for (var k in (prefs && prefs.groups) || {}) { var g = prefs.groups[k]; if (g && !seen[g]) { seen[g] = 1; out.push(g); } }
    return out.sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0; });
  }

  /** Bug hunt 2026-12-13: at most CHUNK names / groups per request (the Worker refuses more as too_many). */
  var CHUNK = 50;
  function chunk(p) {
    if (!p) return p;
    var out = {}, k, n;
    if (typeof p.otherDevices === "boolean") out.otherDevices = p.otherDevices;
    if (Array.isArray(p.collapsed)) out.collapsed = p.collapsed.slice();
    ["titles", "groups"].forEach(function (f) {
      if (!p[f]) return;
      n = 0;
      for (k in p[f]) { if (n >= CHUNK) break; out[f] = out[f] || {}; out[f][k] = p[f][k]; n++; }
    });
    return out;
  }
  /** What is still to send after `sent` went through (or was refused): changes made meanwhile + what didn't fit. */
  function rest(now, sent) {
    var left = { titles: {} }, k;
    sent = sent || {};
    if (now && typeof now.otherDevices === "boolean" && now.otherDevices !== sent.otherDevices) left.otherDevices = now.otherDevices;
    for (k in (now && now.titles) || {}) if (!sent.titles || sent.titles[k] !== now.titles[k]) left.titles[k] = now.titles[k];
    for (k in (now && now.groups) || {}) if (!sent.groups || sent.groups[k] !== now.groups[k]) { left.groups = left.groups || {}; left.groups[k] = now.groups[k]; }
    if (now && Array.isArray(now.collapsed) && JSON.stringify(now.collapsed) !== JSON.stringify(sent.collapsed || null)) left.collapsed = now.collapsed;
    return left;
  }

  var api = { chunk: chunk, rest: rest, CHUNK: CHUNK, fp: fp, cleanTitle: cleanTitle, cleanGroup: cleanGroup, addPatch: addPatch, applyPatch: applyPatch, otherValue: otherValue, adoptLocal: adoptLocal, isEmpty: isEmpty, groupNames: groupNames, TITLE_MAX: TITLE_MAX, GROUP_MAX: GROUP_MAX, GROUPS_MAX: GROUPS_MAX };
  root.AgentPrefs = api;

  /* ---------- page side ---------- */
  var on = cfg.syncPrefs !== false && typeof root.fetch === "function" && !!root.localStorage;
  var st = { status: on ? "idle" : "off", at: 0, err: "", sending: false, loading: false };
  var listeners = [];
  function ls(k, v) {
    try { if (v === undefined) return root.localStorage.getItem(k); if (v === null) root.localStorage.removeItem(k); else root.localStorage.setItem(k, v); } catch (e) {}
    return null;
  }
  function jget(k) { try { return JSON.parse(ls(k) || "null"); } catch (e) { return null; } }
  function code() { return ls(K.code) || ""; }
  /** Cached prefs for the CURRENT code only ({} for another code's cache). */
  function cache() {
    var c = jget(K.cache);
    return c && c.fp === fp(code()) ? c : { fp: fp(code()), prefs: { titles: {} }, synced: false };
  }
  function pending() { var p = jget(K.pending); return p && p.fp === fp(code()) ? p.patch : null; }
  function setPending(patch) { if (isEmpty(patch)) ls(K.pending, null); else ls(K.pending, JSON.stringify({ fp: fp(code()), patch: patch })); }
  /** What the page shows: the synced prefs with any unsent change on top. */
  function prefs() { return applyPatch(cache().prefs, pending()); }
  function samePatchPart(a, b) { return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b); }
  function store(p, synced) { ls(K.cache, JSON.stringify({ fp: fp(code()), prefs: p, synced: !!synced, at: Date.now() })); }
  function changed() {
    var v = otherValue(prefs(), ls(K.other));
    if (v !== null && ls(K.other) !== v) ls(K.other, v);
    listeners.forEach(function (f) { try { f(prefs()); } catch (e) {} });
  }
  function post(body) {
    var base = String(cfg.tokenEndpoint || "").replace(/\/token\/?$/, "");
    return root.fetch(base + "/prefs", { method: "POST", headers: { "X-Access-Code": code(), "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.status === 404) return { off: true }; // older Worker without /prefs
          if (!r.ok || (j && j.error)) { var err = new Error((j && j.error) || ("HTTP " + r.status)); err.status = r.status; throw err; }
          return j;
        });
      });
  }
  function ready() { return on && !!code() && !!cfg.tokenEndpoint; }

  /** Read the person's settings from the Worker (force = ignore the age check). */
  api.load = function (force) {
    if (!ready() || st.loading || st.status === "off") return Promise.resolve(prefs());
    var c = cache();
    if (!force && c.synced && Date.now() - (c.at || 0) < STALE_MS) return Promise.resolve(prefs());
    st.loading = true;
    var first = !c.synced;
    return post({ op: "get" }).then(function (j) {
      if (j.off) { st.status = "off"; return; }
      var p = j.prefs || { titles: {} };
      store(p, true);
      st.status = "on"; st.err = ""; st.at = Date.now();
      var adopt = first ? adoptLocal(p, ls(K.other)) : null;
      if (adopt) setPending(addPatch(pending(), adopt));
      changed();
      if (!isEmpty(pending())) flush();
    }, function (e) { st.err = (e && e.message) || "error"; }).then(function () { st.loading = false; return prefs(); });
  };
  var timer = null;
  function flush() {
    clearTimeout(timer);
    if (!ready() || st.status === "off") return;
    if (st.sending) { timer = setTimeout(flush, 800); return; }
    var p = chunk(pending());
    if (isEmpty(p)) return;
    st.sending = true;
    post({ op: "set", patch: p }).then(function (j) {
      if (j.off) { st.status = "off"; return; }
      // only drop what was sent: a change made while sending (or one that didn't fit the request) stays pending
      var left = rest(pending(), p);
      store(j.prefs || applyPatch(cache().prefs, p), true);
      setPending(left);
      st.status = "on"; st.err = ""; st.at = Date.now();
      changed();
      if (!isEmpty(left)) timer = setTimeout(flush, 300);
    }, function (e) {
      st.err = (e && e.message) || "error";
      if (e && e.status === 400) {
        // refused as invalid: sending it again can never work and would block every later change -> drop that part
        var left = rest(pending(), p);
        setPending(left);
        changed();
        if (!isEmpty(left)) timer = setTimeout(flush, 300);
        return;
      }
      timer = setTimeout(flush, 30000); // kept; tried again later (and on the next load)
    }).then(function () { st.sending = false; });
  }
  /** Change settings: shown at once, sent to the Worker shortly after (several quick changes = one request). */
  api.set = function (patch) {
    if (!patch) return;
    var p = {};
    if (typeof patch.otherDevices === "boolean") p.otherDevices = patch.otherDevices;
    if (patch.titles) { p.titles = {}; for (var k in patch.titles) p.titles[k] = cleanTitle(patch.titles[k]); }
    if (patch.groups) { p.groups = {}; for (var g in patch.groups) p.groups[g] = cleanGroup(patch.groups[g]); }
    if (Array.isArray(patch.collapsed)) p.collapsed = patch.collapsed.map(cleanGroup).filter(Boolean);
    setPending(addPatch(pending(), p));
    if (!on || st.status === "off") { store(applyPatch(cache().prefs, p), false); setPending(null); }
    changed();
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  };
  /** The name given to a chat with ✎ Rename ("" = none: the sidebar shows the first message instead). */
  api.title = function (conversationId) { return (conversationId && prefs().titles[conversationId]) || ""; };
  api.rename = function (conversationId, name) {
    if (!conversationId) return;
    var t = {};
    t[conversationId] = cleanTitle(name);
    api.set({ titles: t });
  };
  /** #197: a chat's group ("" = none), put a chat in a group ("" = none), the groups in use, open/close a group. */
  api.group = function (conversationId) { return (conversationId && prefs().groups[conversationId]) || ""; };
  api.setGroup = function (conversationId, name) {
    if (!conversationId) return;
    var t = {};
    t[conversationId] = cleanGroup(name);
    api.set({ groups: t });
  };
  api.groups = function () { return groupNames(prefs()); };
  api.isCollapsed = function (name) { return prefs().collapsed.indexOf(name) >= 0; };
  api.toggleGroup = function (name) {
    var c = prefs().collapsed.filter(function (x) { return x !== name; });
    if (!api.isCollapsed(name)) c.push(name);
    api.set({ collapsed: c });
  };
  api.get = prefs;
  api.onChange = function (f) { if (typeof f === "function") listeners.push(f); };
  api.state = function () { return { status: st.status, synced: cache().synced, err: st.err, at: st.at, pending: pending(), prefs: prefs() }; };
  api.on = function () { return on && st.status !== "off"; };

  if (!on || !root.document) return;
  var lastFp = fp(code());
  function tick() {
    var f = fp(code());
    if (f !== lastFp) { lastFp = f; changed(); api.load(true); return; } // another access code: its own settings
    api.load(false);
  }
  root.document.addEventListener("visibilitychange", function () {
    if (root.document.visibilityState === "visible" && Date.now() - st.at >= VISIBLE_MS) api.load(true);
  });
  root.addEventListener("storage", function (e) { if (e.key === K.cache || e.key === K.code) { if (e.key === K.code) tick(); else changed(); } });
  setInterval(tick, 15000);
  if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", function () { api.load(true); });
  else api.load(true);
})(typeof window !== "undefined" ? window : globalThis);
