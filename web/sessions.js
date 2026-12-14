/* agent-webchat: session info panel (TODO #22) + remembered / recent sessions (TODO #33 step 1).
 * Moved out of app.js (size). app.js calls window.AgentSessions(deps) once and gets the functions back. */
(function () {
  "use strict";
  window.AgentSessions = function (D) {
    // ---- session info panel (TODO #22) ----
    /** Earliest server timestamp in the store (ignores our local aw/refresh events); 0 if none. */
    function firstActivityTime(s) {
      var first = 0;
      try {
        s.store.getState().activities.forEach(function (a) {
          if (a && a.type === "event" && a.name === "aw/refresh") return;
          var t = Date.parse((a && a.timestamp) || "");
          if (t && (!first || t < first)) first = t;
        });
      } catch (e) {}
      return first;
    }
    function showSession() {
      var s = D.current();
      if (!s) return;
      D.openPanel("This session");
      D.el.panelBody.innerHTML = "";
      var tz = D.cfg.logTimeZone || "Asia/Kolkata";
      var first = firstActivityTime(s);
      // P10: log/upload folders are dated by the conversation's FIRST activity, not by when this tab attached
      var day = D.U ? D.U.dayIn(new Date(first || s.startedAt), tz) : "";
      var msgs = 0;
      try { msgs = s.store.getState().activities.filter(function (a) { return a.type === "message"; }).length; } catch (e) {}
      var rows = [
        ["Conversation id (agent's System.Conversation.Id)", s.conversationId || "(not connected yet)", true],
        ["User id", s.userId, true],
        ["Person", s.name ? s.name + (s.admin ? " (admin)" : "") : "-"],
        ["Agent", D.TITLE],
        ["Started", first ? new Date(first).toLocaleString() : new Date(s.startedAt).toLocaleString()],
        ["Opened in this tab", new Date(s.startedAt).toLocaleString() + (s.resumed ? " (resumed)" : "")],
        ["Messages on screen", String(msgs)],
        ["Cleared at", D.clearedAt(s) ? new Date(D.clearedAt(s)).toLocaleString() : "-"]
      ];
      var doc = document.createElement("div");
      doc.className = "transcript";
      rows.forEach(function (r) {
        var row = document.createElement("div");
        row.className = "kv";
        var k = document.createElement("span");
        k.textContent = r[0];
        var v = document.createElement("code");
        v.textContent = r[1];
        row.appendChild(k);
        row.appendChild(v);
        if (r[2] && r[1]) {
          var b = D.button("Copy", function () { D.copyText(r[1], b); });
          b.className = "small";
          row.appendChild(document.createTextNode(" "));
          row.appendChild(b);
        }
        doc.appendChild(row);
      });
      var hint = document.createElement("p");
      hint.className = "muted";
      hint.textContent = "To check it's the agent's own id: type /debug conversationid in the chat - the agent should answer with the same id.";
      doc.appendChild(hint);
      var links = [];
      if (D.cfg.logRepo !== "" && day) links.push(["Transcript folders for " + day, "https://github.com/" + ((s.repos && s.repos.logs) || D.cfg.logRepo || "silicon-valley-mafia/agent-webchat-logs") + "/tree/main/logs/" + day]);
      if (D.cfg.artifactRepo !== "" && day) links.push(["Uploads for " + day, "https://github.com/" + ((s.repos && s.repos.artifacts) || D.cfg.artifactRepo || "silicon-valley-mafia/agent-webchat-artifcats-1") + "/tree/main/webchat-uploads/" + day]);
      if (links.length) {
        var p = document.createElement("p");
        p.className = "muted";
        p.textContent = "Private repos - links work only for people with access. Look for the folder ending in --" + (s.conversationId || "") + ":";
        doc.appendChild(p);
        links.forEach(function (l) {
          var a = document.createElement("a");
          a.href = l[1]; a.target = "_blank"; a.rel = "noopener"; a.textContent = l[0];
          var d = document.createElement("div");
          d.appendChild(a);
          doc.appendChild(d);
        });
      }
      D.el.panelBody.appendChild(doc);
    }

    // ---- remembered sessions (TODO #33 step 1) ----
    /**
     * TODO #33 step 1. sessionStorage = this tab's conversation (a refresh reopens THIS tab's chat even when another
     * tab started a newer one); localStorage = the newest in any tab (used by new tabs) + a "recent" list for History.
     */
    // Agent review (a), 2026-12-14: recentOnly = a reply in a BACKGROUND chat (rail). It used to move the "last chat"
    // pointer too, so a refresh / new tab opened that background chat instead of the one on screen.
    function rememberSession(s, recentOnly) {
      if (!s.conversationId) return;
      var rec = { conversationId: s.conversationId, userId: s.userId, at: Date.now() };
      var j = JSON.stringify(rec);
      if (!recentOnly) {
        localStorage.setItem(D.K.last, j);
        try { sessionStorage.setItem(D.K.last, j); } catch (e) {}
      }
      var list = recentSessions().filter(function (r) { return r.conversationId !== rec.conversationId; });
      rec.name = s.name || "";
      list.unshift(rec);
      localStorage.setItem(D.K.recent, JSON.stringify(list.slice(0, D.RECENT_MAX)));
    }
    function lastSession() {
      var mineTab = null;
      try { mineTab = D.jsonGet(sessionStorage, D.K.last, null); } catch (e) {}
      return mineTab || D.jsonGet(localStorage, D.K.last, null);
    }
    function recentSessions() {
      var l = D.jsonGet(localStorage, D.K.recent, []);
      return Array.isArray(l) ? l.filter(function (r) { return r && r.conversationId; }) : [];
    }
    /** "On this browser" block at the top of History: continue any recent session without a Worker call. */
    function recentBlock(code) {
      var list = recentSessions();
      // #33 step 3: a tick-box (off by default, remembered per browser) also lists your chats from other devices
      var other = D.cfg.otherDevices !== false && typeof fetch === "function";
      if (!list.length && !other) return null;
      var box = document.createElement("div");
      box.className = "recent";
      var h = document.createElement("h3");
      h.textContent = "Recent on this browser";
      box.appendChild(h);
      list.forEach(function (r) {
        var row = document.createElement("div");
        row.className = "row";
        var here = D.current() && D.current().conversationId === r.conversationId;
        var label = document.createElement("span");
        label.textContent = new Date(r.at).toLocaleString() + "  ·  " + r.conversationId.slice(0, 10) + "…" + (here ? "  ·  open here" : "");
        label.title = "Session " + r.conversationId;
        row.appendChild(label);
        var b = D.button(here ? "Open" : "Continue", function () {
          if (here) { D.closePanel(); return; }
          D.resume(code, r.conversationId, r.userId).then(D.closePanel).catch(function (e) { D.notice(e.message); });
        });
        if (here) b.disabled = true;
        row.appendChild(b);
        box.appendChild(row);
      });
      if (other) otherDevices(box, code, list);
      return box;
    }

    // ---- #33 step 3 (owner OK 2026-11-29 12:12 IST): recent chats from other devices, only when ticked ----
    var K_OTHER = "agentOtherDevices";
    function post(path, code, body) {
      var base = String(D.cfg.tokenEndpoint || "").replace(/\/token\/?$/, "");
      return fetch(base + path, { method: "POST", headers: { "X-Access-Code": code, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (j) {
            if (!r.ok || (j && j.error)) throw new Error((j && j.error) || ("HTTP " + r.status));
            return j;
          });
        });
    }
    function otherDevices(box, code, list) {
      var on = false;
      try { on = localStorage.getItem(K_OTHER) === "1"; } catch (e) {}
      var wrap = document.createElement("div");
      wrap.className = "otherdev";
      var lab = document.createElement("label");
      lab.title = "Off: only the chats remembered by this browser. On: also your newest chats from other devices (read from the logs, one request).";
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = on;
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(" Also show my recent chats from other devices"));
      wrap.appendChild(lab);
      var out = document.createElement("div");
      wrap.appendChild(out);
      box.appendChild(wrap);
      function msg(t) { out.innerHTML = ""; var p = document.createElement("p"); p.className = "muted"; p.textContent = t; out.appendChild(p); }
      function load() {
        out.innerHTML = "";
        if (!cb.checked) return;
        msg("Loading\u2026");
        post("/history", code, { mine: true }).then(function (j) {
          if (!j || j.paged !== true) { msg("Not available: the Worker's paged History is off."); return; }
          var ids = list.map(function (r) { return r.conversationId; });
          var items = window.AgentSessions.pickOther(j.items, ids, D.cfg.otherDevicesMax || 8);
          if (!items.length) { msg("No other recent chats of yours."); return; }
          out.innerHTML = "";
          var A = window.AgentAgents, st = A && typeof A.state === "function" ? A.state() : null;
          items.forEach(function (it) {
            var row = document.createElement("div");
            row.className = "row";
            var aid = st ? window.AgentSessions.agentIdOf(st.nums, it.agent) : "";
            var an = "";
            if (st && aid) (st.agents || []).forEach(function (a) { if (a.id === aid) an = a.name || ""; });
            var label = document.createElement("span");
            label.textContent = it.date + " " + it.time + (an ? "  \u00b7  " + an : "") + "  \u00b7  " + (it.messages || 0) + " msg  \u00b7  other device";
            label.title = it.path;
            row.appendChild(label);
            var b = D.button("Continue", function () {
              b.disabled = true;
              post("/transcript", code, { path: it.path }).then(function (t) {
                var x = window.AgentSessions.idsOf((t && t.markdown) || "");
                if (!x.conversationId) throw new Error("no conversation id in the log");
                if (aid) {
                  try {
                    var m = JSON.parse(localStorage.getItem("agentConvAgent") || "{}") || {};
                    m[x.conversationId] = aid;
                    localStorage.setItem("agentConvAgent", JSON.stringify(m));
                  } catch (e) {}
                }
                return D.resume(code, x.conversationId, x.userId || undefined);
              }).then(D.closePanel).catch(function (e) {
                b.disabled = false;
                D.notice("Could not reopen that chat here (" + e.message + "). History \u2192 Continue starts a new chat with its text instead.");
              });
            });
            row.appendChild(b);
            out.appendChild(row);
          });
        }).catch(function (e) { msg("Could not load: " + e.message); });
      }
      cb.addEventListener("change", function () {
        try { localStorage.setItem(K_OTHER, cb.checked ? "1" : "0"); } catch (e) {}
        if (window.AgentPrefs && window.AgentPrefs.set) window.AgentPrefs.set({ otherDevices: cb.checked }); // #194
        load();
      });
      load();
    }
    return { firstActivityTime: firstActivityTime, showSession: showSession, rememberSession: rememberSession,
      lastSession: lastSession, recentSessions: recentSessions, recentBlock: recentBlock };
  };
  /** #33 step 3 (pure): conversation id at the end of a log folder path ("...--<conv>"), or "". */
  window.AgentSessions.convOfPath = function (path) {
    var last = String(path || "").split("/").pop(), i = last.indexOf("--");
    return i < 0 ? "" : last.slice(i + 2);
  };
  /** #33 step 3 (pure): History items -> the newest max chats not on this browser (no older-repo items, no repeats). */
  window.AgentSessions.pickOther = function (items, localIds, max) {
    var seen = {}, out = [];
    (localIds || []).forEach(function (c) { if (c) seen[c] = true; });
    (Array.isArray(items) ? items : []).forEach(function (it) {
      if (!it || !it.path || it.repo || out.length >= (max || 8)) return;
      var c = window.AgentSessions.convOfPath(it.path);
      if (!c || seen[c]) return;
      seen[c] = true;
      out.push(it);
    });
    return out;
  };
  /** #33 step 3 (pure): {conversationId, userId} from a transcript (the session table, as markdown.js parseIds). */
  window.AgentSessions.idsOf = function (md) {
    var c = /\| Conversation ID \| `([^`]+)` \|/.exec(md || ""), u = /\| User ID \| `([^`]*)` \|/.exec(md || "");
    return { conversationId: c ? c[1] : null, userId: u && u[1] ? u[1] : null };
  };
  /** #33 step 3 (pure): agent id for a log folder number (AgentAgents nums = {id: number}), or "". */
  window.AgentSessions.agentIdOf = function (nums, num) {
    if (num === undefined || num === null || num === "") return "";
    for (var k in nums || {}) if (String(nums[k]) === String(num)) return k;
    return "";
  };
})();
