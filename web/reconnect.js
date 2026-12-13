/* agent-webchat - W15 (agent review, owner yes 2026-12-14): a chat whose Direct Line connection fails (status 3
 * expired token / 4 failed to connect) reconnects by itself through /resume - the same conversation, history replayed
 * into a fresh store (so nothing shows twice). Up to 3 tries after 2, 5 and 15 s (Worker: RECONNECT_DELAYS_SEC).
 * - Every try is a normal /resume: the Worker re-checks the access code, its end date, the idle limit and who owns the
 *   chat. A "no" (4xx) stops at once and the normal "Reload" banner + the reason show.
 * - Messages that were not sent are NEVER re-sent by themselves: their text is put back in the box with a notice.
 * - Kill switch: admin page Settings "Auto-reconnect" (everyone, or per person) / Worker var AUTO_RECONNECT=off /
 *   config.js autoReconnect: false. The Worker sends {reconnect: {on, delays}} with every /token and /resume answer.
 * - Only the chat on screen; a chat ended on purpose (New chat, idle expiry, ⏹) is never touched, and nothing here
 *   ever ends or shortens a conversation.
 * Pure helpers are tested in worker/test/rev1j.test.js.
 */
(function (root) {
  "use strict";
  var DEFAULT_DELAYS = [2, 5, 15];

  /** Worker answer field -> {on, delays}; missing (older Worker) = on with the default delays. */
  function settingsFrom(r) {
    var on = !(r && r.on === false);
    var d = r && Array.isArray(r.delays) ? r.delays.filter(function (n) { return typeof n === "number" && n >= 1 && n <= 300; }).slice(0, 6) : [];
    return { on: on, delays: d.length ? d : DEFAULT_DELAYS.slice() };
  }
  /** Worth another try? Network errors, 5xx, 408, 429 and "busy" yes; a refusal (bad code, ended, idle, not yours) no. */
  function retryable(err) {
    if (!err) return true;
    if (err.code === "busy") return true;
    if (err.code === "not_current") return false;
    var st = err.status;
    if (!st) return true; // no HTTP answer at all (network down): try again
    return st >= 500 || st === 408 || st === 429;
  }
  /** Texts of the person's own messages that never reached the agent (Web Chat channelData.state). */
  function unsentTexts(activities, userId) {
    return (activities || []).filter(function (a) {
      var st = a && a.channelData && a.channelData.state;
      var me = a && a.from && (a.from.role === "user" || (userId && a.from.id === userId));
      return a && a.type === "message" && me && (st === "send failed" || st === "sending") && typeof a.text === "string" && a.text.trim();
    }).map(function (a) { return a.text; });
  }

  var api = { settingsFrom: settingsFrom, retryable: retryable, unsentTexts: unsentTexts, DEFAULT_DELAYS: DEFAULT_DELAYS };
  root.AgentReconnect = api;
  var doc = root.document;
  if (!doc) return;
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};

  var settings = settingsFrom(null);
  var base = String(cfg.tokenEndpoint || "").replace(/\/token\/?$/, "");
  // learn {reconnect} from the /token and /resume answers (same pattern as role.js / header.js)
  if (root.fetch && base && !root.fetch.__awReconnect) {
    var of = root.fetch;
    var wrapped = function (input, init) {
      var p = of.apply(this, arguments);
      try {
        var url = typeof input === "string" ? input : (input && input.url) || "";
        if (url !== base + "/token" && url !== base + "/resume") return p;
        p.then(function (r) {
          if (!r || !r.ok) return;
          r.clone().json().then(function (j) { if (j && typeof j === "object") settings = settingsFrom(j.reconnect); }, function () {});
        }, function () {});
      } catch (e) {}
      return p;
    };
    wrapped.__awReconnect = true;
    root.fetch = wrapped;
  }

  var job = null; // { s, n, timer, unsent }
  // review: the try budget belongs to the conversation, not to one connection - a chat that reconnects and drops again
  // within a minute keeps counting (no endless loop); after a minute online it starts fresh.
  var chain = { id: "", n: 0, okAt: 0 };
  var STABLE_MS = 60000;
  api.state = function () { return job ? "trying" : ""; };
  api.settings = function () { return settings; };
  function A() { return root.__agentWebchat; }
  function banner() { var X = root.AgentExtras; if (X && X.refreshBanner) X.refreshBanner(); }
  function say(text, ms) {
    var n = doc.getElementById("noticetext");
    if (n && n.parentNode) { n.textContent = text; n.parentNode.hidden = !text; if (ms) setTimeout(function () { if (n.textContent === text) n.parentNode.hidden = true; }, ms); }
  }
  function stop() { if (job) clearTimeout(job.timer); job = null; banner(); }

  api.status = function (s, st) {
    if (st === 2 && s && s.conversationId === chain.id) chain.okAt = Date.now();
    if (st !== 3 && st !== 4) return;
    if (cfg.autoReconnect === false || !settings.on) return;
    var a = A();
    if (!a || !a.reconnect || !a.cur || a.cur() !== s) return; // only the chat on screen
    if (!s.conversationId || s.__idleEnded || s.__reconnectTried || job) return;
    s.__reconnectTried = true; // one auto-reconnect round per connection; a new connection gets its own
    var acts = [];
    try { acts = s.store && s.store.getState ? s.store.getState().activities : []; } catch (e) {}
    var now = Date.now();
    if (chain.id !== s.conversationId || (chain.okAt && now - chain.okAt >= STABLE_MS)) chain = { id: s.conversationId, n: 0, okAt: 0 };
    chain.okAt = 0;
    job = { s: s, n: chain.n, timer: null, unsent: unsentTexts(acts, s.userId) };
    banner();
    next();
  };
  function next() {
    var d = settings.delays[job.n];
    chain.n = job.n + 1;
    if (d === undefined) return giveUp(null);
    job.timer = setTimeout(tryOnce, d * 1000);
  }
  function tryOnce() {
    if (!job) return;
    var a = A(), s = job.s;
    if (!a || a.cur() !== s) { stop(); return; } // the person opened another chat meanwhile
    a.reconnect(s).then(function (ns) {
      var unsent = job ? job.unsent : [];
      stop();
      if (unsent.length && ns && ns.store) {
        var typed = "";
        try { typed = String((ns.store.getState() || {}).sendBoxValue || ""); } catch (e2) {}
        // review: keep what was already typed (carried over) and add the unsent text after it
        var add = unsent.filter(function (t) { return typed.indexOf(t) < 0; }).join("\n\n");
        if (add) ns.store.dispatch({ type: "WEB_CHAT/SET_SEND_BOX", payload: { text: typed ? typed + "\n\n" + add : add } });
        say("Reconnected. " + unsent.length + " message(s) were not sent - they are back in the box: press Send to try again.");
      } else say("Reconnected.", 4000);
    }, function (e) {
      if (!job) return;
      if (!retryable(e)) return giveUp(e);
      job.n++;
      next();
    });
  }
  function giveUp(e) {
    stop();
    var X = root.AgentExtras;
    if (X && X.showBanner) X.showBanner("failed");
    if (e && e.message) say("Couldn't reconnect: " + e.message);
  }
})(typeof window !== "undefined" ? window : globalThis);
