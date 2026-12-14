/* agent-webchat TODO-6 #198: 🛠 Admin page (web/admin.html). Talks to the Worker's POST /admin
 * (worker/src/adminpage.js) and GET /health. Shows: time left, status, idle-expiry levels (#195), who may open the page.
 * TODO-6 #199: tabs #status / #people / #idle / #access. The People tab is web/people.js (POST /people) and works while
 * the admin window is off; the other tabs then show why they are empty instead of hiding the whole page.
 * The code comes from this browser's saved chat code (localStorage agentAccessCode) or is typed here once.
 * TODO-6 #201: ⚙️ Settings tab (#settings, owner code only): per-person 📄 Insert-file folders and session header (the
 * owner too), the shared header + artifacts repos, and the whole config/people.json as text (codeHashes hidden).
 * Console: AgentAdmin.state(). */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";
  var doc = root.document;
  var st = { code: "", data: null, until: null, health: null, adminErr: "", dirty: {}, tab: "" };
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
    bad_folder: "Not a folder (use owner/repo/ or owner/repo/folder/)", too_many_folders: "At most 50 folders per person.",
    bad_header: "Header: some text, and \"every\" 0 to 1000", bad_repo: "Not a repository (owner/repo)", too_many_repos: "At most 5 artifacts repos.",
    bad_mb: "MB: a whole number from 50 to 100000", warn_over_max: "\"Warn at\" must not be above \"full at\".",
    bad_json: "Not valid JSON", hidden_hash_moved: "A \"(hidden)\" access-code hash can only stay under its own person",
    changed_reload: "The file changed since you loaded it - press Load again (your edits are not saved).",
    unknown_agent: "Unknown agent", busy_try_again: "The file was changing at the same time - try again.",
    rate_limited: "Too many requests - wait a minute.",
    repo_not_reachable: "The Worker's logs token can't see that repository (give the logs App / token access to it first)",
    repo_not_writable: "The Worker's logs token can only read that repository", repo_archived: "That repository is archived",
    already_used: "New logs already go there", too_many_old: "At most 5 older logs repos - remove one first",
    bad_sha: "Not a version id", origin_not_allowed: "This page's address is not in the Worker's ALLOWED_ORIGINS."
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
  /** Look keys the page edits; the 3 bubble colours are new 2026-12-13 (owner: individual colours per agent). */
  api.LOOK_KEYS = ["name", "initials", "color", "userColor", "bubbleColor", "textColor", "description"];
  /** Only the keys that differ from what the config file holds now ("" = remove). */
  api.lookChanges = function (own, form) {
    var ch = {};
    api.LOOK_KEYS.forEach(function (k) {
      var a = String((own && own[k]) || ""), b = String((form && form[k]) || "").trim();
      if (/[cC]olor$/.test(k)) { a = a.toLowerCase(); b = b.toLowerCase(); }
      if (a !== b) ch[k] = b;
    });
    return ch;
  };

  // ---------- TODO-6 #201: settings helpers (worker/test/admin201.test.js) ----------
  /** Folders typed one per line (or comma separated) -> clean list (owner/repo/folder/, ending in "/"). */
  api.parseFolders = function (text) {
    var out = [];
    String(text || "").split(/[\n,]+/).forEach(function (x) {
      x = x.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/(tree|blob)\/[^/]+\//, "/");
      if (!x) return;
      if (x.charAt(x.length - 1) !== "/") x += "/";
      if (out.indexOf(x) < 0) out.push(x);
    });
    return out;
  };
  /** Header form -> what the Worker takes: "default" | null (none) | {text, every}. */
  api.headerValue = function (mode, text, every) {
    if (mode === "none") return null;
    if (mode !== "own") return "default";
    var n = String(every == null ? "" : every).trim();
    return { text: String(text || ""), every: n === "" ? 0 : Number(n) };
  };
  /** Saved header -> {mode, text, every} for the form. */
  api.headerForm = function (h) {
    if (h === "default" || h === undefined) return { mode: "default", text: "", every: "" };
    if (h === null) return { mode: "none", text: "", every: "" };
    return { mode: "own", text: h.text || "", every: h.every ? String(h.every) : "" };
  };
  // ---------- 2026-12-13: 🗂️ Repos card helpers (worker/test/adminrepos.test.js) ----------
  /** list with `repo` moved to the front ("use this one first"). */
  api.moveFirst = function (list, repo) {
    var l = (list || []).filter(function (x) { return x !== repo; });
    return (list || []).indexOf(repo) >= 0 ? [repo].concat(l) : l;
  };
  /** Repos to offer for a role ("logs" | "artifacts"): writable with that role's token, not already used. */
  api.choicesFor = function (repos, role, used) {
    var u = used || [];
    return (repos || []).filter(function (r) { return r && r[role] && u.indexOf(r.repo) < 0; }).map(function (r) { return r.repo; });
  };
  /** "people-2026-12-13.json" for the download button. */
  api.backupName = function (now) { return "people-" + new Date(now || Date.now()).toISOString().slice(0, 10) + ".json"; };
  var TABS = ["status", "people", "agents", "idle", "settings", "access"];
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
  // ---------- TODO-6 #202 (bridge decision 2026-12-13, owner: "improve the admin page"): Needs attention + keys ----------
  /** IST calendar day of `now` as "YYYY-MM-DD" (codes end after their IST day, like the Worker). */
  api.istDay = function (now) { return new Date((now || Date.now()) + 5.5 * 3600e3).toISOString().slice(0, 10); };
  /** Whole days from IST day a to IST day b ("YYYY-MM-DD"). */
  api.daysBetween = function (a, b) { return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5); };
  /** Things worth a look, worst first: [{level: "bad"|"warn"|"info", text, tab}]. d = POST /admin get, h = /health. */
  api.attention = function (d, h, until, now) {
    var out = [], t = now || Date.now(), today = api.istDay(t);
    d = d || {}; h = h || {};
    if (h.ok === false) out.push({ level: "bad", text: "The Worker reports a problem (see Status below).", tab: "status" });
    // W9: the ownership check can be off without anyone noticing (it needs OWNER_PEPPER + a logs repo + its token)
    if (h.ownerCheck === "off") out.push({ level: "bad", text: "The chat-ownership check is OFF: someone with a valid code who learns another person's chat id could open that chat. It needs the OWNER_PEPPER secret, a logs repo + its token, and OWNERSHIP_CHECK not set to \"off\".", tab: "status" });
    var u = Date.parse(until || "");
    if (u && u > t && u - t < 15 * 60000) out.push({ level: "warn", text: "This page turns off in " + Math.max(1, Math.round((u - t) / 60000)) + " min (run the \"Admin page on/off\" workflow again for more time).", tab: "status" });
    var people = (d.idle && d.idle.people) || [];
    people.forEach(function (p) {
      if (p.expires && /^\d{4}-\d{2}-\d{2}$/.test(p.expires)) {
        var n = api.daysBetween(today, p.expires);
        if (n < 0) out.push({ level: "bad", text: p.name + "'s code stopped working after " + p.expires + ".", tab: "people" });
        else if (n <= 7) out.push({ level: "warn", text: p.name + "'s code stops working after " + p.expires + (n === 0 ? " (today)" : " (in " + n + " day" + (n === 1 ? "" : "s") + ")") + ".", tab: "people" });
      }
      if (p.agents === 0) out.push({ level: "warn", text: p.name + " may not use any agent.", tab: "people" });
    });
    var bare = ((d.idle && d.idle.agents) || []).filter(function (a) { return !(a.look && a.look.color) && !a.color; });
    if (bare.length) out.push({ level: "info", text: bare.length + " agent" + (bare.length === 1 ? " has" : "s have") + " no colour yet: " + bare.map(function (a) { return a.name; }).join(", ") + " (🎨 Suggest fills them in).", tab: "agents" });
    var ls = h.repos && h.repos.logsSize;
    if (ls && ls.level === "full") out.push({ level: "bad", text: "The logs repo is full (" + ls.mb + " MB): switch to a new one in ⚙️ Settings → Repos.", tab: "settings" });
    else if (ls && ls.level === "warn") out.push({ level: "warn", text: "The logs repo is getting big (" + ls.mb + " MB): plan a new one in ⚙️ Settings → Repos.", tab: "settings" });
    if (h.quota && typeof h.quota === "object") Object.keys(h.quota).forEach(function (k) {
      var q = h.quota[k] || {};
      if (typeof q.remaining === "number" && typeof q.limit === "number" && q.limit > 0 && q.remaining / q.limit < 0.1)
        out.push({ level: "warn", text: "GitHub requests (" + k + "): only " + q.remaining + " of " + q.limit + " left this hour.", tab: "status" });
    });
    var rank = { bad: 0, warn: 1, info: 2 };
    return out.sort(function (a, b) { return rank[a.level] - rank[b.level]; });
  };
  /** Key 1-6 -> tab name, only when no modifier is held and the focus is not in a text field; else "". */
  api.keyTab = function (key, tag, mods, editable) {
    if (mods || editable || /^(INPUT|TEXTAREA|SELECT)$/i.test(String(tag || ""))) return "";
    var n = Number(key);
    return Number.isInteger(n) && n >= 1 && n <= TABS.length ? TABS[n - 1] : "";
  };
  // ---------- TODO-6 #204: unsaved-changes warning ----------
  /** Fields whose typing is not an unsaved change (search, sort, sign-in). */
  api.QUIET = ["idlefind", "pfind", "psort", "acode", "code"];
  /** Does an input event on this field make its tab "unsaved"? */
  api.counts = function (id, tag) { return /^(INPUT|TEXTAREA|SELECT)$/i.test(String(tag || "")) && api.QUIET.indexOf(String(id || "")) < 0; };
  /** agent review W20 (2026-12-13): Pure. `painted` / `now` = {fieldKey: value} snapshots of the admin rows (just
   * after the last redraw / just before the next one); field keys are "<box>|<row>|<n>". -> the fields the owner
   * changed since the redraw, except those in the row whose Save caused this reload (`savedRow` = "<box>|<row>"). */
  api.keptEdits = function (painted, now, savedRow) {
    var out = {};
    Object.keys(now || {}).forEach(function (k) {
      if (!painted || !(k in painted) || painted[k] === now[k]) return;
      if (savedRow && k.indexOf(savedRow + "|") === 0) return;
      out[k] = now[k];
    });
    return out;
  };
  /** Question to ask before leaving tab `from` (or closing the page when to = ""), or "" when nothing is unsaved. */
  api.leaveText = function (dirty, from, to) {
    if (!dirty || !dirty[from] || from === to) return "";
    return "You have unsaved changes on this tab. " + (to ? "Leave it anyway?" : "Close the page anyway?");
  };
  root.AgentAdmin = api;
  /** The code this page signed in with (web/people.js uses it too, so one sign-in opens every tab). */
  api.code = function () { return code(); };
  if (!doc || !doc.getElementById || !doc.getElementById("idlerows")) return;

  var $ = function (id) { return doc.getElementById(id); };
  function say(text, kind) { var m = $("amsg"); m.textContent = text; m.className = kind || ""; m.hidden = !text; }
  // W11 (owner choice b, 2026-12-14): the admin page asks for the code once per browser session. It never takes the
  // chat page's remembered code (localStorage); a code typed here lives in sessionStorage (gone when the browser closes).
  function code() {
    if (st.code) return st.code;
    try { return root.sessionStorage.getItem("agentAdminCode") || ""; } catch (e) { return ""; }
  }
  function keepCode(c) { try { if (c) root.sessionStorage.setItem("agentAdminCode", c); else root.sessionStorage.removeItem("agentAdminCode"); } catch (e) {} }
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
    paintAttention();
  }
  function paintAttention() {
    var box = $("attn"), list = $("attnlist"), items = st.data || st.health ? api.attention(st.data, st.health, st.until) : [];
    list.innerHTML = "";
    items.forEach(function (it) {
      var li = el("li", null, "a-" + it.level), a = el("a", it.text);
      a.href = "#" + it.tab;
      li.appendChild(el("span", it.level === "bad" ? "⛔ " : it.level === "warn" ? "⚠️ " : "ℹ️ "));
      li.appendChild(a);
      list.appendChild(li);
    });
    box.hidden = false;
    $("attnnone").hidden = items.length > 0;
    var tabA = doc.querySelector('nav.tabs a[data-tab="status"]'), n = items.filter(function (x) { return x.level !== "info"; }).length;
    if (tabA) tabA.textContent = "📊 Status" + (n ? " (" + n + ")" : "");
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
    paintSettings();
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
    ctd.appendChild(on); ctd.appendChild(col);
    // 2026-12-13 (owner: individual colours per agent): your bubbles, the agent's bubbles, its text + a live preview
    var more = el("details", null, "bubbles"), sum = el("summary", "Bubbles");
    more.appendChild(sum);
    var pv = el("div", null, "pv"), pu = el("span", "You: hello", "pvu"), pa = el("span", (a.name || a.id) + ": hi!", "pva");
    pv.appendChild(pu); pv.appendChild(pa);
    var extra = {};
    [["userColor", "Your bubbles", "#2563eb"], ["bubbleColor", "Agent's bubbles", "#f3f4f6"], ["textColor", "Agent's text", "#111827"]].forEach(function (x) {
      var k = x[0], l = el("label", null, "bc"), cb = el("input"), ci = el("input");
      cb.type = "checkbox"; cb.checked = !!own[k]; cb.setAttribute("aria-label", "Use " + x[1].toLowerCase() + " colour for " + a.id);
      ci.type = "color"; ci.value = own[k] || a[k] || x[2]; ci.disabled = !cb.checked; ci.setAttribute("aria-label", x[1] + " for " + a.id);
      cb.addEventListener("change", function () { ci.disabled = !cb.checked; mark(); });
      ci.addEventListener("input", mark);
      l.appendChild(cb); l.appendChild(ci); l.appendChild(doc.createTextNode(" " + x[1]));
      more.appendChild(l);
      extra[k] = function () { return cb.checked ? ci.value : ""; };
    });
    more.appendChild(pv);
    if (own.userColor || own.bubbleColor || own.textColor) more.open = true;
    function preview() {
      var A = root.AgentAgents, f = form();
      var p = A && A.palette ? A.palette({ color: f.color, userColor: f.userColor, bubbleColor: f.bubbleColor, textColor: f.textColor }) : null;
      var o = A && A.paletteStyle ? A.paletteStyle(p, {}) : {};
      pu.style.background = o.bubbleFromUserBackground || "#2563eb"; pu.style.color = o.bubbleFromUserTextColor || "#ffffff";
      pa.style.background = o.bubbleBackground || "#f3f4f6"; pa.style.color = o.bubbleTextColor || "#111827";
      pa.style.borderLeft = "3px solid " + (f.color || "transparent");
    }
    ctd.appendChild(more); tr.appendChild(ctd);
    var desc = text("description", a.description, "", 200);
    var acts = el("td", null, "acts"), b = el("button", "Save");
    b.type = "button";
    function form() { return { name: name.value, initials: ini.value, color: on.checked ? col.value : "", description: desc.value,
      userColor: extra.userColor(), bubbleColor: extra.bubbleColor(), textColor: extra.textColor() }; }
    function mark() { tr.className = Object.keys(api.lookChanges(own, form())).length ? "changed" : ""; preview(); }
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
    preview();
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

  // ---------- TODO-6 #201: ⚙️ Settings ----------
  function headerFields(box, h, ownLabel) {
    var f = api.headerForm(h);
    var sel = el("select");
    [["default", ownLabel], ["none", "No header"], ["own", "Own header:"]].forEach(function (o) { sel.appendChild(new Option(o[1], o[0])); });
    sel.value = f.mode;
    var ta = el("textarea"); ta.rows = 3; ta.maxLength = 4000; ta.value = f.text; ta.placeholder = "Text put on top of the first message";
    var ev = el("input"); ev.type = "number"; ev.min = "0"; ev.max = "1000"; ev.value = f.every; ev.placeholder = "0";
    var evl = el("label", "and again every N-th message (0 = first only) "); evl.appendChild(ev);
    var own = el("div"); own.appendChild(ta); own.appendChild(evl);
    function sync() { own.hidden = sel.value !== "own"; }
    sel.addEventListener("change", sync); sync();
    var l = el("label", "Session header "); l.appendChild(sel);
    box.appendChild(l); box.appendChild(own);
    return function () { return api.headerValue(sel.value, ta.value, ev.value); };
  }
  function settingsPerson(box, p, isOwnerCode) {
    var card = el("fieldset", null, "setperson");
    card.appendChild(el("legend", p.name + (p.owner ? " (owner)" : "") + " · " + p.slug));
    var useSecret = el("input"); useSecret.type = "checkbox"; useSecret.checked = p.files === null;
    var ul = el("label"); ul.appendChild(useSecret);
    ul.appendChild(doc.createTextNode(p.owner ? " Use the OWNER_FILES secret (no list here)" : p.secret ? " Use the ACCESS_CODES secret (no list here)" : " No folders (nothing to insert)"));
    var ta = el("textarea"); ta.rows = Math.max(3, (p.files || []).length + 1); ta.spellcheck = false;
    ta.placeholder = "owner/repo/folder/   - one per line (a github.com link works too)";
    ta.value = (p.files || []).join("\n");
    function sync() { ta.disabled = useSecret.checked; }
    useSecret.addEventListener("change", sync); sync();
    card.appendChild(el("div", "📄 Insert-file folders (what this person may insert into a chat)", "muted"));
    card.appendChild(ta); card.appendChild(ul);
    var hdr = headerFields(card, p.header, "Default (the shared header below)");
    var b = el("button", "Save " + p.name); b.type = "button"; b.disabled = !isOwnerCode;
    b.addEventListener("click", function () {
      b.disabled = true;
      var files = useSecret.checked ? null : api.parseFolders(ta.value);
      call({ op: "setFiles", slug: p.slug, files: files }).then(function (j) {
        if (j.error) { b.disabled = false; say(api.why(j), "bad"); return null; }
        return call({ op: "setHeader", scope: "person", id: p.slug, header: hdr() });
      }).then(function (j) {
        if (!j) return;
        b.disabled = false;
        if (j.error) { say(api.why(j), "bad"); return; }
        say("Saved " + p.name + " - works within about a minute (reload the chat).", "good");
        load();
      });
    });
    // W15: this person's auto-reconnect switch (default = the global setting below)
    var rc = el("select"); rc.className = "rcsel";
    [["", "Auto-reconnect: default"], ["on", "Auto-reconnect: on"], ["off", "Auto-reconnect: OFF"]].forEach(function (o) { var x = el("option", o[1]); x.value = o[0]; rc.appendChild(x); });
    rc.value = p.reconnect === true ? "on" : p.reconnect === false ? "off" : "";
    rc.disabled = !isOwnerCode;
    rc.addEventListener("change", function () {
      rc.disabled = true;
      call({ op: "setReconnect", scope: "person", id: p.slug, on: rc.value === "" ? null : rc.value === "on" }).then(function (j) {
        rc.disabled = false; if (j.error) say(api.why(j), "bad"); else { say("Saved " + p.name + " auto-reconnect - works within about a minute.", "good"); load(); }
      });
    });
    var bar = el("div", null, "bar"); bar.appendChild(b); bar.appendChild(rc); card.appendChild(bar);
    box.appendChild(card);
  }
  // W15 (owner 2026-12-14): auto-reconnect of dropped chats + one-click kill switch for everyone.
  function reconnectCard(s, isOwnerCode) {
    var f = el("fieldset"); f.appendChild(el("legend", "Auto-reconnect (dropped chats)"));
    var on = s.autoReconnect == null ? s.envAutoReconnect !== false : s.autoReconnect;
    f.appendChild(el("p", "Now: " + (on ? "ON" : "OFF") + (s.autoReconnect == null ? " (Worker default)" : "") +
      ". A chat whose connection drops reconnects by itself (tries after " + (s.reconnectDelays || [2, 5, 15]).join(", ") +
      " s); every try re-checks the code, its end date, the idle limit and who owns the chat. Unsent messages are put back in the box, never re-sent by themselves. Per person: the select on each card above.", "muted"));
    var bar = el("div", null, "bar");
    function btn(text, val, title) {
      var b = el("button", text); b.type = "button"; b.disabled = !isOwnerCode; if (title) b.title = title;
      b.addEventListener("click", function () {
        b.disabled = true;
        call({ op: "setReconnect", scope: "global", on: val }).then(function (r) { b.disabled = false; if (r.error) say(api.why(r), "bad"); else { say("Saved - works within about a minute.", "good"); load(); } });
      });
      bar.appendChild(b);
    }
    btn("On for everyone", true);
    btn("\u26d4 Off for everyone", false, "One click: no chat reconnects by itself (emergency) - wins over every per-person setting; people use Reload instead");
    btn("\u21a9 Worker default", null);
    f.appendChild(bar);
    return f;
  }
  // 2026-12-14 (Deepesh: backups for every outside site, set here): where the page fetches the diagram (Mermaid) and
  // maths (KaTeX) add-ons. Both sites serve the same files; the browser checks each file's fingerprint (SRI), so a
  // changed file never runs. If the first site fails, the page uses the next one by itself.
  var CDN_NAMES = { jsdelivr: "jsDelivr", unpkg: "unpkg" };
  function addonCdnCard(s, isOwnerCode) {
    var f = el("fieldset"); f.appendChild(el("legend", "Add-on download sites (diagrams, maths)"));
    var names = function (a) { return (a || []).map(function (k) { return CDN_NAMES[k] || k; }).join(" \u2192 "); };
    var now = s.addonCdns ? names(s.addonCdns) : names(s.envAddonCdns || ["jsdelivr", "unpkg"]) + " (Worker default)";
    f.appendChild(el("p", "Now: " + now + ". The page tries them in this order; a site that is down or serves a changed file is skipped. Applies to chats started about a minute after saving.", "muted"));
    var bar = el("div", null, "bar");
    function btn(text, order, title) {
      var b = el("button", text); b.type = "button"; b.disabled = !isOwnerCode; if (title) b.title = title;
      b.addEventListener("click", function () {
        b.disabled = true;
        call({ op: "setAddonCdns", order: order }).then(function (r) { b.disabled = false; if (r.error) say(api.why(r), "bad"); else { say("Saved - new chats use it within about a minute.", "good"); load(); } });
      });
      bar.appendChild(b);
    }
    btn("jsDelivr \u2192 unpkg", ["jsdelivr", "unpkg"]);
    btn("unpkg \u2192 jsDelivr", ["unpkg", "jsdelivr"]);
    btn("Only jsDelivr", ["jsdelivr"], "Emergency: never use unpkg");
    btn("Only unpkg", ["unpkg"], "Emergency: never use jsDelivr");
    btn("\u21a9 Worker default", null);
    f.appendChild(bar);
    return f;
  }
  // W5 (owner 2026-12-14): upload size cap for people without their own, changeable here (and switched off in one
  // click in an emergency). Admin codes are never capped. Files over 100 MB are split into parts, never Git LFS.
  function uploadCapCard(s, isOwnerCode) {
    var f = el("fieldset"); f.appendChild(el("legend", "Upload size cap (people without their own limit)"));
    var envTxt = s.envUploadDefaultMB == null ? "no cap" : s.envUploadDefaultMB + " MB";
    var now = s.uploadDefaultMB == null ? "Worker default (" + envTxt + ")" : s.uploadDefaultMB === 0 ? "no cap" : s.uploadDefaultMB + " MB";
    f.appendChild(el("p", "Now: " + now + ". Admin codes are never capped. Applies within about a minute.", "muted"));
    var i = el("input"); i.type = "number"; i.min = "0"; i.max = "100000"; i.id = "upcapmb";
    i.value = s.uploadDefaultMB == null ? "" : s.uploadDefaultMB;
    var l = el("label", "Cap in MB (0 = no cap) "); l.appendChild(i); f.appendChild(l);
    var bar = el("div", null, "bar");
    function btn(text, mb, title) {
      var b = el("button", text); b.type = "button"; b.disabled = !isOwnerCode; if (title) b.title = title;
      b.addEventListener("click", function () {
        var v = mb === undefined ? (i.value === "" ? null : Number(i.value)) : mb;
        b.disabled = true;
        call({ op: "setUploadDefault", mb: v }).then(function (j) { b.disabled = false; if (j.error) say(api.why(j), "bad"); else { say("Saved - works within about a minute.", "good"); load(); } });
      });
      bar.appendChild(b);
    }
    btn("Save cap");
    btn("\u26d4 No cap", 0, "One click: nobody is capped (emergency)");
    btn("\u21a9 Worker default", null, "Remove the setting: the Worker default (" + envTxt + ") applies");
    f.appendChild(bar);
    return f;
  }
  // W6 (owner 2026-12-14, numbers configurable): wrong-code guard. After N wrong access codes in a minute from one
  // network, every code from there is refused for the rest of that minute. 0 = guard off (one-click emergency switch).
  function codeGuardCard(s, isOwnerCode) {
    var f = el("fieldset"); f.appendChild(el("legend", "Wrong-code guard (brute-force protection)"));
    var envN = s.envWrongCodePerMin, envP = s.envIpv6Prefix;
    var n = s.wrongCodePerMin == null ? envN : s.wrongCodePerMin, p = s.ipv6Prefix == null ? envP : s.ipv6Prefix;
    f.appendChild(el("p", "Now: " + (n === 0 ? "OFF" : n + " wrong codes per minute") + (s.wrongCodePerMin == null ? " (Worker default)" : "") +
      "; IPv6 grouped per /" + p + (s.ipv6Prefix == null ? " (Worker default)" : "") +
      ". After that many wrong codes from one network, every code from there waits a minute. Applies within about a minute.", "muted"));
    var i = el("input"); i.type = "number"; i.min = "0"; i.max = "1000"; i.id = "wcpm"; i.value = s.wrongCodePerMin == null ? "" : s.wrongCodePerMin;
    var l = el("label", "Wrong codes per minute (0 = off) "); l.appendChild(i); f.appendChild(l);
    var j6 = el("input"); j6.type = "number"; j6.min = "16"; j6.max = "128"; j6.id = "v6p"; j6.value = s.ipv6Prefix == null ? "" : s.ipv6Prefix;
    var l2 = el("label", " IPv6 group /prefix (128 = per address) "); l2.appendChild(j6); f.appendChild(l2);
    var bar = el("div", null, "bar");
    function btn(text, body, title) {
      var b = el("button", text); b.type = "button"; b.disabled = !isOwnerCode; if (title) b.title = title;
      b.addEventListener("click", function () {
        var q = body || { wrongCodePerMin: i.value === "" ? null : Number(i.value), ipv6Prefix: j6.value === "" ? null : Number(j6.value) };
        q.op = "setCodeGuard"; b.disabled = true;
        call(q).then(function (r) { b.disabled = false; if (r.error) say(api.why(r), "bad"); else { say("Saved - works within about a minute.", "good"); load(); } });
      });
      bar.appendChild(b);
    }
    btn("Save guard");
    btn("\u26d4 Guard off", { wrongCodePerMin: 0 }, "One click: no wrong-code limit (emergency, e.g. you are locked out on a shared network)");
    btn("\u21a9 Worker defaults", { wrongCodePerMin: null, ipv6Prefix: null }, "Remove both settings: Worker defaults (" + envN + "/min, /" + envP + ")");
    f.appendChild(bar);
    return f;
  }
  function paintSettings() {
    var d = st.data, box = $("setpeople"), sh = $("setshared");
    box.innerHTML = ""; sh.innerHTML = "";
    if (!d) return;
    var isOwnerCode = !!(d.you && d.you.role === "owner");
    $("setnote").textContent = isOwnerCode ? "" : "Only the owner code can change these (folders decide what the Worker may read).";
    d.idle.people.forEach(function (p) { settingsPerson(box, p, isOwnerCode); });
    var s = d.shared || { header: null, artifacts: [], logs: [] };
    var hf = el("fieldset"); hf.appendChild(el("legend", "Shared session header (everyone without their own)"));
    var hdr = headerFields(hf, s.header === null ? null : s.header, "None");
    var hb = el("button", "Save shared header"); hb.type = "button"; hb.disabled = !isOwnerCode;
    hb.addEventListener("click", function () {
      var v = hdr(); if (v === "default") v = null;
      hb.disabled = true;
      call({ op: "setHeader", scope: "global", header: v }).then(function (j) { hb.disabled = false; if (j.error) say(api.why(j), "bad"); else { say("Saved.", "good"); load(); } });
    });
    hf.appendChild(el("div", null, "bar")).appendChild(hb);
    sh.appendChild(hf);
    var af = el("fieldset"); af.appendChild(el("legend", "Uploads go to (artifacts repos, in order, max 5)"));
    var ta = el("textarea"); ta.rows = Math.max(2, s.artifacts.length + 1); ta.spellcheck = false; ta.value = s.artifacts.join("\n"); ta.placeholder = "owner/repo - one per line";
    af.appendChild(ta);
    function num(label, v) { var i = el("input"); i.type = "number"; i.min = "50"; i.max = "100000"; i.value = v == null ? "" : v; var l = el("label", label + " "); l.appendChild(i); af.appendChild(l); return i; }
    var mx = num("A repo counts as full at (MB)", s.artifactsMaxMB), wn = num("Warn when every repo is over (MB)", s.artifactsWarnMB);
    var ab = el("button", "Save artifacts repos"); ab.type = "button"; ab.disabled = !isOwnerCode;
    ab.addEventListener("click", function () {
      ab.disabled = true;
      var list = ta.value.split(/[\n,]+/).map(function (x) { return x.trim(); }).filter(Boolean);
      call({ op: "setRepos", artifacts: list, artifactsMaxMB: mx.value, artifactsWarnMB: wn.value }).then(function (j) { ab.disabled = false; if (j.error) say(api.why(j), "bad"); else { say("Saved.", "good"); load(); } });
    });
    af.appendChild(el("div", null, "bar")).appendChild(ab);
    // 2026-12-13 (owner: "changing of repos 1-3 clicks away"): ⬆ = use this artifacts repo first (1 click)
    if (s.artifacts.length > 1) {
      var up = el("div", null, "bar");
      up.appendChild(el("span", "Use first: ", "muted"));
      s.artifacts.slice(1).forEach(function (r) {
        var b = el("button", "\u2b06 " + r); b.type = "button"; b.disabled = !isOwnerCode;
        b.title = "New uploads go to " + r + " first (one click, saved at once)";
        b.addEventListener("click", function () {
          b.disabled = true;
          call({ op: "setRepos", artifacts: api.moveFirst(s.artifacts, r) }).then(function (j) { if (j.error) { b.disabled = false; say(api.why(j), "bad"); } else { say("New uploads now go to " + r + " first.", "good"); load(); } });
        });
        up.appendChild(b);
      });
      af.appendChild(up);
    }
    sh.appendChild(af);
    sh.appendChild(uploadCapCard(s, isOwnerCode));
    sh.appendChild(codeGuardCard(s, isOwnerCode)); // W6
    sh.appendChild(reconnectCard(s, isOwnerCode)); // W15
    sh.appendChild(addonCdnCard(s, isOwnerCode)); // 2026-12-14 backups
    sh.appendChild(reposCard(s, isOwnerCode, ta));
    sh.appendChild(historyCard(isOwnerCode));
    $("rawload").disabled = !isOwnerCode;
    $("rawdl").disabled = !isOwnerCode;
  }

  // ---------- 2026-12-13: 🗂️ Repos card (switch the logs repo in 1-3 clicks) ----------
  var choices = { list: null, error: "", loading: false };
  function loadChoices(then) {
    if (choices.list || choices.loading) { if (then) then(); return; }
    choices.loading = true;
    call({ op: "repoChoices" }).then(function (j) {
      choices.loading = false;
      choices.list = (j && j.repos) || [];
      choices.error = (j && j.error) || "";
      if (then) then();
    });
  }
  function reposCard(s, isOwnerCode, artTa) {
    var f = el("fieldset", null, "repos"); f.appendChild(el("legend", "\ud83d\uddc2\ufe0f Repos (where logs and uploads go)"));
    var cur = s.logs.length ? s.logs : s.envLogs ? [s.envLogs] : [];
    f.appendChild(el("p", "New logs go to: " + (cur.join(", ") || "-") + (s.logs.length ? "" : " (Worker setting)")));
    var row = el("div", null, "bar"), sel = el("select"), go = el("button", "Switch logs here"), add = el("select"), addb = el("button", "Add to uploads");
    sel.setAttribute("aria-label", "Repository for new logs"); add.setAttribute("aria-label", "Repository to add to the upload list");
    go.type = "button"; addb.type = "button"; go.disabled = addb.disabled = true;
    row.appendChild(sel); row.appendChild(go); f.appendChild(row);
    var row2 = el("div", null, "bar"); row2.appendChild(add); row2.appendChild(addb); f.appendChild(row2);
    var note = el("p", "Loading the repositories the Worker can write\u2026", "muted"); f.appendChild(note);
    function fill() {
      sel.innerHTML = ""; add.innerHTML = "";
      var ls = api.choicesFor(choices.list, "logs", cur), as = api.choicesFor(choices.list, "artifacts", s.artifacts);
      sel.appendChild(new Option(ls.length ? "Pick a repository\u2026" : "No other writable repository", ""));
      ls.forEach(function (r) { sel.appendChild(new Option(r, r)); });
      add.appendChild(new Option(as.length ? "Pick a repository\u2026" : "No other writable repository", ""));
      as.forEach(function (r) { add.appendChild(new Option(r, r)); });
      note.textContent = choices.error ? "Some repositories could not be listed: " + choices.error : "The old logs repo stays readable (History keeps every chat). Create a new private repo on GitHub first and give the logs App / token access to it.";
    }
    sel.addEventListener("change", function () { go.disabled = !isOwnerCode || !sel.value; });
    add.addEventListener("change", function () { addb.disabled = !isOwnerCode || !add.value; });
    go.addEventListener("click", function () {
      var to = sel.value;
      if (!to || !root.confirm("New chats' logs go to " + to + " from now on; " + (cur.join(", ") || "the old repo") + " stays readable for History. Switch?")) return;
      go.disabled = true;
      call({ op: "switchLogs", repo: to }).then(function (j) {
        if (j.error) { go.disabled = false; say(api.why(j), "bad"); return; }
        say("New logs now go to " + to + " (within about a minute). Commit " + String(j.commit || "").slice(0, 8) + ".", "good");
        choices.list = null; load();
      });
    });
    addb.addEventListener("click", function () {
      var r = add.value; if (!r) return;
      addb.disabled = true;
      call({ op: "setRepos", artifacts: s.artifacts.concat([r]) }).then(function (j) {
        if (j.error) { addb.disabled = false; say(api.why(j), "bad"); return; }
        say("Added " + r + " to the upload list.", "good"); choices.list = null; load();
      });
    });
    if (s.oldLogs && s.oldLogs.length) {
      var ol = el("div"); ol.appendChild(el("span", "Older logs (only read): ", "muted"));
      s.oldLogs.forEach(function (r) {
        var b = el("button", r + " \u2715"); b.type = "button"; b.disabled = !isOwnerCode;
        b.title = "Stop reading " + r + " (History then no longer shows chats that only live there)";
        b.addEventListener("click", function () {
          if (!root.confirm("Stop reading " + r + "? Chats that only live there disappear from History (the repo itself is not touched).")) return;
          b.disabled = true;
          call({ op: "setOldLogs", oldLogs: s.oldLogs.filter(function (x) { return x !== r; }) }).then(function (j) { if (j.error) { b.disabled = false; say(api.why(j), "bad"); } else { say("Removed " + r + ".", "good"); load(); } });
        });
        ol.appendChild(b);
      });
      f.appendChild(ol);
    }
    if (isOwnerCode) loadChoices(fill); else note.textContent = "Only the owner code can change repos.";
    return f;
  }

  // ---------- 2026-12-13: recent changes of people.json, one-click restore ----------
  function historyCard(isOwnerCode) {
    var f = el("fieldset"); f.appendChild(el("legend", "\ud83d\udd52 Recent changes (undo)"));
    var b = el("button", "Show the last 15 changes"); b.type = "button"; b.disabled = !isOwnerCode;
    var list = el("table", null, "hist"); list.hidden = true;
    b.addEventListener("click", function () {
      b.disabled = true;
      call({ op: "history" }).then(function (j) {
        b.disabled = false;
        if (j.error) { say(api.why(j), "bad"); return; }
        list.innerHTML = ""; list.hidden = false;
        (j.items || []).forEach(function (c, i) {
          var tr = el("tr");
          tr.appendChild(el("td", String(c.at || "").replace("T", " ").slice(0, 16)));
          tr.appendChild(el("td", c.message));
          var td = el("td");
          if (i > 0) {
            var r = el("button", "Restore"); r.type = "button";
            r.title = "Put people.json back to how it was after this change (a new commit; nothing is lost)";
            r.addEventListener("click", function () {
              if (!root.confirm("Put people.json back to the version of " + String(c.at).slice(0, 16) + " (\"" + c.message + "\")? Later changes are undone by a new commit; GitHub keeps every version.")) return;
              r.disabled = true;
              var done = function (x) { r.disabled = false; if (x.error) say(api.why(x), "bad"); else { say("Restored (commit " + String(x.commit || "").slice(0, 8) + ").", "good"); load(); } };
              call({ op: "restore", sha: c.sha }).then(function (x) {
                // agent review low list: the Worker asks before bringing back access codes removed / changed since
                if (x.error === "would_revive_codes") {
                  if (!root.confirm("This version still has the OLD access codes of: " + (x.people || []).join(", ") + ". Restoring makes those codes work again. Restore anyway?")) { r.disabled = false; say("Not restored.", "muted"); return; }
                  return call({ op: "restore", sha: c.sha, revive: true }).then(done);
                }
                done(x);
              });
            });
            td.appendChild(r);
          } else td.appendChild(el("span", "now", "muted"));
          tr.appendChild(td);
          list.appendChild(tr);
        });
      });
    });
    f.appendChild(el("div", null, "bar")).appendChild(b);
    f.appendChild(list);
    return f;
  }
  function rawDownload() {
    $("rawdl").disabled = true;
    call({ op: "getRaw" }).then(function (j) {
      $("rawdl").disabled = false;
      if (j.error) { say(api.why(j), "bad"); return; }
      var a = doc.createElement("a");
      a.href = URL.createObjectURL(new Blob([j.text], { type: "application/json" }));
      a.download = api.backupName();
      doc.body.appendChild(a); a.click(); a.remove();
      say("Downloaded " + a.download + " (access-code hashes hidden).", "good");
    });
  }
  var raw = { sha: null };
  function rawLoad() {
    $("rawload").disabled = true;
    call({ op: "getRaw" }).then(function (j) {
      $("rawload").disabled = false;
      if (j.error) { say(api.why(j), "bad"); return; }
      raw.sha = j.sha; $("rawtext").value = j.text; $("rawtext").hidden = false; $("rawsave").disabled = false; $("rawcheck").textContent = "";
    });
  }
  function rawCheck() {
    try { var v = JSON.parse($("rawtext").value); $("rawcheck").textContent = v && typeof v === "object" && !Array.isArray(v) ? "✓ valid JSON" : "✗ must be one { ... } object"; }
    catch (e) { $("rawcheck").textContent = "✗ " + e.message; }
  }
  function rawSave() {
    if (!root.confirm("Save the whole config/people.json? (One commit; GitHub keeps the old version.)")) return;
    $("rawsave").disabled = true;
    call({ op: "setRaw", text: $("rawtext").value, sha: raw.sha }).then(function (j) {
      $("rawsave").disabled = false;
      if (j.error) { say(api.why(j), "bad"); return; }
      say("Saved (commit " + String(j.commit || "").slice(0, 8) + ") - works within about a minute.", "good");
      rawLoad(); load();
    });
  }
  // agent review W20 (2026-12-13): a Save on one row reloads everything; unsaved edits in the OTHER rows (incl. the
  // 🎨 "Suggest" colours you are asked to save one by one) are put back after the redraw.
  var EDIT_BOXES = ["lookrows", "idlerows", "adminrows", "setpeople", "setshared"];
  var painted = {}, savedRow = "";
  function rowName(row) { var f = row && row.firstElementChild; return f ? String(f.textContent || "").trim().slice(0, 80) : ""; }
  function rowOf(node, box) { var r = node.closest ? node.closest("tr,fieldset") : null; return r && box.contains(r) ? r : box; }
  function eachField(fn) {
    EDIT_BOXES.forEach(function (id) {
      var box = $(id), seen = {};
      if (!box) return;
      [].forEach.call(box.querySelectorAll("input,select,textarea"), function (c) {
        var rk = id + "|" + rowName(rowOf(c, box));
        seen[rk] = seen[rk] || 0;
        fn(rk + "|" + seen[rk]++, c);
      });
    });
  }
  function fieldValue(c) { return c.type === "checkbox" || c.type === "radio" ? (c.checked ? "1" : "0") : String(c.value); }
  function snapshot() { var o = {}; eachField(function (k, c) { o[k] = fieldValue(c); }); return o; }
  function putBack(keep) {
    var n = 0;
    eachField(function (k, c) {
      if (!(k in keep)) return;
      if (c.type === "checkbox" || c.type === "radio") c.checked = keep[k] === "1"; else c.value = keep[k];
      ["change", "input"].forEach(function (ev) { try { c.dispatchEvent(new Event(ev, { bubbles: true })); } catch (e) {} });
      n++;
    });
    return n;
  }
  doc.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || t.tagName !== "BUTTON") return;
    EDIT_BOXES.forEach(function (id) { var box = $(id); if (box && box.contains(t)) savedRow = id + "|" + rowName(rowOf(t, box)); });
  }, true);
  function clearAdmin() { $("setpeople").innerHTML = ""; $("setshared").innerHTML = ""; $("lookrows").innerHTML = ""; $("idlerows").innerHTML = ""; $("adminrows").innerHTML = ""; $("whotext").textContent = ""; }
  function load() {
    if (!code()) { $("asignin").hidden = false; return Promise.resolve(); }
    var h = base ? root.fetch(base + "/health?quota=1&repos=1").then(function (r) { return r.json(); }).catch(function () { return { ok: false }; }) : Promise.resolve({});
    return Promise.all([call({ op: "get" }), h]).then(function (x) {
      var j = x[0];
      st.health = x[1];
      if (j.error === "bad_access_code") {
        st.code = ""; keepCode(""); // W11: a wrong or removed code is forgotten for this session too
        $("body").hidden = true;
        say(api.why(j), "bad");
        $("asignin").hidden = false;
        return;
      }
      $("asignin").hidden = true;
      $("body").hidden = false;
      keepCode(code()); // W11: accepted -> no new question until the browser is closed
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
      var keep = api.keptEdits(painted, snapshot(), savedRow); // W20
      savedRow = "";
      paint();
      st.dirty = {}; // everything was redrawn from the saved file (#204)
      painted = snapshot();
      if (putBack(keep)) say("Saved. Your unsaved changes in other rows are kept - save them too.", "good"); // marks their tab again (#204)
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
  $("rawload").addEventListener("click", rawLoad);
  $("rawdl").addEventListener("click", rawDownload);
  $("rawsave").addEventListener("click", rawSave);
  $("rawtext").addEventListener("input", rawCheck);
  // #204: remember which tab has edits; ask before leaving it or closing the page.
  function panelOf(node) { while (node && node.getAttribute) { var p = node.getAttribute("data-panel"); if (p) return p; node = node.parentNode; } return ""; }
  function isDirty() {
    if (st.dirty.people && doc.getElementById("edit") && doc.getElementById("edit").hidden) delete st.dirty.people; // People form closed = saved or cancelled
    return st.dirty;
  }
  ["input", "change"].forEach(function (ev) {
    doc.addEventListener(ev, function (e) {
      var t = e.target || {};
      if (!api.counts(t.id, t.tagName)) return;
      var p = panelOf(t);
      if (p) st.dirty[p] = true;
    }, true);
  });
  st.tab = api.tab(root.location.hash);
  root.addEventListener("hashchange", function () {
    var to = api.tab(root.location.hash), q = api.leaveText(isDirty(), st.tab, to);
    if (q && !root.confirm(q)) { if (root.history && root.history.replaceState) root.history.replaceState(null, "", "#" + st.tab); return; }
    if (q) delete st.dirty[st.tab];
    st.tab = to;
    showTab();
  });
  root.addEventListener("beforeunload", function (e) {
    var d = isDirty();
    if (Object.keys(d).some(function (k) { return d[k]; })) { e.preventDefault(); e.returnValue = ""; }
  });
  doc.addEventListener("keydown", function (e) {
    var t = e.target || {}, tab = api.keyTab(e.key, t.tagName, e.ctrlKey || e.altKey || e.metaKey, t.isContentEditable);
    if (!tab || $("body").hidden) return;
    root.location.hash = "#" + tab;
  });
  showTab();
  setInterval(function () {
    var t = api.left(st.until);
    $("left").textContent = t;
    if (t === "ended" && !st.adminErr) { st.adminErr = "admin_page_off"; st.until = null; clearAdmin(); paintStatus(); showTab(); }
  }, 1000);
  load();
})(typeof window !== "undefined" ? window : globalThis);
