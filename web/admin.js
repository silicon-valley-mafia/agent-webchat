/* agent-webchat TODO-6 #198: 🛠 Admin page (web/admin.html). Talks to the Worker's POST /admin
 * (worker/src/adminpage.js) and GET /health. Shows: time left, status, idle-expiry levels (#195), who may open the page.
 * The code comes from this browser's saved chat code (localStorage agentAccessCode) or is typed here once.
 * Console: AgentAdmin.state(). */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";
  var doc = root.document;
  var st = { code: "", data: null, until: null, health: null };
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
    bad_hours: "Hours: 0 to 8760, or empty.", busy_try_again: "The file was changing at the same time - try again.",
    rate_limited: "Too many requests - wait a minute.", origin_not_allowed: "This page's address is not in the Worker's ALLOWED_ORIGINS."
  };
  api.why = function (j) { j = j || {}; return WHY[j.error] || j.error || "Something went wrong"; };
  root.AgentAdmin = api;
  if (!doc || !doc.getElementById || !doc.getElementById("idlerows")) return;

  var $ = function (id) { return doc.getElementById(id); };
  function say(text, kind) { var m = $("msg"); m.textContent = text; m.className = kind || ""; m.hidden = !text; }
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
    if (h.quota) box.appendChild(kv("GitHub requests left", JSON.stringify(h.quota)));
    if (h.repos && h.repos.logsSize) box.appendChild(kv("Logs repo", (h.repos.logsSize.mb == null ? "?" : h.repos.logsSize.mb + " MB") + " · " + (h.repos.logsSize.level || "")));
  }
  function idleRow(tb, label, scope, id, hours, levels, isOwner) {
    var tr = el("tr");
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
    idleRow(tb, "Everyone (global)", "global", "", d.idle.global, levels, false);
    d.idle.agents.forEach(function (a) { idleRow(tb, "Agent: " + a.name, "agent", a.id, a.hours, levels, false); });
    d.idle.people.forEach(function (p) { idleRow(tb, "Person: " + p.name + (p.owner ? " (owner)" : ""), "person", p.slug, p.hours, levels, p.owner); });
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
    if (!ar.children.length) ar.appendChild(el("tr")).appendChild(el("td", "No people in config/people.json yet (add them on the People page)."));
  }
  function load() {
    if (!code()) { $("signin").hidden = false; return Promise.resolve(); }
    var h = base ? root.fetch(base + "/health?quota=1&repos=1").then(function (r) { return r.json(); }).catch(function () { return { ok: false }; }) : Promise.resolve({});
    return Promise.all([call({ op: "get" }), h]).then(function (x) {
      var j = x[0];
      st.health = x[1];
      if (j.error) {
        $("body").hidden = true;
        say(api.why(j), "bad");
        if (j.error === "bad_access_code" || j.error === "not_admin") $("signin").hidden = false;
        return;
      }
      st.data = j;
      st.until = j.until;
      $("signin").hidden = true;
      $("body").hidden = false;
      paint();
    });
  }
  api.state = function () { return { until: st.until, data: st.data, health: st.health }; };
  $("signinform").addEventListener("submit", function (e) { e.preventDefault(); st.code = $("code").value.trim(); say(""); load(); });
  $("reload").addEventListener("click", function () { say(""); load(); });
  setInterval(function () {
    var t = api.left(st.until);
    $("left").textContent = t;
    if (t === "ended" && !$("body").hidden) { $("body").hidden = true; say(WHY.admin_page_off, "bad"); }
  }, 1000);
  load();
})(typeof window !== "undefined" ? window : globalThis);
