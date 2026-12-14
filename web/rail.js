/* agent-webchat: session sidebar (TODO #23 / #33 step 2). Loaded before app.js.
 * Like the chat list in ChatGPT / Claude / Copilot: every conversation you open in this tab stays alive while you
 * look at another one, with any agent. Switching back is instant - same Direct Line connection and store, no
 * reconnect (/resume), nothing replayed, replies that arrived meanwhile are already there (unread dot + notification).
 * - "Open in this tab": live conversations (up to liveSessions, default 4; the oldest idle one is closed when a
 *   new one would go over - it stays under Recent). Working spinner / unread count per conversation, ✕ to close.
 * - "Recent": conversations remembered on this browser (TODO #33 step 1); click = continue (one /resume).
 * - "Other devices" (TODO-6 #147): your newest chats from other devices/browsers, read from the logs (one /history call,
 *   refreshed at most once a minute). Only when the tick-box at the bottom is on - OFF by default (owner 2026-12-12);
 *   same setting as History's "Also show my recent chats from other devices". cfg.otherDevices: false hides both.
 * - "+ New chat" with an agent picker (TODO #20). Title = your first message in that conversation, or the name you gave
 *   it with ✎ (TODO-6 #196; the name follows your access code to every device via web/prefs.js, #194).
 * - Keys: Alt+Up / Alt+Down switch between open conversations; Alt+N new chat. ☰ toggles the sidebar.
 * app.js hooks: AgentRail.park(s, nextConversationId) when it would end a session; __agentWebchat.swap/stop/resume/cur.
 * Off switch: sessionRail: false in config.js (app.js then ends the old conversation as before). */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var MAX_LIVE = Math.max(1, Math.min(Number(cfg.liveSessions) || 4, 8));
  var K = { open: "agentRailOpen", meta: "agentRailMeta", conv: "agentConvAgent", sel: "agentSelected", code: "agentAccessCode", recent: "agentRecentSessions", other: "agentOtherDevices" };
  var OTHER_TTL = 60000;
  var META_MAX = 200;

  /* ---------- pure helpers (tested in worker/test/rail.test.js) ---------- */
  /** One-line title from the first thing you typed. */
  function snippet(text, max) {
    var t = String(text || "").replace(/\s+/g, " ").trim();
    max = max || 48;
    return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : t;
  }
  /** Which parked sessions to close so that parked + the current one fit in max: idle ones first, oldest first. */
  function evictions(parked, max) {
    var over = parked.length + 1 - max;
    if (over <= 0) return [];
    return parked.slice().sort(function (a, b) {
      var wa = a.working ? 1 : 0, wb = b.working ? 1 : 0;
      return wa - wb || (a.lastAt || 0) - (b.lastAt || 0);
    }).slice(0, over);
  }
  /** Sidebar sections: live ones (current first, then newest activity) and recent ones that aren't live. */
  function sections(live, recent, currentId) {
    var ids = {};
    var l = live.slice().sort(function (a, b) {
      if (a.conversationId === currentId) return -1;
      if (b.conversationId === currentId) return 1;
      return (b.lastAt || 0) - (a.lastAt || 0);
    });
    l.forEach(function (x) { ids[x.conversationId] = 1; });
    var r = (recent || []).filter(function (x) { return x && x.conversationId && !ids[x.conversationId]; });
    return { live: l, recent: r };
  }
  /** Relative time, short: "now", "5m", "3h", "2d". */
  function ago(t, now) {
    var s = Math.max(0, ((now || Date.now()) - (t || 0)) / 1000);
    if (s < 60) return "now";
    if (s < 3600) return Math.floor(s / 60) + "m";
    if (s < 86400) return Math.floor(s / 3600) + "h";
    return Math.floor(s / 86400) + "d";
  }
  function trimMeta(m, max) {
    var keys = Object.keys(m);
    if (keys.length <= max) return m;
    keys.sort(function (a, b) { return (m[a].at || 0) - (m[b].at || 0); });
    keys.slice(0, keys.length - max).forEach(function (k) { delete m[k]; });
    return m;
  }
  /** Bug hunt 2026-12-13: a message arrived (t = its SERVER timestamp, now = this device's clock). lastAt (idle #195,
   *  list order, "5m") follows the device clock; serverT follows the server's, for the unread line. */
  function noteMessage(r, t, now) {
    r.lastAt = Math.max(r.lastAt || 0, now);
    if (t > (r.serverT || 0)) r.serverT = t;
    return r;
  }
  /** Does a reply with server time t count as unread in a parked chat? Server vs server; before any message: device. */
  function countsUnread(r, t) { return t > (r.parkedServerT || r.parkedAt || 0); }
  /** #187: open at start? Phones (narrow) always start closed - a saved "open" from a wide window no longer wins. */
  function startOpen(saved, isNarrow) { return isNarrow ? false : saved === null || saved === undefined ? true : saved === "1"; }
  /** #147: show other devices' chats? Only when ticked (saved "1") and not switched off in config.js. Default off. */
  function otherOn(saved, flag) { return flag !== false && saved === "1"; }
  /** #147: fetch the list again? Never fetched, or older than ttl ms. */
  function otherStale(at, now, ttl) { return !at || (now || Date.now()) - at >= (ttl || OTHER_TTL); }
  /** #197: rows -> {plain: rows without a group, groups: [{name, rows}]} in the given group order. */
  // Bug hunt 2026-12-13: group names are typed by people, so maps keyed by them have no prototype - a group named
  // "toString" / "constructor" / "__proto__" used to crash the whole Chats list (on every device: groups follow the code).
  function byGroup(rows, groupOf, order) {
    var out = { plain: [], groups: [] }, at = Object.create(null);
    (order || []).forEach(function (n) { at[n] = { name: n, rows: [] }; });
    rows.forEach(function (r) {
      var g = groupOf(r);
      if (!g) { out.plain.push(r); return; }
      if (!at[g]) at[g] = { name: g, rows: [] };
      at[g].rows.push(r);
    });
    var names = (order || []).slice();
    Object.keys(at).forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
    names.forEach(function (n) { if (at[n].rows.length) out.groups.push(at[n]); });
    return out;
  }
  /** Owner 2026-12-13: closing the open chat shows the newest other open chat (by last activity), or none. */
  function nextAfterClose(parked) {
    var l = (parked || []).slice().sort(function (a, b) { return (b.lastAt || 0) - (a.lastAt || 0); });
    return l.length ? l[0] : null;
  }
  /** #196: the name shown for a chat: the name you gave it, else its first message, else the fallback. */
  function titleOf(named, auto, fallback) { return named || auto || fallback; }
  /** #147: "2026-12-12 18:40" style label for a History item. */
  function otherLabel(it) { return ((it && it.date) || "") + (it && it.time ? " " + it.time : ""); }
  var api = { nextAfterClose: nextAfterClose, noteMessage: noteMessage, countsUnread: countsUnread, snippet: snippet, evictions: evictions, sections: sections, ago: ago, trimMeta: trimMeta, startOpen: startOpen,
    otherOn: otherOn, otherStale: otherStale, otherLabel: otherLabel, titleOf: titleOf, byGroup: byGroup, MAX_LIVE: MAX_LIVE };
  root.AgentRail = api;

  var doc = root.document;
  if (!doc || cfg.sessionRail === false || !doc.getElementById("app")) return;

  var parked = [];
  var els = {};
  var other = { items: [], at: 0, loading: false, err: "" }; // #147
  var editing = null; // #196: the conversation whose name is being typed (paint waits)
  function P() { return root.AgentPrefs && root.AgentPrefs.title ? root.AgentPrefs : null; }
  function named(id) { var p = P(); return p ? p.title(id) : ""; }
  function groupOfId(id) { var p = P(); return p && p.group ? p.group(id) : ""; }
  function App() { return root.__agentWebchat || null; }
  function cur() { var a = App(); return a && a.cur ? a.cur() : null; }
  function ls(k, v) {
    try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {}
    return null;
  }
  function jget(k, d) { try { return JSON.parse(ls(k) || "null") || d; } catch (e) { return d; } }
  function meta() { return jget(K.meta, {}); }
  function setMeta(id, patch) {
    if (!id) return;
    var m = meta();
    var x = m[id] || {};
    for (var k in patch) if (patch[k] !== undefined) x[k] = patch[k];
    m[id] = x;
    ls(K.meta, JSON.stringify(trimMeta(m, META_MAX)));
  }
  function agents() { var A = root.AgentAgents; var st = A && A.state ? A.state() : null; return (st && st.agents) || []; }
  function agentOf(conversationId) {
    var id = jget(K.conv, {})[conversationId];
    var list = agents();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return id ? { id: id, name: id } : (list[0] || null);
  }
  function initials(a) { return (a && (a.initials || (a.name || "").split(/\s+/).map(function (w) { return w.charAt(0); }).join("").slice(0, 2).toUpperCase())) || "AI"; }

  /* ---------- tracking each live session ---------- */
  function watch(s) {
    if (!s || s.__rail || !s.directLine) return;
    s.__rail = { lastAt: Date.now(), unread: 0 };
    var sub = s.directLine.activity$.subscribe({
      next: function (a) {
        if (!a || a.type !== "message") return;
        var r = s.__rail;
        var mineMsg = a.from && (a.from.id === s.userId || a.from.role === "user");
        var t = Date.parse(a.timestamp || "") || Date.now();
        // Bug hunt 2026-12-13: t is the SERVER's clock, lastAt / parkedAt the device's. With the device clock ahead,
        // new messages never moved lastAt, so #195 ended a chat in use 24 h after it was opened, and a parked chat
        // never showed unread replies. See noteMessage / countsUnread.
        noteMessage(r, t, Date.now());
        if (s.conversationId) {
          var m = meta()[s.conversationId] || {};
          var patch = { at: Math.max(m.at || 0, t) };
          if (mineMsg && !m.title && a.text) patch.title = snippet(a.text);
          setMeta(s.conversationId, patch);
        }
        if (!mineMsg && s !== cur() && countsUnread(r, t)) r.unread++;
        schedulePaint();
      }
    });
    if (s.subs) s.subs.push(sub);
  }

  /** app.js: called instead of ending `s` when another conversation is about to be shown. */
  api.park = function (s, nextConversationId) {
    if (!s || !s.mount || !s.conversationId || !els.parked || s.__idleEnded) return false; // #195: ended = stop it
    // the conversation being opened may already be parked (e.g. History -> Continue): drop that copy
    parked = parked.filter(function (p) {
      if (nextConversationId && p.conversationId === nextConversationId) { closeLive(p, true); return false; }
      return p !== s;
    });
    watch(s);
    s.__rail.parkedAt = Date.now();
    s.__rail.parkedServerT = s.__rail.serverT || 0; // unread = server time after this (0: no message yet -> parkedAt)
    els.parked.appendChild(s.mount);
    parked.push(s);
    evictions(parked.map(info), MAX_LIVE).forEach(function (x) { closeLive(x.s); });
    schedulePaint();
    return true;
  };
  function info(s) { return { s: s, conversationId: s.conversationId, working: !!s.pendingSince, lastAt: s.__rail ? s.__rail.lastAt : 0 }; }
  function closeLive(s, quiet) {
    parked = parked.filter(function (p) { return p !== s; });
    var a = App();
    if (a && a.stop) a.stop(s, true);
    if (s.mount && s.mount.parentNode) s.mount.parentNode.removeChild(s.mount);
    if (!quiet) schedulePaint();
  }
  function showAgentFor(s) {
    var ag = agentOf(s.conversationId);
    if (!ag) return;
    var h = doc.getElementById("title");
    if (h && ag.name) h.textContent = ag.name;
    if (ag.name) { doc.title = ag.name; cfg.title = ag.name; }
    if (ag.initials) cfg.botAvatarInitials = ag.initials;
    var pick = doc.getElementById("agentpick");
    if (pick && ag.id) pick.value = ag.id;
  }
  function open(s) {
    var a = App();
    if (!a || !a.swap || s === cur()) return;
    parked = parked.filter(function (p) { return p !== s; });
    if (s.__rail) s.__rail.unread = 0;
    showAgentFor(s);
    a.swap(s);
    afterSwitch();
  }
  function continueRecent(r) {
    var a = App(), code = ls(K.code);
    if (!a || !a.resume || !code) return;
    a.resume(code, r.conversationId, r.userId).then(afterSwitch, function (e) {
      var n = doc.getElementById("noticetext");
      if (n) { n.textContent = "Couldn't continue that conversation: " + ((e && e.message) || "error"); n.parentNode.hidden = false; }
    });
  }
  function newChat(agentId) {
    if (agentId) ls(K.sel, agentId);
    var b = doc.getElementById("newchat");
    if (b && !b.disabled) b.click();
    afterSwitch();
  }
  function afterSwitch() {
    schedulePaint();
    if (narrow()) setOpen(false);
  }
  function liveList() {
    var c = cur(), out = parked.slice();
    if (c && c.conversationId) { watch(c); out.unshift(c); }
    out.forEach(titleFromStore);
    return out;
  }
  /** Title = first message you typed; read from the session's own store (also covers messages before watch()). */
  function titleFromStore(s) {
    if (!s.conversationId || (meta()[s.conversationId] || {}).title) return;
    try {
      var acts = s.store.getState().activities;
      for (var i = 0; i < acts.length; i++) {
        var a = acts[i];
        if (a && a.type === "message" && a.text && a.from && (a.from.role === "user" || a.from.id === s.userId)) {
          setMeta(s.conversationId, { title: snippet(a.text), at: Date.parse(a.timestamp || "") || Date.now() });
          return;
        }
      }
    } catch (e) {}
  }

  /* ---------- #147 other devices ---------- */
  function otherIsOn() { return otherOn(ls(K.other), cfg.otherDevices); }
  function post(path, code, body) {
    var base = String(cfg.tokenEndpoint || "").replace(/\/token\/?$/, "");
    return fetch(base + path, { method: "POST", headers: { "X-Access-Code": code, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || (j && j.error)) throw new Error((j && j.error) || ("HTTP " + r.status));
          return j;
        });
      });
  }
  function fetchOther(force) {
    if (!otherIsOn() || other.loading || typeof fetch !== "function") return;
    if (!force && !otherStale(other.at, Date.now(), OTHER_TTL)) return;
    var code = ls(K.code);
    if (!code || !cfg.tokenEndpoint) return;
    other.loading = true;
    post("/history", code, { mine: true }).then(function (j) {
      other.items = j && j.paged === true && Array.isArray(j.items) ? j.items : [];
      other.err = j && j.paged === true ? "" : "not available (the Worker's paged History is off)";
    }, function (e) { other.err = (e && e.message) || "error"; }).then(function () {
      other.loading = false;
      other.at = Date.now();
      schedulePaint();
    });
  }
  function continueOther(it, b) {
    var a = App(), code = ls(K.code), S = root.AgentSessions;
    if (!a || !a.resume || !code || !S) return;
    if (b) b.setAttribute("aria-busy", "true");
    var aid = otherAgentId(it);
    post("/transcript", code, { path: it.path }).then(function (t) {
      var x = S.idsOf((t && t.markdown) || "");
      if (!x.conversationId) throw new Error("no conversation id in the log");
      if (aid) { var m = jget(K.conv, {}); m[x.conversationId] = aid; ls(K.conv, JSON.stringify(m)); }
      return a.resume(code, x.conversationId, x.userId || undefined);
    }).then(function () { other.at = 0; afterSwitch(); }, function (e) {
      if (b) b.removeAttribute("aria-busy");
      var n = doc.getElementById("noticetext");
      if (n) { n.textContent = "Couldn't reopen that chat here (" + ((e && e.message) || "error") + "). History \u2192 Continue starts a new chat with its text instead."; n.parentNode.hidden = false; }
    });
  }
  function otherAgentId(it) {
    var A = root.AgentAgents, st = A && A.state ? A.state() : null, S = root.AgentSessions;
    return st && S && S.agentIdOf ? S.agentIdOf(st.nums, it.agent) : "";
  }

  /* ---------- UI ---------- */
  function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function narrow() { return !!(root.matchMedia && root.matchMedia("(max-width: 900px)").matches); }
  function setOpen(on) {
    doc.documentElement.setAttribute("data-rail", on ? "open" : "closed");
    if (!narrow()) ls(K.open, on ? "1" : "0"); // #187: what you do on a phone doesn't change the desktop default
    if (els.btn) els.btn.setAttribute("aria-expanded", on ? "true" : "false");
  }
  function build() {
    els.parked = el("div");
    els.parked.id = "railparked";
    els.parked.hidden = true;
    doc.body.appendChild(els.parked);

    els.aside = el("aside");
    els.aside.id = "rail";
    els.aside.setAttribute("aria-label", "Conversations");
    var head = el("div", "railhead");
    head.appendChild(el("strong", "", "Chats"));
    els.agent = el("select");
    els.agent.id = "railagent";
    els.agent.setAttribute("aria-label", "Agent for the new chat");
    els.agent.hidden = true;
    var nb = el("button", "primary", "+ New chat");
    nb.type = "button";
    nb.title = "New chat (Alt+N) - your other chats stay open";
    nb.addEventListener("click", function () { newChat(els.agent.hidden ? "" : els.agent.value); });
    head.appendChild(els.agent);
    head.appendChild(nb);
    var xb = el("button", "railclose", "✕");
    xb.type = "button";
    xb.title = "Close the chats list";
    xb.setAttribute("aria-label", "Close the chats list");
    xb.addEventListener("click", function () { setOpen(false); });
    head.appendChild(xb);
    els.aside.appendChild(head);
    els.list = el("div", "raillist");
    els.list.setAttribute("data-aw-quiet", ""); // domwatch.js: the list repainting wakes nobody
    els.aside.appendChild(els.list);
    var foot = el("div", "railfoot muted", "Open chats stay connected while you look at another one (max " + MAX_LIVE + "). Alt+↑/↓ to switch.");
    if (cfg.otherDevices !== false) {
      var lab = el("label", "railother");
      lab.title = "Off: only chats this browser remembers. On: also your newest chats from your other devices (read from the logs). Same setting as in History.";
      els.other = el("input");
      els.other.type = "checkbox";
      els.other.checked = otherIsOn();
      els.other.addEventListener("change", function () {
        ls(K.other, els.other.checked ? "1" : "0");
        if (P() && P().set) P().set({ otherDevices: els.other.checked }); // #194: follows the access code
        other.at = 0;
        fetchOther(true);
        schedulePaint();
      });
      lab.appendChild(els.other);
      lab.appendChild(doc.createTextNode(" Show chats from my other devices"));
      foot.appendChild(lab);
    }
    els.aside.appendChild(foot);
    doc.body.insertBefore(els.aside, doc.body.firstChild);

    els.btn = el("button", "", "☰");
    els.btn.id = "railbtn";
    els.btn.type = "button";
    els.btn.title = "Chats - switch between conversations and agents";
    els.btn.setAttribute("aria-label", "Chats");
    els.btn.setAttribute("aria-controls", "rail");
    els.btn.addEventListener("click", function () { setOpen(doc.documentElement.getAttribute("data-rail") !== "open"); });
    var left = doc.querySelector("#app header .left");
    if (left) left.insertBefore(els.btn, left.firstChild);

    setOpen(startOpen(ls(K.open), narrow()));
    // #187: on a phone the list covers the chat - a tap outside it or Esc closes it
    doc.addEventListener("click", function (e) {
      if (!narrow() || doc.documentElement.getAttribute("data-rail") !== "open") return;
      var t = e.target;
      if (els.aside.contains(t) || els.btn.contains(t)) return;
      setOpen(false);
    }, true);
    doc.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && narrow() && doc.documentElement.getAttribute("data-rail") === "open") { e.preventDefault(); setOpen(false); } // (Esc must not also Stop)
    });

    var forget = doc.getElementById("forget");
    if (forget) forget.addEventListener("click", function () { parked.slice().forEach(function (p) { closeLive(p, true); }); schedulePaint(); });

    doc.addEventListener("keydown", function (e) {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        var l = sections(liveList().map(info), [], (cur() || {}).conversationId).live;
        if (l.length < 2) return;
        e.preventDefault();
        // order on screen: current first, then newest; Alt+Down = next, Alt+Up = last
        open((e.key === "ArrowDown" ? l[1] : l[l.length - 1]).s);
      } else if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        newChat(els.agent.hidden ? "" : els.agent.value);
      }
    });
  }

  var paintTimer = null;
  function schedulePaint() { clearTimeout(paintTimer); paintTimer = setTimeout(paint, 80); }
  // agent review gaAA01 2.4 (2026-12-14): the list was rebuilt every 2 s while a chat worked, which threw keyboard
  // focus out of the sidebar. paint() now builds into a spare box and only swaps it in when something changed
  // (text, classes or the chat / record a row acts on); after a swap the focused row (or its button) gets focus back.
  var paintSig = null, railSeq = 0;
  function sigOf(o) { try { return JSON.stringify(o); } catch (e) { return String(Math.random()); } }
  function liveTag(s) { if (!s.__railTag) s.__railTag = ++railSeq; return s.__railTag; }
  function focusSpot(list) {
    var a = doc.activeElement;
    if (!a || a === list || !list.contains(a) || !a.closest) return null;
    var r = a.closest("[data-key]");
    if (!r) return null;
    var inner = r === a ? -1 : Array.prototype.indexOf.call(r.querySelectorAll("button, input, select, a, [tabindex]"), a);
    return { key: r.getAttribute("data-key"), inner: inner };
  }
  function refocus(list, spot) {
    if (!spot) return;
    var rows = list.querySelectorAll("[data-key]");
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute("data-key") !== spot.key) continue;
      var t = spot.inner < 0 ? rows[i] : rows[i].querySelectorAll("button, input, select, a, [tabindex]")[spot.inner] || rows[i];
      try { t.focus({ preventScroll: true }); } catch (e) { try { t.focus(); } catch (e2) {} }
      return;
    }
  }
  function paint() {
    if (!els.list) return;
    if (editing) { schedulePaint(); return; } // #196: never wipe the name being typed
    var real = els.list, fresh = el("div", real.className), sig = [];
    paintSig = sig;
    els.list = fresh;
    try { paintInto(); } finally { els.list = real; paintSig = null; }
    var key = fresh.innerHTML + "\u0000" + sig.join("\u0001");
    // nothing changed (and nobody edited the rows in place, e.g. a cancelled rename): keep the rows and the focus
    if (real.__awKey === key && real.__awHtml === real.innerHTML) return;
    var spot = focusSpot(real);
    while (real.firstChild) real.removeChild(real.firstChild);
    while (fresh.firstChild) real.appendChild(fresh.firstChild);
    real.__awKey = key;
    real.__awHtml = real.innerHTML;
    refocus(real, spot);
  }
  function paintInto() {
    var list = agents();
    if (list.length > 1) {
      var want = list.map(function (a) { return a.id; }).join("|");
      if (els.agent.getAttribute("data-list") !== want) {
        els.agent.innerHTML = "";
        list.forEach(function (a) { var o = el("option", "", a.name); o.value = a.id; els.agent.appendChild(o); });
        els.agent.setAttribute("data-list", want);
      }
      if (!els.agent.value || doc.activeElement !== els.agent) els.agent.value = ls(K.sel) || list[0].id;
      els.agent.hidden = false;
    } else els.agent.hidden = true;

    var c = cur();
    var m = meta();
    var sec = sections(liveList().map(info), jget(K.recent, []), c && c.conversationId);
    if (sec.live.length) els.list.appendChild(el("div", "railsec", "Open in this tab"));
    sec.live.forEach(function (x) { els.list.appendChild(row(x.s.conversationId, m, { live: x.s, current: x.s === c, working: x.working, unread: x.s.__rail ? x.s.__rail.unread : 0, at: x.lastAt })); });
    var on = otherIsOn(), oth = [];
    if (els.other && els.other.checked !== on) els.other.checked = on; // History's tick-box is the same setting
    if (on && root.AgentSessions && root.AgentSessions.pickOther) {
      fetchOther(false);
      var ids = sec.live.map(function (x) { return x.conversationId; }).concat(sec.recent.map(function (r) { return r.conversationId; }));
      oth = root.AgentSessions.pickOther(other.items, ids, cfg.otherDevicesMax || 8);
    }
    // #197: chats you put in a group (📁) are listed under that group, recent and other-device ones alike
    var S = root.AgentSessions, oidOf = function (it) { return S && S.convOfPath ? S.convOfPath(it.path) : ""; };
    var rg = byGroup(sec.recent, function (r) { return groupOfId(r.conversationId); }, P() && P().groups ? P().groups() : []);
    var og = byGroup(oth, function (it) { return groupOfId(oidOf(it)); }, []);
    var groups = Object.create(null); // keyed by group names (see byGroup)
    rg.groups.concat(og.groups).forEach(function (g) { groups[g.name] = groups[g.name] || { recent: [], other: [] }; });
    rg.groups.forEach(function (g) { groups[g.name].recent = g.rows; });
    og.groups.forEach(function (g) { groups[g.name].other = g.rows; });
    var gnames = (P() && P().groups ? P().groups() : []).filter(function (n) { return groups[n]; });
    Object.keys(groups).forEach(function (n) { if (gnames.indexOf(n) < 0) gnames.push(n); });
    gnames.forEach(function (n) {
      var g = groups[n], closed = !!(P() && P().isCollapsed && P().isCollapsed(n)), count = g.recent.length + g.other.length;
      var h = el("button", "railsec railgroup", (closed ? "\u25b8 " : "\u25be ") + "\ud83d\udcc1 " + n + " (" + count + ")");
      h.type = "button";
      h.setAttribute("data-key", "g:" + n);
      h.setAttribute("aria-expanded", closed ? "false" : "true");
      h.title = (closed ? "Show" : "Hide") + " the chats in this group (follows your access code)";
      h.addEventListener("click", function () { if (P() && P().toggleGroup) P().toggleGroup(n); schedulePaint(); });
      els.list.appendChild(h);
      if (closed) return;
      g.recent.forEach(function (r) { els.list.appendChild(row(r.conversationId, m, { recent: r, at: (m[r.conversationId] && m[r.conversationId].at) || r.at })); });
      g.other.forEach(function (it) { els.list.appendChild(otherRow(it)); });
    });
    if (rg.plain.length) els.list.appendChild(el("div", "railsec", "Recent"));
    rg.plain.forEach(function (r) { els.list.appendChild(row(r.conversationId, m, { recent: r, at: (m[r.conversationId] && m[r.conversationId].at) || r.at })); });
    if (on && root.AgentSessions && root.AgentSessions.pickOther) {
      els.list.appendChild(el("div", "railsec", "Other devices"));
      og.plain.forEach(function (it) { els.list.appendChild(otherRow(it)); });
      if (!oth.length) els.list.appendChild(el("p", "muted railnote", other.loading || !other.at ? "Loading\u2026" : other.err ? "Could not load: " + other.err : "No other recent chats of yours."));
    }
    if (!sec.live.length && !sec.recent.length && !on) els.list.appendChild(el("p", "muted", "No conversations yet."));
  }
  function row(id, m, o) {
    var ag = agentOf(id);
    var b = el("div", "railrow" + (o.current ? " current" : "") + (o.live ? " live" : ""));
    b.setAttribute("role", "button");
    b.tabIndex = 0;
    b.setAttribute("data-key", "c:" + id);
    if (paintSig) paintSig.push(id + "|" + (o.live ? liveTag(o.live) : "") + "|" + (o.recent ? sigOf(o.recent) : ""));
    var badge = el("span", "railbadge", initials(ag));
    if (ag && ag.name) badge.title = ag.name;
    b.appendChild(badge);
    var mid = el("span", "railmid");
    mid.appendChild(el("span", "railtitle", titleOf(named(id), m[id] && m[id].title, o.current ? "Current chat" : "Chat " + id.slice(0, 6) + "…")));
    mid.appendChild(el("span", "railsub", (ag && ag.name ? ag.name + " · " : "") + ago(o.at) + (m[id] && m[id].ended ? " · ended" : "") + (o.live && groupOfId(id) ? " · \ud83d\udcc1 " + groupOfId(id) : "")));
    b.appendChild(mid);
    if (o.working) b.appendChild(el("span", "railwork", "…")).title = "Agent is working";
    if (o.unread) b.appendChild(el("span", "railunread", String(o.unread))).title = o.unread + " new repl" + (o.unread === 1 ? "y" : "ies");
    b.title = (o.live ? (o.current ? "Open now" : "Open in this tab - switch instantly") : "Continue (reconnects)") + " · " + id;
    var go = function () { if (o.live) open(o.live); else if (o.recent) continueRecent(o.recent); };
    renameButton(b, mid, id, (m[id] && m[id].title) || "");
    groupButton(b, mid, id);
    b.addEventListener("click", go);
    b.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    if (o.live && (!o.current || cfg.closeChat !== false)) {
      var x = el("button", "railx", "✕");
      x.type = "button";
      x.title = o.current ? "Close this chat (also the last one; it stays under Recent and in History)" : "Close this chat (it stays under Recent)";
      x.setAttribute("aria-label", "Close chat");
      x.addEventListener("click", function (e) {
        e.stopPropagation();
        var a = App();
        if (o.current) { if (a && a.close) a.close(); } else closeLive(o.live);
      });
      b.appendChild(x);
    }
    return b;
  }

  function otherRow(it) {
    var aid = otherAgentId(it), ag = null;
    agents().forEach(function (a) { if (a.id === aid) ag = a; });
    var b = el("div", "railrow other");
    b.setAttribute("role", "button");
    b.tabIndex = 0;
    b.setAttribute("data-key", "o:" + (it.path || ""));
    if (paintSig) paintSig.push("o|" + sigOf(it));
    var badge = el("span", "railbadge", initials(ag));
    if (ag && ag.name) badge.title = ag.name;
    b.appendChild(badge);
    var mid = el("span", "railmid");
    var oid = root.AgentSessions && root.AgentSessions.convOfPath ? root.AgentSessions.convOfPath(it.path) : "";
    mid.appendChild(el("span", "railtitle", titleOf(named(oid), "", "Chat from " + otherLabel(it))));
    mid.appendChild(el("span", "railsub", (ag && ag.name ? ag.name + " \u00b7 " : "") + (it.messages || 0) + " msg \u00b7 other device"));
    b.appendChild(mid);
    b.title = "Continue here (reconnects) \u00b7 " + it.path;
    var go = function () { if (b.getAttribute("aria-busy") !== "true") continueOther(it, b); };
    if (oid) renameButton(b, mid, oid, "");
    if (oid) groupButton(b, mid, oid);
    b.addEventListener("click", go);
    b.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    return b;
  }

  /** #196: ✎ next to a chat -> type a new name in place (Enter / click away = save, Esc = cancel, empty = no name). */
  function renameButton(b, mid, id, auto) {
    if (!id || !P() || cfg.renameChats === false) return;
    var r = el("button", "railren", "\u270e");
    r.type = "button";
    r.title = "Rename this chat (the name follows your access code to your other devices)";
    r.setAttribute("aria-label", "Rename chat");
    r.addEventListener("click", function (e) {
      e.stopPropagation();
      var t = mid.querySelector(".railtitle");
      var inp = el("input", "railname");
      inp.type = "text";
      inp.maxLength = P().TITLE_MAX || 80;
      inp.value = named(id) || auto;
      inp.placeholder = auto || "Chat name";
      inp.setAttribute("aria-label", "New name for this chat");
      editing = id;
      var done = false;
      function finish(save) {
        if (done) return;
        done = true;
        editing = null;
        if (save) {
          var v = P().cleanTitle(inp.value);
          if (v !== (named(id) || auto)) P().rename(id, v === auto ? "" : v); // the first message again = no name
        }
        schedulePaint();
      }
      inp.addEventListener("keydown", function (ev) {
        ev.stopPropagation();
        if (ev.key === "Enter") { ev.preventDefault(); finish(true); } else if (ev.key === "Escape") { ev.preventDefault(); finish(false); }
      });
      inp.addEventListener("click", function (ev) { ev.stopPropagation(); });
      inp.addEventListener("blur", function () { finish(true); });
      if (t) mid.replaceChild(inp, t); else mid.insertBefore(inp, mid.firstChild);
      inp.focus();
      if (inp.select) inp.select();
    });
    b.appendChild(r);
  }

  /** #197: 📁 next to a chat -> pick a group, "New group...", or "No group" (Esc / click away = no change). */
  function groupButton(b, mid, id) {
    if (!id || !P() || !P().setGroup || cfg.chatGroups === false) return;
    var r = el("button", "railren railgrp", "\ud83d\udcc1");
    r.type = "button";
    r.title = "Put this chat in a group (groups follow your access code to your other devices)";
    r.setAttribute("aria-label", "Group");
    r.addEventListener("click", function (e) {
      e.stopPropagation();
      var t = mid.querySelector(".railtitle") || mid.firstChild;
      var sel = el("select", "railname");
      sel.setAttribute("aria-label", "Group for this chat");
      var cur0 = groupOfId(id);
      // Bug hunt 2026-12-13: the Worker keeps at most GROUPS_MAX groups; past that "New group" can't work -> say so
      var full = P().groups().length >= (P().GROUPS_MAX || 50);
      [["", "No group"]].concat(P().groups().map(function (n) { return [n, "\ud83d\udcc1 " + n]; }))
        .concat([full ? ["\u0000full", "New group: limit of " + (P().GROUPS_MAX || 50) + " groups reached"] : ["\u0000new", "New group\u2026"]]).forEach(function (x) {
        var o = el("option", "", x[1]);
        o.value = x[0];
        if (x[0] === "\u0000full") o.disabled = true;
        sel.appendChild(o);
      });
      sel.value = cur0;
      editing = id;
      var done = false;
      function finish(v) {
        if (done) return;
        done = true;
        editing = null;
        if (v !== null && v !== cur0) P().setGroup(id, v);
        schedulePaint();
      }
      function askName() {
        var inp = el("input", "railname");
        inp.type = "text";
        inp.maxLength = P().GROUP_MAX || 40;
        inp.placeholder = "Group name";
        inp.setAttribute("aria-label", "New group name");
        inp.addEventListener("keydown", function (ev) {
          ev.stopPropagation();
          if (ev.key === "Enter") { ev.preventDefault(); finish(P().cleanGroup(inp.value) || null); } else if (ev.key === "Escape") { ev.preventDefault(); finish(null); }
        });
        inp.addEventListener("click", function (ev) { ev.stopPropagation(); });
        inp.addEventListener("blur", function () { finish(P().cleanGroup(inp.value) || null); });
        mid.replaceChild(inp, sel);
        inp.focus();
      }
      sel.addEventListener("click", function (ev) { ev.stopPropagation(); });
      sel.addEventListener("keydown", function (ev) { ev.stopPropagation(); if (ev.key === "Escape") { ev.preventDefault(); finish(null); } });
      sel.addEventListener("change", function () { if (sel.value === "\u0000new") askName(); else finish(sel.value); });
      sel.addEventListener("blur", function () { setTimeout(function () { if (!done && mid.contains(sel)) finish(null); }, 0); });
      if (t) mid.replaceChild(sel, t); else mid.insertBefore(sel, mid.firstChild);
      sel.focus();
    });
    b.appendChild(r);
  }

  /* ---------- #195 idle expiry hooks (web/idle.js) ---------- */
  api.live = function () { return liveList(); };
  api.markEnded = function (id) { setMeta(id, { ended: true }); schedulePaint(); };
  api.closeEnded = function (s) { closeLive(s); };
  /** app.js Close chat: another chat open in this tab -> show it and close `s` (true); none -> false (app.js shows
   *  the empty screen). */
  api.closeCurrent = function (s) {
    var n = nextAfterClose(parked.map(info));
    if (!n) return false;
    open(n.s);
    closeLive(s);
    return true;
  };

  api.state = function () {
    return { max: MAX_LIVE, current: (cur() || {}).conversationId || null, parked: parked.map(function (s) { return { conversationId: s.conversationId, working: !!s.pendingSince, unread: s.__rail ? s.__rail.unread : 0 }; }) };
  };
  api.paint = schedulePaint;

  function start() { build(); paint(); if (P() && P().onChange) P().onChange(schedulePaint); setInterval(paint, 15000); setInterval(function () { if (liveList().some(function (s) { return s.pendingSince; }) || parked.length) schedulePaint(); }, 2000); }
  // app.js doesn't tell us when a chat starts: pick up the current one quickly (liveList() calls watch())
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start); else start();
})(typeof window !== "undefined" ? window : globalThis);
