/* agent-webchat: TODO #51 - session header from the private config repo (docs/CONFIG.md)
 *              + TODO #62 - identity header (docs/TODO-5.md)
 *              + TODO #38 - 📌 pinned text (web/pin.js).
 *
 * The Worker answers /token and /resume with header: {text, every, first?}:
 *   text  = the person's own header (#51): on top of the first message of a chat and then of every N-th message
 *           (every: 0 = first message only; every: 10 = messages 1, 11, 21, ...);
 *   first = the identity block (#62, only for agents with "identityHeader": true in the config repo): written and
 *           signed by the Worker, added to the FIRST message only, above text.
 * pin   = AgentPin.take() (#38): your pinned text when it is switched on (next message only, or every message).
 *
 *   [session header]
 *   <first>
 *
 *   <text>
 *
 *   📌 pinned:
 *   <pin>
 *   [end of header]
 *
 *   <your message>
 *
 * It is plain text inside the message, so every agent gets it without a Copilot Studio change, and the transcript
 * shows it. Messages are counted per conversation in localStorage (agentHeaderCount), so a reload keeps the count.
 * How: wraps window.fetch (remembers the header per Direct Line token) and WebChat.createDirectLine (like role.js).
 * Off switches: sessionHeader: false (#51 + #62 parts), pinContext: false (#38) in web/config.js. app.js is unchanged.
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var KEY = "agentHeaderCount";
  var MAX_CONV = 300;
  var byToken = {};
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
  api.counts = function () { try { return JSON.parse(ls(KEY) || "{}") || {}; } catch (e) { return {}; } };
  /** Messages already sent in this conversation (through this page). */
  api.count = function (conv) { return (conv && api.counts()[conv]) || 0; };
  api.bump = function (conv) {
    if (!conv) return 0;
    var m = api.counts();
    var n = (m[conv] || 0) + 1;
    delete m[conv];
    m[conv] = n;
    var keys = Object.keys(m);
    for (var i = 0; i < keys.length - MAX_CONV; i++) delete m[keys[i]];
    ls(KEY, JSON.stringify(m));
    return n;
  };
  /** agent review W14a (2026-12-13): the last send in this conversation failed (Web Chat POST_ACTIVITY_REJECTED) -
   * take back its count and give back a one-shot pin, so the retry is the same message. Once per send. */
  var lastSend = null;
  api.sent = function (conv, pinTaken) { lastSend = conv ? { conv: conv, pin: !!pinTaken } : null; };
  api.undoLast = function (conv) {
    var l = lastSend;
    lastSend = null;
    if (!l || !conv || l.conv !== conv) return false;
    var m = api.counts();
    if (m[conv] > 0) { m[conv]--; ls(KEY, JSON.stringify(m)); }
    var P = root.AgentPin;
    if (l.pin && P && typeof P.giveBack === "function") P.giveBack(conv);
    return true;
  };
  /** Pure: does the message after n sent ones get the person's header text? */
  api.due = function (n, every) { return n === 0 || (every > 0 && n % every === 0); };
  /** Pure: the header text for the message after n sent ones ("" = none). Identity (#62) only on the first. */
  api.textFor = function (h, n) {
    if (!h) return "";
    var parts = [];
    if (n === 0 && h.first) parts.push(h.first);
    if (h.text && api.due(n, h.every)) parts.push(h.text);
    return parts.join("\n\n");
  };
  /** Pure: a message activity with the header on top (anything else returned as it is). */
  api.wrap = function (activity, text) {
    if (!activity || activity.type !== "message" || !text) return activity;
    var out = {};
    for (var k in activity) out[k] = activity[k];
    out.text = "[session header]\n" + text + "\n[end of header]" + (activity.text ? "\n\n" + activity.text : "");
    return out;
  };
  /** Remembers token -> conversation (always, so #38 knows the agent) and the header parts (may be empty). */
  api.remember = function (token, conv, header) {
    if (!token || !conv) return;
    var h = header && typeof header === "object" ? header : {};
    var keys = Object.keys(byToken);
    if (keys.length > 20) delete byToken[keys[0]];
    var every = Number(h.every);
    byToken[token] = {
      conv: conv,
      text: typeof h.text === "string" ? h.text : "",
      first: typeof h.first === "string" ? h.first : "",
      every: every > 0 ? Math.floor(every) : 0
    };
  };
  api.forToken = function (token) { return byToken[token] || null; };
  root.AgentHeader = api;
  var headerOn = cfg.sessionHeader !== false;
  var pinOn = cfg.pinContext !== false;
  if (!headerOn && !pinOn) return;

  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";
  var origFetch = root.fetch;
  if (base && typeof origFetch === "function") {
    root.fetch = function (input) {
      var url = typeof input === "string" ? input : (input && input.url) || "";
      var p = origFetch.apply(this, arguments);
      if (url !== base + "/token" && url !== base + "/resume") return p;
      return p.then(function (r) {
        if (!r || !r.ok || !r.clone) return r;
        return r.clone().json().then(function (j) {
          if (j && j.token) api.remember(j.token, j.conversationId, headerOn ? j.header : null);
          return r;
        }, function () { return r; });
      });
    };
  }

  var W = root.WebChat;
  if (W && typeof W.createDirectLine === "function") {
    var orig = W.createDirectLine;
    W.createDirectLine = function (opts) {
      var dl = orig.apply(this, arguments);
      if (!dl || typeof dl.postActivity !== "function") return dl;
      var token = opts && opts.token;
      var post = dl.postActivity;
      dl.postActivity = function (activity) {
        if (activity && activity.type === "message") {
          var h = api.forToken(token);
          var parts = [];
          if (h && headerOn) parts.push(api.textFor(h, api.count(h.conv)));
          var P = root.AgentPin, pinText = "";
          if (pinOn && P && typeof P.take === "function") { pinText = P.take(h ? h.conv : ""); parts.push(pinText); }
          var t = parts.filter(Boolean).join("\n\n");
          if (t) activity = api.wrap(activity, t);
          if (h) { api.bump(h.conv); api.sent(h.conv, !!pinText); }
        }
        return post.call(dl, activity);
      };
      return dl;
    };
  }
})(typeof window !== "undefined" ? window : globalThis);
