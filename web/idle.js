/* agent-webchat: TODO-6 #195 - end chats that were idle too long (owner 2026-12-12; default 24 h, 2026-12-13).
 * The Worker sends idleExpireMin with every /token and /resume answer (person > agent > global; 0 = never; the owner
 * code is off unless the owner's own config entry sets hours). app.js keeps it on the session (s.idleMin).
 * Once a minute (and when the tab comes back into view) every OPEN chat of this tab is checked: no message for
 * longer than the limit and the agent isn't working on a reply -> the page tells the agent the conversation is over
 * (Direct Line endOfConversation), closes it and marks it "ended" in the ☰ Chats list. If it was the chat on screen,
 * a fresh chat starts and a notice says why. History keeps every transcript. The Worker also refuses to continue an
 * expired chat from any device (410 conversation_idle_expired).
 * Off switch: idleExpiry: false in config.js (the Worker's refusal stays; set the hours to 0 in the config repo to
 * switch that off too). */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};

  /* ---------- pure helpers (tested in worker/test/idle195.test.js) ---------- */
  /** Should this open chat end now? s = {idleMin, lastAt, working, ended}. */
  function shouldEnd(s, now) {
    if (!s || s.ended || s.working) return false;
    var m = Number(s.idleMin);
    if (!(m > 0) || !(s.lastAt > 0)) return false;
    return (now || Date.now()) - s.lastAt > m * 60000;
  }
  /** "24 h", "90 min", "1.5 h". */
  function limitText(min) {
    var m = Number(min) || 0;
    if (m < 120) return m + " min";
    var h = Math.round((m / 60) * 10) / 10;
    return h + " h";
  }
  var api = { shouldEnd: shouldEnd, limitText: limitText };
  root.AgentIdle = api;

  var doc = root.document;
  if (!doc || cfg.idleExpiry === false || !doc.getElementById || !doc.getElementById("app")) return;

  function App() { return root.__agentWebchat || null; }
  function lastAt(s) { return (s.__rail && s.__rail.lastAt) || s.lastActivityAt || s.startedAt || 0; }
  function notice(t) {
    var n = doc.getElementById("noticetext");
    if (n) { n.textContent = t; if (n.parentNode) n.parentNode.hidden = false; }
  }
  /** Tell the agent it's over (best effort), then close. */
  function end(s, isCurrent) {
    s.__idleEnded = true;
    try { s.directLine.postActivity({ type: "endOfConversation", from: { id: s.userId, name: s.name || "" } }).subscribe({ error: function () {} }); } catch (e) {}
    var R = root.AgentRail;
    if (R && R.markEnded) R.markEnded(s.conversationId);
    if (isCurrent) {
      var b = doc.getElementById("newchat");
      notice("Your last chat ended after " + limitText(s.idleMin) + " without activity (History keeps it). This is a new chat.");
      if (b && !b.disabled) b.click(); // the rail won't park an ended chat: app.js stops it
      else { var a = App(); if (a && a.stop) a.stop(s, true); }
    } else if (R && R.closeEnded) R.closeEnded(s);
    else { var a2 = App(); if (a2 && a2.stop) a2.stop(s, true); }
  }
  function check() {
    var a = App(), R = root.AgentRail, now = Date.now();
    var cur = a && a.cur ? a.cur() : null;
    var list = R && R.live ? R.live() : cur ? [cur] : [];
    list.forEach(function (s) {
      if (!s || !s.conversationId) return;
      if (shouldEnd({ idleMin: s.idleMin, lastAt: lastAt(s), working: !!s.pendingSince, ended: !!s.__idleEnded }, now)) end(s, s === cur);
    });
  }
  api.check = check;
  setInterval(check, 60000);
  doc.addEventListener("visibilitychange", function () { if (doc.visibilityState === "visible") check(); });
})(typeof window !== "undefined" ? window : globalThis);
