/* agent-webchat: multiple agents (TODO #11 / #20). Loaded after config.js + webchat.js, before app.js; app.js is unchanged.
 * - Asks the Worker which agents this access code may use (POST /agents). Old Worker / one agent -> nothing changes.
 * - Adds an agent picker to the header (only when there are 2+ agents). Picking one starts a New chat with it.
 * - Every /token /resume /log /export request gets an X-Agent header: new chats use the picked agent, existing
 *   conversations use the agent they were started with (remembered per conversation id in localStorage), so
 *   resume / history / logging always reach the right agent.
 * - Title, document title and bot avatar initials follow the agent of the open conversation.
 * - TODO #20: "⚙ Manage agents" at the end of the picker: each person can hide agents, reorder the list and pick their
 *   own default. Saved in THIS browser only (localStorage "agentPrefs"). NOT access control: the list is always what
 *   the Worker / people.json allows; a hidden agent can be ticked back any time. Off: manageAgents: false in config.js.
 * Off switch: multiAgent: false in config.js. Console: AgentAgents.state(). */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var K = { sel: "agentSelected", map: "agentConvAgent", prefs: "agentPrefs" };
  var MAP_MAX = 300;
  // TODO #20: uploads also name the agent, so they go to webchat-uploads/<agent number>/ like the logs
  var DL_PATHS = { "/token": 1, "/resume": 1, "/log": 1, "/export": 1, "/artifact": 1, "/artifact/put": 1 };

  /** Pure: Worker path ("/token") of a request URL, or "" if it isn't a Worker call. */
  function pathOf(url, base) {
    if (!base || typeof url !== "string" || url.indexOf(base) !== 0) return "";
    var rest = url.slice(base.length).split("?")[0];
    return rest.charAt(0) === "/" ? rest : "";
  }
  /** Pure: which agent a request should go to. New chat -> the picked agent. An existing conversation -> the agent
   * it was started with; one with no record (older than this feature, or another browser) -> the first agent
   * (the original GitHub agent, which every older conversation used). */
  function agentFor(path, conversationId, map, selected, ids) {
    if (!ids || !ids.length) return "";
    var known = function (id) { return !!id && ids.indexOf(id) >= 0; };
    if (path === "/token") return known(selected) ? selected : ids[0];
    if (conversationId && known(map[conversationId])) return map[conversationId];
    return ids[0];
  }
  /** Pure: conversation id from a JSON request body (string), or "". */
  function convOf(body) {
    if (typeof body !== "string" || body.indexOf("conversationId") < 0) return "";
    try { var j = JSON.parse(body); return typeof j.conversationId === "string" ? j.conversationId : ""; } catch (e) { return ""; }
  }
  /** Pure: conversation id from a URL query (?conversationId=...), or "". /artifact/put carries it there; its body is
   * the file itself and is never parsed. */
  function convOfUrl(url) {
    var m = /[?&]conversationId=([^&#]*)/.exec(String(url || ""));
    if (!m) return "";
    try { return decodeURIComponent(m[1]); } catch (e) { return ""; }
  }
  function remember(map, conversationId, agentId) {
    if (!conversationId || !agentId) return map;
    delete map[conversationId];
    map[conversationId] = agentId;
    var keys = Object.keys(map);
    for (var i = 0; i < keys.length - MAP_MAX; i++) delete map[keys[i]];
    return map;
  }

  /** TODO #20 (pure): the picker list after the person's own arrangement. prefs = {order: [ids], hidden: [ids], def: id}.
   * Ids in order come first in that order, the rest keep the Worker's order; unknown ids are ignored; hidden agents are
   * left out except the open one (current); hiding everything shows everything. Never adds an agent. */
  function arrange(agents, prefs, current) {
    agents = Array.isArray(agents) ? agents : [];
    prefs = prefs || {};
    var order = Array.isArray(prefs.order) ? prefs.order : [], hidden = Array.isArray(prefs.hidden) ? prefs.hidden : [];
    var rank = function (a) { var i = order.indexOf(a.id); return i < 0 ? order.length + agents.indexOf(a) : i; };
    var sorted = agents.slice().sort(function (x, y) { return rank(x) - rank(y); });
    var shown = sorted.filter(function (a) { return hidden.indexOf(a.id) < 0 || a.id === current; });
    return shown.length ? shown : sorted;
  }
  /** TODO #20 (pure): the person's own default agent if it is still allowed, else "". */
  function defaultOf(prefs, ids) {
    var d = prefs && prefs.def;
    return typeof d === "string" && d && Array.isArray(ids) && ids.indexOf(d) >= 0 ? d : "";
  }
  /** TODO #20 (pure): a copy of list with item i moved by d (-1 up, +1 down); out of range = unchanged copy. */
  function move(list, i, d) {
    var c = list.slice(), j = i + d;
    if (i < 0 || i >= c.length || j < 0 || j >= c.length) return c;
    var t = c[i]; c[i] = c[j]; c[j] = t;
    return c;
  }

  /* ---- 2026-12-13: per-agent bubble colours (admin page 🎨; pure, tested in worker/test/admincolors.test.js) ---- */
  var HEX = /^#[0-9a-fA-F]{6}$/;
  /** The colours of one agent that the page uses, or null: {accent?, user?, bubble?, text?}. agentColors: false = none. */
  function palette(a) {
    if (!a || cfg.agentColors === false) return null;
    var p = {};
    if (HEX.test(a.color || "")) p.accent = a.color.toLowerCase();
    if (HEX.test(a.userColor || "")) p.user = a.userColor.toLowerCase();
    if (HEX.test(a.bubbleColor || "")) p.bubble = a.bubbleColor.toLowerCase();
    if (HEX.test(a.textColor || "")) p.text = a.textColor.toLowerCase();
    return p.user || p.bubble || p.text ? p : null; // the accent alone keeps its old, small use (#56c)
  }
  /** Readable text on a background: near-black on light colours, white on dark ones (WCAG relative luminance). */
  function readableOn(bg) {
    if (!HEX.test(bg || "")) return "#ffffff";
    var c = [1, 3, 5].map(function (i) {
      var v = parseInt(bg.substr(i, 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    var L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return L > 0.4 ? "#111827" : "#ffffff";
  }
  /** Put a palette into Web Chat styleOptions o (after the skin, so the agent's own colours win). */
  function paletteStyle(p, o) {
    if (!p || !o) return o;
    if (p.user) {
      o.bubbleFromUserBackground = p.user; o.bubbleFromUserBorderColor = p.user;
      o.bubbleFromUserTextColor = readableOn(p.user);
    }
    if (p.bubble) {
      o.bubbleBackground = p.bubble; o.bubbleBorderColor = p.bubble;
      o.bubbleTextColor = p.text || readableOn(p.bubble);
    } else if (p.text) o.bubbleTextColor = p.text;
    if (p.accent) { o.botAvatarBackgroundColor = p.accent; o.suggestedActionBorderColor = p.accent; o.suggestedActionTextColor = p.accent; }
    return o;
  }
  var api = { pathOf: pathOf, agentFor: agentFor, convOf: convOf, convOfUrl: convOfUrl, remember: remember, arrange: arrange, defaultOf: defaultOf, move: move,
    palette: palette, readableOn: readableOn, paletteStyle: paletteStyle };
  root.AgentAgents = api;
  var doc = root.document;
  if (!doc || !root.fetch || cfg.multiAgent === false) return;

  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";
  if (!base) return;
  var origFetch = root.fetch;
  var st = { code: "", agents: [], ids: null, loading: null, current: null, enabled: false };
  var defaults = { title: cfg.title || "Agent", initials: cfg.botAvatarInitials || "" };

  function ls(k, v) {
    try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {}
    return null;
  }
  function getMap() { try { return JSON.parse(ls(K.map) || "{}") || {}; } catch (e) { return {}; } }
  function saveMap(m) { ls(K.map, JSON.stringify(m)); }
  function byId(id) { for (var i = 0; i < st.agents.length; i++) if (st.agents[i].id === id) return st.agents[i]; return null; }

  /** POST /agents once per access code. A failure (old Worker, 404) leaves everything as before. */
  function load(code) {
    if (!code) return Promise.resolve(null);
    // agent review (gaAA01): a failed load was cached for the page's lifetime; now it is tried again after 30 s
    if (st.loading && st.code === code && !(st.failedAt && Date.now() - st.failedAt > 30000)) return st.loading;
    st.code = code;
    st.failedAt = 0;
    st.loading = origFetch.call(root, base + "/agents", { method: "POST", headers: { "X-Access-Code": code } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !Array.isArray(j.agents) || !j.agents.length) { st.enabled = false; st.failedAt = Date.now(); return null; }
        st.agents = j.agents;
        st.nums = j.nums || {}; // TODO #20: folder number per agent (History filter)
        st.ids = j.agents.map(function (a) { return a.id; });
        st.enabled = true;
        var sel = ls(K.sel), mine = cfg.manageAgents !== false ? defaultOf(getPrefs(), st.ids) : "";
        if (mine) ls(K.sel, mine); // TODO #20: the person's own default wins on every page load
        else if (!sel || st.ids.indexOf(sel) < 0) ls(K.sel, j["default"] || st.ids[0]);
        paintPicker();
        return j;
      })
      .catch(function () { st.enabled = false; st.failedAt = Date.now(); return null; });
    return st.loading;
  }

  function show(agent) {
    if (!agent) return;
    st.current = agent.id;
    var a = byId(agent.id) || agent;
    var title = a.name || defaults.title;
    var h = doc.getElementById("title");
    if (h) h.textContent = title;
    doc.title = title;
    cfg.title = title;
    cfg.botAvatarInitials = a.initials || defaults.initials;
    // TODO #56c: the open chat's agent colour (config repo) as an accent: title underline, picker border, reply stripe
    var de = doc.documentElement, col = cfg.agentColors !== false && /^#[0-9a-fA-F]{6}$/.test(a.color || "") ? a.color : "";
    if (col) { de.style.setProperty("--aw-agent", col); de.classList.add("aw-agentcolor"); }
    else { de.style.removeProperty("--aw-agent"); de.classList.remove("aw-agentcolor"); }
    // 2026-12-13 (owner: individual colours per agent, set on the admin page 🎨): bubble colours for this agent's chats.
    // app.js styleOptions applies cfg.agentPalette; a change re-renders the open chat in place (same connection).
    var pal = palette(a), was = JSON.stringify(cfg.agentPalette || null);
    cfg.agentPalette = pal;
    if (was !== JSON.stringify(pal) && root.__agentWebchat && typeof root.__agentWebchat.applyTheme === "function")
      setTimeout(function () { try { root.__agentWebchat.applyTheme(); } catch (e) { /* the next render picks it up */ } }, 0);
    paintPicker();
  }

  function paintPicker() {
    var sel = doc.getElementById("agentpick");
    if (st.agents.length < 2) { if (sel) sel.hidden = true; return; }
    if (!sel) {
      var who = doc.getElementById("who");
      if (!who || !who.parentNode) return;
      sel = doc.createElement("select");
      sel.id = "agentpick";
      sel.title = "Agent - picking one starts a new chat with it (your other chats stay in History)";
      sel.setAttribute("aria-label", "Agent");
      sel.addEventListener("change", function () {
        if (sel.value === "__manage") { sel.value = st.current || ls(K.sel) || st.ids[0]; openManage(); return; } // TODO #20
        ls(K.sel, sel.value);
        var nc = doc.getElementById("newchat");
        if (nc && !nc.hidden && !nc.disabled) nc.click();
      });
      who.parentNode.insertBefore(sel, who);
    }
    // TODO #20: the person's own order / hidden list (this browser); the open chat's agent always stays visible
    var manage = cfg.manageAgents !== false;
    var list = manage ? arrange(st.agents, getPrefs(), st.current) : st.agents;
    if (!list.some(function (a) { return a.id === ls(K.sel); })) ls(K.sel, st.current || list[0].id);
    var want = list.map(function (a) { return a.id + "\u0000" + a.name; }).join("|") + (manage ? "|\u0000manage" : "");
    if (sel.getAttribute("data-list") !== want) {
      sel.innerHTML = "";
      list.forEach(function (a) {
        var o = doc.createElement("option");
        o.value = a.id;
        o.textContent = a.name;
        if (a.description) o.title = a.description;
        sel.appendChild(o);
      });
      if (manage) {
        var mo = doc.createElement("option");
        mo.value = "__manage";
        mo.textContent = "\u2699 Manage agents\u2026";
        mo.title = "Hide, reorder or pick your default agent (this browser only)";
        sel.appendChild(mo);
      }
      sel.setAttribute("data-list", want);
    }
    sel.value = st.current || ls(K.sel) || list[0].id;
    sel.hidden = false;
  }

  function headerOf(init, name) {
    var h = init && init.headers;
    if (!h) return "";
    if (typeof h.get === "function") return h.get(name) || "";
    for (var k in h) if (k.toLowerCase() === name.toLowerCase()) return h[k];
    return "";
  }

  root.fetch = function (input, init) {
    var self = this;
    var args = arguments;
    var url = typeof input === "string" ? input : (input && input.url) || "";
    var path = pathOf(url, base);
    if (!DL_PATHS[path] || (init && init.method && init.method !== "POST")) return origFetch.apply(self, args);
    var code = headerOf(init, "X-Access-Code");
    return load(code).then(function () {
      if (!st.enabled) return origFetch.apply(self, args);
      var conv = path === "/artifact/put" ? convOfUrl(url) : convOf(init && init.body);
      var id = agentFor(path, conv, getMap(), ls(K.sel), st.ids);
      if (!id) return origFetch.apply(self, args);
      var headers = new Headers((init && init.headers) || {});
      headers.set("X-Agent", id);
      var init2 = {};
      for (var k in init) init2[k] = init[k];
      init2.headers = headers;
      return origFetch.call(self, input, init2).then(function (r) {
        if ((path !== "/token" && path !== "/resume") || !r.ok) return r;
        return r.clone().json().then(function (j) {
          var a = (j && j.agent) || byId(id);
          var cid = (j && j.conversationId) || conv;
          if (a && cid) saveMap(remember(getMap(), cid, a.id));
          show(a);
          return r;
        }, function () { return r; });
      });
    });
  };

  // ---- TODO #20: "⚙ Manage agents" panel - hide / reorder / my default, saved in THIS browser only ----
  function getPrefs() {
    try { var p = JSON.parse(ls(K.prefs) || "{}"); return p && typeof p === "object" && !Array.isArray(p) ? p : {}; } catch (e) { return {}; }
  }
  var mg = null;
  function closeManage() { if (mg) { mg.remove(); mg = null; } }
  function el(tag, text, attrs) {
    var e = doc.createElement(tag);
    if (text) e.textContent = text;
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    return e;
  }
  function openManage() {
    closeManage();
    if (!doc.getElementById("agentmanage-css")) {
      var s = doc.createElement("style");
      s.id = "agentmanage-css";
      s.textContent = "#agentmanage{position:fixed;top:56px;right:12px;z-index:1000;width:min(400px,94vw);max-height:80vh;overflow:auto;padding:12px;border-radius:10px;" +
        "background:Canvas;color:CanvasText;border:1px solid rgba(128,128,128,.45);box-shadow:0 6px 24px rgba(0,0,0,.25);font:14px system-ui,sans-serif}" +
        "#agentmanage table{width:100%;border-collapse:collapse;margin:8px 0}#agentmanage th{font-weight:600;text-align:left;padding:2px 6px;font-size:12px;opacity:.8}" +
        "#agentmanage td{padding:4px 6px;border-top:1px solid rgba(128,128,128,.25)}#agentmanage td.n{width:100%}#agentmanage td button{min-width:28px}" +
        "#agentmanage small{opacity:.75}#agentmanage .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px}";
      doc.head.appendChild(s);
    }
    var p = getPrefs();
    var w = {
      order: arrange(st.agents, { order: p.order }, null).map(function (a) { return a.id; }),
      hidden: (Array.isArray(p.hidden) ? p.hidden : []).filter(function (id) { return st.ids.indexOf(id) >= 0; }),
      def: defaultOf(p, st.ids),
    };
    mg = el("div", "", { id: "agentmanage", role: "dialog", "aria-label": "Manage agents" });
    mg.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.preventDefault(); closeManage(); } }); // (Esc must not also Stop)
    function draw() {
      mg.innerHTML = "";
      mg.appendChild(el("strong", "\u2699 Manage agents"));
      mg.appendChild(el("div")).appendChild(el("small", "Only this browser. Hiding an agent does not remove your access - tick it again to bring it back. Who may use which agent is set by the owner."));
      var t = el("table"), head = el("tr");
      ["Show", "Agent", "Default", "", ""].forEach(function (h) { head.appendChild(el("th", h)); });
      t.appendChild(head);
      w.order.forEach(function (id, i) {
        var a = byId(id) || { id: id, name: id };
        var tr = el("tr");
        var show = el("input", "", { type: "checkbox", "aria-label": "Show " + a.name + " in the picker" });
        show.checked = w.hidden.indexOf(id) < 0;
        show.addEventListener("change", function () {
          w.hidden = w.hidden.filter(function (x) { return x !== id; });
          if (!show.checked) w.hidden.push(id);
          draw();
        });
        var def = el("input", "", { type: "radio", name: "agentmanage-def", "aria-label": "Make " + a.name + " my default" });
        def.checked = w.def === id;
        def.addEventListener("change", function () { w.def = id; w.hidden = w.hidden.filter(function (x) { return x !== id; }); draw(); });
        var up = el("button", "\u2191", { type: "button", "aria-label": "Move " + a.name + " up" });
        var dn = el("button", "\u2193", { type: "button", "aria-label": "Move " + a.name + " down" });
        up.disabled = i === 0;
        dn.disabled = i === w.order.length - 1;
        up.addEventListener("click", function () { w.order = move(w.order, i, -1); draw(); });
        dn.addEventListener("click", function () { w.order = move(w.order, i, 1); draw(); });
        var name = el("td", a.name, { class: "n" });
        if (a.description) name.title = a.description;
        if (cfg.agentColors !== false && /^#[0-9a-fA-F]{6}$/.test(a.color || "")) name.style.boxShadow = "inset 3px 0 0 " + a.color;
        tr.appendChild(el("td")).appendChild(show);
        tr.appendChild(name);
        tr.appendChild(el("td")).appendChild(def);
        tr.appendChild(el("td")).appendChild(up);
        tr.appendChild(el("td")).appendChild(dn);
        t.appendChild(tr);
      });
      mg.appendChild(t);
      var note = w.hidden.length && w.hidden.length >= w.order.length ? "Everything hidden = everything is shown."
        : w.def ? "" : "No default picked: the one the owner set for you is used.";
      if (note) mg.appendChild(el("div")).appendChild(el("small", note));
      var row = el("div", "", { class: "row" });
      var save = el("button", "Save", { type: "button" });
      var reset = el("button", "Reset", { type: "button", title: "Back to the owner's order, nothing hidden, the owner's default" });
      var close = el("button", "Close", { type: "button" });
      save.addEventListener("click", function () {
        var out = {};
        if (w.order.join("|") !== st.ids.join("|")) out.order = w.order;
        if (w.hidden.length) out.hidden = w.hidden;
        if (w.def) { out.def = w.def; ls(K.sel, w.def); }
        if (Object.keys(out).length) ls(K.prefs, JSON.stringify(out)); else ls(K.prefs, null);
        closeManage();
        paintPicker();
      });
      reset.addEventListener("click", function () { ls(K.prefs, null); closeManage(); paintPicker(); });
      close.addEventListener("click", closeManage);
      row.appendChild(save);
      row.appendChild(reset);
      row.appendChild(close);
      mg.appendChild(row);
    }
    draw();
    doc.body.appendChild(mg);
    var first = mg.querySelector("input");
    if (first) first.focus();
  }
  api.manage = function () { if (st.enabled && st.agents.length > 1) openManage(); };

  api.state = function () { return { enabled: st.enabled, agents: st.agents, current: st.current, selected: ls(K.sel), nums: st.nums || {}, prefs: getPrefs() }; };
  /** agent review W17 (2026-12-13): the open chat changed (app.js "agentwebchat:chat") - show ITS agent's title and
   * colours (the /token / /resume answer only came for the chat started last). Unknown chat = unchanged. */
  api.showConv = function (conv) {
    var id = conv ? getMap()[conv] : "", a = id ? byId(id) : null;
    if (a && a.id !== st.current) show(a);
    return st.current;
  };
  if (root.addEventListener) root.addEventListener("agentwebchat:chat", function (e) { try { api.showConv(e && e.detail && e.detail.conversationId); } catch (x) {} });
  // Warm up with the remembered code so the picker shows before the first request.
  var saved = ls("agentAccessCode");
  if (saved) load(saved);
})(typeof window !== "undefined" ? window : globalThis);
