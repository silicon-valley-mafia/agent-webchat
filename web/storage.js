/* agent-webchat: TODO #70 step A - artifacts storage notice for owner / admin codes.
 *
 * For owner / admin codes the Worker adds {storage: {pool: [{repo, mb}], maxMB, warnMB, warn}} to its /token and
 * /resume answers (sizes from GitHub, cached 5 min). When no artifacts repo is still under warnMB (default 4000 MB),
 * this shows one dismissible line under the header, once per browser tab:
 *   "⚠ Artifacts storage: agent-webchat-artifcats-1 4.1 GB … - add a repo (config docs/ARTIFACTS-EXPANSION.md)".
 * TODO-6 #149 step 1: storage.logs {repo, mb, warnMB, fullMB, level} -> "⚠ Logs storage: agent-webchat-logs 900 MB ..."
 *   when level is warn or full (both lines together when both apply).
 * Other codes never get the data. Off switch: storageNotice: false in web/config.js. Console: AgentStorage.last.
 */
(function (root) {
  "use strict";
  var cfg = root.AGENT_WEBCHAT_CONFIG || {};
  var api = { last: null };
  var base = cfg.tokenEndpoint && cfg.tokenEndpoint.indexOf("REPLACE_WITH") !== 0 ? cfg.tokenEndpoint.replace(/\/token\/?$/, "") : "";

  function gb(mb) { return mb === null || mb === undefined ? "?" : mb >= 1024 ? (mb / 1024).toFixed(1) + " GB" : mb + " MB"; }
  /** Pure: the notice text for a storage answer, or "" when there is nothing to warn about. */
  api.message = function (s) {
    if (!s) return "";
    var parts = [];
    if (s.warn && Array.isArray(s.pool) && s.pool.length) {
      var list = s.pool.map(function (p) { return String(p.repo || "").split("/").pop() + " " + gb(p.mb); }).join(", ");
      parts.push("⚠ Artifacts storage: " + list + " (limit " + gb(s.maxMB) + " per repo, warning from " + gb(s.warnMB) +
        ") - add a repo to the pool (agent-webchat-config docs/ARTIFACTS-EXPANSION.md).");
    }
    var l = s.logs;
    if (l && (l.level === "warn" || l.level === "full")) {
      parts.push("⚠ Logs storage: " + String(l.repo || "").split("/").pop() + " " + gb(l.mb) + (l.level === "full" ? " - FULL" : "") +
        " (warning from " + gb(l.warnMB) + ", full at " + gb(l.fullMB) + ") - add a new logs repo (agent-webchat-config docs/TODO-6.md #149).");
    }
    return parts.join(" ");
  };
  root.AgentStorage = api;
  if (cfg.storageNotice === false) return;

  function show(text) {
    var doc = root.document;
    if (!doc || !text) return;
    try { if (root.sessionStorage.getItem("agentStorageNotice") === text) return; } catch (e) {}
    var old = doc.getElementById("storagenotice");
    if (old) old.remove();
    var d = doc.createElement("div");
    d.id = "storagenotice";
    d.setAttribute("role", "status");
    d.style.cssText = "margin:4px 12px;padding:6px 10px;border-radius:8px;border:1px solid #d97706;font-size:13px;display:flex;gap:8px;align-items:center";
    var t = doc.createElement("span");
    t.textContent = text;
    var x = doc.createElement("button");
    x.type = "button";
    x.textContent = "✕";
    x.title = "Dismiss for this tab";
    x.style.cssText = "border:0;background:none;cursor:pointer;color:inherit";
    x.addEventListener("click", function () {
      d.remove();
      try { root.sessionStorage.setItem("agentStorageNotice", text); } catch (e) {}
    });
    d.appendChild(t);
    d.appendChild(x);
    var anchor = doc.getElementById("notice");
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(d, anchor.nextSibling);
    else if (doc.body) doc.body.insertBefore(d, doc.body.firstChild);
  }
  var origFetch = root.fetch;
  if (base && typeof origFetch === "function") {
    root.fetch = function (input) {
      var url = typeof input === "string" ? input : (input && input.url) || "";
      var p = origFetch.apply(this, arguments);
      if (url !== base + "/token" && url !== base + "/resume") return p;
      return p.then(function (r) {
        if (!r || !r.ok || !r.clone) return r;
        return r.clone().json().then(function (j) {
          if (j && j.storage) { api.last = j.storage; show(api.message(j.storage)); }
          return r;
        }, function () { return r; });
      });
    };
  }
})(typeof window !== "undefined" ? window : globalThis);
