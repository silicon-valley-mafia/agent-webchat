/* agent-webchat: who is down? (2026-12-14, Deepesh: "regardless of whatever Microsoft throws at us we must be able to run").
 * When a chat connection fails, check three places - this page's own site, the token Worker (/health), Microsoft Direct
 * Line - and say in plain words which one is not answering. All checks are no-cors (any answer = reachable, so missing
 * CORS headers can never blame anyone), capped at 8 s, at most once per 20 s. Unknown = no claim.
 * Used by group.js (group page). The main chat page has the same logic inside extras.js (banner); a test keeps the
 * wording identical. Off switch: outageCheck: false in web/config.js. Regional Direct Line: directLineDomain.
 * Console: AgentOutage.
 */
(function (root) {
  "use strict";
  function whoIsDown(pageOk, workerOk, msOk) {
    if (pageOk === false) return "net";
    if (workerOk === false) return "worker";
    if (msOk === false) return "microsoft";
    return "";
  }
  var TEXT = {
    net: "Your internet connection looks down (this page's own site is not reachable either).",
    worker: "The chat's token server (Cloudflare Worker) is not answering - not your internet. It usually comes back within minutes.",
    microsoft: "Microsoft's chat service is not answering right now - this is on Microsoft's side, not your internet or this page. The chat picks up again when it is back.",
  };
  function probe(url, opts) {
    if (!url || typeof root.fetch !== "function") return Promise.resolve(null);
    var tid = null;
    var t = new Promise(function (res) { tid = setTimeout(function () { res(false); }, 8000); });
    var f = root.fetch(url, opts).then(function () { return true; }, function () { return false; });
    return Promise.race([f, t]).then(function (v) { clearTimeout(tid); return v; });
  }
  var last = { at: 0, p: null };
  /** -> Promise<"net" | "worker" | "microsoft" | ""> ; base = Worker address without /token. */
  function check(base, cfg) {
    cfg = cfg || {};
    if (cfg.outageCheck === false) return Promise.resolve("");
    var now = Date.now();
    if (last.p && now - last.at < 20000) return last.p;
    var loc = root.location || {};
    var ms = String(cfg.directLineDomain || "https://directline.botframework.com").replace(/\/$/, "") + "/";
    last.at = now;
    last.p = Promise.all([
      probe(loc.origin ? loc.origin + "/?probe=" + now : "", { cache: "no-store", method: "HEAD" }),
      probe(base ? base + "/health" : "", { mode: "no-cors", cache: "no-store" }),
      probe(ms, { mode: "no-cors", cache: "no-store" })
    ]).then(function (r) { return whoIsDown(r[0], r[1], r[2]); });
    return last.p;
  }
  root.AgentOutage = { whoIsDown: whoIsDown, text: TEXT, check: check, reset: function () { last = { at: 0, p: null }; } };
})(typeof window !== "undefined" ? window : globalThis);
