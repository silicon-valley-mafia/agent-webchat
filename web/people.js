/* agent-webchat TODO-6 #191: 👥 People page (web/people.html) - add / edit / remove web chat users.
 * TODO-6 #199: lives in the 👥 tab of admin.html now (people.html only forwards there).
 * Talks to the Worker's POST /people (worker/src/peopleadmin.js; owner code only by default). The owner code is read
 * from this browser's saved chat code (localStorage agentAccessCode) or typed here once.
 * Agents: tap the chips, or type ids separated by commas - both stay in sync.
 * A new code is shown ONCE (only its hash is stored). Console: AgentPeople.state(). */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";
  var doc = root.document;
  var st = { data: null, editing: "", code: "" };
  var api = {};

  // ---------- pure helpers (worker/test/people191.test.js) ----------
  /** Same rule as the Worker's slugify (worker/src/index.js). */
  api.slug = function (name) {
    return String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/g, "") || "user";
  };
  /** Typed agent list -> clean array ("*" wins). */
  api.parseAgents = function (text) {
    var out = [];
    String(text || "").split(/[\s,;]+/).forEach(function (x) { x = x.trim(); if (x && out.indexOf(x) < 0) out.push(x); });
    return out.indexOf("*") >= 0 ? ["*"] : out;
  };
  var WHY = {
    owner_only: "Only the owner code can manage people.", admin_only: "Only admin codes can manage people.",
    bad_access_code: "That access code was not accepted.", people_page_off: "The People page is switched off (PEOPLE_ADMIN = off).",
    config_off: "The Worker has no config repo (CONFIG_BRANCH), so people can't be stored.",
    config_not_writable: "The Worker can read but not write agent-webchat-config. One-time fix (either): add agent-webchat-config to the web chat's ops GitHub App (repository access), or set a PEOPLE_WRITE_TOKEN secret (fine-grained token, Contents: read and write on that repo only).",
    pepper_missing: "The Worker has no OWNER_PEPPER secret, so codes can't be hashed.",
    name_required: "Type a name.", bad_name: "Use letters or digits in the name.", pick_an_agent: "Pick at least one agent.",
    unknown_agent: "Unknown agent", default_not_in_agents: "\"Opens first\" must be one of the picked agents.",
    bad_role: "Role must be user or readOnly.", bad_expires: "The expiry date is not valid.", bad_rate: "Requests per minute: 1 to 1000.",
    bad_upload_max: "Largest file: 1 to 100000 MB.", exists: "Someone here already has that name.",
    name_in_secret: "That name belongs to someone in the Worker secrets.", not_found: "That person is no longer there (reload).",
    busy_try_again: "The list was changing at the same time - try again.", rate_limited: "Too many requests - wait a minute.",
    origin_not_allowed: "This page's address is not in the Worker's ALLOWED_ORIGINS."
  };
  api.why = function (j) { j = j || {}; return (WHY[j.error] || j.error || "Something went wrong") + (j.agent ? ": " + j.agent : ""); };
  /** The chat's address from this page's address (admin.html#people, people.html, ...). */
  api.chatUrl = function (href) { return String(href || "").split("#")[0].split("?")[0].replace(/[^/]*$/, ""); };
  /** The message the owner sends to the new person. */
  api.invite = function (name, code, pageUrl) {
    return "Hi " + name + ", here is your access to the agent web chat:\n" + pageUrl + "\nAccess code: " + code + "\nKeep it private; it works only for you.";
  };

  /** TODO-6 #203: the People list filtered (every word in name, slug, role or agent names) and sorted.
   *  sort: "name" (A-Z, default) | "ends" (code end day, soonest first; no end day last) | "agents" (most first). */
  api.listPeople = function (people, find, sort, nameOf) {
    var nm = nameOf || function (x) { return x; };
    var words = String(find || "").toLowerCase().split(/\s+/).filter(Boolean);
    var out = (people || []).filter(function (p) {
      var hay = [p.name, p.slug, p.role, (p.agents || []).map(nm).join(" ")].join(" ").toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    });
    var byName = function (a, b) { return String(a.name || "").localeCompare(String(b.name || ""), undefined, { sensitivity: "base" }); };
    out.sort(function (a, b) {
      if (sort === "ends") {
        var x = a.expires || "9999-99-99", y = b.expires || "9999-99-99";
        if (x !== y) return x < y ? -1 : 1;
      } else if (sort === "agents") {
        var n = (b.agents || []).length - (a.agents || []).length;
        if (n) return n;
      }
      return byName(a, b);
    });
    return out;
  };
  var $ = function (id) { return doc.getElementById(id); };
  function say(text, kind) { var m = $("msg"); m.textContent = text; m.className = kind || ""; m.hidden = !text; }
  function code() {
    if (st.code) return st.code;
    var A = root.AgentAdmin && root.AgentAdmin.code && root.AgentAdmin.code(); // #199: signed in on the admin page
    if (A) return A;
    try { return root.sessionStorage.getItem("agentAdminCode") || ""; } catch (e) { return ""; } // W11: never the chat's saved code
  }
  function call(body) {
    if (!base) return Promise.resolve({ error: "Not configured: set tokenEndpoint in web/config.js." });
    return root.fetch(base + "/people", { method: "POST", headers: { "X-Access-Code": code(), "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { error: "HTTP " + r.status }; }); }, function () { return { error: "network error" }; });
  }
  function el(tag, text, cls) { var e = doc.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }
  function agentName(id) {
    if (id === "*") return "every agent";
    var a = ((st.data && st.data.agents) || []).filter(function (x) { return x.id === id; })[0];
    return a ? a.name : id;
  }

  function load() {
    say("Loading...");
    return call({ op: "list" }).then(function (j) {
      if (j.error) {
        say(api.why(j), "bad");
        if (j.error === "bad_access_code" || j.error === "owner_only" || j.error === "admin_only") $("signin").hidden = false;
        $("list").hidden = true;
        return;
      }
      st.data = j;
      $("signin").hidden = true;
      say(j.pepper ? "" : WHY.pepper_missing, j.pepper ? "" : "bad");
      render();
    });
  }

  function render() {
    var d = st.data, tb = $("rows");
    tb.textContent = "";
    var shown = api.listPeople(d.people, $("pfind") ? $("pfind").value : "", $("psort") ? $("psort").value : "name", agentName);
    if ($("pcount")) $("pcount").textContent = d.people.length ? shown.length + " of " + d.people.length : "";
    if (!d.people.length || !shown.length) { var tr0 = el("tr"); var td0 = el("td", d.people.length ? "Nobody matches." : "Nobody added here yet."); td0.colSpan = 4; tr0.appendChild(td0); tb.appendChild(tr0); }
    shown.forEach(function (p) {
      var tr = el("tr");
      var n = el("td"); n.appendChild(el("b", p.name)); n.appendChild(el("div", p.slug + (p.role !== "user" ? " · " + p.role : "") + (p.hasCode ? "" : " · no code"), "muted"));
      tr.appendChild(n);
      tr.appendChild(el("td", p.agents.map(agentName).join(", ") + (p.defaultAgent ? " (opens " + agentName(p.defaultAgent) + ")" : "")));
      var lim = [];
      if (p.expires) lim.push("until " + p.expires);
      if (p.ratePerMin) lim.push(p.ratePerMin + "/min");
      if (p.uploads === false) lim.push("uploads not saved");
      if (p.uploadMaxMB) lim.push("files ≤ " + p.uploadMaxMB + " MB");
      tr.appendChild(el("td", lim.join(" · ") || "-"));
      var acts = el("td", null, "acts");
      var eb = el("button", "✏️ Edit"); eb.type = "button"; eb.addEventListener("click", function () { openEdit(p); });
      var cb = el("button", "🔑 New code"); cb.type = "button"; cb.addEventListener("click", function () { newCode(p); });
      var rb = el("button", "🗑 Remove", "danger"); rb.type = "button"; rb.addEventListener("click", function () { remove(p); });
      acts.appendChild(eb); acts.appendChild(cb); acts.appendChild(rb);
      tr.appendChild(acts);
      tb.appendChild(tr);
    });
    var ul = $("secret"); ul.textContent = "";
    d.secretPeople.forEach(function (p) { ul.appendChild(el("li", p.name + " (" + p.slug + ")" + (p.admin ? " · admin" : ""))); });
    if (!d.secretPeople.length) ul.appendChild(el("li", "none", "muted"));
    $("list").hidden = false;
  }

  // ---------- add / edit form ----------
  function pickedAgents() { return api.parseAgents($("fagents").value); }
  function syncChips() {
    var picked = pickedAgents();
    [].forEach.call($("fchips").children, function (b) { b.setAttribute("aria-pressed", picked.indexOf(b.dataset.id) >= 0 ? "true" : "false"); });
    var sel = $("fdefault"), keep = sel.value;
    sel.textContent = "";
    sel.appendChild(new Option("(first allowed)", ""));
    var opts = picked[0] === "*" ? st.data.agents.map(function (a) { return a.id; }) : picked;
    opts.forEach(function (id) { sel.appendChild(new Option(agentName(id), id)); });
    sel.value = opts.indexOf(keep) >= 0 ? keep : "";
  }
  function buildChips() {
    var box = $("fchips"); box.textContent = "";
    st.data.agents.concat([{ id: "*", name: "Every agent" }]).forEach(function (a) {
      var b = el("button", a.name + (a.id !== "*" ? " (" + a.id + ")" : ""), "chip");
      b.type = "button"; b.dataset.id = a.id;
      b.addEventListener("click", function () {
        var cur = pickedAgents(), i = cur.indexOf(a.id);
        if (a.id === "*") cur = i >= 0 ? [] : ["*"];
        else { cur = cur.filter(function (x) { return x !== "*"; }); if (i >= 0) cur.splice(i, 1); else cur.push(a.id); }
        $("fagents").value = cur.join(", ");
        syncChips();
      });
      box.appendChild(b);
    });
  }
  function openEdit(p) {
    st.editing = p ? p.slug : "";
    $("edittitle").textContent = p ? "Edit " + p.name : "Add person";
    $("fname").value = p ? p.name : "";
    $("fslug").textContent = p ? p.slug : "-";
    buildChips();
    $("fagents").value = p ? p.agents.join(", ") : "";
    syncChips();
    $("fdefault").value = p && p.defaultAgent ? p.defaultAgent : "";
    $("frole").value = p ? p.role : "user";
    $("fexpires").value = p ? p.expires : "";
    $("frate").value = p && p.ratePerMin ? p.ratePerMin : "";
    $("fuploads").checked = !(p && p.uploads === false);
    $("fupmax").value = p && p.uploadMaxMB ? p.uploadMaxMB : "";
    $("fnewcode").checked = false;
    $("fnewcodewrap").hidden = !p;
    $("fother").hidden = !(p && p.other && p.other.length);
    $("fother").textContent = p && p.other && p.other.length ? "Kept as they are (⚙️ Settings tab): " + p.other.join(", ") : "";
    $("fsave").textContent = p ? "Save" : "Add and make a code";
    $("edit").hidden = false;
    $("list").hidden = true;
    $("fname").focus();
  }
  function closeEdit() { $("edit").hidden = true; $("list").hidden = false; }
  function showCode(name, c) {
    $("ncname").textContent = name;
    $("nccode").textContent = c;
    $("newcode").hidden = false;
    $("newcode").scrollIntoView && $("newcode").scrollIntoView();
  }
  function copy(text, what) {
    var done = function () { say(what + " copied.", "good"); };
    if (root.navigator.clipboard && root.navigator.clipboard.writeText) root.navigator.clipboard.writeText(text).then(done, function () { say("Copy failed - select it and copy by hand.", "bad"); });
    else say("Copy by hand: select the code.", "bad");
  }
  function save(e) {
    e.preventDefault();
    var person = {
      name: $("fname").value, agents: pickedAgents(), defaultAgent: $("fdefault").value, role: $("frole").value,
      expires: $("fexpires").value, ratePerMin: $("frate").value, uploads: $("fuploads").checked, uploadMaxMB: $("fupmax").value
    };
    var body = { op: "save", person: person };
    if (st.editing) { body.slug = st.editing; body.newCode = $("fnewcode").checked; }
    $("fsave").disabled = true;
    say("Saving...");
    call(body).then(function (j) {
      $("fsave").disabled = false;
      if (j.error) { say(api.why(j), "bad"); return; }
      say("Saved " + person.name + " - the change works within about a minute.", "good");
      closeEdit();
      if (j.code) showCode(person.name.trim(), j.code);
      load();
    });
  }
  function newCode(p) {
    if (!root.confirm("Give " + p.name + " a new access code? Their current code stops working.")) return;
    call({ op: "save", slug: p.slug, newCode: true, person: { name: p.name, agents: p.agents, defaultAgent: p.defaultAgent, role: p.role, expires: p.expires, ratePerMin: p.ratePerMin, uploads: p.uploads === null ? undefined : p.uploads, uploadMaxMB: p.uploadMaxMB } })
      .then(function (j) { if (j.error) { say(api.why(j), "bad"); return; } showCode(p.name, j.code); say("New code made for " + p.name + ".", "good"); load(); });
  }
  function remove(p) {
    if (!root.confirm("Remove " + p.name + "? Their code stops working; their old chats and logs stay.")) return;
    call({ op: "remove", slug: p.slug }).then(function (j) { if (j.error) { say(api.why(j), "bad"); return; } say("Removed " + p.name + ".", "good"); load(); });
  }

  api.state = function () { return { configured: !!base, loaded: !!st.data, people: st.data ? st.data.people.length : 0, editing: st.editing }; };
  root.AgentPeople = api;
  if (!doc || !doc.getElementById || !$("rows")) return;
  api.reload = load;
  $("signinform").addEventListener("submit", function (e) { e.preventDefault(); st.code = $("code").value.trim(); load(); });
  $("addbtn").addEventListener("click", function () { openEdit(null); });
  $("reload").addEventListener("click", load);
  if ($("pfind")) $("pfind").addEventListener("input", function () { if (st.data) render(); });
  if ($("psort")) $("psort").addEventListener("change", function () { if (st.data) render(); });
  $("fcancel").addEventListener("click", closeEdit);
  $("edit").addEventListener("submit", save);
  $("fagents").addEventListener("input", syncChips);
  $("fname").addEventListener("input", function () { $("fslug").textContent = $("fname").value.trim() ? api.slug($("fname").value) : "-"; });
  $("nccopy").addEventListener("click", function () { copy($("nccode").textContent, "Code"); });
  $("ncmsg").addEventListener("click", function () {
    copy(api.invite($("ncname").textContent, $("nccode").textContent, api.chatUrl(root.location.href)), "Invite message");
  });
  $("ncclose").addEventListener("click", function () { $("newcode").hidden = true; $("nccode").textContent = ""; });
  if (code()) load(); else { $("signin").hidden = false; }
})(typeof window !== "undefined" ? window : globalThis);
