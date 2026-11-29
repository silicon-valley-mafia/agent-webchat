/* agent-webchat: TODO #3 - 💭 Show thinking (exploration build, 2026-11-29).
 *
 * Copilot Studio sends an Anthropic model's reasoning as "typing" activities with channelData.streamType
 * "informative", a stable channelData.streamId and a growing text; the answer follows as a normal message. GPT-family
 * models send none (Microsoft CAT blog "Showing Agent Reasoning in Custom UIs", 2025-11-04). The open question is
 * whether Direct Line passes that text on to Web Chat, so this file MEASURES and SHOWS it:
 *   - every incoming informative / streaming activity is counted: AgentThinking.stats() (with / without text, streams,
 *     longest text, which agent sent it) and AgentThinking.report() (one line to paste back);
 *   - when reasoning text arrives, a "💭 Thinking" box above the send box shows the newest text, live; when the reply
 *     arrives it folds to "💭 Reasoning for the last reply" (click to open); your next message clears it.
 * Nothing is sent or logged anywhere (memory of this tab only, max 20000 characters per stream).
 * Nothing shows for agents that send no reasoning text. Off: showThinking: false (no box; counting continues).
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var CAP = 20000, MAXS = 30;
  var st = { informative: 0, withText: 0, streaming: 0, finals: 0, streams: {}, order: [], current: "", done: false };
  var api = {};

  function info(a) {
    var T = root.AgentTurn;
    if (T && typeof T.streamInfo === "function") return T.streamInfo(a);
    var c = (a && a.channelData) || {};
    return { type: typeof c.streamType === "string" ? c.streamType : "", id: c.streamId ? String(c.streamId) : "" };
  }
  function fromUser(a) { return !!(a && a.from && a.from.role === "user"); }
  function agentNow() { var A = root.AgentAgents; try { return (A && A.state().current) || ""; } catch (e) { return ""; } }

  /** Feed one incoming activity. Returns "think" | "final" | "user" | "" (what the box should do). */
  api.take = function (a) {
    if (!a) return "";
    if (fromUser(a)) { if (a.type === "message") { st.current = ""; st.done = false; return "user"; } return ""; }
    var si = info(a);
    if (si.type === "informative" || si.type === "streaming") {
      if (si.type === "informative") st.informative++; else st.streaming++;
      var text = typeof a.text === "string" ? a.text : "";
      if (!text) return "";
      st.withText++;
      var id = si.id || ("noid-" + (a.replyToId || "x"));
      var s = st.streams[id];
      if (!s) {
        s = st.streams[id] = { id: id, type: si.type, updates: 0, text: "", first: new Date().toISOString(), agent: agentNow() };
        st.order.push(id);
        if (st.order.length > MAXS) delete st.streams[st.order.shift()];
      }
      s.updates++;
      // a growing stream repeats the earlier text; a stream of separate notes doesn't: keep both readable
      if (text.indexOf(s.text) === 0) s.text = text; else s.text = (s.text ? s.text + "\n\n" : "") + text;
      if (s.text.length > CAP) s.text = s.text.slice(s.text.length - CAP);
      s.last = new Date().toISOString();
      st.current = id;
      st.done = false;
      return "think";
    }
    if (a.type === "message" || si.type === "final") {
      st.finals++;
      if (st.current) { st.done = true; return "final"; }
    }
    return "";
  };
  api.stats = function () {
    var longest = 0;
    st.order.forEach(function (k) { if (st.streams[k] && st.streams[k].text.length > longest) longest = st.streams[k].text.length; });
    return { informative: st.informative, streaming: st.streaming, withText: st.withText, replies: st.finals, streams: st.order.length, longestText: longest };
  };
  api.streams = function () { return st.order.map(function (k) { return st.streams[k]; }); };
  api.current = function () { return st.current ? st.streams[st.current] || null : null; };
  api.report = function () {
    var s = api.stats();
    var agents = {};
    api.streams().forEach(function (x) { agents[x.agent || "?"] = 1; });
    return "#3 measurement: informative=" + s.informative + " streaming=" + s.streaming + " withText=" + s.withText +
      " streams=" + s.streams + " longest=" + s.longestText + " chars, agents=" + Object.keys(agents).join(",") +
      (s.withText ? " -> reasoning text DOES reach the page" : (s.informative ? " -> informative activities arrive WITHOUT text" : " -> nothing informative seen yet"));
  };
  api._reset = function () { st = { informative: 0, withText: 0, streaming: 0, finals: 0, streams: {}, order: [], current: "", done: false }; };

  var box = null;
  function paint(what) {
    if (cfg.showThinking === false || !root.document) return;
    var doc = root.document;
    if (what === "user") { if (box) box.hidden = true; return; }
    var s = api.current();
    if (!s) return;
    if (!box) {
      box = doc.createElement("details");
      box.id = "thinkbox";
      box.style.cssText = "margin:4px 12px;padding:4px 10px;border:1px dashed rgba(128,128,128,.6);border-radius:8px;font-size:13px;max-height:40vh;overflow:auto";
      box.appendChild(doc.createElement("summary"));
      var pre = doc.createElement("div");
      pre.style.cssText = "white-space:pre-wrap;word-break:break-word;opacity:.85;margin-top:4px";
      box.appendChild(pre);
      var anchor = doc.getElementById("queued");
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor);
      else if (doc.body) doc.body.appendChild(box);
      else return;
    }
    box.hidden = false;
    box.firstChild.textContent = st.done ? "💭 Reasoning for the last reply (" + s.updates + " updates)" : "💭 Thinking… (" + s.updates + " updates)";
    box.lastChild.textContent = s.text;
    if (what === "think") box.open = true;
    if (what === "final") box.open = false;
  }
  function middleware() {
    return function (next) {
      return function (action) {
        if (action && action.type === "DIRECT_LINE/INCOMING_ACTIVITY" && action.payload) {
          try { var w = api.take(action.payload.activity); if (w) paint(w); } catch (e) {}
        }
        return next(action);
      };
    };
  }
  api.middleware = middleware;
  root.AgentThinking = api;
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
