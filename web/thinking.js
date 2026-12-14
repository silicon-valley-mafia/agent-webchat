/* agent-webchat: TODO #3 - 💭 Show thinking, kept and logged (owner 2026-11-29 07:48 IST: "i dont want it to disappear,
 * hope it is also logged along").
 *
 * Copilot Studio sends a model's reasoning as "typing" activities with channelData.streamType "informative", a
 * stable channelData.streamId and a growing text; the answer follows as a normal message. First seen with Anthropic
 * models (Microsoft CAT blog "Showing Agent Reasoning in Custom UIs", 2025-11-04, said GPT-family models send none);
 * owner observed 2026-12-13 that GPT (ChatGPT) models stream it too. Nothing here depends on the model.
 *   - Each reply's reasoning becomes one ENTRY of its conversation (several streams of one reply are joined).
 *   - The 💭 box above the send box lists every entry of the chat (newest first, the live one open). Nothing is
 *     cleared: a new prompt starts a new entry. Entries are kept in this browser (localStorage "agentThinking",
 *     the last 20 entries of the last 20 chats), so a reload or a resumed chat still shows them.
 *   - When the reply arrives (or the next prompt is sent first), the entry is LOGGED: POST /thinking -> one file in
 *     the chat's own log folder, logs/<N>/<day>/<HHMM>-<person>--<conversation>/thinking/<HHMMSS>-<hex>.md
 *     (typing activities are not in the Direct Line transcript, so /log can't see them). One retry; the entry shows
 *     "logged ✓" or "not logged". Off: thinkingLog: false (keeps the box), showThinking: false (no box).
 * Console: AgentThinking.report() (does the reasoning text reach the page?), .stats(), .entries(conv).
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var KEY = "agentThinking", CAP = 20000, PER_CONV = 20, CONVS = 20;
  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";
  var st = { informative: 0, withText: 0, streaming: 0, finals: 0, streams: 0, longest: 0, agents: {} };
  var open = {};    // conv -> the live entry (not finished yet)
  var shown = "";   // conversation shown in the box
  var api = {};

  function ls(k, v) {
    try {
      var s = root.localStorage;
      if (!s) return null;
      if (v === undefined) return s.getItem(k);
      s.setItem(k, v);
    } catch (e) {}
    return null;
  }
  function all() { try { var o = JSON.parse(ls(KEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; } }
  function store(o) {
    var keys = Object.keys(o);
    while (keys.length > CONVS) delete o[keys.shift()];
    var s = JSON.stringify(o);
    while (s.length > 1500000 && Object.keys(o).length > 1) { delete o[Object.keys(o)[0]]; s = JSON.stringify(o); }
    ls(KEY, s);
  }
  function recOf(e) { return { id: e.id, at: e.at, end: e.end || "", text: e.text, updates: e.updates, streams: e.order.length, agent: e.agent, logged: e.logged || "", complete: e.complete !== false }; }
  // agent review gaAA01 2.4 (2026-12-14): every streamed reasoning chunk used to re-save the whole store (up to
  // 1.5 MB of JSON) to localStorage. A live entry is now saved at most once a second (saveSoon); a finished one,
  // a logged one and a page being hidden / closed save at once. entries() shows the live entry from memory.
  var SAVE_MS = 1000, pend = {}, pendTimer = null;
  var later = typeof setTimeout === "function" ? setTimeout : null;
  var unlater = typeof clearTimeout === "function" ? clearTimeout : function () {};
  function saveSoon(conv, e) {
    if (!later) { save(conv, e); return; }
    pend[conv] = e;
    if (!pendTimer) pendTimer = later(api.flush, SAVE_MS);
  }
  api.flush = function () {
    unlater(pendTimer);
    pendTimer = null;
    var p = pend;
    pend = {};
    Object.keys(p).forEach(function (c) { save(c, p[c]); });
  };
  api.entries = function (conv) {
    var c = conv || shown, l = all()[c];
    l = Array.isArray(l) ? l : [];
    var e = pend[c];
    if (!e) return l;
    l = l.slice();
    for (var k = 0; k < l.length; k++) if (l[k].id === e.id) { l[k] = recOf(e); return l; }
    l.push(recOf(e));
    while (l.length > PER_CONV) l.shift();
    return l;
  };
  function save(conv, e) {
    if (pend[conv] === e) delete pend[conv];
    var o = all();
    var l = Array.isArray(o[conv]) ? o[conv] : [];
    var i = -1;
    for (var k = 0; k < l.length; k++) if (l[k].id === e.id) i = k;
    var rec = recOf(e);
    if (i >= 0) l[i] = rec; else l.push(rec);
    while (l.length > PER_CONV) l.shift();
    delete o[conv];
    o[conv] = l; // most recent chat last
    store(o);
  }

  function info(a) {
    var T = root.AgentTurn;
    if (T && typeof T.streamInfo === "function") return T.streamInfo(a);
    var c = (a && a.channelData) || {};
    return { type: typeof c.streamType === "string" ? c.streamType : "", id: c.streamId ? String(c.streamId) : "" };
  }
  function fromUser(a) { return !!(a && a.from && a.from.role === "user"); }
  function convOf(a) { return (a && a.conversation && a.conversation.id) || "_"; }
  function agentOf(conv) {
    var map = {};
    try { map = JSON.parse(ls("agentConvAgent") || "{}") || {}; } catch (e) {}
    if (map[conv]) return map[conv];
    var A = root.AgentAgents;
    try { return (A && A.state().current) || ""; } catch (e) { return ""; }
  }
  function joined(e) { return e.order.map(function (k) { return e.parts[k]; }).join("\n\n"); }

  /** Pure-ish: send one finished entry to the Worker. Resolves to the stored "logged" value. */
  api.log = function (conv, e, attempt) {
    if (cfg.thinkingLog === false || !base || conv === "_") return Promise.resolve("");
    var code = ls("agentAccessCode") || "";
    var h = { "X-Access-Code": code, "Content-Type": "application/json" };
    var ag = e.agent || agentOf(conv);
    if (ag) h["X-Agent"] = ag;
    var body = { conversationId: conv, text: e.text.slice(-CAP), updates: e.updates, streams: e.order.length, startedAt: e.at, endedAt: e.end, complete: e.complete !== false };
    return root.fetch(base + "/thinking", { method: "POST", headers: h, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, j: j }; }); },
        function () { return { status: 0, j: { error: "network" } }; })
      .then(function (res) {
        if (res.j && res.j.logged) { e.logged = res.j.path || "yes"; save(conv, e); paint(); return e.logged; }
        var retry = res.status === 0 || res.status === 429 || res.status >= 500 || (res.j && res.j.error === "try_again");
        if (retry && !attempt) return new Promise(function (ok) { setTimeout(ok, 5000); }).then(function () { return api.log(conv, e, 1); });
        e.logged = "failed: " + ((res.j && res.j.error) || "HTTP " + res.status);
        save(conv, e);
        paint();
        return e.logged;
      });
  };
  function finish(conv, complete) {
    var e = open[conv];
    if (!e) return;
    delete open[conv];
    e.end = new Date().toISOString();
    e.complete = complete;
    save(conv, e);
    api.log(conv, e);
  }

  /** Feed one incoming activity. Returns "think" | "final" | "user" | "". */
  api.take = function (a) {
    if (!a) return "";
    var conv = convOf(a);
    if (fromUser(a)) {
      if (a.type !== "message") return "";
      if (open[conv]) finish(conv, false); // the next prompt came before a reply: keep and log what we have
      return "user";
    }
    var si = info(a);
    if (si.type === "informative" || si.type === "streaming") {
      if (si.type === "informative") st.informative++; else st.streaming++;
      var text = typeof a.text === "string" ? a.text : "";
      if (!text) return "";
      st.withText++;
      shown = conv;
      var e = open[conv];
      if (!e) {
        e = open[conv] = { id: (a.replyToId || "") + "-" + Date.now().toString(36), at: new Date().toISOString(), parts: {}, order: [], updates: 0, text: "", agent: agentOf(conv) };
        st.agents[e.agent || "?"] = 1;
      }
      var sid = si.id || "noid";
      if (!(sid in e.parts)) { e.order.push(sid); e.parts[sid] = ""; st.streams++; }
      // a growing stream repeats its earlier text; a stream of separate notes doesn't: keep both readable
      var prev = e.parts[sid];
      e.parts[sid] = text.indexOf(prev) === 0 ? text : (prev ? prev + "\n\n" : "") + text;
      if (e.parts[sid].length > CAP) e.parts[sid] = e.parts[sid].slice(-CAP);
      e.updates++;
      e.text = joined(e);
      if (e.text.length > st.longest) st.longest = e.text.length;
      saveSoon(conv, e);
      return "think";
    }
    if ((a.type === "message" && a.inputHint !== "ignoringInput") || si.type === "final") { // a progress note doesn't end it
      st.finals++;
      shown = conv;
      if (open[conv]) { finish(conv, true); return "final"; }
    }
    return "";
  };
  api.current = function (conv) { return open[conv || shown] || null; };
  api.stats = function () {
    return { informative: st.informative, streaming: st.streaming, withText: st.withText, replies: st.finals, streams: st.streams, longestText: st.longest };
  };
  api.report = function () {
    var s = api.stats();
    return "#3 measurement: informative=" + s.informative + " streaming=" + s.streaming + " withText=" + s.withText +
      " streams=" + s.streams + " longest=" + s.longestText + " chars, agents=" + Object.keys(st.agents).join(",") +
      (s.withText ? " -> reasoning text DOES reach the page" : (s.informative ? " -> informative activities arrive WITHOUT text" : " -> nothing informative seen yet"));
  };
  api.show = function (conv) { shown = conv || ""; paint(); };
  if (root.addEventListener) {
    root.addEventListener("pagehide", api.flush);
    if (root.document && root.document.addEventListener) root.document.addEventListener("visibilitychange", function () { if (root.document.visibilityState === "hidden") api.flush(); });
  }
  api._reset = function () { unlater(pendTimer); pendTimer = null; pend = {}; st = { informative: 0, withText: 0, streaming: 0, finals: 0, streams: 0, longest: 0, agents: {} }; open = {}; shown = ""; };

  var box = null;
  function hhmm(iso) { var d = new Date(iso); return isNaN(d) ? "" : ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2); }
  function paint() {
    if (cfg.showThinking === false || !root.document) return;
    if (!shown) { if (box) box.hidden = true; return; } // W17: a chat with nothing to show hides the last chat's box
    var doc = root.document;
    var list = api.entries(shown).slice().reverse();
    if (!list.length) { if (box) box.hidden = true; return; }
    if (!box) {
      box = doc.createElement("details");
      box.id = "thinkbox";
      box.setAttribute("data-aw-quiet", ""); // domwatch.js: repainting the 💭 box wakes nobody
      box.style.cssText = "margin:4px 12px;padding:4px 10px;border:1px dashed rgba(128,128,128,.6);border-radius:8px;font-size:13px;max-height:45vh;overflow:auto";
      var anchor = doc.getElementById("queued");
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor);
      else if (doc.body) doc.body.appendChild(box);
      else return;
    }
    var live = open[shown];
    var wasOpen = box.open;
    box.innerHTML = "";
    var sum = doc.createElement("summary");
    sum.textContent = (live ? "💭 Thinking… · " : "💭 Reasoning · ") + list.length + (list.length === 1 ? " reply" : " replies") + " in this chat";
    box.appendChild(sum);
    list.forEach(function (e, i) {
      var d = doc.createElement("details");
      d.style.cssText = "margin:4px 0 4px 8px";
      if (i === 0 && live && live.id === e.id) d.open = true;
      var s = doc.createElement("summary");
      var lg = e.logged ? (e.logged.indexOf("failed") === 0 ? " · ⚠ not logged" : " · logged ✓") : (live && live.id === e.id ? " · live" : " · logging…");
      s.textContent = hhmm(e.at) + (e.agent ? " · " + e.agent : "") + " · " + e.updates + " updates" + (e.complete === false ? " · no reply seen" : "") + lg;
      if (e.logged && e.logged.indexOf("failed") !== 0) s.title = e.logged;
      var p = doc.createElement("div");
      p.style.cssText = "white-space:pre-wrap;word-break:break-word;opacity:.85;margin:4px 0 0 8px";
      p.textContent = e.text;
      d.appendChild(s);
      d.appendChild(p);
      box.appendChild(d);
    });
    box.hidden = false;
    box.open = wasOpen || !!live;
  }
  api.paint = paint;
  function middleware() {
    return function (next) {
      return function (action) {
        if (action && action.type === "DIRECT_LINE/INCOMING_ACTIVITY" && action.payload) {
          try { var w = api.take(action.payload.activity); if (w === "think" || w === "final" || (w === "user" && !box)) paint(); } catch (e) {}
        }
        return next(action);
      };
    };
  }
  api.middleware = middleware;
  root.AgentThinking = api;
  // agent review W17 (2026-12-13): the 💭 box follows the chat on screen (sidebar switch, New chat, resume)
  if (root.addEventListener) root.addEventListener("agentwebchat:chat", function (e) { try { api.show((e && e.detail && e.detail.conversationId) || ""); } catch (x) {} });
  var W = root.WebChat;
  if (W && typeof W.createStore === "function" && !W.__awThink) {
    var cs = W.createStore;
    W.createStore = function () {
      var args = Array.prototype.slice.call(arguments);
      if (!args.length) args.push({});
      args.push(middleware);
      return cs.apply(this, args);
    };
    try { W.__awThink = true; } catch (e) {}
  }
})(typeof window !== "undefined" ? window : globalThis);
