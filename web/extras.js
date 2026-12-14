/* agent-webchat: three small helpers (owner-approved 2026-11-29 11:47 IST, from the TODO #28 idea list).
 *
 * 1. Draft autosave (draftAutosave): what you typed but did not send is kept in this browser per conversation
 *    (localStorage "agentDraft:<conversation>", last 20) and put back into the send box after a reload / crash /
 *    switching chats. Sending, or clearing the box, removes it.
 * 2. Reconnect banner (reconnectBanner): a line under the header when the connection to the agent drops
 *    ("reconnecting...") or fails ("Reload"), and when the device goes offline. Disappears when it is back.
 * 3. Version stamp (versionStamp): "build abc1234 · 29 Nov 11:27" in the header (written by pages.yml at deploy);
 *    once per page load it asks GitHub for the newest Pages deploy and offers "New version - reload" if newer.
 *
 * Loaded right after config.js + webchat.js, before every other script, so it sees every WebChat.createDirectLine.
 * Off switches in web/config.js: draftAutosave / reconnectBanner / versionStamp / versionCheck = false.
 * Console: AgentExtras.
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var BUILD = "__AW_BUILD__"; // pages.yml replaces this with "<sha7> <YYYY-MM-DDTHH:MM IST>"
  var REPO = "silicon-valley-mafia/agent-webchat";
  var DRAFT_PREFIX = "agentDraft:";
  var DRAFT_MAX = 20;

  // ---------- pure helpers (tested in worker/test/extras.test.js) ----------
  /** Keys of drafts to delete so that at most max remain (oldest first). drafts = {key: {t, at}}. */
  function draftsToDrop(drafts, max) {
    var keys = Object.keys(drafts || {});
    if (keys.length <= max) return [];
    keys.sort(function (a, b) { return (drafts[a].at || 0) - (drafts[b].at || 0); });
    return keys.slice(0, keys.length - max);
  }
  /** Banner text for a Direct Line connection status (0..5) given whether it was ever online; "" = no banner. */
  function bannerFor(status, wasOnline, offline) {
    if (offline) return "offline";
    if (status === 2 || status === 5 || status === 0) return "";
    if (status === 1) return wasOnline ? "reconnecting" : "";
    if (status === 3 || status === 4) return "failed";
    return "";
  }
  /** 2026-12-14 (Deepesh: "run regardless of whatever Microsoft throws at us"): who is down when the connection
   *  fails, from three reachability probes: this page's own site, the token Worker, Microsoft Direct Line.
   *  -> "net" (your internet) | "worker" | "microsoft" | "" (all reachable or unknown: no extra line). */
  function whoIsDown(pageOk, workerOk, msOk) {
    if (pageOk === false) return "net";
    if (workerOk === false) return "worker";
    if (msOk === false) return "microsoft";
    return "";
  }
  var DOWN_TEXT = {
    net: "Your internet connection looks down (this page's own site is not reachable either).",
    worker: "The chat's token server (Cloudflare Worker) is not answering - not your internet. It usually comes back within minutes.",
    microsoft: "Microsoft's chat service is not answering right now - this is on Microsoft's side, not your internet or this page. The chat picks up again when it is back.",
  };
  /** {sha, when} from the stamp pages.yml wrote, or null while it is still the placeholder. */
  function parseBuild(s) {
    var m = /^([0-9a-f]{7,40}) (\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/.exec(String(s || ""));
    return m ? { sha: m[1], when: m[2] } : null;
  }
  /** "29 Nov 11:27" from "2026-11-29T11:27". */
  function shortWhen(w) {
    var M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(w || "");
    return m ? Number(m[3]) + " " + M[Number(m[2]) - 1] + " " + m[4] : "";
  }
  /** True when the newest deployed sha differs from ours (both known). */
  function isOutdated(ours, latest) {
    if (!ours || !latest) return false;
    var a = String(ours).toLowerCase(), b = String(latest).toLowerCase();
    return !(b.indexOf(a) === 0 || a.indexOf(b) === 0);
  }

  var api = { draftsToDrop: draftsToDrop, bannerFor: bannerFor, whoIsDown: whoIsDown, downText: DOWN_TEXT, parseBuild: parseBuild, shortWhen: shortWhen, isOutdated: isOutdated, build: BUILD };
  root.AgentExtras = api;
  var doc = root.document;
  if (!doc) return;

  function ls(k, v) {
    try { if (v === undefined) return root.localStorage.getItem(k); if (v === null) root.localStorage.removeItem(k); else root.localStorage.setItem(k, v); } catch (e) {}
    return null;
  }

  // ---------- conversation id of the chat opened last (from /token and /resume answers) ----------
  var lastConv = "";
  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";
  if (base && typeof root.fetch === "function") {
    var of = root.fetch;
    root.fetch = function (input) {
      var url = typeof input === "string" ? input : (input && input.url) || "";
      var p = of.apply(this, arguments);
      if (url !== base + "/token" && url !== base + "/resume") return p;
      return p.then(function (r) {
        if (!r || !r.ok || !r.clone) return r;
        return r.clone().json().then(function (j) { if (j && j.conversationId) lastConv = j.conversationId; return r; }, function () { return r; });
      });
    };
  }

  // ---------- 1. draft autosave ----------
  if (cfg.draftAutosave !== false) {
    var boxConv = new WeakMap();
    var readDrafts = function () {
      var out = {};
      try {
        for (var i = 0; i < root.localStorage.length; i++) {
          var k = root.localStorage.key(i);
          if (k && k.indexOf(DRAFT_PREFIX) === 0) { try { out[k] = JSON.parse(ls(k)) || {}; } catch (e) { out[k] = {}; } }
        }
      } catch (e) {}
      return out;
    };
    var keyOf = function (box) { return DRAFT_PREFIX + (boxConv.get(box) || lastConv || "_"); };
    var setNative = function (box, text) {
      var proto = box.tagName === "TEXTAREA" ? root.HTMLTextAreaElement.prototype : root.HTMLInputElement.prototype;
      var d = Object.getOwnPropertyDescriptor(proto, "value");
      if (d && d.set) d.set.call(box, text); else box.value = text;
      box.dispatchEvent(new root.Event("input", { bubbles: true }));
    };
    var save = function (box) {
      var k = keyOf(box), t = box.value || "";
      if (!t.trim()) { ls(k, null); return; }
      ls(k, JSON.stringify({ t: t.slice(0, 20000), at: Date.now() }));
      var drop = draftsToDrop(readDrafts(), DRAFT_MAX);
      drop.forEach(function (x) { ls(x, null); });
    };
    var attach = function (box) {
      if (box.dataset.awDraft) return;
      box.dataset.awDraft = "1";
      boxConv.set(box, lastConv);
      // put a saved draft back once the chat has its conversation id (a resumed chat gets it a moment later)
      var tries = 0;
      var restore = function () {
        if (!boxConv.get(box) && lastConv) boxConv.set(box, lastConv);
        var j = null;
        try { j = JSON.parse(ls(keyOf(box)) || "null"); } catch (e) {}
        if (j && j.t && !box.value) {
          setNative(box, j.t);
          box.title = "Unsent draft restored (draft autosave)";
        } else if (!boxConv.get(box) && ++tries < 10) setTimeout(restore, 500);
      };
      setTimeout(restore, 300);
      box.addEventListener("input", function () { save(box); });
      var afterSend = function () { setTimeout(function () { if (!box.value) ls(keyOf(box), null); }, 400); };
      box.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) afterSend(); });
      var form = box.closest && box.closest(".webchat__send-box");
      if (form) form.addEventListener("click", function (e) { if (e.target && e.target.closest && e.target.closest("button")) afterSend(); }, true);
    };
    var scan = function () {
      var list = doc.querySelectorAll(".webchat__send-box textarea, .webchat__send-box input[type='text']");
      for (var i = 0; i < list.length; i++) attach(list[i]);
    };
    if (root.AgentDom && root.AgentDom.watch) root.AgentDom.watch(scan); // one shared observer (domwatch.js)
    else if (typeof root.MutationObserver === "function") {
      var mo = new root.MutationObserver(scan);
      var startObs = function () { if (doc.body) mo.observe(doc.body, { childList: true, subtree: true }); };
      if (doc.body) startObs(); else doc.addEventListener("DOMContentLoaded", startObs);
    }
    api.drafts = readDrafts;
  }

  // ---------- 2. reconnect banner ----------
  var banner = null;
  function showBanner(kind) {
    if (!kind) { if (banner) { banner.remove(); banner = null; } lastWho = ""; lastProbe = 0; return; }
    var text = kind === "offline" ? "⚠ You are offline - messages will be sent when the connection is back."
      : kind === "reconnecting" ? "⟳ Connection to the agent lost - reconnecting…"
      : "⚠ The connection to the agent failed. Reload the page to continue this chat (it reopens where you were).";
    if (!banner) {
      banner = doc.createElement("div");
      banner.id = "connbanner";
      banner.setAttribute("role", "status");
      banner.style.cssText = "margin:4px 12px;padding:6px 10px;border-radius:8px;border:1px solid #d97706;font-size:13px;display:flex;gap:8px;align-items:center";
      var anchor = doc.getElementById("notice");
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(banner, anchor.nextSibling);
      else if (doc.body) doc.body.insertBefore(banner, doc.body.firstChild);
    }
    banner.innerHTML = "";
    var t = doc.createElement("span");
    t.textContent = text;
    banner.appendChild(t);
    if (kind === "failed" || kind === "reconnecting") { drawDown(); diagnose(); }
    if (kind === "failed") {
      var b = doc.createElement("button");
      b.type = "button";
      b.textContent = "Reload";
      b.addEventListener("click", function () { root.location.reload(); });
      banner.appendChild(b);
    }
    banner.dataset.kind = kind;
  }
  // ---------- 2b. who is down? (outageCheck: false in config.js turns it off) ----------
  var lastProbe = 0, lastWho = "";
  function probe(url, opts) {
    if (!url || typeof root.fetch !== "function") return Promise.resolve(null); // unknown = no claim
    var tid = null;
    var t = new Promise(function (res) { tid = setTimeout(function () { res(false); }, 8000); });
    var f = root.fetch(url, opts).then(function () { return true; }, function () { return false; });
    return Promise.race([f, t]).then(function (v) { clearTimeout(tid); return v; });
  }
  function diagnose() {
    if (cfg.outageCheck === false || !banner) return;
    var now = Date.now();
    if (now - lastProbe < 20000) return;
    lastProbe = now;
    var loc = root.location || {};
    var ms = String(cfg.directLineDomain || "https://directline.botframework.com").replace(/\/$/, "") + "/";
    Promise.all([
      probe(loc.origin ? loc.origin + "/?probe=" + now : "", { cache: "no-store", method: "HEAD" }),
      probe(base ? base + "/health" : "", { mode: "no-cors", cache: "no-store" }),
      probe(ms, { mode: "no-cors", cache: "no-store" })
    ]).then(function (r) { lastWho = whoIsDown(r[0], r[1], r[2]); drawDown(); });
  }
  function drawDown() {
    if (!banner) return;
    var old = banner.querySelector(".awdown");
    if (old) old.remove();
    if (!lastWho) return;
    var d = doc.createElement("span");
    d.className = "awdown";
    d.dataset.who = lastWho;
    d.textContent = DOWN_TEXT[lastWho];
    d.style.cssText = "font-weight:600";
    banner.insertBefore(d, banner.firstChild ? banner.firstChild.nextSibling : null);
  }
  api.diagnose = function () { lastProbe = 0; diagnose(); };

  if (cfg.reconnectBanner !== false) {
    var conns = [];
    var offline = root.navigator && root.navigator.onLine === false;
    var timer = null;
    var refresh = function () {
      // the newest connection that is not deliberately ended decides (older ones in the ☰ Chats rail are idle)
      var live = conns.filter(function (c) { return c.status !== 5; });
      var c = live[live.length - 1];
      var kind = bannerFor(c ? c.status : 0, c ? c.wasOnline : false, offline);
      if (kind === "failed" && root.AgentReconnect && root.AgentReconnect.state && root.AgentReconnect.state()) kind = "reconnecting"; // W15
      clearTimeout(timer);
      if (!kind) { showBanner(""); return; }
      timer = setTimeout(function () { showBanner(kind); }, kind === "offline" ? 0 : 2500); // ignore short blips
    };
    root.addEventListener && root.addEventListener("offline", function () { offline = true; refresh(); });
    root.addEventListener && root.addEventListener("online", function () { offline = false; refresh(); });
    var wrapDL = function () {
      var W = root.WebChat;
      if (!W || typeof W.createDirectLine !== "function" || W.createDirectLine.__awExtras) return;
      var orig = W.createDirectLine;
      var wrapped = function () {
        var dl = orig.apply(this, arguments);
        try {
          var c = { status: 0, wasOnline: false };
          conns.push(c);
          if (conns.length > 12) conns.shift();
          dl.connectionStatus$.subscribe(function (s) {
            c.status = s;
            if (s === 2) c.wasOnline = true;
            refresh();
          });
        } catch (e) {}
        return dl;
      };
      wrapped.__awExtras = true;
      W.createDirectLine = wrapped;
    };
    wrapDL();
    api.connections = function () { return conns.slice(); };
  }
  api.showBanner = showBanner;
  api.refreshBanner = function () { if (typeof refresh === "function") refresh(); };

  // ---------- 3. version stamp ----------
  if (cfg.versionStamp !== false) {
    var b = parseBuild(BUILD);
    var put = function () {
      if (!b) return;
      var left = doc.querySelector("header .left");
      if (!left || doc.getElementById("buildstamp")) return;
      var s = doc.createElement("span");
      s.id = "buildstamp";
      s.textContent = "build " + b.sha.slice(0, 7) + " · " + shortWhen(b.when);
      s.title = "Version of this page (deployed " + b.when + " IST). Commit " + b.sha;
      s.style.cssText = "font-size:11px;opacity:.6;margin-left:8px;white-space:nowrap";
      left.appendChild(s);
      if (cfg.versionCheck === false || typeof root.fetch !== "function") return;
      // the newest Pages deploy of the public repo; anonymous, one request per page load
      root.fetch("https://api.github.com/repos/" + REPO + "/deployments?environment=github-pages&per_page=1", { headers: { Accept: "application/vnd.github+json" } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) {
          var latest = Array.isArray(j) && j[0] && j[0].sha;
          if (!isOutdated(b.sha, latest)) return;
          var a = doc.createElement("button");
          a.type = "button";
          a.textContent = "New version - reload";
          a.title = "A newer version (" + String(latest).slice(0, 7) + ") has been deployed";
          a.style.cssText = "font-size:11px;margin-left:6px";
          a.addEventListener("click", function () { root.location.reload(); });
          s.appendChild(a);
          api.latest = latest;
        })
        .catch(function () {});
    };
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", put); else put();
  }
})(typeof window !== "undefined" ? window : globalThis);
