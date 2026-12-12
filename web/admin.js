/* agent-webchat TODO-6 #198: 🛠 Admin page (web/admin.html). Talks to the Worker's POST /admin
 * (worker/src/adminpage.js) and GET /health. Shows: time left, status, idle-expiry levels (#195), who may open the page.
 * TODO-6 #199: tabs #status / #people / #idle / #access. The People tab is web/people.js (POST /people) and works while
 * the admin window is off; the other tabs then show why they are empty instead of hiding the whole page.
 * The code comes from this browser's saved chat code (localStorage agentAccessCode) or is typed here once.
 * Console: AgentAdmin.state(). */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";
  var doc = root.document;
  var st = { code: "", data: null, until: null, health: null, adminErr: "" };
  var api = {};

  // ---------- pure helpers (worker/test/admin198.test.js) ----------
  /** "12:34 left" / "ended". */
  api.left = function (until, now) {
    var t = Date.parse(until || "");
    if (!t) return "";
    var s = Math.floor((t - (now || Date.now())) / 1000);
    if (s <= 0) return "ended";
    var m = Math.floor(s / 60), r = s % 60;
    return m + ":" + (r < 10 ? "0" : "") + r + " left";
  };
  /** Which value applies, and from where. row = {hours}; levels = {global, envDefault, agentHours?}; owner -> off. */
  api.applies = function (row, levels, isOwner) {
    var has = function (v) { return typeof v === "number"; };
    if (has(row.hours)) return { hours: row.hours, from: "own setting" };
    if (isOwner) return { hours: 0, from: "owner (never)" };
    if (has(levels.agentHours)) return { hours: levels.agentHours, from: "agent" };
    if (has(levels.global)) return { hours: levels.global, from: "everyone" };
    return { hours: levels.envDefault, from: "Worker default" };
  };
  api.hoursText = function (h) { return h === 0 ? "never" : h + " h"; };
  /** Typed hours -> number | null (empty) | undefined (invalid). */
  api.parseHours = function (text) {
    var t = String(text == null ? "" : text).trim();
    if (!t) return null;
    var n = Number(t);
    return Number.isFinite(n) && n >= 0 && n <= 8760 ? n : undefined;
  };
  var WHY = {
    admin_page_off: "The admin page is off. Turn it on with the GitHub workflow \"Admin page on/off\" (agent-webchat → Actions), then reload.",
    not_admin: "This access code may not open the admin page.", owner_only: "Only the owner code can change that.",
    bad_access_code: "That access code was not accepted.", config_off: "The Worker has no config repo (CONFIG_BRANCH).",
    config_not_writable: "The Worker can read but not write agent-webchat-config (same one-time fix as the People page: ops App repository access or a PEOPLE_WRITE_TOKEN secret).",
    bad_hours: "Hours: 0 to 8760, or empty.", bad_look: "That value is not allowed (name up to 60, initials up to 3, colour #rrggbb, description up to 200 characters)",
    unknown_agent: "Unknown agent", busy_try_again: "The file was changing at the same time - try again.",
    rate_limited: "Too many requests - wait a minute.", origin_not_allowed: "This page's address is not in the Worker's ALLOWED_ORIGINS."
  };
  api.why = function (j) { j = j || {}; return (WHY[j.error] || j.error || "Something went wrong") + (j.key ? ": " + j.key : "") + (j.agent ? ": " + j.agent : ""); };
  /** TODO-6 #200: colours spread around the wheel, readable on light and dark themes. */
  api.PALETTE = ["#7c3aed", "#c2410c", "#15803d", "#2563eb", "#db2777", "#0891b2", "#ca8a04", "#dc2626", "#4f46e5", "#059669", "#9333ea", "#ea580c", "#0d9488", "#be123c", "#65a30d", "#0369a1"];
  /** Avatar initials when none are set: "baAB01" -> "AB1" (naming scheme), "Code Coach" -> "CC", else the first 2 letters. */
  api.initialsFor = function (name, id) {
    var n = String(name || id || "").trim();
    var m = /^[a-z]{2}([A-Z]{2})0*(\d+)$/.exec(n); // baAB01 -> AB1, gaAB02 -> AB2
    if (m) return (m[1] + m[2]).slice(0, 3);
    var words = n.split(/[\s_-]+/).filter(Boolean);
    if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase();
    return n.slice(0, 2).toUpperCase();
  };
  /** Next palette colours not used yet (in order), for `count` agents. */
  api.pickColors = function (used, count) {
    var u = (used || []).map(function (c) { return String(c).toLowerCase(); }), out = [];
    api.PALETTE.forEach(function (c) { if (out.length < count && u.indexOf(c) < 0) out.push(c); });
    for (var i = 0; out.length < count; i++) out.push(api.PALETTE[i % api.PALETTE.length]); // more agents than colours
    return out;
  };
  /** Only the keys that differ from what the config file holds now ("" = remove). */
  api.lookChanges = function (own, form) {
    var ch = {};
    ["name", "initials", "color", "description"].forEach(function (k) {
      var a = String((own && own[k]) || ""), b = String((form && form[k]) || "").trim();
      if (k === "color") { a = a.toLowerCase(); b = b.toLowerCase(); }
      if (a !== b) ch[k] = b;
    });
    return ch;
  };
  var TABS = ["status", "people", "agents", "idle", "access"];
  /** "#idle" -> "idle"; anything unknown -> "status". */
  api.tab = function (hash) { var t = String(hash || "").replace(/^#/, "").toLowerCase(); return TABS.indexOf(t) >= 0 ? t : "status"; };
  /** /health quota -> "logs 7998 of 8000 left · artifacts 8000 of 8000 left" (was raw JSON). */
  api.quotaText = function (q) {
    if (!q || typeof q !== "object") return "-";
    var out = [];
    Object.keys(q).forEach(function (k) {
      var v = q[k] || {};
      out.push(k + " " + (typeof v.remaining === "number" ? v.remaining + (typeof v.limit === "number" ? " of " + v.limit : "") + " left" : (v.error || "?")));
    });
    return out.join(" · ") || "-";
  };
  /** Idle-table filter: every word must be in the label (case-insensitive). */
  api.matches = function (label, find) {
    var l = String(label || "").toLowerCase();
    return String(find || "").toLowerCase().split(/\s+/).filter(Boolean).every(function (w) { return l.indexOf(w) >= 0; });
  };
  root.AgentAdmin = api;
  /** The code this page signed in with (web/people.js uses it too, so one sign-in opens every tab). */
  api.code = function () { return st.code; };
  if (!doc || !doc.getElementById || !doc.getElementById("idlerows")) return;

  var $ = function (id) { return doc.getElementById(id); };
  function say(text, kind) { var m = $("amsg"); m.textContent = text; m.className = kind || ""; m.hidden = !text; }
  function code() {
    if (st.code) return st.code;
    try { return root.localStorage.getItem("agentAccessCode") || ""; } catch (e) { return ""; }
  }
  function call(body) {
    if (!base) return Promise.resolve({ error: "Not configured: set tokenEndpoint in web/config.js." });
    return root.fetch(base + "/admin", { method: "POST", headers: { "X-Access-Code": code(), "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { error: "HTTP " + r.status }; }); }, function () { return { error: "network error" }; });
  }
  function el(tag, text, cls) { var e = doc.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }
  function kv(k, v) { var d = el("div", null, "kv"); d.appendChild(el("span", k)); d.appendChild(el("span", v)); return d; }

  function paintStatus() {
    var box = $("status"), h = st.health || {}, d = st.data || {};
    box.innerHTML = "";
    box.appendChild(kv("You", d.you ? d.you.name + " (" + d.you.role + ")" : "-"));
    box.appendChild(kv("Page turns off", st.until ? new Date(st.until).toLocaleString() : "-"));
    box.appendChild(kv("Worker", (h.ok === false ? "problem" : "up") + (h.version ? " · " + h.version : "")));
    box.appendChild(kv("Agents", String(h.agents == null ? "-" : h.agents)));
    box.appendChild(kv("Config repo", h.config || "-"));
    box.appendChild(kv("Error log", h.errorLog || "-"));
    if (h.apps) box.appendChild(kv("GitHub Apps", "logs " + h.apps.logs + " · ops " + h.apps.ops));
    if (h.quota) box.appendChild(kv("GitHub requests left", api.quotaText(h.quota)));
    if (h.repos && h.repos.logsSize) box.appendChild(kv("Logs repo", (h.repos.logsSize.mb == null ? "?" : h.repos.logsSize.mb + " MB") + " · " + (h.repos.logsSize.level || "")));
    if (st.adminErr) box.appendChild(kv("Admin window", "off"));
  }
  function showTab() {
    var t = api.tab(root.location.hash);
    [].forEach.call(doc.querySelectorAll("[data-panel]"), function (p) { p.hidden = p.getAttribute("data-panel") !== t; });
    [].forEach.call(doc.querySelectorAll("nav.tabs a"), function (a) {
      if (a.getAttribute("data-tab") === t) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    var off = $("adminoff");
    off.textContent = st.adminErr ? api.why({ error: st.adminErr }) + (t === "status" ? "" : " The People tab still works.") : "";
    off.hidden = !st.adminErr || t === "people";
  }
  function group(tb, text) { var tr = el("tr", null, "group"), td = el("td", text); td.colSpan = 4; tr.appendChild(td); tb.appendChild(tr); return tr; }
  function filterIdle() {
    var find = $("idlefind").value, head = null, shown = 0;
    [].forEach.call($("idlerows").children, function (tr) {
      if (tr.className === "group") {
        if (head) head.hidden = !shown;
        head = tr; shown = 0;
        return;
      }
      tr.hidden = !api.matches(tr.getAttribute("data-label"), find);
      if (!tr.hidden) shown++;
    });
    if (head) head.hidden = !shown;
  }
  function idleRow(tb, label, scope, id, hours, levels, isOwner) {
    var tr = el("tr");
    tr.setAttribute("data-label", label);
    tr.appendChild(el("td", label));
    var td = el("td"), inp = el("input");
    inp.type = "number"; inp.min = "0"; inp.max = "8760"; inp.step = "any";
    inp.value = typeof hours === "number" ? String(hours) : "";
    inp.placeholder = "next level";
    inp.setAttribute("aria-label", "Hours for " + label);
    td.appendChild(inp);
    tr.appendChild(td);
    var a = scope === "global" ? { hours: typeof hours === "number" ? hours : levels.envDefault, from: typeof hours === "number" ? "own setting" : "Worker default" } : api.applies({ hours: hours }, levels, isOwner);
    tr.appendChild(el("td", api.hoursText(a.hours) + " (" + a.from + ")"));
    var acts = el("td", null, "acts"), b = el("button", "Save");
    b.type = "button";
    b.addEventListener("click", function () {
      var h = api.parseHours(inp.value);
      if (h === undefined) { say(WHY.bad_hours, "bad"); return; }
      b.disabled = true;
      call({ op: "setIdle", scope: scope, id: id, hours: h }).then(function (j) {
        b.disabled = false;
        if (j.error) { say(api.why(j), "bad"); return; }
        say("Saved (" + label + ").", "good");
        load();
      });
    });
    acts.appendChild(b);
    tr.appendChild(acts);
    tb.appendChild(tr);
  }
  function paint() {
    var d = st.data;
    if (!d) return;
    paintStatus();
    var tb = $("idlerows"), levels = { global: d.idle.global, envDefault: d.idle.envDefault };
    tb.innerHTML = "";
    group(tb, "Everyone");
    idleRow(tb, "Everyone (global)", "global", "", d.idle.global, levels, false);
    group(tb, "Agents (" + d.idle.agents.length + ")");
    d.idle.agents.forEach(function (a) { idleRow(tb, "Agent: " + a.name, "agent", a.id, a.hours, levels, false); });
    group(tb, "People (" + d.idle.people.length + ")");
    d.idle.people.forEach(function (p) { idleRow(tb, "Person: " + p.name + (p.owner ? " (owner)" : ""), "person", p.slug, p.hours, levels, p.owner); });
    filterIdle();
    paintLooks();
    $("whotext").textContent = d.who === "admins"
      ? "ADMIN_PAGE_WHO = admins: the owner and the people ticked below. Normal codes never open it."
      : d.who === "owner" ? "ADMIN_PAGE_WHO = owner: only the owner code opens this page. Ticks below count once it is set to admins (wrangler.toml)." : "ADMIN_PAGE_WHO = off.";
    var ar = $("adminrows");
    ar.innerHTML = "";
    d.idle.people.filter(function (p) { return !p.secret; }).forEach(function (p) {
      var tr = el("tr");
      tr.appendChild(el("td", p.name));
      var td = el("td"), cb = el("input");
      cb.type = "checkbox";
      cb.checked = !!p.adminPage;
      cb.disabled = !d.you || d.you.role !== "owner";
      cb.setAttribute("aria-label", "Admin page for " + p.name);
      cb.addEventListener("change", function () {
        cb.disabled = true;
        call({ op: "setAdminPage", slug: p.slug, on: cb.checked }).then(function (j) {
          if (j.error) { say(api.why(j), "bad"); cb.checked = !cb.checked; } else say("Saved.", "good");
          load();
        });
      });
      td.appendChild(cb);
      tr.appendChild(td);
      ar.appendChild(tr);
    });
    if (!ar.children.length) ar.appendChild(el("tr")).appendChild(el("td", "No people in config/people.json yet (add them on the 👥 People tab)."));
  }
  // ---------- TODO-6 #200: agent looks ----------
  function lookRow(tb, a) {
    var own = a.look || {}, tr = el("tr"), first = el("td");
    var sw = el("span", null, "sw");
    sw.style.background = a.color || "transparent";
    first.appendChild(sw);
    first.appendChild(el("span", a.id));
    tr.appendChild(first);
    function text(k, ph, cls, max) {
      var td = el("td"), i = el("input");
      i.type = "text"; i.maxLength = max; i.value = own[k] || ""; i.placeholder = ph || ""; if (cls) i.className = cls;
      i.setAttribute("aria-label", k + " for " + a.id);
      td.appendChild(i); tr.appendChild(td);
      return i;
    }
    var name = text("name", a.name, "", 60), ini = text("initials", a.initials || api.initialsFor(a.name, a.id), "ini", 3);
    var ctd = el("td"), on = el("input"), col = el("input");
    on.type = "checkbox"; on.checked = !!own.color; on.setAttribute("aria-label", "Use a colour for " + a.id);
    col.type = "color"; col.value = own.color || a.color || "#7c3aed"; col.disabled = !on.checked;
    col.setAttribute("aria-label", "Colour for " + a.id);
    on.addEventListener("change", function () { col.disabled = !on.checked; mark(); });
    col.addEventListener("input", function () { sw.style.background = col.value; mark(); });
    ctd.appendChild(on); ctd.appendChild(col); tr.appendChild(ctd);
    var desc = text("description", a.description, "", 200);
    var acts = el("td", null, "acts"), b = el("button", "Save");
    b.type = "button";
    function form() { return { name: name.value, initials: ini.value, color: on.checked ? col.value : "", description: desc.value }; }
    function mark() { tr.className = Object.keys(api.lookChanges(own, form())).length ? "changed" : ""; }
    [name, ini, desc].forEach(function (i) { i.addEventListener("input", mark); });
    b.addEventListener("click", function () {
      var ch = api.lookChanges(own, form());
      if (!Object.keys(ch).length) { say("Nothing changed for " + a.id + ".", ""); return; }
      b.disabled = true;
      call({ op: "setAgent", id: a.id, look: ch }).then(function (j) {
        b.disabled = false;
        if (j.error) { say(api.why(j), "bad"); return; }
        say("Saved " + a.id + " (" + Object.keys(ch).join(", ") + "). Reload the chat in about a minute to see it.", "good");
        load();
      });
    });
    acts.appendChild(b); tr.appendChild(acts);
    tr._fill = function (c) { // used by "Suggest": fills empty fields only, the owner still presses Save
      if (!on.checked) { on.checked = true; col.disabled = false; col.value = c; sw.style.background = c; }
      if (!ini.value && !a.initials) ini.value = api.initialsFor(a.name, a.id);
      mark();
    };
    tr._needs = !own.color && !a.color;
    tb.appendChild(tr);
  }
  function paintLooks() {
    var tb = $("lookrows"), d = st.data;
    tb.innerHTML = "";
    (d.idle.agents || []).forEach(function (a) { lookRow(tb, a); });
  }
  function fillLooks() {
    var rows = [].filter.call($("lookrows").children, function (tr) { return tr._needs && tr.className !== "changed"; });
    if (!rows.length) { say("Every agent already has a colour.", ""); return; }
    var used = ((st.data && st.data.idle.agents) || []).map(function (a) { return a.color; }).filter(Boolean);
    var cols = api.pickColors(used, rows.length);
    rows.forEach(function (tr, i) { tr._fill(cols[i]); });
    say("Suggested for " + rows.length + " agent(s) - check them and press Save on each row you want to keep.", "good");
  }
  function clearAdmin() { $("lookrows").innerHTML = ""; $("idlerows").innerHTML = ""; $("adminrows").innerHTML = ""; $("whotext").textContent = ""; }
  function load() {
    if (!code()) { $("asignin").hidden = false; return Promise.resolve(); }
    var h = base ? root.fetch(base + "/health?quota=1&repos=1").then(function (r) { return r.json(); }).catch(function () { return { ok: false }; }) : Promise.resolve({});
    return Promise.all([call({ op: "get" }), h]).then(function (x) {
      var j = x[0];
      st.health = x[1];
      if (j.error === "bad_access_code") {
        $("body").hidden = true;
        say(api.why(j), "bad");
        $("asignin").hidden = false;
        return;
      }
      $("asignin").hidden = true;
      $("body").hidden = false;
      if (j.error) {
        // Admin window off / not an admin: Status (health) and People still work; the other tabs say why they are empty.
        st.data = null; st.until = null; st.adminErr = j.error;
        clearAdmin();
        paintStatus();
        showTab();
        return;
      }
      say("");
      st.adminErr = "";
      st.data = j;
      st.until = j.until;
      paint();
      showTab();
    });
  }
  api.state = function () { return { until: st.until, data: st.data, health: st.health, tab: api.tab(root.location.hash), adminErr: st.adminErr }; };
  $("asigninform").addEventListener("submit", function (e) {
    e.preventDefault(); st.code = $("acode").value.trim(); say(""); load();
    if (root.AgentPeople && root.AgentPeople.reload) root.AgentPeople.reload();
  });
  $("areload").addEventListener("click", function () { say(""); load(); });
  $("idlefind").addEventListener("input", filterIdle);
  $("lookfill").addEventListener("click", fillLooks);
  root.addEventListener("hashchange", showTab);
  showTab();
  setInterval(function () {
    var t = api.left(st.until);
    $("left").textContent = t;
    if (t === "ended" && !st.adminErr) { st.adminErr = "admin_page_off"; st.until = null; clearAdmin(); paintStatus(); showTab(); }
  }, 1000);
  load();
})(typeof window !== "undefined" ? window : globalThis);
